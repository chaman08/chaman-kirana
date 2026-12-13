-- Phase 4: scan & pay in store.
-- 1. A scan & pay cart is no longer refused for "out of stock": the customer is holding the item in the shop
--    (the phone's stock may lag behind, and the online hold-back is meant for pickup orders). Prices are still
--    re-read from the database and the items are still reserved until the owner verifies or the cart expires.
-- 2. check_scan_token(): lets the app tell the customer straight away when the QR they scanned is old,
--    before they scan their items. It answers only yes/no.

create or replace function public.place_order(p_shop uuid, p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.shop_settings; sh public.shops; a public.customer_accounts; o public.orders;
  v_kind text := coalesce(p_request->>'kind', 'pickup');
  req uuid; slot_st timestamptz; slot_en timestamptz; rem integer; pay text;
  l jsonb; p public.products; want bigint; avail bigint; changes jsonb := '[]'; n integer := 0;
  item_id uuid; qty bigint; tok text; tok_poster text; tok_daily text; dist integer; today_total bigint; exp timestamptz; total bigint;
  daycode text := to_char(private.ist_today(), 'YYMMDD');
begin
  s := private.settings(p_shop);
  select * into sh from public.shops where id = p_shop;
  a := private.my_account(p_shop);

  -- validate the request shape
  begin req := (p_request->>'client_request_id')::uuid; exception when others then req := null; end;
  if req is null then raise exception 'bad_request: Missing request id' using errcode = 'P0001'; end if;
  if v_kind not in ('pickup','self_checkout') then raise exception 'bad_request: Unknown order type' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_request->'lines') <> 'array' or jsonb_array_length(p_request->'lines') = 0 then
    raise exception 'empty: Your cart is empty' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_request->'lines') > 100 then raise exception 'bad_request: Too many items (100 at most)' using errcode = 'P0001'; end if;
  if length(coalesce(p_request->>'note', '')) > 300 then raise exception 'bad_request: Note is too long' using errcode = 'P0001'; end if;

  -- same request again (double tap, retry after a network drop): return the order already made
  select * into o from public.orders where account_id = a.id and client_request_id = req;
  if found then return jsonb_build_object('result', 'ok', 'repeat', true, 'order', private.order_json(o.id, false)); end if;

  -- rate limits per account and per phone number
  perform private.hit('order:acct:' || a.id, case when v_kind = 'pickup' then 5 else 10 end, 3600);
  perform private.hit('order:phone:' || p_shop || ':' || a.phone, case when v_kind = 'pickup' then 8 else 15 end, 3600);

  -- let expired reservations go before counting what is available
  perform private.expire_due(p_shop);

  if v_kind = 'pickup' then
    if not s.accepting_orders then raise exception 'not_accepting: The shop is not taking orders right now' using errcode = 'P0001'; end if;
    pay := coalesce(p_request->>'payment_choice', 'at_shop');
    if pay not in ('at_shop','upi_now') or (pay = 'upi_now' and not s.pay_now_enabled) then pay := 'at_shop'; end if;
    begin slot_st := (p_request->>'slot_start')::timestamptz; exception when others then slot_st := null; end;
    select x.slot_end, x.remaining into slot_en, rem from private.slots(s) x where x.slot_start = slot_st;
    if slot_en is null then raise exception 'bad_slot: That pickup time is no longer available. Please pick another.' using errcode = 'P0001'; end if;
    -- lock this slot's counter so two orders can't both take the last place
    insert into public.pickup_slots(shop_id, slot_start) values (p_shop, slot_st) on conflict do nothing;
    select s.max_orders_per_slot - booked into rem from public.pickup_slots where shop_id = p_shop and slot_start = slot_st for update;
    if rem <= 0 then raise exception 'slot_full: That pickup time just filled up. Please pick another.' using errcode = 'P0001'; end if;
    exp := slot_en + make_interval(mins => s.pickup_grace_minutes);
  else
    if not s.self_checkout_enabled then raise exception 'not_accepting: Scan & pay is switched off right now' using errcode = 'P0001'; end if;
    tok := coalesce(p_request->>'token', '');
    select poster, daily into tok_poster, tok_daily from private.qr_tokens(s);
    if tok = '' or tok not in (tok_poster, tok_daily) then
      raise exception 'bad_token: Please scan the QR code inside the shop again' using errcode = 'P0001'; end if;
    if exists (select 1 from public.orders where account_id = a.id and kind = 'self_checkout' and status in ('awaiting_payment','payment_claimed')) then
      raise exception 'open_cart: You already have a cart waiting. Finish or cancel it first.' using errcode = 'P0001'; end if;
    if s.location_check_enabled and s.shop_lat is not null and (p_request ? 'lat') then
      begin dist := private.distance_m(s.shop_lat, s.shop_lng, (p_request->>'lat')::float8, (p_request->>'lng')::float8);
      exception when others then dist := null; end;
    end if;
    pay := 'upi_now';
    exp := now() + make_interval(mins => s.self_checkout_cart_minutes);
  end if;

  -- lock the products in a fixed order (no deadlocks), then re-read price and availability
  perform 1 from public.products where shop_id = p_shop
    and id in (select (x->>'product_id')::uuid from jsonb_array_elements(p_request->'lines') x) order by id for update;

  total := 0;
  for l in select * from jsonb_array_elements(p_request->'lines') loop
    begin qty := (l->>'qty')::bigint; exception when others then qty := null; end;
    if qty is null or qty <= 0 or qty > 50000 then raise exception 'bad_qty: Please check the quantities' using errcode = 'P0001'; end if;
    if length(coalesce(l->>'note', '')) > 140 then raise exception 'bad_request: Item note is too long' using errcode = 'P0001'; end if;
    select * into p from public.products where id = (l->>'product_id')::uuid and shop_id = p_shop;
    if not found or p.deleted or not p.is_public then
      changes := changes || jsonb_build_object('product_id', l->>'product_id', 'change', 'gone'); continue;
    end if;
    if not p.is_loose and qty % 1000 <> 0 then raise exception 'bad_qty: Please check the quantities' using errcode = 'P0001'; end if;
    if p.is_loose and qty < 50 then raise exception 'bad_qty: The smallest amount is 50 g' using errcode = 'P0001'; end if;
    select coalesce(sum((x->>'qty')::bigint), 0) into want from jsonb_array_elements(p_request->'lines') x where x->>'product_id' = p.id::text;
    avail := private.available_qty(p, s);
    -- in the shop the customer is holding the item, so only pickup orders are limited by online availability
    if v_kind = 'pickup' and avail < want then
      changes := changes || jsonb_build_object('product_id', p.id, 'change', case when avail <= 0 then 'out' else 'short' end,
        'name_en', p.name_en, 'name_hi', p.name_hi);
    elsif (l ? 'price') and (l->>'price')::bigint is distinct from p.selling_price then
      changes := changes || jsonb_build_object('product_id', p.id, 'change', 'price', 'old', (l->>'price')::bigint, 'new', p.selling_price,
        'name_en', p.name_en, 'name_hi', p.name_hi);
    end if;
    total := total + private.line_amount(p.selling_price, qty);
  end loop;
  if jsonb_array_length(changes) > 0 then return jsonb_build_object('result', 'changed', 'changes', changes); end if;

  if v_kind = 'pickup' and total < s.min_order then
    raise exception 'min_order: Minimum order is %', s.min_order using errcode = 'P0001'; end if;
  if v_kind = 'self_checkout' then
    select coalesce(sum(grand_total), 0) into today_total from public.orders
    where shop_id = p_shop and kind = 'self_checkout' and contact_phone = a.phone
      and status in ('awaiting_payment','payment_claimed','verified') and created_at >= (private.ist_today()::timestamp at time zone 'Asia/Kolkata');
    if today_total + total > s.self_checkout_daily_cap then
      raise exception 'cap: Scan & pay limit for today reached. Please pay at the counter.' using errcode = 'P0001'; end if;
  end if;

  begin
    insert into public.orders(shop_id, order_no, kind, status, account_id, contact_name, contact_phone, client_request_id,
      slot_start, slot_end, payment_choice, pickup_code, exit_code, note, expires_at)
    values (p_shop,
      case when v_kind = 'pickup' then 'P' else 'S' end || '-' || daycode || '-' || lpad(private.next_counter(p_shop, 'order_' || v_kind || '_' || daycode)::text, 3, '0'),
      v_kind, case when v_kind = 'pickup' then 'placed' else 'awaiting_payment' end, a.id, a.name, a.phone, req,
      slot_st, slot_en, pay,
      case when v_kind = 'pickup' then private.random_digits(4) end,
      case when v_kind = 'self_checkout' then private.random_code(6) end,
      btrim(coalesce(p_request->>'note', '')), exp)
    returning * into o;
  exception when unique_violation then
    -- the same request arrived twice at the same moment: the other one won
    select * into o from public.orders where account_id = a.id and client_request_id = req;
    if found then return jsonb_build_object('result', 'ok', 'repeat', true, 'order', private.order_json(o.id, false)); end if;
    raise exception 'open_cart: You already have a cart waiting. Finish or cancel it first.' using errcode = 'P0001';
  end;

  for l in select * from jsonb_array_elements(p_request->'lines') loop
    n := n + 1;
    select * into p from public.products where id = (l->>'product_id')::uuid;
    qty := (l->>'qty')::bigint;
    insert into public.order_items(shop_id, order_id, product_id, name_en, name_hi, unit, is_loose, unit_price, mrp, requested_qty, note, if_unavailable, sort_order)
    values (p_shop, o.id, p.id, p.name_en, p.name_hi, p.unit, p.is_loose, p.selling_price, p.mrp, qty, btrim(coalesce(l->>'note', '')),
      case when l->>'if_unavailable' = 'call' then 'call' else 'skip' end, n)
    returning id into item_id;
    insert into public.stock_reservations(shop_id, product_id, order_id, order_item_id, qty, expires_at)
    values (p_shop, p.id, o.id, item_id, qty, exp);
  end loop;

  o := private.recalc_order(o.id);
  update public.orders set placed_total = grand_total, confirmed_total = grand_total where id = o.id returning * into o;
  if v_kind = 'pickup' then
    update public.pickup_slots set booked = booked + 1 where shop_id = p_shop and slot_start = slot_st;
  end if;
  insert into public.order_checks(order_id, shop_id, token_kind, distance_m, device_hint)
  values (o.id, p_shop, case when v_kind = 'pickup' then null when tok = tok_daily then 'daily' else 'poster' end, dist,
          left(coalesce(p_request->>'device', ''), 120));
  perform private.log_event(o, 'customer', 'status', null, o.status, '');
  return jsonb_build_object('result', 'ok', 'repeat', false, 'order', private.order_json(o.id, false),
    'far_away', dist is not null and dist > s.location_radius_m);
end $$;

create or replace function public.check_scan_token(p_shop uuid, p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.shop_settings; tp text; td text;
begin
  select * into s from public.shop_settings where shop_id = p_shop;
  if not found then return jsonb_build_object('ok', false, 'enabled', false); end if;
  select poster, daily into tp, td from private.qr_tokens(s);
  return jsonb_build_object('ok', coalesce(p_token, '') <> '' and p_token in (tp, td), 'enabled', s.self_checkout_enabled);
end $$;

revoke all on function public.check_scan_token(uuid, text) from public, anon, authenticated;
grant execute on function public.check_scan_token(uuid, text) to anon, authenticated;
