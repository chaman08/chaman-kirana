-- 0002_customer: the customer side (order for pickup, scan & pay in store) on the same products, prices and stock.
-- Additive only. Undo with 0002_customer.down.sql. See CUSTOMER_PLAN.md §4–§7.
--
-- Customers never write a table directly. Every customer action is one of the public.* functions below,
-- which check who is calling, validate every input, and re-read prices and stock themselves.

-- ================================================================ money math (same as src/lib/money.ts)

-- Divide and round half away from zero, integers only.
create or replace function private.div_round(n bigint, d bigint) returns bigint language sql immutable strict as $$
  select (sign(n) * sign(d) * ((abs(n) * 2 + abs(d)) / (2 * abs(d))))::bigint
$$;
-- price per unit (paise) × quantity (thousandths) → paise
create or replace function private.line_amount(price bigint, qty bigint) returns bigint language sql immutable strict as
  $$ select private.div_round(price * qty, 1000) $$;
-- GST contained in an inclusive amount; rate in basis points
create or replace function private.inclusive_tax(gross bigint, rate integer) returns bigint language sql immutable strict as
  $$ select case when rate <= 0 then 0 else private.div_round(gross * rate, 10000 + rate) end $$;
create or replace function private.round_rupee(total bigint) returns bigint language sql immutable strict as
  $$ select private.div_round(total, 100) * 100 $$;

-- Random codes from a crypto-strength source (gen_random_uuid is built in, no extension needed).
create or replace function private.random_digits(n integer) returns text language sql volatile as $$
  select string_agg((('x' || substr(md5(gen_random_uuid()::text), 1, 7))::bit(28)::integer % 10)::text, '')
  from generate_series(1, n)
$$;
-- Letters that can't be confused (same alphabet as src/lib/ids.ts publicCode)
create or replace function private.random_code(n integer) returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',
    1 + (('x' || substr(md5(gen_random_uuid()::text), 1, 7))::bit(28)::integer % 31), 1), '')
  from generate_series(1, n)
$$;

create or replace function private.ist_now() returns timestamp language sql stable as $$ select now() at time zone 'Asia/Kolkata' $$;
create or replace function private.ist_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- ================================================================ changes to existing tables

alter table public.products
  add column if not exists hold_back_qty bigint check (hold_back_qty is null or hold_back_qty >= 0),   -- null = shop default
  add column if not exists few_left_qty bigint check (few_left_qty is null or few_left_qty >= 0),       -- null = automatic
  add column if not exists image_path text,
  add column if not exists shelf_no integer,
  add column if not exists offer_label text not null default '';

alter table public.bills drop constraint if exists bills_source_check;
alter table public.bills add constraint bills_source_check check (source in ('counter','self_checkout','online_pickup'));
alter table public.bills add column if not exists order_id uuid;

-- ================================================================ new tables

create table public.shop_settings (
  shop_id uuid primary key references public.shops(id),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false,
  -- ordering
  accepting_orders boolean not null default false,
  opening_hours jsonb not null default '{"0":[["08:00","21:00"]],"1":[["08:00","21:00"]],"2":[["08:00","21:00"]],"3":[["08:00","21:00"]],"4":[["08:00","21:00"]],"5":[["08:00","21:00"]],"6":[["08:00","21:00"]]}',
  slot_minutes integer not null default 30 check (slot_minutes between 10 and 240),
  prep_minutes integer not null default 30 check (prep_minutes between 0 and 720),
  max_orders_per_slot integer not null default 5 check (max_orders_per_slot between 1 and 200),
  slot_days_ahead integer not null default 2 check (slot_days_ahead between 0 and 7),
  pickup_grace_minutes integer not null default 120 check (pickup_grace_minutes between 15 and 1440),
  min_order bigint not null default 0 check (min_order >= 0),
  pay_now_enabled boolean not null default true,
  -- stock shown to customers
  default_hold_back_packed bigint not null default 1000 check (default_hold_back_packed >= 0),  -- 1 piece
  default_hold_back_loose bigint not null default 500 check (default_hold_back_loose >= 0),     -- 0.5 kg
  -- payments
  online_upi_id text not null default '',
  online_upi_name text not null default '',
  payment_gateway text not null default 'none' check (payment_gateway in ('none','razorpay','cashfree')),
  -- self checkout
  self_checkout_enabled boolean not null default false,
  self_checkout_daily_cap bigint not null default 200000 check (self_checkout_daily_cap >= 0),   -- ₹2,000 per phone per day
  self_checkout_cart_minutes integer not null default 15 check (self_checkout_cart_minutes between 5 and 60),
  qr_secret text not null default md5(gen_random_uuid()::text),
  location_check_enabled boolean not null default false,
  shop_lat double precision, shop_lng double precision,
  location_radius_m integer not null default 500 check (location_radius_m between 50 and 20000),
  -- shop details and legal (shown on the "Shop details" page)
  legal_name text not null default '', email text not null default '',
  grievance_name text not null default '', grievance_contact text not null default '',
  refund_policy_en text not null default '', refund_policy_hi text not null default '',
  landmark text not null default ''
);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  kind text not null default 'notice' check (kind in ('offer','notice')),
  title_en text not null default '' check (length(title_en) <= 120), title_hi text not null default '' check (length(title_hi) <= 120),
  body_en text not null default '' check (length(body_en) <= 600), body_hi text not null default '' check (length(body_hi) <= 600),
  starts_on date, ends_on date, active boolean not null default true, sort_order integer not null default 0
);

create table public.customer_accounts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  auth_user_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  name text not null default '' check (length(name) <= 60),
  phone text not null default '' check (phone = '' or phone ~ '^[6-9][0-9]{9}$'),
  phone_verified_at timestamptz,     -- null in version 1. Private data (khata) needs this set.
  lang text not null default 'en' check (lang in ('en','hi')),
  deleted_at timestamptz,
  unique (shop_id, auth_user_id)
);
create index customer_accounts_phone on public.customer_accounts(shop_id, phone);

create table public.consents (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, account_id uuid not null references public.customer_accounts(id),
  notice_version text not null, lang text not null check (lang in ('en','hi')), text_hash text not null default '',
  accepted_at timestamptz not null default now(), withdrawn_at timestamptz
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  order_no text not null,
  kind text not null check (kind in ('pickup','self_checkout')),
  status text not null check (status in (
    'placed','accepted','packing','awaiting_confirmation','ready','collected',      -- pickup
    'awaiting_payment','payment_claimed','verified',                                -- self checkout
    'rejected','cancelled','expired')),
  resume_status text,                         -- where an order goes back to after the customer confirms a higher total
  account_id uuid not null references public.customer_accounts(id),
  contact_name text not null, contact_phone text not null,
  client_request_id uuid not null,
  slot_start timestamptz, slot_end timestamptz,
  payment_choice text not null default 'at_shop' check (payment_choice in ('at_shop','upi_now')),
  pickup_code text check (pickup_code ~ '^[0-9]{4}$'),
  exit_code text check (exit_code ~ '^[A-Z0-9]{6}$'),
  note text not null default '' check (length(note) <= 300),
  has_loose boolean not null default false,
  subtotal bigint not null default 0, round_off bigint not null default 0, grand_total bigint not null default 0,
  placed_total bigint not null default 0,     -- what the customer saw when placing
  confirmed_total bigint not null default 0,  -- the last total the customer agreed to (for the +10% rule)
  upi_ref text check (length(upi_ref) <= 40), paid_claimed_at timestamptz,
  expires_at timestamptz not null,
  bill_id uuid, bill_no text,
  reject_reason text, cancel_reason text,
  accepted_at timestamptz, ready_at timestamptz, collected_at timestamptz, verified_at timestamptz,
  unique (account_id, client_request_id)
);
create index orders_shop_status on public.orders(shop_id, status);
create index orders_account on public.orders(account_id, created_at desc);
-- one open self-checkout cart per customer
create unique index orders_one_open_cart on public.orders(account_id)
  where kind = 'self_checkout' and status in ('awaiting_payment','payment_claimed');

-- Owner-only facts about an order (location distance, token used, flags). Customers never see these.
create table public.order_checks (
  order_id uuid primary key references public.orders(id),
  shop_id uuid not null,
  token_kind text, distance_m integer, flagged boolean not null default false, flag_note text not null default '',
  device_hint text not null default ''
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, order_id uuid not null references public.orders(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  product_id uuid not null,
  name_en text not null default '', name_hi text not null default '',
  unit text not null, is_loose boolean not null default false,
  unit_price bigint not null check (unit_price >= 0),   -- locked when the order was placed
  mrp bigint not null default 0,
  requested_qty bigint not null check (requested_qty > 0),
  final_qty bigint check (final_qty >= 0),              -- set when weighed or reduced; 0 = removed
  line_total bigint not null default 0,
  note text not null default '' check (length(note) <= 140),
  if_unavailable text not null default 'skip' check (if_unavailable in ('skip','call')),
  substitute_for uuid,
  sort_order integer not null default 0
);
create index order_items_order on public.order_items(order_id);

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, order_id uuid not null references public.orders(id),
  at timestamptz not null default clock_timestamp(),
  actor text not null check (actor in ('customer','owner','staff','system')),
  actor_user uuid,
  kind text not null default 'status' check (kind in ('status','edit','payment_claim','reprice','note')),
  from_status text, to_status text,
  message text not null default '',
  detail jsonb
);
create index order_events_order on public.order_events(order_id, at);

create table public.stock_reservations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, product_id uuid not null, order_id uuid not null references public.orders(id),
  order_item_id uuid not null references public.order_items(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  qty bigint not null check (qty >= 0),
  status text not null default 'active' check (status in ('active','consumed','released')),
  expires_at timestamptz not null
);
create index stock_reservations_active on public.stock_reservations(product_id) where status = 'active';
create index stock_reservations_order on public.stock_reservations(order_id);

create table public.pickup_slots (
  shop_id uuid not null, slot_start timestamptz not null, booked integer not null default 0,
  primary key (shop_id, slot_start)
);

create table public.stock_alerts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, account_id uuid not null references public.customer_accounts(id), product_id uuid not null,
  created_at timestamptz not null default now(), notified_at timestamptz
);
create unique index stock_alerts_open on public.stock_alerts(account_id, product_id) where notified_at is null;

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, account_id uuid references public.customer_accounts(id), user_id uuid,
  endpoint text not null unique check (length(endpoint) <= 1000), p256dh text not null, auth text not null,
  created_at timestamptz not null default now(), last_ok_at timestamptz, failures integer not null default 0,
  check ((account_id is null) <> (user_id is null))
);

create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, account_id uuid not null references public.customer_accounts(id), order_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  category text not null default 'other' check (category in ('order','payment','product','privacy','other')),
  text text not null check (length(text) between 5 and 1000),
  status text not null default 'open' check (status in ('open','in_progress','resolved')),
  reply text not null default '' check (length(reply) <= 1000)
);

create table public.data_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null, account_id uuid not null, kind text not null check (kind in ('export','delete')),
  created_at timestamptz not null default now()
);

create table private.rate_limit_hits (key text not null, bucket_start timestamptz not null, hits integer not null default 0, primary key (key, bucket_start));
create table private.counters (shop_id uuid not null, key text not null, n integer not null default 0, primary key (shop_id, key));

-- ================================================================ security: row level security on every new table

do $$
declare t text;
begin
  foreach t in array array['shop_settings','announcements','customer_accounts','consents','orders','order_checks','order_items',
    'order_events','stock_reservations','pickup_slots','stock_alerts','push_subscriptions','complaints','data_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy shop_read on public.%I for select to authenticated
      using (shop_id = private.my_shop() and (private.my_role() = 'owner' or %L))$p$, t,
      t not in ('shop_settings','push_subscriptions','data_requests'));
  end loop;
end $$;

-- The signed-in customer's account ids (any shop). Security definer so policies don't recurse.
create or replace function private.my_account_ids() returns setof uuid language sql stable security definer set search_path = '' as
  $$ select id from public.customer_accounts where auth_user_id = auth.uid() and deleted_at is null $$;
grant execute on function private.my_account_ids() to authenticated;

create policy own_read on public.customer_accounts for select to authenticated using (auth_user_id = auth.uid() and deleted_at is null);
create policy own_read on public.consents for select to authenticated using (account_id in (select private.my_account_ids()));
create policy own_read on public.orders for select to authenticated using (account_id in (select private.my_account_ids()));
create policy own_read on public.order_items for select to authenticated
  using (order_id in (select id from public.orders where account_id in (select private.my_account_ids())));
create policy own_read on public.order_events for select to authenticated
  using (order_id in (select id from public.orders where account_id in (select private.my_account_ids())));
create policy own_read on public.complaints for select to authenticated using (account_id in (select private.my_account_ids()));
create policy own_read on public.stock_alerts for select to authenticated using (account_id in (select private.my_account_ids()));
-- order_checks, stock_reservations, pickup_slots, push_subscriptions, data_requests: owner/staff only (policy above).

-- ================================================================ stock: available = stock − reserved − hold back

create or replace function private.reserved_qty(p_product uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(qty), 0)::bigint from public.stock_reservations
  where product_id = p_product and status = 'active' and expires_at > now()
$$;

create or replace function private.hold_back(p public.products, s public.shop_settings) returns bigint language sql stable as $$
  select coalesce(p.hold_back_qty, case when p.is_loose then s.default_hold_back_loose else s.default_hold_back_packed end)
$$;

create or replace function private.few_left_level(p public.products) returns bigint language sql stable as $$
  select coalesce(p.few_left_qty, nullif(p.low_stock_level, 0), case when p.is_loose then 2000 else 3000 end)
$$;

create or replace function private.available_qty(p public.products, s public.shop_settings) returns bigint language sql stable as $$
  select p.stock_qty - private.reserved_qty(p.id) - private.hold_back(p, s)
$$;

create or replace function private.availability_label(available bigint, few_level bigint, visible boolean) returns text
language sql immutable as $$
  select case when not visible or available <= 0 then 'out' when available <= few_level then 'few' else 'in' end
$$;

-- ================================================================ what anyone (even without signing in) may read

-- The ONLY product data customers can see. No purchase price, no stock number, no hold-back.
create or replace function private.catalogue_rows() returns table (
    id uuid, shop_id uuid, name_en text, name_hi text, search_keys text[], barcodes text[], category_id uuid, unit text, is_loose boolean,
    selling_price bigint, mrp bigint, availability text, image_path text, offer_label text, has_offer boolean, shelf_no integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.shop_id, p.name_en, p.name_hi, p.search_keys,
    coalesce((select array_agg(b.barcode order by b.barcode) from public.product_barcodes b where b.product_id = p.id and not b.deleted), '{}') as barcodes,
    p.category_id, p.unit, p.is_loose, p.selling_price, p.mrp,
    private.availability_label(private.available_qty(p, s), private.few_left_level(p), true) as availability,
    p.image_path, p.offer_label, (p.offer_label <> '' or p.mrp > p.selling_price) as has_offer, p.shelf_no
  from public.products p join public.shop_settings s on s.shop_id = p.shop_id
  where p.is_public and not p.deleted
$$;

create or replace view public.public_catalogue as select * from private.catalogue_rows();

create or replace view public.public_categories as
  select c.id, c.shop_id, c.name_en, c.name_hi, c.sort_order from public.categories c
  join public.shop_settings s on s.shop_id = c.shop_id where not c.deleted;

revoke all on public.public_catalogue, public.public_categories from anon, authenticated;
grant select on public.public_catalogue, public.public_categories to anon, authenticated;

-- ================================================================ helpers

create or replace function private.hit(p_key text, p_max integer, p_window_seconds integer) returns void
language plpgsql security definer set search_path = '' as $$
declare b timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); n integer;
begin
  insert into private.rate_limit_hits(key, bucket_start, hits) values (p_key, b, 1)
    on conflict (key, bucket_start) do update set hits = private.rate_limit_hits.hits + 1
    returning hits into n;
  if n > p_max then raise exception 'rate_limited: Too many attempts. Please wait a little and try again.' using errcode = 'P0001'; end if;
end $$;

create or replace function private.settings(p_shop uuid) returns public.shop_settings language plpgsql stable security definer set search_path = '' as $$
declare s public.shop_settings;
begin
  select * into s from public.shop_settings where shop_id = p_shop;
  if not found then raise exception 'not_found: Shop not found' using errcode = 'P0001'; end if;
  return s;
end $$;

-- The calling customer's account in this shop (must have name, phone and consent for anything that writes).
create or replace function private.my_account(p_shop uuid, p_need_contact boolean default true) returns public.customer_accounts
language plpgsql stable security definer set search_path = '' as $$
declare a public.customer_accounts;
begin
  if auth.uid() is null then raise exception 'not_signed_in: Please open the app again' using errcode = '42501'; end if;
  select * into a from public.customer_accounts where shop_id = p_shop and auth_user_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'no_profile: Please enter your name and phone first' using errcode = 'P0001'; end if;
  if p_need_contact and (a.name = '' or a.phone = '' or not exists (
      select 1 from public.consents c where c.account_id = a.id and c.withdrawn_at is null)) then
    raise exception 'no_profile: Please enter your name and phone first' using errcode = 'P0001';
  end if;
  return a;
end $$;

create or replace function private.next_counter(p_shop uuid, p_key text) returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into private.counters(shop_id, key, n) values (p_shop, p_key, 1)
    on conflict (shop_id, key) do update set n = private.counters.n + 1 returning counters.n into n;
  return n;
end $$;

create or replace function private.log_event(o public.orders, p_actor text, p_kind text, p_from text, p_to text, p_message text, p_detail jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.order_events(shop_id, order_id, actor, actor_user, kind, from_status, to_status, message, detail)
  values (o.shop_id, o.id, p_actor, case when p_actor in ('owner','staff') then (select user_id from private.me()) end,
          p_kind, p_from, p_to, coalesce(p_message, ''), p_detail)
$$;

-- Today's in-store QR token and the poster token. Both change when the owner rotates the QR.
create or replace function private.qr_tokens(s public.shop_settings) returns table (poster text, daily text) language sql stable as $$
  select substr(md5(s.qr_secret || ':poster'), 1, 10), substr(md5(s.qr_secret || ':' || private.ist_today()::text), 1, 10)
$$;

create or replace function private.distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns integer language sql immutable as $$
  select round(2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::integer
$$;

-- ================================================================ opening hours and pickup slots

create or replace function private.valid_hours(h jsonb) returns boolean language plpgsql immutable as $$
declare d text; iv jsonb;
begin
  if jsonb_typeof(h) <> 'object' then return false; end if;
  for d in select jsonb_object_keys(h) loop
    if d !~ '^[0-6]$' or jsonb_typeof(h->d) <> 'array' or jsonb_array_length(h->d) > 4 then return false; end if;
    for iv in select * from jsonb_array_elements(h->d) loop
      if jsonb_typeof(iv) <> 'array' or jsonb_array_length(iv) <> 2
        or (iv->>0) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or (iv->>1) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'
        or (iv->>0) >= (iv->>1) then return false; end if;
    end loop;
  end loop;
  return true;
end $$;
alter table public.shop_settings add constraint shop_settings_hours_ok check (private.valid_hours(opening_hours));

create or replace function private.is_open(s public.shop_settings, at_ts timestamptz default now()) returns boolean language sql stable as $$
  select exists (
    select 1 from jsonb_array_elements(s.opening_hours -> extract(dow from at_ts at time zone 'Asia/Kolkata')::int::text) iv
    where ((at_ts at time zone 'Asia/Kolkata')::time >= (iv->>0)::time)
      and ((iv->>1) = '24:00' or (at_ts at time zone 'Asia/Kolkata')::time < (iv->>1)::time))
$$;

-- All pickup slots from now (plus preparation time) for the next few days, with how many orders each still takes.
create or replace function private.slots(s public.shop_settings) returns table (slot_start timestamptz, slot_end timestamptz, remaining integer)
language sql stable security definer set search_path = '' as $$
  with days as (
    select (private.ist_today() + g)::date as d from generate_series(0, s.slot_days_ahead) g
  ), ivs as (
    select d, (iv->>0)::time as o, case when iv->>1 = '24:00' then interval '24 hours' else (iv->>1)::time - time '00:00' end as c
    from days, jsonb_array_elements(s.opening_hours -> extract(dow from d)::int::text) iv
  ), starts as (
    select ((d + o + (k * make_interval(mins => s.slot_minutes))) at time zone 'Asia/Kolkata') as st
    from ivs, generate_series(0, 200) k
    where (o - time '00:00') + (k + 1) * make_interval(mins => s.slot_minutes) <= c
  )
  select st, st + make_interval(mins => s.slot_minutes),
    greatest(s.max_orders_per_slot - coalesce((select booked from public.pickup_slots ps where ps.shop_id = s.shop_id and ps.slot_start = st), 0), 0)
  from starts
  where st >= now() + make_interval(mins => s.prep_minutes)
  order by st
$$;

-- ================================================================ public reads (visitors and customers)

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

create or replace function public.get_catalogue(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(c) - 'shop_id' order by c.name_en), '[]') from public.public_catalogue c where c.shop_id = p_shop
$$;

create or replace function public.get_slots(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('start', x.slot_start, 'end', x.slot_end, 'remaining', x.remaining) order by x.slot_start), '[]')
  from public.shop_settings s, private.slots(s) x where s.shop_id = p_shop
$$;

-- Re-check a cart: current price, MRP and availability per line. Never returns a stock number.
-- lines: [{"product_id": uuid, "qty": milli, "price": paise the customer saw}]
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

-- ================================================================ customer profile and consent

create or replace function public.save_profile(p_shop uuid, p_name text, p_phone text, p_lang text default 'en', p_consent jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts; nm text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  ph text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if auth.uid() is null then raise exception 'not_signed_in: Please open the app again' using errcode = '42501'; end if;
  perform private.settings(p_shop);
  perform private.hit('profile:' || auth.uid(), 20, 3600);
  if length(nm) < 2 or length(nm) > 60 then raise exception 'bad_name: Please enter your name' using errcode = 'P0001'; end if;
  if ph !~ '^[6-9][0-9]{9}$' then raise exception 'bad_phone: Please enter a 10 digit mobile number' using errcode = 'P0001'; end if;
  if coalesce(p_lang, 'en') not in ('en','hi') then p_lang := 'en'; end if;

  insert into public.customer_accounts(shop_id, auth_user_id, name, phone, lang) values (p_shop, auth.uid(), nm, ph, p_lang)
  on conflict (shop_id, auth_user_id) do update set name = excluded.name, phone = excluded.phone, lang = excluded.lang, updated_at = now()
    where public.customer_accounts.deleted_at is null
  returning * into a;
  if a.id is null then raise exception 'deleted: This account was deleted' using errcode = 'P0001'; end if;

  if p_consent is not null then
    if coalesce(p_consent->>'version', '') = '' or (p_consent->>'lang') not in ('en','hi') then
      raise exception 'bad_consent: Consent details missing' using errcode = 'P0001'; end if;
    insert into public.consents(shop_id, account_id, notice_version, lang, text_hash)
    values (p_shop, a.id, left(p_consent->>'version', 20), p_consent->>'lang', left(coalesce(p_consent->>'text_hash', ''), 128));
  end if;
  if not exists (select 1 from public.consents where account_id = a.id and withdrawn_at is null) then
    raise exception 'consent_required: Please read and accept the notice' using errcode = 'P0001';
  end if;
  return jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'lang', a.lang, 'phone_verified', a.phone_verified_at is not null);
end $$;

create or replace function public.get_profile(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'lang', a.lang, 'phone_verified', a.phone_verified_at is not null,
    'consent', (select jsonb_build_object('version', c.notice_version, 'lang', c.lang, 'accepted_at', c.accepted_at)
                from public.consents c where c.account_id = a.id and c.withdrawn_at is null order by c.accepted_at desc limit 1))
  from public.customer_accounts a where a.shop_id = p_shop and a.auth_user_id = auth.uid() and a.deleted_at is null
$$;

-- ================================================================ orders: reading

create or replace function private.order_json(p_order uuid, p_for_owner boolean) returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(o) - 'client_request_id' - 'account_id'
    || jsonb_build_object(
      'items', coalesce((select jsonb_agg(to_jsonb(i) - 'shop_id' - 'order_id' order by i.sort_order, i.created_at) from public.order_items i where i.order_id = o.id), '[]'),
      'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'actor', e.actor, 'kind', e.kind, 'from', e.from_status, 'to', e.to_status, 'message', e.message, 'detail', e.detail) order by e.at)
                          from public.order_events e where e.order_id = o.id), '[]'))
    || case when p_for_owner then jsonb_build_object('checks', (select to_jsonb(c) - 'shop_id' - 'order_id' from public.order_checks c where c.order_id = o.id))
       else '{}'::jsonb end
  from public.orders o where o.id = p_order
$$;

create or replace function public.get_my_orders(p_shop uuid, p_limit integer default 30) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.order_json(o.id, false) order by o.created_at desc), '[]')
  from (select o.id, o.created_at from public.orders o join public.customer_accounts a on a.id = o.account_id
        where o.shop_id = p_shop and a.auth_user_id = auth.uid() and a.deleted_at is null
        order by o.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) o
$$;

create or replace function public.get_order(p_order uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.orders;
begin
  select o2.* into o from public.orders o2 join public.customer_accounts a on a.id = o2.account_id
  where o2.id = p_order and a.auth_user_id = auth.uid() and a.deleted_at is null;
  if found then return private.order_json(o.id, false); end if;
  select * into o from public.orders where id = p_order and shop_id = private.my_shop();
  if found then return private.order_json(o.id, true); end if;
  raise exception 'not_found: Order not found' using errcode = 'P0001';
end $$;

-- ================================================================ orders: totals

create or replace function private.recalc_order(p_order uuid) returns public.orders language plpgsql security definer set search_path = '' as $$
declare o public.orders; sub bigint; ro boolean;
begin
  update public.order_items set line_total = private.line_amount(unit_price, coalesce(final_qty, requested_qty)), updated_at = now()
  where order_id = p_order;
  select coalesce(sum(line_total), 0) into sub from public.order_items where order_id = p_order;
  select sh.round_off_enabled into ro from public.shops sh join public.orders x on x.shop_id = sh.id where x.id = p_order;
  update public.orders set subtotal = sub,
    grand_total = case when ro then private.round_rupee(sub) else sub end,
    round_off = case when ro then private.round_rupee(sub) - sub else 0 end,
    has_loose = exists (select 1 from public.order_items i where i.order_id = p_order and i.is_loose and coalesce(i.final_qty, i.requested_qty) > 0),
    updated_at = now()
  where id = p_order returning * into o;
  return o;
end $$;

create or replace function private.release(p_order uuid, p_status text default 'released') returns void language sql security definer set search_path = '' as $$
  update public.stock_reservations set status = p_status, updated_at = now() where order_id = p_order and status = 'active'
$$;

-- ================================================================ orders: placing (pickup and self checkout share this)

-- request: {"client_request_id": uuid, "kind": "pickup"|"self_checkout", "slot_start": ts, "payment_choice": "at_shop"|"upi_now",
--           "note": text, "token": text, "lat": n, "lng": n,
--           "lines": [{"product_id": uuid, "qty": milli, "price": paise seen, "note": text, "if_unavailable": "skip"|"call"}]}
-- returns {"result": "ok", "order": {...}} or {"result": "changed", "changes": [...]} (nothing saved) or raises "code: message".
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
    if avail < want then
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

-- ================================================================ orders: customer actions

create or replace function private.my_order_for_update(p_order uuid) returns public.orders language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select o2.* into o from public.orders o2 join public.customer_accounts a on a.id = o2.account_id
  where o2.id = p_order and a.auth_user_id = auth.uid() and a.deleted_at is null for update of o2;
  if not found then raise exception 'not_found: Order not found' using errcode = 'P0001'; end if;
  return o;
end $$;

create or replace function public.cancel_my_order(p_order uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.my_order_for_update(p_order);
begin
  if o.status not in ('placed','accepted','awaiting_confirmation','awaiting_payment') then
    raise exception 'too_late: The shop has already started packing this order. Please call the shop.' using errcode = 'P0001'; end if;
  update public.orders set status = 'cancelled', cancel_reason = left(coalesce(p_reason, ''), 200), updated_at = now() where id = o.id;
  perform private.release(o.id);
  perform private.log_event(o, 'customer', 'status', o.status, 'cancelled', left(coalesce(p_reason, ''), 200));
  return private.order_json(o.id, false);
end $$;

-- The total went up more than 10% after weighing/substitution: the customer agrees (or cancels).
create or replace function public.confirm_revised_total(p_order uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.my_order_for_update(p_order);
begin
  if o.status <> 'awaiting_confirmation' then raise exception 'bad_state: Nothing to confirm' using errcode = 'P0001'; end if;
  if p_accept then
    update public.orders set status = coalesce(resume_status, 'packing'), resume_status = null, confirmed_total = grand_total, updated_at = now() where id = o.id;
    perform private.log_event(o, 'customer', 'status', o.status, coalesce(o.resume_status, 'packing'), 'Customer agreed to the new total',
      jsonb_build_object('total', o.grand_total));
  else
    update public.orders set status = 'cancelled', cancel_reason = 'Customer did not agree to the new total', updated_at = now() where id = o.id;
    perform private.release(o.id);
    perform private.log_event(o, 'customer', 'status', o.status, 'cancelled', 'Customer did not agree to the new total');
  end if;
  return private.order_json(o.id, false);
end $$;

-- "I have paid": a claim, not proof. The owner confirms the money arrived.
create or replace function public.claim_paid(p_order uuid, p_upi_ref text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.my_order_for_update(p_order); ref text := left(regexp_replace(coalesce(p_upi_ref, ''), '[^A-Za-z0-9]', '', 'g'), 40);
  s public.shop_settings;
begin
  if o.kind = 'self_checkout' then
    if o.status not in ('awaiting_payment','payment_claimed') then raise exception 'bad_state: This cart is closed' using errcode = 'P0001'; end if;
    s := private.settings(o.shop_id);
    -- keep the items held while the owner checks (an hour is plenty at the exit)
    update public.orders set status = 'payment_claimed', paid_claimed_at = coalesce(paid_claimed_at, now()), upi_ref = nullif(ref, ''),
      expires_at = greatest(expires_at, now() + interval '60 minutes'), updated_at = now() where id = o.id;
    update public.stock_reservations set expires_at = greatest(expires_at, now() + interval '60 minutes') where order_id = o.id and status = 'active';
    if o.status = 'awaiting_payment' then
      perform private.log_event(o, 'customer', 'status', o.status, 'payment_claimed', 'Customer says they paid', jsonb_build_object('upi_ref', ref));
    end if;
  else
    if o.payment_choice <> 'upi_now' or o.status <> 'ready' then
      raise exception 'bad_state: You can pay once the order is ready and the final amount is set' using errcode = 'P0001'; end if;
    update public.orders set paid_claimed_at = now(), upi_ref = nullif(ref, ''), updated_at = now() where id = o.id;
    perform private.log_event(o, 'customer', 'payment_claim', o.status, o.status, 'Customer says they paid', jsonb_build_object('upi_ref', ref, 'amount', o.grand_total));
  end if;
  return private.order_json(o.id, false);
end $$;

-- ================================================================ orders: owner and staff actions

create or replace function private.shop_order_for_update(p_order uuid) returns public.orders language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  if private.my_shop() is null then raise exception 'forbidden: Sign in to the shop app' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and shop_id = private.my_shop() for update;
  if not found then raise exception 'not_found: Order not found' using errcode = 'P0001'; end if;
  return o;
end $$;

create or replace function public.owner_list_orders(p_group text default 'active', p_limit integer default 100) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.order_json(x.id, true) order by x.created_at desc), '[]') from (
    select o.id, o.created_at from public.orders o where o.shop_id = private.my_shop()
      and case p_group
        when 'active' then o.status in ('placed','accepted','packing','awaiting_confirmation','ready')
        when 'self_checkout' then o.kind = 'self_checkout' and o.status in ('awaiting_payment','payment_claimed')
        when 'recent_verified' then o.kind = 'self_checkout' and o.status = 'verified' and o.verified_at > now() - interval '3 hours'
        else o.created_at > now() - interval '7 days' end
    order by o.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 300)) x
$$;

-- accept / start packing / mark ready / reject
create or replace function public.owner_set_status(p_order uuid, p_to text, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order); ok boolean;
begin
  ok := case p_to
    when 'accepted' then o.kind = 'pickup' and o.status = 'placed'
    when 'packing'  then o.kind = 'pickup' and o.status in ('placed','accepted')
    when 'ready'    then o.kind = 'pickup' and o.status in ('accepted','packing')
    when 'rejected' then o.status in ('placed','accepted','packing','awaiting_confirmation','ready','awaiting_payment','payment_claimed')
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

-- Change quantities after weighing, remove what's missing, or add a substitute.
-- edits: [{"item_id": uuid, "qty": milli (0 = remove)}, {"substitute_for": item uuid, "product_id": uuid, "qty": milli}]
-- If the new total is more than 10% above what the customer last agreed to, the customer must confirm it.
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

-- Make a normal bill (bills, bill_items, payments, stock_movements) from an order, so reports, profit and stock stay one system.
create or replace function private.bill_from_order(o public.orders, p_payments jsonb) returns public.bills
language plpgsql security definer set search_path = '' as $$
declare sh public.shops; b public.bills; it record; day date := private.ist_today(); bno text; gst boolean; tax bigint := 0;
  pay jsonb; paid bigint := 0; me_id uuid := (select user_id from private.me());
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
    case when o.kind = 'pickup' then 'online_pickup' else 'self_checkout' end,
    case when o.kind = 'pickup' then 'paid' else 'verified' end,
    day, null, o.subtotal, 0, 0, o.round_off, o.grand_total, me_id, 'cloud', o.id)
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
  update public.bills set tax_total = tax where id = b.id returning * into b;

  for pay in select * from jsonb_array_elements(p_payments) loop
    insert into public.payments(id, shop_id, bill_id, method, amount, upi_ref, confirmed_by_owner)
    values (gen_random_uuid(), o.shop_id, b.id, pay->>'method', (pay->>'amount')::bigint,
      case when pay->>'method' = 'upi' then coalesce(o.upi_ref, o.order_no) end, true);
  end loop;
  perform private.release(o.id, 'consumed');
  return b;
end $$;

-- Customer is at the counter: check the pickup code, take payment, make the bill.
create or replace function public.owner_collect_order(p_order uuid, p_code text, p_payments jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order); b public.bills;
begin
  if o.kind <> 'pickup' or o.status not in ('accepted','packing','ready') then
    raise exception 'bad_state: This order can''t be collected now (%)', o.status using errcode = 'P0001'; end if;
  perform private.hit('collect:' || o.id, 5, 600);
  if coalesce(p_code, '') <> o.pickup_code then raise exception 'bad_code: Pickup code does not match' using errcode = 'P0001'; end if;
  b := private.bill_from_order(o, p_payments);
  update public.orders set status = 'collected', collected_at = now(), bill_id = b.id, bill_no = b.bill_no, updated_at = now() where id = o.id;
  perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'status', o.status, 'collected', '', jsonb_build_object('bill_no', b.bill_no));
  return private.order_json(o.id, true);
end $$;

-- Self checkout at the exit: the owner has seen the money arrive (verify), or not (reject), or wants to look later (flag).
create or replace function public.owner_review_self_checkout(p_order uuid, p_action text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order); b public.bills;
begin
  if o.kind <> 'self_checkout' then raise exception 'bad_request: Not a scan & pay cart' using errcode = 'P0001'; end if;
  if p_action = 'flag' then
    update public.order_checks set flagged = true, flag_note = left(coalesce(p_note, ''), 300) where order_id = o.id;
    perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'note', o.status, o.status, '', jsonb_build_object('flag', left(coalesce(p_note, ''), 300)));
  elsif p_action = 'verify' then
    if o.status not in ('awaiting_payment','payment_claimed','expired') then raise exception 'bad_state: Already %', o.status using errcode = 'P0001'; end if;
    b := private.bill_from_order(o, jsonb_build_array(jsonb_build_object('method', 'upi', 'amount', o.grand_total)));
    update public.orders set status = 'verified', verified_at = now(), bill_id = b.id, bill_no = b.bill_no, updated_at = now() where id = o.id;
    perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'status', o.status, 'verified', 'Payment received', jsonb_build_object('bill_no', b.bill_no));
  elsif p_action = 'reject' then
    if o.status not in ('awaiting_payment','payment_claimed') then raise exception 'bad_state: Already %', o.status using errcode = 'P0001'; end if;
    if btrim(coalesce(p_note, '')) = '' then raise exception 'reason_required: Please give a reason' using errcode = 'P0001'; end if;
    update public.orders set status = 'rejected', reject_reason = left(btrim(p_note), 200), updated_at = now() where id = o.id;
    perform private.release(o.id);
    perform private.log_event(o, coalesce(private.my_role(), 'owner'), 'status', o.status, 'rejected', left(btrim(p_note), 200));
  else
    raise exception 'bad_request: Unknown action' using errcode = 'P0001';
  end if;
  return private.order_json(o.id, true);
end $$;

-- ================================================================ expiry

-- Release reservations whose time is up, and mark their orders expired. Safe to run any time, as often as you like.
create or replace function private.expire_due(p_shop uuid default null) returns integer language plpgsql security definer set search_path = '' as $$
declare o public.orders; n integer := 0;
begin
  for o in select * from public.orders where expires_at <= now() and (p_shop is null or shop_id = p_shop)
      and status in ('placed','accepted','packing','awaiting_confirmation','ready','awaiting_payment') for update skip locked loop
    update public.orders set status = 'expired', updated_at = now() where id = o.id;
    perform private.release(o.id);
    perform private.log_event(o, 'system', 'status', o.status, 'expired', '');
    n := n + 1;
  end loop;
  update public.stock_reservations set status = 'released', updated_at = now()
  where status = 'active' and expires_at <= now() and (p_shop is null or shop_id = p_shop);
  delete from private.rate_limit_hits where bucket_start < now() - interval '2 days';
  return n;
end $$;

-- For the scheduler (pg_cron). Not callable from browsers.
create or replace function public.expire_reservations() returns integer language sql security definer set search_path = '' as
  $$ select private.expire_due(null) $$;

-- ================================================================ owner settings, QR, announcements

create or replace function private.require_owner() returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_role() is distinct from 'owner' then raise exception 'forbidden: Only the owner can do this' using errcode = '42501'; end if;
  return private.my_shop();
end $$;

create or replace function public.owner_get_settings() returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); s public.shop_settings;
begin
  insert into public.shop_settings(shop_id) values (sid) on conflict do nothing;
  select * into s from public.shop_settings where shop_id = sid;
  return to_jsonb(s) - 'qr_secret' || jsonb_build_object('poster_token', (select poster from private.qr_tokens(s)),
    'daily_token', (select daily from private.qr_tokens(s)));
end $$;

-- Save any of the editable settings. Unknown keys are ignored; values are checked by the table's rules.
create or replace function public.owner_save_settings(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); s public.shop_settings; patch jsonb;
begin
  insert into public.shop_settings(shop_id) values (sid) on conflict do nothing;
  select * into s from public.shop_settings where shop_id = sid for update;
  select coalesce(jsonb_object_agg(k, v), '{}') into patch from jsonb_each(p) as x(k, v)
  where k in ('accepting_orders','opening_hours','slot_minutes','prep_minutes','max_orders_per_slot','slot_days_ahead','pickup_grace_minutes',
    'min_order','pay_now_enabled','default_hold_back_packed','default_hold_back_loose','online_upi_id','online_upi_name','payment_gateway',
    'self_checkout_enabled','self_checkout_daily_cap','self_checkout_cart_minutes','location_check_enabled','shop_lat','shop_lng',
    'location_radius_m','legal_name','email','grievance_name','grievance_contact','refund_policy_en','refund_policy_hi','landmark');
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
    updated_at = s.updated_at
  where shop_id = sid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'shop_settings', sid::text, 'online_settings_changed', patch, (select user_id from private.me()));
  return public.owner_get_settings();
end $$;

create or replace function public.owner_rotate_qr() returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  update public.shop_settings set qr_secret = md5(gen_random_uuid()::text), updated_at = now() where shop_id = sid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, user_id)
  values (gen_random_uuid(), sid, 'shop_settings', sid::text, 'qr_rotated', (select user_id from private.me()));
  return public.owner_get_settings();
end $$;

create or replace function public.owner_save_announcement(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); a public.announcements; aid uuid;
begin
  begin aid := (p->>'id')::uuid; exception when others then aid := null; end;
  if aid is not null then
    select * into a from public.announcements where id = aid and shop_id = sid for update;
    if not found then raise exception 'not_found: Announcement not found' using errcode = 'P0001'; end if;
  else
    a.id := gen_random_uuid(); a.shop_id := sid; a.created_at := now(); a.kind := 'notice'; a.active := true; a.sort_order := 0;
    a.title_en := ''; a.title_hi := ''; a.body_en := ''; a.body_hi := '';
  end if;
  a := jsonb_populate_record(a, p - 'id' - 'shop_id' - 'created_at');
  a.updated_at := now();
  insert into public.announcements select a.* on conflict (id) do update set kind = excluded.kind, title_en = excluded.title_en,
    title_hi = excluded.title_hi, body_en = excluded.body_en, body_hi = excluded.body_hi, starts_on = excluded.starts_on,
    ends_on = excluded.ends_on, active = excluded.active, sort_order = excluded.sort_order, updated_at = excluded.updated_at;
  return to_jsonb(a);
end $$;

create or replace function public.owner_list_announcements() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.active desc, a.sort_order, a.created_at desc), '[]')
  from public.announcements a where a.shop_id = private.require_owner()
$$;

-- ================================================================ permissions on the functions

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_shop(), private.my_role(), private.is_anonymous(), private.my_account_ids() to authenticated;
grant usage on schema private to anon;
grant execute on function private.catalogue_rows() to anon, authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'get_shop_public','get_catalogue','get_slots','check_cart','save_profile','get_profile','get_my_orders','get_order',
             'place_order','cancel_my_order','confirm_revised_total','claim_paid','owner_list_orders','owner_set_status',
             'owner_edit_order','owner_collect_order','owner_review_self_checkout','owner_get_settings','owner_save_settings',
             'owner_rotate_qr','owner_save_announcement','owner_list_announcements','expire_reservations') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('get_shop_public','get_catalogue','get_slots','check_cart') then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.proname <> 'expire_reservations' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
