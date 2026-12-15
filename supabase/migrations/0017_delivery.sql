-- 0017_delivery.sql: home delivery. Run after 0016. Additive only; undo with 0017_delivery.down.sql.
--
--  * A delivery is a normal online order (kind 'pickup', so stock holds, order limits and expiry work as before) with
--    fulfilment = 'delivery': an address, its own time slots, a charge, and one more step, 'out_for_delivery'.
--    Its last status is 'collected', which both apps show as "Delivered".
--  * Free for active members (grace days too); others pay shop_settings.delivery_fee, a separate line on the order and the bill.
--    The database decides this, and refuses an order that shows the customer a different charge.
--  * Paid at the door in cash or by UPI, never on khata.
--  * Helpers (family members who deliver) have their own table and are NOT in public.users. Every owner function, the sync and
--    the table policies ask private.me(), which does not know them, so a helper can only reach the helper_* functions here:
--    the orders assigned to them, without costs, margins, khata or reports.
--  * Existing functions below are the same as before with only the delivery lines added.

-- ---------------------------------------------------------------- settings

create function private.valid_delivery_slots(p jsonb) returns boolean language plpgsql immutable as $$
declare iv jsonb; seen text[] := '{}';
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) not between 1 and 8 then return false; end if;
  for iv in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(iv) <> 'array' or jsonb_array_length(iv) <> 2
      or coalesce(iv->>0, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(iv->>1, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or (iv->>0) >= (iv->>1) or (iv->>0) = any(seen) then return false; end if;
    seen := seen || (iv->>0);
  end loop;
  return true;
end $$;

alter table public.shop_settings
  add column delivery_enabled boolean not null default false,
  add column delivery_members_only boolean not null default false,
  add column delivery_fee bigint not null default 2000 check (delivery_fee between 0 and 100000),        -- paise; members always pay 0
  add column delivery_slots jsonb not null default '[["08:00","10:00"],["12:00","14:00"],["18:00","20:00"]]'
    constraint shop_settings_delivery_slots_ok check (private.valid_delivery_slots(delivery_slots)),
  add column delivery_max_orders integer not null default 10 check (delivery_max_orders between 1 and 200),       -- per slot
  add column delivery_cutoff_minutes integer not null default 60 check (delivery_cutoff_minutes between 0 and 1440),  -- ordering closes this long before
  add column delivery_days_ahead integer not null default 1 check (delivery_days_ahead between 0 and 7);

-- ---------------------------------------------------------------- tables

create table public.helpers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  auth_user_id uuid not null unique,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  name text not null check (length(name) between 1 and 60),
  phone text not null default '' check (phone = '' or phone ~ '^[6-9][0-9]{9}$'),
  email text not null,
  active boolean not null default true
);
create index helpers_shop on public.helpers(shop_id);
create table public.delivery_slot_counts (
  shop_id uuid not null, slot_start timestamptz not null, booked integer not null default 0,
  primary key (shop_id, slot_start)
);
-- no policies: only the functions below can reach these two
alter table public.helpers enable row level security;
alter table public.delivery_slot_counts enable row level security;
revoke all on public.helpers, public.delivery_slot_counts from anon, authenticated;

alter table public.customer_accounts
  add column addr_house text not null default '' check (length(addr_house) <= 40),
  add column addr_block text not null default '' check (length(addr_block) <= 80);

alter table public.orders
  add column fulfilment text not null default 'pickup' check (fulfilment in ('pickup','delivery')),
  add column delivery_address text not null default '',
  add column delivery_fee bigint not null default 0 check (delivery_fee >= 0),
  add column helper_id uuid references public.helpers(id),
  add column delivered_by uuid references public.helpers(id),   -- null = the owner delivered it
  add column out_at timestamptz;
create index orders_helper on public.orders(helper_id, status) where helper_id is not null;

alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status in (
  'placed','accepted','packing','awaiting_confirmation','ready','out_for_delivery','collected',
  'awaiting_payment','payment_claimed','verified',
  'awaiting_prepayment',
  'rejected','cancelled','expired'));
alter table public.order_events drop constraint order_events_actor_check;
alter table public.order_events add constraint order_events_actor_check check (actor in ('customer','owner','staff','helper','system'));
alter table public.bills drop constraint bills_source_check;
alter table public.bills add constraint bills_source_check check (source in ('counter','self_checkout','online_pickup','online_delivery'));

-- ---------------------------------------------------------------- who is calling, and slots

create function private.my_helper() returns public.helpers language sql stable security definer set search_path = '' as $$
  select h.* from public.helpers h where h.auth_user_id = auth.uid() and h.active
$$;
create function private.my_helper_id() returns uuid language sql stable security definer set search_path = '' as $$
  select h.id from public.helpers h where h.auth_user_id = auth.uid() and h.active
$$;

-- Delivery slots still open for ordering, on days the shop is open, with how many orders each still takes.
create function private.delivery_slots(s public.shop_settings) returns table (slot_start timestamptz, slot_end timestamptz, remaining integer)
language sql stable security definer set search_path = '' as $$
  with x as (
    select ((d.day + (iv->>0)::time) at time zone 'Asia/Kolkata') as st, ((d.day + (iv->>1)::time) at time zone 'Asia/Kolkata') as en
    from (select (private.ist_today() + g)::date as day from generate_series(0, s.delivery_days_ahead) g) d, jsonb_array_elements(s.delivery_slots) iv
    where jsonb_array_length(coalesce(s.opening_hours -> extract(dow from d.day)::int::text, '[]')) > 0
  )
  select x.st, x.en, greatest(s.delivery_max_orders
    - coalesce((select c.booked from public.delivery_slot_counts c where c.shop_id = s.shop_id and c.slot_start = x.st), 0), 0)
  from x where x.st >= now() + make_interval(mins => s.delivery_cutoff_minutes)
  order by x.st
$$;

-- Full slots are left out.
create function public.get_delivery_slots(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('start', x.slot_start, 'end', x.slot_end, 'remaining', x.remaining) order by x.slot_start), '[]')
  from public.shop_settings s, private.delivery_slots(s) x where s.shop_id = p_shop and s.delivery_enabled and x.remaining > 0
$$;

create function public.save_address(p_shop uuid, p_house text, p_block text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop);
  h text := btrim(regexp_replace(coalesce(p_house, ''), '\s+', ' ', 'g')); b text := btrim(regexp_replace(coalesce(p_block, ''), '\s+', ' ', 'g'));
begin
  perform private.hit('profile:' || auth.uid(), 20, 3600);
  if h = '' or length(h) > 40 or length(b) > 80 then
    raise exception 'bad_address: Please enter your house or flat number' using errcode = 'P0001'; end if;
  update public.customer_accounts set addr_house = h, addr_block = b, updated_at = now() where id = a.id;
  return jsonb_build_object('house', h, 'block', b);
end $$;

-- ---------------------------------------------------------------- steps of a delivery (used by the owner and the helper)

-- Packed → out for delivery, and back to packed when it could not be delivered.
create function private.delivery_step(o public.orders, p_to text, p_note text, p_actor text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if o.fulfilment <> 'delivery' or not ((p_to = 'out_for_delivery' and o.status = 'ready') or (p_to = 'ready' and o.status = 'out_for_delivery')) then
    raise exception 'bad_state: Can''t change % to %', o.status, p_to using errcode = 'P0001'; end if;
  update public.orders set status = p_to, updated_at = now(), out_at = case when p_to = 'out_for_delivery' then now() else out_at end,
    expires_at = greatest(expires_at, now() + interval '2 days') where id = o.id;
  update public.stock_reservations set expires_at = greatest(expires_at, now() + interval '2 days') where order_id = o.id and status = 'active';
  perform private.log_event(o, p_actor, 'status', o.status, p_to,
    case when p_to = 'ready' then 'Could not deliver' || case when btrim(coalesce(p_note, '')) <> '' then ': ' || left(btrim(p_note), 150) else '' end else '' end);
end $$;

-- Handed over and paid: makes the bill, like collecting at the counter.
create function private.deliver(o public.orders, p_payments jsonb, p_actor text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bills; pays jsonb := p_payments;
begin
  if o.fulfilment <> 'delivery' or o.status not in ('ready','out_for_delivery') then
    raise exception 'bad_state: This order can''t be delivered now (%)', o.status using errcode = 'P0001'; end if;
  if o.paid_online_at is not null then pays := jsonb_build_array(jsonb_build_object('method', 'upi', 'amount', o.grand_total)); end if;
  b := private.bill_from_order(o, pays);
  update public.orders set status = 'collected', collected_at = now(), bill_id = b.id, bill_no = b.bill_no, updated_at = now(),
    delivered_by = case when p_actor = 'helper' then private.my_helper_id() end where id = o.id;
  perform private.log_event(o, p_actor, 'status', o.status, 'collected', '', jsonb_build_object('bill_no', b.bill_no));
end $$;

-- ---------------------------------------------------------------- owner

create function public.owner_deliver_order(p_order uuid, p_payments jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order);
begin
  if o.fulfilment = 'delivery' and o.status = 'collected' then return private.order_json(o.id, true); end if;   -- pressed twice
  perform private.deliver(o, p_payments, coalesce(private.my_role(), 'owner'));
  return private.order_json(o.id, true);
end $$;

create function public.owner_assign_delivery(p_order uuid, p_helper uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); o public.orders := private.shop_order_for_update(p_order);
begin
  if o.fulfilment <> 'delivery' or o.status in ('collected','rejected','cancelled','expired') then
    raise exception 'bad_state: This delivery is already closed' using errcode = 'P0001'; end if;
  if p_helper is not null and not exists (select 1 from public.helpers where id = p_helper and shop_id = sid and active) then
    raise exception 'not_found: Helper not found' using errcode = 'P0001'; end if;
  update public.orders set helper_id = p_helper, updated_at = now() where id = o.id;
  return private.order_json(o.id, true);
end $$;

-- What one helper took today, in paise.
create function private.helper_money(p_helper uuid, p_method text) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(p.amount), 0)::bigint from public.orders o join public.bills b on b.id = o.bill_id and b.status <> 'cancelled' and not b.deleted
    join public.payments p on p.bill_id = b.id and p.method = p_method and not p.deleted
  where o.delivered_by = p_helper and o.paid_online_at is null and (o.collected_at at time zone 'Asia/Kolkata')::date = private.ist_today()
$$;

create function public.owner_helpers() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'phone', h.phone, 'email', h.email, 'active', h.active,
      'open', (select count(*) from public.orders o where o.helper_id = h.id and o.status in ('accepted','packing','awaiting_confirmation','ready','out_for_delivery')),
      'delivered_today', (select count(*) from public.orders o where o.delivered_by = h.id and (o.collected_at at time zone 'Asia/Kolkata')::date = private.ist_today()),
      'cash_today', private.helper_money(h.id, 'cash'), 'upi_today', private.helper_money(h.id, 'upi')) order by h.active desc, h.name), '[]')
    from public.helpers h where h.shop_id = sid);
end $$;

-- The owner's phone makes the login (email + password) first, then registers it here.
create function public.owner_add_helper(p_user uuid, p_email text, p_name text, p_phone text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); nm text := btrim(coalesce(p_name, '')); hid uuid;
  ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if length(nm) not between 1 and 60 then raise exception 'bad_name: Please enter a name' using errcode = 'P0001'; end if;
  if ph <> '' and ph !~ '^[6-9][0-9]{9}$' then raise exception 'bad_phone: Please enter a 10 digit mobile number' using errcode = 'P0001'; end if;
  if not exists (select 1 from auth.users u where u.id = p_user and lower(u.email) = lower(btrim(coalesce(p_email, '')))) then
    raise exception 'not_found: That login was not found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.users u where u.auth_user_id = p_user and not u.deleted) or exists (select 1 from public.helpers h where h.auth_user_id = p_user) then
    raise exception 'taken: This email is already used in the shop' using errcode = 'P0001'; end if;
  insert into public.helpers(shop_id, auth_user_id, name, phone, email) values (sid, p_user, nm, ph, lower(btrim(p_email))) returning id into hid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'helper', hid::text, 'helper_added', jsonb_build_object('name', nm), (select user_id from private.me()));
  return public.owner_helpers();
end $$;

-- Stop a helper's access (their open deliveries become unassigned) or allow it again.
create function public.owner_set_helper(p_helper uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  update public.helpers set active = p_active, updated_at = now() where id = p_helper and shop_id = sid;
  if not found then raise exception 'not_found: Helper not found' using errcode = 'P0001'; end if;
  if not p_active then
    update public.orders set helper_id = null, updated_at = now()
    where helper_id = p_helper and status not in ('collected','rejected','cancelled','expired');
  end if;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, user_id)
  values (gen_random_uuid(), sid, 'helper', p_helper::text, case when p_active then 'helper_allowed' else 'helper_stopped' end, (select user_id from private.me()));
  return public.owner_helpers();
end $$;

-- ---------------------------------------------------------------- helper

-- Everything a helper may see about one order. After delivery the customer's phone and address are gone.
create function private.helper_order_json(o public.orders) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'order_no', o.order_no, 'status', o.status, 'name', o.contact_name,
      'slot_start', o.slot_start, 'slot_end', o.slot_end, 'delivery_fee', o.delivery_fee, 'total', o.grand_total,
      'paid_online', o.paid_online_at is not null, 'delivered_at', o.collected_at)
    || case when o.status = 'collected' then jsonb_build_object('phone', '', 'address', '', 'note', '', 'items', '[]'::jsonb,
        'method', (select p.method from public.payments p where p.bill_id = o.bill_id order by p.amount desc limit 1))
      else jsonb_build_object('phone', o.contact_phone, 'address', o.delivery_address, 'note', o.note, 'method', null,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name_en', i.name_en, 'name_hi', i.name_hi, 'unit', i.unit, 'is_loose', i.is_loose,
            'qty', coalesce(i.final_qty, i.requested_qty), 'line_total', i.line_total) order by i.sort_order), '[]')
          from public.order_items i where i.order_id = o.id and coalesce(i.final_qty, i.requested_qty) > 0)) end
$$;

create function public.helper_deliveries() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare h public.helpers := private.my_helper();
begin
  if h.id is null then return null; end if;   -- not a helper (or stopped)
  return jsonb_build_object('name', h.name,
    'shop', (select jsonb_build_object('name', s.name, 'phone', s.phone, 'upi_id', coalesce(nullif(x.online_upi_id, ''), s.upi_id),
        'upi_name', coalesce(nullif(x.online_upi_name, ''), s.upi_payee_name))
      from public.shops s left join public.shop_settings x on x.shop_id = s.id where s.id = h.shop_id),
    'open', (select coalesce(jsonb_agg(private.helper_order_json(o) order by o.slot_start, o.delivery_address), '[]') from public.orders o
      where o.helper_id = h.id and o.shop_id = h.shop_id and o.status in ('accepted','packing','awaiting_confirmation','ready','out_for_delivery')),
    'done', (select coalesce(jsonb_agg(private.helper_order_json(o) order by o.collected_at desc), '[]') from public.orders o
      where o.delivered_by = h.id and o.shop_id = h.shop_id and (o.collected_at at time zone 'Asia/Kolkata')::date = private.ist_today()),
    'cash_today', private.helper_money(h.id, 'cash'), 'upi_today', private.helper_money(h.id, 'upi'));
end $$;

create function private.helper_order_for_update(p_order uuid) returns public.orders language plpgsql security definer set search_path = '' as $$
declare o public.orders; h public.helpers := private.my_helper();
begin
  if h.id is null then raise exception 'forbidden: This login cannot do deliveries' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and shop_id = h.shop_id and fulfilment = 'delivery'
    and (helper_id = h.id and (status <> 'collected' or delivered_by = h.id)) for update;
  if not found then raise exception 'not_found: This delivery is not yours any more' using errcode = 'P0001'; end if;
  return o;
end $$;

-- p_to: 'out_for_delivery' (taking it now) or 'ready' (could not deliver, with a note)
create function public.helper_set_status(p_order uuid, p_to text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.delivery_step(private.helper_order_for_update(p_order), p_to, p_note, 'helper');
  return public.helper_deliveries();
end $$;

create function public.helper_deliver(p_order uuid, p_method text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.helper_order_for_update(p_order);
begin
  if o.status <> 'collected' then   -- pressed twice, or the answer got lost on the way
    if coalesce(p_method, '') not in ('cash','upi') then raise exception 'bad_payment: Choose cash or UPI' using errcode = 'P0001'; end if;
    perform private.deliver(o, jsonb_build_array(jsonb_build_object('method', p_method, 'amount', o.grand_total)), 'helper');
  end if;
  return public.helper_deliveries();
end $$;

-- ---------------------------------------------------------------- existing functions, now with delivery

create or replace function private.open_pickup(p_status text) returns boolean language sql immutable as
  $$ select p_status in ('awaiting_prepayment','placed','accepted','packing','awaiting_confirmation','ready','out_for_delivery') $$;

create or replace function private.no_shows(p_shop uuid, p_account uuid, p_phone text) returns integer
language sql stable security definer set search_path = '' as $$
  with mine as (
    select o.id, o.status, o.collected_at from public.orders o
    where o.shop_id = p_shop and o.kind = 'pickup' and o.fulfilment = 'pickup' and (o.account_id = p_account or (coalesce(p_phone, '') <> '' and o.contact_phone = p_phone))
  )
  select count(distinct e.order_id)::integer from public.order_events e join mine m on m.id = e.order_id
  where e.kind = 'status' and e.from_status = 'ready' and e.to_status = 'expired' and e.at > now() - interval '60 days'
    and e.at > coalesce((select max(collected_at) from mine where status = 'collected'), '-infinity'::timestamptz)
$$;

create or replace function private.free_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'pickup' and new.slot_start is not null and private.open_pickup(old.status)
     and (new.status in ('rejected','cancelled') or (new.status = 'expired' and old.status = 'awaiting_prepayment')) then
    if new.fulfilment = 'delivery' then
      update public.delivery_slot_counts set booked = greatest(booked - 1, 0) where shop_id = new.shop_id and slot_start = new.slot_start;
      return null;
    end if;
    update public.pickup_slots set booked = greatest(booked - 1, 0) where shop_id = new.shop_id and slot_start = new.slot_start;
  end if;
  return null;
end $$;

create or replace function private.log_event(o public.orders, p_actor text, p_kind text, p_from text, p_to text, p_message text, p_detail jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.order_events(shop_id, order_id, actor, actor_user, kind, from_status, to_status, message, detail)
  values (o.shop_id, o.id, p_actor, case when p_actor in ('owner','staff') then (select user_id from private.me()) when p_actor = 'helper' then private.my_helper_id() end,
          p_kind, p_from, p_to, coalesce(p_message, ''), p_detail)
$$;

create or replace function private.recalc_order(p_order uuid) returns public.orders language plpgsql security definer set search_path = '' as $$
declare o public.orders; sub bigint; ro boolean;
begin
  update public.order_items set line_total = private.line_amount(unit_price, coalesce(final_qty, requested_qty)), updated_at = now()
  where order_id = p_order;
  select coalesce(sum(line_total), 0) into sub from public.order_items where order_id = p_order;
  select sh.round_off_enabled into ro from public.shops sh join public.orders x on x.shop_id = sh.id where x.id = p_order;
  update public.orders set subtotal = sub,
    grand_total = case when ro then private.round_rupee(sub + delivery_fee) else sub + delivery_fee end,
    round_off = case when ro then private.round_rupee(sub + delivery_fee) - (sub + delivery_fee) else 0 end,
    has_loose = exists (select 1 from public.order_items i where i.order_id = p_order and i.is_loose and coalesce(i.final_qty, i.requested_qty) > 0),
    updated_at = now()
  where id = p_order returning * into o;
  return o;
end $$;

create or replace function private.bill_from_order(o public.orders, p_payments jsonb) returns public.bills
language plpgsql security definer set search_path = '' as $$
declare sh public.shops; b public.bills; it record; day date := private.ist_today(); bno text; gst boolean; tax bigint := 0;
  pay jsonb; paid bigint := 0; me_id uuid := coalesce((select user_id from private.me()), private.my_helper_id());
begin
  select * into sh from public.shops where id = o.shop_id;
  gst := sh.gst_enabled;
  for pay in select * from jsonb_array_elements(p_payments) loop
    if (pay->>'method') not in ('cash','upi') or (pay->>'amount')::bigint <= 0 then
      raise exception 'bad_payment: Payment must be cash or UPI and more than zero' using errcode = 'P0001'; end if;
    paid := paid + (pay->>'amount')::bigint;
  end loop;
  if paid <> o.grand_total then raise exception 'bad_payment: Payments add up to % but the bill is %', paid, o.grand_total using errcode = 'P0001'; end if;

  bno := sh.bill_prefix || '-' || to_char(day, 'YYMMDD') || '-W' || lpad(private.next_counter(o.shop_id, 'bill_w_' || day)::text, 3, '0');
  insert into public.bills(id, shop_id, bill_no, public_code, source, status, business_date, customer_id, subtotal, discount_total,
    tax_total, round_off, grand_total, created_by, device_id, order_id)
  values (gen_random_uuid(), o.shop_id, bno, coalesce(o.exit_code, private.random_code(6)),
    case when o.fulfilment = 'delivery' then 'online_delivery' when o.kind = 'pickup' then 'online_pickup' else 'self_checkout' end,
    case when o.kind = 'pickup' then 'paid' else 'verified' end,
    day, null, o.subtotal + o.delivery_fee, 0, 0, o.round_off, o.grand_total, me_id, 'cloud', o.id)
  returning * into b;

  for it in select i.*, p.purchase_price, p.gst_rate as p_gst from public.order_items i left join public.products p on p.id = i.product_id
            where i.order_id = o.id and coalesce(i.final_qty, i.requested_qty) > 0 order by i.sort_order loop
    insert into public.bill_items(id, shop_id, bill_id, product_id, name_snapshot, unit, qty, unit_price, discount, line_total, cost_price_snapshot, gst_rate)
    values (gen_random_uuid(), o.shop_id, b.id, it.product_id, coalesce(nullif(it.name_en, ''), it.name_hi), it.unit, coalesce(it.final_qty, it.requested_qty),
      it.unit_price, 0, it.line_total, coalesce(it.purchase_price, 0), case when gst then coalesce(it.p_gst, 0) else 0 end);
    if gst then tax := tax + private.inclusive_tax(it.line_total, coalesce(it.p_gst, 0)); end if;
    insert into public.stock_movements(id, shop_id, product_id, qty_change, reason, ref_type, ref_id, note, created_by)
    values (gen_random_uuid(), o.shop_id, it.product_id, -coalesce(it.final_qty, it.requested_qty), 'sale', 'bill', b.id, o.order_no, me_id);
  end loop;
  if o.delivery_fee > 0 then   -- the delivery charge is a line of its own: no product, no cost, no stock
    insert into public.bill_items(id, shop_id, bill_id, product_id, name_snapshot, unit, qty, unit_price, discount, line_total, cost_price_snapshot, gst_rate)
    values (gen_random_uuid(), o.shop_id, b.id, null, 'Home delivery', 'pcs', 1000, o.delivery_fee, 0, o.delivery_fee, 0, 0);
  end if;
  update public.bills set tax_total = tax where id = b.id returning * into b;

  for pay in select * from jsonb_array_elements(p_payments) loop
    insert into public.payments(id, shop_id, bill_id, method, amount, upi_ref, confirmed_by_owner)
    values (gen_random_uuid(), o.shop_id, b.id, pay->>'method', (pay->>'amount')::bigint,
      case when pay->>'method' = 'upi' then coalesce(o.upi_ref, o.order_no) end,
      -- UPI a helper says was paid: the owner still has to see it in the UPI app
      pay->>'method' = 'cash' or o.paid_online_at is not null or private.my_helper_id() is null);
  end loop;
  perform private.release(o.id, 'consumed');
  return b;
end $$;

create or replace function private.outbox_from_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
  base jsonb;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  base := jsonb_build_object('order_id', o.id, 'order_no', o.order_no, 'order_kind', o.kind, 'status', new.to_status,
    'total', o.grand_total, 'message', left(new.message, 140), 'name', o.contact_name,
    'slot_start', o.slot_start, 'fulfilment', o.fulfilment, 'exit_code', o.exit_code);

  if new.actor in ('owner','staff','helper','system') then
    -- tell the customer
    if new.kind = 'status' and (new.to_status in ('accepted','rejected','expired','verified')
        or (o.fulfilment = 'pickup' and new.to_status = 'ready')
        or (o.fulfilment = 'delivery' and new.to_status in ('out_for_delivery','collected'))) then
      insert into private.push_outbox(shop_id, account_id, kind, payload) values (o.shop_id, o.account_id, 'order_status', base);
    elsif new.kind = 'reprice' then
      insert into private.push_outbox(shop_id, account_id, kind, payload) values (o.shop_id, o.account_id, 'confirm_total', base);
    elsif new.kind = 'edit' then
      insert into private.push_outbox(shop_id, account_id, kind, payload) values (o.shop_id, o.account_id, 'order_changed', base);
    end if;
  elsif new.actor = 'customer' then
    -- tell the owner
    if new.kind = 'status' and new.to_status = 'placed' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'new_order', base);
    elsif new.kind = 'status' and new.to_status = 'payment_claimed' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'scan_paid', base);
    elsif new.kind = 'payment_claim' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'pickup_paid', base);
    elsif new.kind = 'status' and new.to_status = 'cancelled' and o.kind = 'pickup' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'order_cancelled', base);
    end if;
  end if;
  return new;
end $$;

create or replace function private.order_json(p_order uuid, p_for_owner boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_json_0009(p_order, p_for_owner) - 'helper_id' - 'delivered_by'
    || case when p_for_owner then jsonb_build_object('helper', (select jsonb_build_object('id', h.id, 'name', h.name) from public.orders o join public.helpers h on h.id = o.helper_id where o.id = p_order),
         'no_shows', (select private.no_shows(o.shop_id, o.account_id, o.contact_phone)
                                                                  from public.orders o where o.id = p_order))
       else '{}'::jsonb end
$$;

create or replace function public.owner_list_orders(p_group text default 'active', p_limit integer default 100) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.order_json(x.id, true) order by x.created_at desc), '[]') from (
    select o.id, o.created_at from public.orders o where o.shop_id = private.my_shop()
      and case p_group
        when 'active' then o.status in ('placed','accepted','packing','awaiting_confirmation','ready','out_for_delivery')
        when 'self_checkout' then o.kind = 'self_checkout' and o.status in ('awaiting_payment','payment_claimed')
        when 'recent_verified' then o.kind = 'self_checkout' and o.status = 'verified' and o.verified_at > now() - interval '3 hours'
        else o.created_at > now() - interval '7 days' end
    order by o.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 300)) x
$$;

create or replace function public.owner_set_status(p_order uuid, p_to text, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order); ok boolean;
begin
  if o.fulfilment = 'delivery' and (p_to = 'out_for_delivery' or (p_to = 'ready' and o.status = 'out_for_delivery')) then
    perform private.delivery_step(o, p_to, p_reason, coalesce(private.my_role(), 'owner'));
    return private.order_json(o.id, true);
  end if;
  ok := case p_to
    when 'accepted' then o.kind = 'pickup' and o.status = 'placed'
    when 'packing'  then o.kind = 'pickup' and o.status in ('placed','accepted')
    when 'ready'    then o.kind = 'pickup' and o.status in ('accepted','packing')
    when 'rejected' then o.status in ('placed','accepted','packing','awaiting_confirmation','ready','out_for_delivery','awaiting_payment','payment_claimed')
    else false end;
  if not ok then raise exception 'bad_state: Can''t change % to %', o.status, p_to using errcode = 'P0001'; end if;
  if p_to = 'rejected' and btrim(coalesce(p_reason, '')) = '' then raise exception 'reason_required: Please give a reason' using errcode = 'P0001'; end if;
  update public.orders set status = p_to, updated_at = now(),
    reject_reason = case when p_to = 'rejected' then left(btrim(p_reason), 200) else reject_reason end,
    accepted_at = case when p_to in ('accepted','packing') then coalesce(accepted_at, now()) else accepted_at end,
    ready_at = case when p_to = 'ready' then now() else ready_at end
  where id = o.id;
  if p_to = 'rejected' then perform private.release(o.id); end if;
  perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'status', o.status, p_to, left(coalesce(p_reason, ''), 200));
  return private.order_json(o.id, true);
end $$;

create or replace function public.owner_collect_order(p_order uuid, p_code text, p_payments jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders; pays jsonb := p_payments;
begin
  select * into o from public.orders where id = p_order and shop_id = private.my_shop();
  if found and o.fulfilment = 'delivery' then
    raise exception 'bad_request: This is a home delivery. Mark it delivered instead.' using errcode = 'P0001'; end if;
  if found and o.paid_online_at is not null then
    pays := jsonb_build_array(jsonb_build_object('method', 'upi', 'amount', o.grand_total));
  end if;
  return private.owner_collect_order(p_order, p_code, pays);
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
  if o2.subtotal = 0 then raise exception 'empty: Nothing left in the order. Reject it instead.' using errcode = 'P0001'; end if;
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
      select x.slot_end into slot_en from private.delivery_slots(s) x where x.slot_start = slot_st;
      if slot_en is null then raise exception 'bad_slot: That delivery time is no longer available. Please pick another.' using errcode = 'P0001'; end if;
      insert into public.delivery_slot_counts(shop_id, slot_start) values (p_shop, slot_st) on conflict do nothing;
      select s.delivery_max_orders - booked into rem from public.delivery_slot_counts where shop_id = p_shop and slot_start = slot_st for update;
      if rem <= 0 then raise exception 'slot_full: That delivery time just filled up. Please pick another.' using errcode = 'P0001'; end if;
      exp := slot_en + interval '24 hours';   -- a late delivery is the shop's doing, so it does not lapse quickly
    else
    select x.slot_end, x.remaining into slot_en, rem from private.slots(s) x where x.slot_start = slot_st;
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
      slot_start, slot_end, payment_choice, pickup_code, exit_code, note, expires_at, fulfilment, delivery_fee, delivery_address)
    values (p_shop,
      case when v_how = 'delivery' then 'D' when v_kind = 'pickup' then 'P' else 'S' end || '-' || daycode || '-' || lpad(private.next_counter(p_shop, 'order_' || case when v_how = 'delivery' then v_how else v_kind end || '_' || daycode)::text, 3, '0'),
      v_kind, case when v_kind = 'pickup' then 'placed' else 'awaiting_payment' end, a.id, a.name, a.phone, req,
      slot_st, slot_en, pay,
      case when v_kind = 'pickup' and v_how = 'pickup' then private.random_digits(4) end,
      case when v_kind = 'self_checkout' then private.random_code(6) end,
      btrim(coalesce(p_request->>'note', '')), exp, v_how, fee, addr)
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

create or replace function public.get_profile(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'lang', a.lang, 'phone_verified', a.phone_verified_at is not null,
    'house', a.addr_house, 'block', a.addr_block,
    'consent', (select jsonb_build_object('version', c.notice_version, 'lang', c.lang, 'accepted_at', c.accepted_at)
                from public.consents c where c.account_id = a.id and c.withdrawn_at is null order by c.accepted_at desc limit 1))
  from public.customer_accounts a where a.shop_id = p_shop and a.auth_user_id = auth.uid() and a.deleted_at is null
$$;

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
       'delivery_enabled', s.delivery_enabled, 'delivery_members_only', s.delivery_members_only, 'delivery_fee', s.delivery_fee),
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
    'delivery_enabled','delivery_members_only','delivery_fee','delivery_slots','delivery_max_orders','delivery_cutoff_minutes','delivery_days_ahead');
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
    updated_at = s.updated_at
  where shop_id = sid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'shop_settings', sid::text, 'online_settings_changed', patch, (select user_id from private.me()));
  return public.owner_get_settings();
end $$;

create or replace function public.export_my_data(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false); out jsonb;
begin
  perform private.hit('export:' || a.id, 5, 86400);
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'export');
  out := jsonb_build_object(
    'exported_at', now(),
    'shop', (select jsonb_build_object('name', s.name, 'address', s.address, 'phone', s.phone) from public.shops s where s.id = p_shop),
    'account', jsonb_build_object('name', a.name, 'phone', a.phone, 'house', a.addr_house, 'block', a.addr_block, 'phone_verified', a.phone_verified_at is not null,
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
  update public.orders set contact_name = 'Deleted customer', contact_phone = '', note = '', delivery_address = '', updated_at = now()
    where account_id = a.id;
  update public.order_items set note = '' where order_id in (select id from public.orders where account_id = a.id);
  update public.order_checks set distance_m = null, device_hint = '' where order_id in (select id from public.orders where account_id = a.id);
  update public.complaints set text = '(deleted at the customer''s request)', updated_at = now() where account_id = a.id;
  delete from public.join_requests where account_id = a.id;
  delete from public.stock_alerts where account_id = a.id;
  delete from public.push_subscriptions where account_id = a.id;
  update public.consents set withdrawn_at = coalesce(withdrawn_at, now()) where account_id = a.id;
  update public.customer_accounts set name = '', phone = '', addr_house = '', addr_block = '', customer_id = null, linked_at = null, deleted_at = now(), updated_at = now() where id = a.id;
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'delete');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 17 $$;

-- ---------------------------------------------------------------- permissions

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname in ('get_delivery_slots','save_address','owner_deliver_order','owner_assign_delivery',
                    'owner_helpers','owner_add_helper','owner_set_helper','helper_deliveries','helper_set_status','helper_deliver'))
              or (n.nspname = 'private' and p.proname in ('valid_delivery_slots','my_helper','my_helper_id','delivery_slots','delivery_step','deliver',
                    'helper_money','helper_order_json','helper_order_for_update')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'get_delivery_slots' then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
