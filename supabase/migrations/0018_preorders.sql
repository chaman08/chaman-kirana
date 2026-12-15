-- 0018_preorders.sql: perishable pre-orders. Run after 0017. Additive only; undo with 0018_preorders.down.sql.
--
--  * products.pre_order_only: bought only when ordered (milk, vegetables). Online it can be ordered without stock, for the next day.
--  * The cutoff (shop_settings.preorder_cutoff, India time): an order for a day must be placed before the cutoff of the day before.
--    After it, the next possible day is one later. Days on which the shop is closed are skipped.
--  * One pre-order item makes the whole order a pre-order: one order, one bill, on that day. The price shown when ordering is kept.
--  * orders.preorder_until is the cutoff that applied. Until then the customer may cancel; after it the shop buys the goods.
--  * owner_purchase_lists(): what to buy for each day, added up over all pre-orders.
--  * Existing functions below are the same as before with only the pre-order lines added.

alter table public.products add column pre_order_only boolean not null default false;
alter table public.shop_settings add column preorder_cutoff text not null default '20:00' check (preorder_cutoff ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table public.orders add column preorder_until timestamptz;
alter table public.order_items add column pre_order boolean not null default false;   -- as it was when ordered

create function private.order_item_pre_order() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.pre_order := coalesce((select p.pre_order_only from public.products p where p.id = new.product_id), false);
  return new;
end $$;
create trigger order_items_pre_order before insert on public.order_items for each row execute function private.order_item_pre_order();

-- ---------------------------------------------------------------- which day

-- Orders for this day close at this moment: the cutoff time of the day before.
create function private.preorder_cutoff_for(s public.shop_settings, p_day date) returns timestamptz language sql stable set search_path = '' as $$
  select ((p_day - 1) + s.preorder_cutoff::time) at time zone 'Asia/Kolkata'
$$;
-- The first open day a pre-order can still come on (null when the shop is never open).
create function private.preorder_day(s public.shop_settings) returns date language sql stable set search_path = '' as $$
  select min(x.d) from (select (private.ist_today() + g)::date as d from generate_series(1, 14) g) x
  where now() < private.preorder_cutoff_for(s, x.d)
    and jsonb_array_length(coalesce(s.opening_hours -> extract(dow from x.d)::int::text, '[]')) > 0
$$;
-- The same settings, looking far enough ahead to reach that day.
create function private.preorder_settings(s public.shop_settings) returns public.shop_settings language plpgsql stable set search_path = '' as $$
declare n integer := private.preorder_day(s) - private.ist_today();
begin
  s.slot_days_ahead := greatest(s.slot_days_ahead, n);
  s.delivery_days_ahead := greatest(s.delivery_days_ahead, n);
  return s;
end $$;

-- Times a cart with a pre-order item can choose from.
create function public.get_preorder_slots(p_shop uuid, p_delivery boolean default false) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('start', x.slot_start, 'end', x.slot_end, 'remaining', x.remaining) order by x.slot_start), '[]')
  from public.shop_settings s, private.preorder_settings(s) s2,
    lateral (select * from private.slots(s2) where not p_delivery
             union all select * from private.delivery_slots(s2) d where p_delivery and s.delivery_enabled and d.remaining > 0) x
  where s.shop_id = p_shop and (x.slot_start at time zone 'Asia/Kolkata')::date >= private.preorder_day(s)
$$;

-- ---------------------------------------------------------------- what to buy

-- Today, the next two days, and any later day that has pre-orders. Orders not accepted yet are also given apart ("waiting").
-- Rejected, cancelled and expired orders do not count; delivered ones do, so the list does not shrink during the day.
create function public.owner_purchase_lists() returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (select * from public.shop_settings where shop_id = private.my_shop()),
  lines as (
    select (o.slot_start at time zone 'Asia/Kolkata')::date as day, o.id as order_id, o.status, i.product_id, i.name_en, i.name_hi, i.unit, i.is_loose,
      coalesce(i.final_qty, i.requested_qty) as qty
    from public.orders o join public.order_items i on i.order_id = o.id
    where o.shop_id = private.my_shop() and o.kind = 'pickup' and i.pre_order and coalesce(i.final_qty, i.requested_qty) > 0
      and o.status in ('placed','accepted','packing','awaiting_confirmation','ready','out_for_delivery','collected')
      and o.slot_start >= (private.ist_today()::timestamp at time zone 'Asia/Kolkata')
  ),
  days as (select (private.ist_today() + g)::date as day from generate_series(0, 2) g union select day from lines)
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'cutoff_at', private.preorder_cutoff_for(s, d.day), 'closed', now() >= private.preorder_cutoff_for(s, d.day),
      'orders', (select count(distinct l.order_id) from lines l where l.day = d.day),
      'waiting', (select count(distinct l.order_id) from lines l where l.day = d.day and l.status = 'placed'),
      'items', coalesce((select jsonb_agg(to_jsonb(t) order by t.name_en, t.name_hi) from (
          select l.product_id, min(l.name_en) as name_en, min(l.name_hi) as name_hi, min(l.unit) as unit, bool_or(l.is_loose) as is_loose,
            sum(l.qty)::bigint as qty, coalesce(sum(l.qty) filter (where l.status = 'placed'), 0)::bigint as waiting_qty,
            count(distinct l.order_id) as orders, (select p.stock_qty from public.products p where p.id = l.product_id) as stock
          from lines l where l.day = d.day group by l.product_id) t), '[]'))
    order by d.day), '[]')
  from days d, s
$$;

-- ---------------------------------------------------------------- customers see which items are pre-order

create or replace function private.available_qty(p public.products, s public.shop_settings) returns bigint language sql stable as $$
  -- pre-order items are bought after they are ordered, so today's stock does not limit them
  select case when p.pre_order_only then 1000000000 else p.stock_qty - private.reserved_qty(p.id) - private.hold_back(p, s) end
$$;

drop view public.public_catalogue;
drop function private.catalogue_rows();
create function private.catalogue_rows() returns table (
    id uuid, shop_id uuid, name_en text, name_hi text, search_keys text[], barcodes text[], category_id uuid, unit text, is_loose boolean,
    selling_price bigint, mrp bigint, availability text, image_path text, offer_label text, has_offer boolean, shelf_no integer,
    member_price bigint, pre_order boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.shop_id, p.name_en, p.name_hi, p.search_keys,
    coalesce((select array_agg(b.barcode order by b.barcode) from public.product_barcodes b where b.product_id = p.id and not b.deleted), '{}') as barcodes,
    p.category_id, p.unit, p.is_loose, p.selling_price, p.mrp,
    private.availability_label(private.available_qty(p, s), private.few_left_level(p), true) as availability,
    p.image_path, p.offer_label, (p.offer_label <> '' or p.mrp > p.selling_price) as has_offer, p.shelf_no,
    private.member_price(p) as member_price, p.pre_order_only as pre_order
  from public.products p join public.shop_settings s on s.shop_id = p.shop_id
  where p.is_public and not p.deleted
$$;
create view public.public_catalogue as select * from private.catalogue_rows();
revoke all on public.public_catalogue from anon, authenticated;
grant select on public.public_catalogue to anon, authenticated;
revoke all on function private.catalogue_rows() from public, anon, authenticated;
grant execute on function private.catalogue_rows() to anon, authenticated;

-- ---------------------------------------------------------------- existing functions

create or replace function public.place_order(p_shop uuid, p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.shop_settings; sh public.shops; a public.customer_accounts; o public.orders;
  v_kind text := coalesce(p_request->>'kind', 'pickup');
  req uuid; slot_st timestamptz; slot_en timestamptz; rem integer; pay text;
  l jsonb; p public.products; want bigint; avail bigint; changes jsonb := '[]'; n integer := 0;
  item_id uuid; qty bigint; tok text; tok_poster text; tok_daily text; dist integer; today_total bigint; exp timestamptz; total bigint;
  daycode text := to_char(private.ist_today(), 'YYMMDD'); member boolean; reg_price bigint; mem_price bigint;
  v_how text := coalesce(p_request->>'fulfilment', 'pickup'); fee bigint := 0; addr text := '';
  v_pre boolean := false; s2 public.shop_settings; pre_until timestamptz;
begin
  s := private.settings(p_shop);
  select * into sh from public.shops where id = p_shop;
  a := private.my_account(p_shop);
  -- decided here from the membership dates, never by the phone
  member := private.account_is_member(a.id);

  -- validate the request shape
  begin req := (p_request->>'client_request_id')::uuid; exception when others then req := null; end;
  if req is null then raise exception 'bad_request: Missing request id' using errcode = 'P0001'; end if;
  if v_kind not in ('pickup','self_checkout') then raise exception 'bad_request: Unknown order type' using errcode = 'P0001'; end if;
  if v_how not in ('pickup','delivery') or (v_how = 'delivery' and v_kind <> 'pickup') then raise exception 'bad_request: Unknown order type' using errcode = 'P0001'; end if;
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
    -- one pre-order item makes the whole order a pre-order: it comes on a day whose cutoff has not passed
    s2 := s;
    v_pre := exists (select 1 from jsonb_array_elements(p_request->'lines') x join public.products q on q.id::text = x->>'product_id'
                     where q.shop_id = p_shop and q.pre_order_only and q.is_public and not q.deleted);
    if v_pre then
      s2 := private.preorder_settings(s);
      if slot_st is null or (slot_st at time zone 'Asia/Kolkata')::date < coalesce(private.preorder_day(s), 'infinity'::date) then
        raise exception 'preorder_day: This order has a pre-order item, so it can only come on a later day. Please pick another time.' using errcode = 'P0001'; end if;
      pre_until := private.preorder_cutoff_for(s, (slot_st at time zone 'Asia/Kolkata')::date);
    end if;
    if v_how = 'delivery' then
      if not s.delivery_enabled then raise exception 'no_delivery: Home delivery is not available right now' using errcode = 'P0001'; end if;
      if s.delivery_members_only and not member then raise exception 'delivery_members: Home delivery is only for members' using errcode = 'P0001'; end if;
      if a.addr_house = '' then raise exception 'no_address: Please enter your house number first' using errcode = 'P0001'; end if;
      addr := a.addr_house || case when a.addr_block <> '' then ', ' || a.addr_block else '' end;
      -- free for members (grace days too), decided here; and never a charge the customer was not shown
      fee := case when member then 0 else s.delivery_fee end;
      if (p_request->>'delivery_fee') is distinct from fee::text then
        raise exception 'fee_changed: The delivery charge is now different. Please check the total and order again.' using errcode = 'P0001'; end if;
      pay := 'at_shop';   -- cash or UPI at the door
      select x.slot_end into slot_en from private.delivery_slots(s2) x where x.slot_start = slot_st;
      if slot_en is null then raise exception 'bad_slot: That delivery time is no longer available. Please pick another.' using errcode = 'P0001'; end if;
      insert into public.delivery_slot_counts(shop_id, slot_start) values (p_shop, slot_st) on conflict do nothing;
      select s.delivery_max_orders - booked into rem from public.delivery_slot_counts where shop_id = p_shop and slot_start = slot_st for update;
      if rem <= 0 then raise exception 'slot_full: That delivery time just filled up. Please pick another.' using errcode = 'P0001'; end if;
      exp := slot_en + interval '24 hours';   -- a late delivery is the shop's doing, so it does not lapse quickly
    else
    select x.slot_end, x.remaining into slot_en, rem from private.slots(s2) x where x.slot_start = slot_st;
    if slot_en is null then raise exception 'bad_slot: That pickup time is no longer available. Please pick another.' using errcode = 'P0001'; end if;
    -- lock this slot's counter so two orders can't both take the last place
    insert into public.pickup_slots(shop_id, slot_start) values (p_shop, slot_st) on conflict do nothing;
    select s.max_orders_per_slot - booked into rem from public.pickup_slots where shop_id = p_shop and slot_start = slot_st for update;
    if rem <= 0 then raise exception 'slot_full: That pickup time just filled up. Please pick another.' using errcode = 'P0001'; end if;
    exp := slot_en + make_interval(mins => s.pickup_grace_minutes);
    end if;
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
    if member then p.selling_price := private.member_price(p); end if;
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
      slot_start, slot_end, payment_choice, pickup_code, exit_code, note, expires_at, fulfilment, delivery_fee, delivery_address, preorder_until)
    values (p_shop,
      case when v_how = 'delivery' then 'D' when v_kind = 'pickup' then 'P' else 'S' end || '-' || daycode || '-' || lpad(private.next_counter(p_shop, 'order_' || case when v_how = 'delivery' then v_how else v_kind end || '_' || daycode)::text, 3, '0'),
      v_kind, case when v_kind = 'pickup' then 'placed' else 'awaiting_payment' end, a.id, a.name, a.phone, req,
      slot_st, slot_en, pay,
      case when v_kind = 'pickup' and v_how = 'pickup' then private.random_digits(4) end,
      case when v_kind = 'self_checkout' then private.random_code(6) end,
      btrim(coalesce(p_request->>'note', '')), exp, v_how, fee, addr, pre_until)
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
    reg_price := p.selling_price; mem_price := private.member_price(p);
    if member then p.selling_price := mem_price; end if;
    qty := (l->>'qty')::bigint;
    insert into public.order_items(shop_id, order_id, product_id, name_en, name_hi, unit, is_loose, unit_price, regular_price, member_price, mrp, requested_qty, note, if_unavailable, sort_order)
    values (p_shop, o.id, p.id, p.name_en, p.name_hi, p.unit, p.is_loose, p.selling_price, reg_price, mem_price, p.mrp, qty, btrim(coalesce(l->>'note', '')),
      case when l->>'if_unavailable' = 'call' then 'call' else 'skip' end, n)
    returning id into item_id;
    insert into public.stock_reservations(shop_id, product_id, order_id, order_item_id, qty, expires_at)
    values (p_shop, p.id, o.id, item_id, qty, exp);
  end loop;

  o := private.recalc_order(o.id);
  update public.orders set placed_total = grand_total, confirmed_total = grand_total,
    price_tier = case when member then 'member' else 'regular' end where id = o.id returning * into o;
  if v_how = 'delivery' then
    update public.delivery_slot_counts set booked = booked + 1 where shop_id = p_shop and slot_start = slot_st;
  elsif v_kind = 'pickup' then
    update public.pickup_slots set booked = booked + 1 where shop_id = p_shop and slot_start = slot_st;
  end if;
  insert into public.order_checks(order_id, shop_id, token_kind, distance_m, device_hint)
  values (o.id, p_shop, case when v_kind = 'pickup' then null when tok = tok_daily then 'daily' else 'poster' end, dist,
          left(coalesce(p_request->>'device', ''), 120));
  perform private.log_event(o, 'customer', 'status', null, o.status, '');
  return jsonb_build_object('result', 'ok', 'repeat', false, 'order', private.order_json(o.id, false),
    'far_away', dist is not null and dist > s.location_radius_m);
end $$;

create or replace function public.cancel_my_order(p_order uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.my_order_for_update(p_order);
begin
  -- after the cutoff the shop buys what was ordered (an order still waiting for its first payment was never sent to the shop)
  if o.preorder_until is not null and now() >= o.preorder_until and o.status in ('placed','accepted','awaiting_confirmation') then
    raise exception 'preorder_locked: The shop is already buying the items for this order, so it can''t be cancelled in the app. Please call the shop.' using errcode = 'P0001'; end if;
  if o.status <> 'awaiting_prepayment' then return private.cancel_my_order_0002(p_order, p_reason); end if;
  update public.orders set status = 'cancelled', cancel_reason = left(coalesce(p_reason, ''), 200), updated_at = now() where id = o.id;
  perform private.release(o.id);
  -- the shop never saw it, so no message to the shop
  perform private.log_event(o, 'system', 'status', o.status, 'cancelled', 'Cancelled before paying');
  return private.order_json(o.id, false);
end $$;

create or replace function public.get_shop_public(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'shop', jsonb_build_object('id', sh.id, 'name', sh.name, 'address', sh.address, 'phone', sh.phone, 'gst_enabled', sh.gst_enabled,
       'round_off_enabled', sh.round_off_enabled),
    'settings', jsonb_build_object('accepting_orders', s.accepting_orders, 'opening_hours', s.opening_hours, 'min_order', s.min_order,
       'pay_now_enabled', s.pay_now_enabled, 'self_checkout_enabled', s.self_checkout_enabled, 'location_check_enabled', s.location_check_enabled,
       'self_checkout_cart_minutes', s.self_checkout_cart_minutes, 'upi_id', coalesce(nullif(s.online_upi_id, ''), sh.upi_id),
       'upi_name', coalesce(nullif(s.online_upi_name, ''), sh.upi_payee_name), 'legal_name', s.legal_name, 'email', s.email,
       'grievance_name', s.grievance_name, 'grievance_contact', s.grievance_contact, 'refund_policy_en', s.refund_policy_en,
       'refund_policy_hi', s.refund_policy_hi, 'landmark', s.landmark, 'is_demo', s.is_demo, 'payment_gateway', s.payment_gateway,
       'delivery_enabled', s.delivery_enabled, 'delivery_members_only', s.delivery_members_only, 'delivery_fee', s.delivery_fee,
       'preorder_cutoff', s.preorder_cutoff),
    'open_now', private.is_open(s),
    'announcements', coalesce((select jsonb_agg(to_jsonb(a) - 'shop_id' order by a.sort_order, a.created_at desc) from public.announcements a
       where a.shop_id = sh.id and a.active and (a.starts_on is null or a.starts_on <= private.ist_today())
         and (a.ends_on is null or a.ends_on >= private.ist_today())), '[]'),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'shop_id' order by c.sort_order, c.name_en) from public.public_categories c where c.shop_id = sh.id), '[]'),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'monthly_fee', m.monthly_fee) order by m.monthly_fee, m.name)
       from public.membership_plans m where m.shop_id = sh.id and m.active and not m.deleted), '[]'),
    'server_time', now())
  from public.shops sh join public.shop_settings s on s.shop_id = sh.id
  where sh.id = p_shop and not sh.deleted
$$;

create or replace function public.owner_save_settings(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); s public.shop_settings; patch jsonb;
begin
  insert into public.shop_settings(shop_id) values (sid) on conflict do nothing;
  select * into s from public.shop_settings where shop_id = sid for update;
  select coalesce(jsonb_object_agg(k, v), '{}') into patch from jsonb_each(p) as x(k, v)
  where k in ('accepting_orders','opening_hours','slot_minutes','prep_minutes','max_orders_per_slot','slot_days_ahead','pickup_grace_minutes',
    'min_order','pay_now_enabled','default_hold_back_packed','default_hold_back_loose','online_upi_id','online_upi_name','payment_gateway',
    'self_checkout_enabled','self_checkout_daily_cap','self_checkout_cart_minutes','location_check_enabled','shop_lat','shop_lng',
    'location_radius_m','legal_name','email','grievance_name','grievance_contact','refund_policy_en','refund_policy_hi','landmark',
    'delivery_enabled','delivery_members_only','delivery_fee','delivery_slots','delivery_max_orders','delivery_cutoff_minutes','delivery_days_ahead','preorder_cutoff');
  s := jsonb_populate_record(s, patch);
  s.updated_at := now();
  update public.shop_settings set
    accepting_orders = s.accepting_orders, opening_hours = s.opening_hours, slot_minutes = s.slot_minutes, prep_minutes = s.prep_minutes,
    max_orders_per_slot = s.max_orders_per_slot, slot_days_ahead = s.slot_days_ahead, pickup_grace_minutes = s.pickup_grace_minutes,
    min_order = s.min_order, pay_now_enabled = s.pay_now_enabled, default_hold_back_packed = s.default_hold_back_packed,
    default_hold_back_loose = s.default_hold_back_loose, online_upi_id = s.online_upi_id, online_upi_name = s.online_upi_name,
    payment_gateway = s.payment_gateway, self_checkout_enabled = s.self_checkout_enabled, self_checkout_daily_cap = s.self_checkout_daily_cap,
    self_checkout_cart_minutes = s.self_checkout_cart_minutes, location_check_enabled = s.location_check_enabled, shop_lat = s.shop_lat,
    shop_lng = s.shop_lng, location_radius_m = s.location_radius_m, legal_name = s.legal_name, email = s.email, grievance_name = s.grievance_name,
    grievance_contact = s.grievance_contact, refund_policy_en = s.refund_policy_en, refund_policy_hi = s.refund_policy_hi, landmark = s.landmark,
    delivery_enabled = s.delivery_enabled, delivery_members_only = s.delivery_members_only, delivery_fee = s.delivery_fee, delivery_slots = s.delivery_slots, delivery_max_orders = s.delivery_max_orders, delivery_cutoff_minutes = s.delivery_cutoff_minutes, delivery_days_ahead = s.delivery_days_ahead,
    preorder_cutoff = s.preorder_cutoff,
    updated_at = s.updated_at
  where shop_id = sid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'shop_settings', sid::text, 'online_settings_changed', patch, (select user_id from private.me()));
  return public.owner_get_settings();
end $$;

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 18 $$;

-- ---------------------------------------------------------------- permissions

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname in ('get_preorder_slots','owner_purchase_lists'))
              or (n.nspname = 'private' and p.proname in ('order_item_pre_order','preorder_cutoff_for','preorder_day','preorder_settings')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'get_preorder_slots' then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
