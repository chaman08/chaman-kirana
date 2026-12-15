-- Undo 0015_members. Removes join requests, links between app accounts and customers, and the fee details added in 0015.
drop function if exists public.my_membership(uuid), public.request_membership(uuid, text, uuid), public.cancel_membership_request(uuid),
  public.cancel_my_membership(uuid), public.owner_join_requests(), public.owner_decide_join(uuid, text, uuid, text),
  public.owner_member_links(uuid), public.owner_unlink_account(uuid);
drop trigger if exists cloud_bill_customer on public.bills;
drop function if exists private.cloud_bill_customer();
drop trigger if exists keep_cancelled on public.memberships;
drop function if exists private.keep_cancelled();

create or replace function public.check_cart(p_shop uuid, p_lines jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.shop_settings := private.settings(p_shop); out jsonb := '[]'; l jsonb; p public.products; want bigint; avail bigint; st text;
begin
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 100 then raise exception 'bad_request: Too many items' using errcode = 'P0001'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    select * into p from public.products where id = (l->>'product_id')::uuid and shop_id = p_shop;
    if not found or p.deleted or not p.is_public then
      out := out || jsonb_build_object('product_id', l->>'product_id', 'state', 'hidden');
      continue;
    end if;
    -- the same product may be on several lines (loose items): check the total
    select coalesce(sum((x->>'qty')::bigint), 0) into want from jsonb_array_elements(p_lines) x where x->>'product_id' = p.id::text;
    avail := private.available_qty(p, s);
    st := case when avail <= 0 then 'out' when want > avail then 'short' else 'ok' end;
    out := out || jsonb_build_object('product_id', p.id, 'state', st, 'price', p.selling_price, 'mrp', p.mrp,
      'price_changed', (l ? 'price') and (l->>'price')::bigint <> p.selling_price,
      'availability', private.availability_label(avail, private.few_left_level(p), true),
      'name_en', p.name_en, 'name_hi', p.name_hi, 'unit', p.unit, 'is_loose', p.is_loose);
  end loop;
  return out;
end $$;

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

create or replace function public.owner_edit_order(p_order uuid, p_edits jsonb, p_message text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order); e jsonb; it public.order_items; p public.products;
  q bigint; new_id uuid; before_total bigint := o.grand_total; o2 public.orders;
begin
  if o.kind <> 'pickup' or o.status not in ('placed','accepted','packing','awaiting_confirmation') then
    raise exception 'bad_state: This order can''t be changed now' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_edits) <> 'array' or jsonb_array_length(p_edits) = 0 then raise exception 'bad_request: No changes' using errcode = 'P0001'; end if;
  for e in select * from jsonb_array_elements(p_edits) loop
    begin q := (e->>'qty')::bigint; exception when others then q := null; end;
    if q is null or q < 0 or q > 50000 then raise exception 'bad_qty: Please check the quantity' using errcode = 'P0001'; end if;
    if e ? 'item_id' then
      select * into it from public.order_items where id = (e->>'item_id')::uuid and order_id = o.id;
      if not found then raise exception 'not_found: Item not found' using errcode = 'P0001'; end if;
      if not it.is_loose and q % 1000 <> 0 then raise exception 'bad_qty: Packed items are whole numbers' using errcode = 'P0001'; end if;
      update public.order_items set final_qty = q, updated_at = now() where id = it.id;
      update public.stock_reservations set qty = q, updated_at = now() where order_item_id = it.id and status = 'active';
    elsif e ? 'substitute_for' then
      select * into it from public.order_items where id = (e->>'substitute_for')::uuid and order_id = o.id;
      if not found then raise exception 'not_found: Item not found' using errcode = 'P0001'; end if;
      select * into p from public.products where id = (e->>'product_id')::uuid and shop_id = o.shop_id and not deleted;
      if not found then raise exception 'not_found: Product not found' using errcode = 'P0001'; end if;
      if q = 0 or (not p.is_loose and q % 1000 <> 0) then raise exception 'bad_qty: Please check the quantity' using errcode = 'P0001'; end if;
      update public.order_items set final_qty = 0, updated_at = now() where id = it.id;
      update public.stock_reservations set qty = 0, status = 'released', updated_at = now() where order_item_id = it.id and status = 'active';
      -- a substitute is charged at today's price for the new item
      insert into public.order_items(shop_id, order_id, product_id, name_en, name_hi, unit, is_loose, unit_price, mrp, requested_qty, note,
        if_unavailable, substitute_for, sort_order)
      values (o.shop_id, o.id, p.id, p.name_en, p.name_hi, p.unit, p.is_loose, p.selling_price, p.mrp, q, '', 'skip', it.id, it.sort_order)
      returning id into new_id;
      insert into public.stock_reservations(shop_id, product_id, order_id, order_item_id, qty, expires_at)
      values (o.shop_id, p.id, o.id, new_id, q, o.expires_at);
    else
      raise exception 'bad_request: Unknown change' using errcode = 'P0001';
    end if;
  end loop;

  o2 := private.recalc_order(o.id);
  if o2.grand_total = 0 then raise exception 'empty: Nothing left in the order. Reject it instead.' using errcode = 'P0001'; end if;
  if o2.grand_total * 10 > o2.confirmed_total * 11 then
    update public.orders set resume_status = case when o.status = 'awaiting_confirmation' then o.resume_status else o.status end,
      status = 'awaiting_confirmation', updated_at = now() where id = o.id;
    perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'reprice', o.status, 'awaiting_confirmation',
      coalesce(nullif(btrim(p_message), ''), 'The total changed. Please confirm.'),
      jsonb_build_object('old_total', before_total, 'new_total', o2.grand_total, 'edits', p_edits));
  else
    perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'edit', o.status, o.status,
      coalesce(nullif(btrim(p_message), ''), 'Your order was updated'),
      jsonb_build_object('old_total', before_total, 'new_total', o2.grand_total, 'edits', p_edits));
  end if;
  return private.order_json(o.id, true);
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
       'refund_policy_hi', s.refund_policy_hi, 'landmark', s.landmark, 'is_demo', s.is_demo, 'payment_gateway', s.payment_gateway),
    'open_now', private.is_open(s),
    'announcements', coalesce((select jsonb_agg(to_jsonb(a) - 'shop_id' order by a.sort_order, a.created_at desc) from public.announcements a
       where a.shop_id = sh.id and a.active and (a.starts_on is null or a.starts_on <= private.ist_today())
         and (a.ends_on is null or a.ends_on >= private.ist_today())), '[]'),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'shop_id' order by c.sort_order, c.name_en) from public.public_categories c where c.shop_id = sh.id), '[]'),
    'server_time', now())
  from public.shops sh join public.shop_settings s on s.shop_id = sh.id
  where sh.id = p_shop and not sh.deleted
$$;

create or replace function public.export_my_data(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false); out jsonb;
begin
  perform private.hit('export:' || a.id, 5, 86400);
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'export');
  out := jsonb_build_object(
    'exported_at', now(),
    'shop', (select jsonb_build_object('name', s.name, 'address', s.address, 'phone', s.phone) from public.shops s where s.id = p_shop),
    'account', jsonb_build_object('name', a.name, 'phone', a.phone, 'phone_verified', a.phone_verified_at is not null,
                                  'language', a.lang, 'created_at', a.created_at, 'updated_at', a.updated_at),
    'consents', (select coalesce(jsonb_agg(jsonb_build_object('notice_version', c.notice_version, 'language', c.lang,
                   'accepted_at', c.accepted_at, 'withdrawn_at', c.withdrawn_at) order by c.accepted_at), '[]')
                 from public.consents c where c.account_id = a.id),
    'orders', (select coalesce(jsonb_agg(private.order_json(o.id, false) order by o.created_at), '[]')
               from public.orders o where o.account_id = a.id),
    'in_store_checks', (select coalesce(jsonb_agg(jsonb_build_object('order_no', o.order_no, 'distance_from_shop_m', k.distance_m,
                          'device', k.device_hint) order by o.created_at), '[]')
                        from public.orders o join public.order_checks k on k.order_id = o.id
                        where o.account_id = a.id and (k.distance_m is not null or k.device_hint <> '')),
    'complaints', (select coalesce(jsonb_agg(private.complaint_json(c, false) order by c.created_at), '[]')
                   from public.complaints c where c.account_id = a.id),
    'back_in_stock_requests', (select coalesce(jsonb_agg(jsonb_build_object('item', p.name_en, 'asked_at', s.created_at,
                                 'told_at', s.notified_at) order by s.created_at), '[]')
                               from public.stock_alerts s join public.products p on p.id = s.product_id where s.account_id = a.id),
    'phones_with_notifications', (select count(*) from public.push_subscriptions where account_id = a.id)
  );
  return out;
end $$;

create or replace function public.delete_my_data(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false);
begin
  perform private.hit('delete:' || a.id, 5, 86400);
  if exists (select 1 from public.orders where account_id = a.id
             and status not in ('collected','verified','rejected','cancelled','expired')) then
    raise exception 'open_orders: Please collect or cancel your open orders first' using errcode = 'P0001';
  end if;
  update public.orders set contact_name = 'Deleted customer', contact_phone = '', note = '', updated_at = now()
    where account_id = a.id;
  update public.order_items set note = '' where order_id in (select id from public.orders where account_id = a.id);
  update public.order_checks set distance_m = null, device_hint = '' where order_id in (select id from public.orders where account_id = a.id);
  update public.complaints set text = '(deleted at the customer''s request)', updated_at = now() where account_id = a.id;
  delete from public.stock_alerts where account_id = a.id;
  delete from public.push_subscriptions where account_id = a.id;
  update public.consents set withdrawn_at = coalesce(withdrawn_at, now()) where account_id = a.id;
  update public.customer_accounts set name = '', phone = '', deleted_at = now(), updated_at = now() where id = a.id;
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'delete');
  return jsonb_build_object('ok', true);
end $$;

create or replace function private.cloud_bill_prices() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.products;
begin
  if new.regular_price is null and new.product_id is not null
     and exists (select 1 from public.bills b where b.id = new.bill_id and b.device_id = 'cloud') then
    select * into p from public.products where id = new.product_id;
    if found then
      new.regular_price := new.unit_price;
      new.member_price := least(new.unit_price, private.member_price(p));
      new.is_perishable := p.is_perishable;
    end if;
  end if;
  return new;
end $$;

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 14 $$;

drop function if exists private.membership_json(uuid), private.member_saved(uuid, date), private.caller_is_member(uuid), private.account_is_member(uuid),
  private.member_until(public.memberships), private.grace_days(uuid), private.best_membership(uuid);
drop table if exists public.join_requests;

alter table public.order_items drop column if exists regular_price, drop column if exists member_price;
alter table public.orders drop column if exists price_tier;
drop index if exists public.customer_accounts_customer;
alter table public.customer_accounts drop column if exists customer_id, drop column if exists linked_at;
alter table public.cash_closings drop column if exists cash_fees;
alter table public.shop_rules drop column if exists fee_gst_bp;
drop index if exists public.membership_payments_void_once;
-- an undone payment would otherwise come back as a second fee
delete from public.membership_payments where kind = 'void' or id in (select voids_id from public.membership_payments where voids_id is not null);
alter table public.membership_payments drop column if exists kind, drop column if exists voids_id, drop column if exists prev_paid_until,
  drop column if exists prev_cancelled_at, drop column if exists gst_bp;
alter table public.memberships drop column if exists cycle_day, drop column if exists last_reminded_on;
alter table public.customers drop column if exists member_code;
