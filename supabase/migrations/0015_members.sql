-- 0015_members.sql: membership management. Run after 0014. Additive only; undo with 0015_members.down.sql.
--
--  * Customers ask to join (or to connect this phone to a membership they already have) in the customer app: join_requests.
--    The owner approves each one. That links the app account to the shop's own customer record
--    (customer_accounts.customer_id). Phone numbers in the app are typed, not verified, so nothing is linked by itself.
--  * A linked, active member gets member prices online. The database decides this from the dates, never the phone.
--  * Orders remember which prices they used, and both prices of every item, like bills.
--  * Fee payments: months run from date to date (cycle_day), a wrong entry is undone by a second row ('void').
--  * check_cart, place_order, owner_edit_order, get_shop_public, export_my_data and delete_my_data are the same functions
--    as before with only the lines about members added.

-- ---------------------------------------------------------------- new columns

alter table public.customers add column member_code text;          -- shown as a QR code in the customer's app
alter table public.memberships
  add column cycle_day integer check (cycle_day between 1 and 31),  -- the day of the month the fee is due
  add column last_reminded_on date;
alter table public.membership_payments
  add column kind text not null default 'fee' check (kind in ('fee','void')),
  add column voids_id uuid,
  add column prev_paid_until date,
  add column prev_cancelled_at timestamptz,
  add column gst_bp integer not null default 0 check (gst_bp between 0 and 10000);  -- tax contained in the amount; 0 = none
create unique index membership_payments_void_once on public.membership_payments(voids_id) where voids_id is not null;
alter table public.shop_rules add column fee_gst_bp integer not null default 0 check (fee_gst_bp between 0 and 10000);
alter table public.cash_closings add column cash_fees bigint not null default 0;

alter table public.customer_accounts add column customer_id uuid, add column linked_at timestamptz;
create index customer_accounts_customer on public.customer_accounts(customer_id) where customer_id is not null;

alter table public.orders add column price_tier text not null default 'regular' check (price_tier in ('regular','member'));
alter table public.order_items add column regular_price bigint, add column member_price bigint;

-- ---------------------------------------------------------------- requests from the customer app

create table public.join_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  account_id uuid not null references public.customer_accounts(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  kind text not null check (kind in ('join','link')),             -- join: new member; link: "I am already a member"
  plan_id uuid,
  name text not null, phone text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reason text not null default '', customer_id uuid, decided_at timestamptz
);
create unique index join_requests_one_open on public.join_requests(account_id) where status = 'pending';
create index join_requests_shop on public.join_requests(shop_id, status, created_at);
alter table public.join_requests enable row level security;       -- no policies: only the functions below can reach it
revoke all on public.join_requests from anon, authenticated;

-- ---------------------------------------------------------------- who is a member (same as src/lib/membership.ts)

create function private.best_membership(p_customer uuid) returns public.memberships
language sql stable security definer set search_path = '' as $$
  select m.* from public.memberships m where m.customer_id = p_customer and not m.deleted
    and exists (select 1 from public.customers c where c.id = p_customer and not c.deleted)
  order by m.paid_until desc, m.id limit 1
$$;

create function private.grace_days(p_shop uuid) returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select r.grace_days from public.shop_rules r where r.id = p_shop and not r.deleted), 3)
$$;

-- The last day with member prices. Cancelled: no grace days.
create function private.member_until(m public.memberships) returns date language sql stable security definer set search_path = '' as $$
  select m.paid_until + case when m.cancelled_at is null then private.grace_days(m.shop_id) else 0 end
$$;

create function private.account_is_member(p_account uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare m public.memberships; cust uuid;
begin
  select customer_id into cust from public.customer_accounts where id = p_account and deleted_at is null;
  if cust is null then return false; end if;
  m := private.best_membership(cust);
  return m.id is not null and m.start_date <= private.ist_today() and private.ist_today() <= private.member_until(m);
end $$;

create function private.caller_is_member(p_shop uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.account_is_member(a.id) from public.customer_accounts a
    where a.shop_id = p_shop and a.auth_user_id = auth.uid() and a.deleted_at is null), false)
$$;

-- What a member saved since a day: per bill, regular total minus what they paid, rounded like the bill (same as billSavings()).
create function private.member_saved(p_customer uuid, p_from date) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(0, case when x.round_off <> 0 or x.grand_total % 100 = 0 then private.round_rupee(x.reg) else x.reg end - x.grand_total)), 0)::bigint
  from (select b.grand_total, b.round_off,
          (select coalesce(sum(greatest(i.line_total, coalesce(private.line_amount(i.regular_price, i.qty), 0))), 0)::bigint
           from public.bill_items i where i.bill_id = b.id and not i.deleted) as reg
        from public.bills b where b.customer_id = p_customer and b.price_tier = 'member' and not b.deleted
          and b.status in ('paid','verified') and b.business_date >= p_from) x
$$;

-- Everything the customer may see about their own membership.
create function private.membership_json(p_account uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.customer_accounts; m public.memberships; r public.join_requests; today date := private.ist_today(); st text := 'none';
begin
  select * into a from public.customer_accounts where id = p_account;
  if a.customer_id is not null then m := private.best_membership(a.customer_id); end if;
  if m.id is not null and m.start_date <= today then
    st := case when today <= m.paid_until then 'active' when today <= private.member_until(m) then 'grace' else 'expired' end;
  end if;
  select * into r from public.join_requests where account_id = a.id and status in ('pending','rejected') order by created_at desc limit 1;
  return jsonb_build_object('status', st, 'linked', a.customer_id is not null)
    || case when st = 'none' then '{}'::jsonb else jsonb_build_object(
      'start_date', m.start_date, 'paid_until', m.paid_until, 'member_until', private.member_until(m), 'cancelled', m.cancelled_at is not null,
      'plan_name', (select p.name from public.membership_plans p where p.id = m.plan_id),
      'monthly_fee', (select p.monthly_fee from public.membership_plans p where p.id = m.plan_id),
      'member_code', (select c.member_code from public.customers c where c.id = a.customer_id),
      'saved_month', private.member_saved(a.customer_id, date_trunc('month', today)::date),
      'saved_total', private.member_saved(a.customer_id, '2000-01-01')) end
    || jsonb_build_object('request', case when r.id is null or (r.status = 'rejected' and r.created_at < now() - interval '14 days') then null else
      jsonb_build_object('kind', r.kind, 'status', r.status, 'reason', r.reason, 'created_at', r.created_at,
        'fee', (select p.monthly_fee from public.membership_plans p where p.id = r.plan_id)) end);
end $$;

-- ---------------------------------------------------------------- customer app

create function public.my_membership(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select private.membership_json(a.id) from public.customer_accounts a
  where a.shop_id = p_shop and a.auth_user_id = auth.uid() and a.deleted_at is null
$$;

create function public.request_membership(p_shop uuid, p_kind text, p_plan uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop);
begin
  if coalesce(p_kind, '') not in ('join','link') then raise exception 'bad_request: Unknown request' using errcode = 'P0001'; end if;
  if p_kind = 'join' and not exists (select 1 from public.membership_plans where id = p_plan and shop_id = p_shop and active and not deleted) then
    raise exception 'bad_plan: This plan is no longer offered' using errcode = 'P0001'; end if;
  if exists (select 1 from public.join_requests where account_id = a.id and status = 'pending') then return private.membership_json(a.id); end if;
  perform private.hit('join:' || a.id, 5, 86400);
  perform private.hit('join:phone:' || p_shop || ':' || a.phone, 10, 86400);
  insert into public.join_requests(shop_id, account_id, kind, plan_id, name, phone)
  values (p_shop, a.id, p_kind, case when p_kind = 'join' then p_plan end, a.name, a.phone) on conflict do nothing;
  return private.membership_json(a.id);
end $$;

create function public.cancel_membership_request(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false);
begin
  update public.join_requests set status = 'cancelled', updated_at = now() where account_id = a.id and status = 'pending';
  return private.membership_json(a.id);
end $$;

-- Cancel any time. No refund: member prices continue until the paid-until day. Reaches the owner's phone with the next sync.
create function public.cancel_my_membership(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false); m public.memberships;
begin
  if a.customer_id is not null then m := private.best_membership(a.customer_id); end if;
  if m.id is null or private.ist_today() > private.member_until(m) then
    raise exception 'not_member: There is no running membership' using errcode = 'P0001'; end if;
  if m.cancelled_at is null then
    update public.memberships set cancelled_at = now(), updated_at = greatest(now(), updated_at + interval '1 millisecond') where id = m.id;
    insert into public.audit_log(id, shop_id, entity, entity_id, action)
    values (gen_random_uuid(), p_shop, 'membership', m.id::text, 'member_cancelled_by_customer');
  end if;
  return private.membership_json(a.id);
end $$;

-- The owner's phone may still hold the membership from before the customer cancelled, and save it again (a reminder, say).
-- Only a new paid-until day (a fee, or a date the owner set) starts a cancelled membership again.
create function private.keep_cancelled() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.cancelled_at is not null and new.cancelled_at is null and new.paid_until = old.paid_until and not new.deleted then
    new.cancelled_at := old.cancelled_at;
    new.updated_at := new.updated_at + interval '1 millisecond';   -- so the phone takes the corrected row
  end if;
  return new;
end $$;
create trigger keep_cancelled before update on public.memberships for each row execute function private.keep_cancelled();

-- ---------------------------------------------------------------- owner app

create function public.owner_join_requests() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'kind', j.kind, 'plan_id', j.plan_id, 'name', j.name, 'phone', j.phone,
      'created_at', j.created_at, 'google', a.google_at is not null) order by j.created_at), '[]')
    from public.join_requests j join public.customer_accounts a on a.id = j.account_id
    where j.shop_id = sid and j.status = 'pending' and a.deleted_at is null);
end $$;

create function public.owner_decide_join(p_request uuid, p_action text, p_customer uuid default null, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); j public.join_requests;
begin
  select * into j from public.join_requests where id = p_request and shop_id = sid for update;
  if not found then raise exception 'not_found: Request not found' using errcode = 'P0001'; end if;
  if p_action = 'approve' then
    if j.status = 'approved' and j.customer_id = p_customer then return jsonb_build_object('ok', true); end if;  -- pressed twice
    if j.status <> 'pending' then raise exception 'bad_state: The customer took this request back' using errcode = 'P0001'; end if;
    if p_customer is null then raise exception 'bad_request: Choose a customer' using errcode = 'P0001'; end if;
    -- the customer row may still be on its way from the owner's phone, but it must not belong to another shop
    if exists (select 1 from public.customers where id = p_customer and shop_id <> sid) then
      raise exception 'not_found: Customer not found' using errcode = 'P0001'; end if;
    update public.customer_accounts set customer_id = p_customer, linked_at = now(), updated_at = now() where id = j.account_id and deleted_at is null;
    update public.join_requests set status = 'approved', customer_id = p_customer, decided_at = now(), updated_at = now() where id = j.id;
  elsif p_action = 'reject' then
    if j.status <> 'pending' then return jsonb_build_object('ok', true); end if;
    update public.join_requests set status = 'rejected', reason = left(btrim(coalesce(p_reason, '')), 200), decided_at = now(), updated_at = now() where id = j.id;
  else
    raise exception 'bad_request: Unknown action' using errcode = 'P0001';
  end if;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, user_id)
  values (gen_random_uuid(), sid, 'join_request', j.id::text, p_action, (select user_id from private.me()));
  return jsonb_build_object('ok', true);
end $$;

-- App accounts connected to one customer (they get that customer's member prices), and disconnecting one.
create function public.owner_member_links(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'linked_at', a.linked_at) order by a.linked_at), '[]')
    from public.customer_accounts a where a.shop_id = sid and a.customer_id = p_customer and a.deleted_at is null);
end $$;

create function public.owner_unlink_account(p_account uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  update public.customer_accounts set customer_id = null, linked_at = null, updated_at = now() where id = p_account and shop_id = sid;
  if not found then raise exception 'not_found: Account not found' using errcode = 'P0001'; end if;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, user_id)
  values (gen_random_uuid(), sid, 'customer_account', p_account::text, 'unlinked', (select user_id from private.me()));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- bills made from online orders

create function private.cloud_bill_customer() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.order_id is not null and new.device_id = 'cloud' then
    select o.price_tier, coalesce(new.customer_id, a.customer_id) into new.price_tier, new.customer_id
    from public.orders o join public.customer_accounts a on a.id = o.account_id where o.id = new.order_id;
  end if;
  return new;
end $$;
create trigger cloud_bill_customer before insert on public.bills for each row execute function private.cloud_bill_customer();

create or replace function private.cloud_bill_prices() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.products; b public.bills; i public.order_items;
begin
  if new.regular_price is null and new.product_id is not null then
    select * into b from public.bills where id = new.bill_id and device_id = 'cloud';
    if not found then return new; end if;
    select * into p from public.products where id = new.product_id;
    if not found then return new; end if;
    new.is_perishable := p.is_perishable;
    -- the prices the customer was shown when ordering
    select * into i from public.order_items where order_id = b.order_id and product_id = new.product_id
      and unit_price = new.unit_price and regular_price is not null limit 1;
    new.regular_price := coalesce(i.regular_price, new.unit_price);
    new.member_price := least(new.regular_price, coalesce(i.member_price, private.member_price(p)));
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- existing functions, now with member prices

create or replace function public.check_cart(p_shop uuid, p_lines jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.shop_settings := private.settings(p_shop); out jsonb := '[]'; l jsonb; p public.products; want bigint; avail bigint; st text;
  member boolean := private.caller_is_member(p_shop);
begin
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 100 then raise exception 'bad_request: Too many items' using errcode = 'P0001'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    select * into p from public.products where id = (l->>'product_id')::uuid and shop_id = p_shop;
    if not found or p.deleted or not p.is_public then
      out := out || jsonb_build_object('product_id', l->>'product_id', 'state', 'hidden');
      continue;
    end if;
    if member then p.selling_price := private.member_price(p); end if;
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
  daycode text := to_char(private.ist_today(), 'YYMMDD'); member boolean; reg_price bigint; mem_price bigint;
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
  reg_price bigint; mem_price bigint;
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
      reg_price := p.selling_price; mem_price := private.member_price(p);
      if o.price_tier = 'member' then p.selling_price := mem_price; end if;
      update public.order_items set final_qty = 0, updated_at = now() where id = it.id;
      update public.stock_reservations set qty = 0, status = 'released', updated_at = now() where order_item_id = it.id and status = 'active';
      -- a substitute is charged at today's price for the new item
      insert into public.order_items(shop_id, order_id, product_id, name_en, name_hi, unit, is_loose, unit_price, regular_price, member_price, mrp, requested_qty, note,
        if_unavailable, substitute_for, sort_order)
      values (o.shop_id, o.id, p.id, p.name_en, p.name_hi, p.unit, p.is_loose, p.selling_price, reg_price, mem_price, p.mrp, q, '', 'skip', it.id, it.sort_order)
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
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'monthly_fee', m.monthly_fee) order by m.monthly_fee, m.name)
       from public.membership_plans m where m.shop_id = sh.id and m.active and not m.deleted), '[]'),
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
    'membership', private.membership_json(a.id),
    'membership_requests', (select coalesce(jsonb_agg(jsonb_build_object('kind', j.kind, 'status', j.status, 'name', j.name, 'phone', j.phone,
                              'asked_at', j.created_at, 'answered_at', j.decided_at) order by j.created_at), '[]')
                            from public.join_requests j where j.account_id = a.id),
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
  delete from public.join_requests where account_id = a.id;
  delete from public.stock_alerts where account_id = a.id;
  delete from public.push_subscriptions where account_id = a.id;
  update public.consents set withdrawn_at = coalesce(withdrawn_at, now()) where account_id = a.id;
  update public.customer_accounts set name = '', phone = '', customer_id = null, linked_at = null, deleted_at = now(), updated_at = now() where id = a.id;
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'delete');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 15 $$;

-- ---------------------------------------------------------------- permissions

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname in ('my_membership','request_membership','cancel_membership_request','cancel_my_membership',
                    'owner_join_requests','owner_decide_join','owner_member_links','owner_unlink_account'))
              or (n.nspname = 'private' and p.proname in ('best_membership','grace_days','member_until','account_is_member','caller_is_member',
                    'member_saved','membership_json','cloud_bill_customer','keep_cancelled')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
