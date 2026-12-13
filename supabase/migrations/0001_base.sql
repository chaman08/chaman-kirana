-- 0001_base: cloud copy of the 18 tables on the owner's phone, plus sync and owner/staff security.
-- Additive only: creates new objects, changes nothing that exists. Undo with 0001_base.down.sql.
--
-- Rules (same as on the phone, see DATA_MODEL.md):
--   money = whole paise (bigint), quantity = whole thousandths of the unit (bigint)
--   nothing is ever deleted: rows have deleted = true instead
--   browsers never write tables directly: every write goes through a function below

create schema if not exists private;
revoke all on schema private from public;

-- Every insert/update gets a new number. The phone pulls "everything after number N".
create sequence if not exists public.sync_seq;

create or replace function private.stamp_sync() returns trigger language plpgsql as $$
begin
  new.server_seq := nextval('public.sync_seq');
  new.server_updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------- tables
-- Column names and types match src/db/types.ts one for one.

create table public.shops (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  name text not null default '', address text not null default '', phone text not null default '',
  upi_id text not null default '', upi_payee_name text not null default '', bill_footer text not null default '',
  gst_enabled boolean not null default false, gstin text not null default '', round_off_enabled boolean not null default true,
  default_language text not null default 'en' check (default_language in ('en','hi')),
  bill_prefix text not null default 'CK',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now(),
  check (shop_id = id)
);

create table public.users (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  auth_user_id uuid, name text not null default '', phone text not null default '',
  role text not null default 'staff' check (role in ('owner','staff','customer')),
  active boolean not null default true,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create unique index users_auth_user on public.users(auth_user_id) where auth_user_id is not null and not deleted;

create table public.categories (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  name_en text not null default '', name_hi text not null default '', sort_order integer not null default 0,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  name_en text not null default '', name_hi text not null default '', search_keys text[] not null default '{}',
  category_id uuid,
  unit text not null default 'pcs' check (unit in ('pcs','kg','g','litre','ml','packet')),
  is_loose boolean not null default false,
  mrp bigint not null default 0 check (mrp >= 0),
  purchase_price bigint not null default 0 check (purchase_price >= 0),
  selling_price bigint not null default 0 check (selling_price >= 0),
  gst_rate integer not null default 0 check (gst_rate between 0 and 10000),
  stock_qty bigint not null default 0,          -- kept by trigger from stock_movements; values sent by phones are ignored
  low_stock_level bigint not null default 0,
  expiry_date date, internal_code text, default_supplier_id uuid, parent_product_id uuid, parent_conversion_qty bigint,
  is_public boolean not null default true,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index products_shop on public.products(shop_id);

create table public.product_barcodes (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  product_id uuid not null, barcode text not null,
  format text not null default 'other' check (format in ('ean13','ean8','upca','code128','qr','internal','other')),
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index product_barcodes_code on public.product_barcodes(shop_id, barcode);
create index product_barcodes_product on public.product_barcodes(product_id);

create table public.customers (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  name text not null default '', phone text not null default '', address text not null default '',
  credit_limit bigint, notes text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.khata_entries (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  customer_id uuid not null, type text not null check (type in ('credit','repayment','adjustment')),
  amount bigint not null, bill_id uuid, method text check (method in ('cash','upi')), note text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index khata_customer on public.khata_entries(customer_id);

create table public.suppliers (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  name text not null default '', phone text not null default '', address text not null default '', notes text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.purchases (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  supplier_id uuid, invoice_no text not null default '', purchase_date date not null,
  total bigint not null default 0, paid_amount bigint not null default 0, due_amount bigint not null default 0,
  paid_from_cash boolean not null default false, note text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.purchase_items (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  purchase_id uuid not null, product_id uuid not null, qty bigint not null, cost_price bigint not null, line_total bigint not null,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.supplier_payments (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  supplier_id uuid not null, amount bigint not null, method text not null check (method in ('cash','upi','bank')), note text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.bills (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  bill_no text not null, public_code text not null,
  source text not null default 'counter' check (source in ('counter','self_checkout')),
  status text not null default 'paid' check (status in ('draft','awaiting_payment','paid','verified','cancelled')),
  business_date date not null, customer_id uuid,
  subtotal bigint not null default 0, discount_total bigint not null default 0, tax_total bigint not null default 0,
  round_off bigint not null default 0, grand_total bigint not null default 0,
  cancel_reason text, cancelled_at timestamptz, cancelled_by uuid, created_by uuid, device_id text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create unique index bills_no on public.bills(shop_id, bill_no);
create index bills_code on public.bills(shop_id, public_code);
create index bills_day on public.bills(shop_id, business_date);

create table public.bill_items (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  bill_id uuid not null, product_id uuid, name_snapshot text not null default '',
  unit text not null default 'pcs' check (unit in ('pcs','kg','g','litre','ml','packet')),
  qty bigint not null, unit_price bigint not null, discount bigint not null default 0, line_total bigint not null,
  cost_price_snapshot bigint not null default 0, gst_rate integer not null default 0,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index bill_items_bill on public.bill_items(bill_id);
create index bill_items_product on public.bill_items(product_id);

create table public.payments (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  bill_id uuid not null, method text not null check (method in ('cash','upi','khata')), amount bigint not null,
  upi_ref text, confirmed_by_owner boolean not null default false,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index payments_bill on public.payments(bill_id);

create table public.stock_movements (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  product_id uuid not null, qty_change bigint not null check (qty_change <> 0),
  reason text not null check (reason in ('sale','sale_cancel','purchase','damage','expiry','theft','count_correction','pack_break_out','pack_break_in','opening','return')),
  ref_type text check (ref_type in ('bill','purchase','adjustment','pack_break','import')),
  ref_id uuid, note text not null default '', created_by uuid,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index stock_movements_product on public.stock_movements(product_id);

create table public.expenses (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  category text not null check (category in ('rent','electricity','salary','other')),
  amount bigint not null, expense_date date not null, note text not null default '', paid_from_cash boolean not null default false,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.cash_closings (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  closing_date date not null, opening_cash bigint not null default 0, cash_sales bigint not null default 0,
  cash_khata_repayments bigint not null default 0, cash_expenses bigint not null default 0, cash_supplier_payments bigint not null default 0,
  expected_cash bigint not null default 0, counted_cash bigint not null default 0, difference bigint not null default 0, note text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.audit_log (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  entity text not null, entity_id text not null, action text not null, before jsonb, after jsonb, user_id uuid,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- sync bookkeeping

-- Synced tables, how they sync, and which roles may read/write them.
create table private.synced_tables (
  name text primary key,
  append_only boolean not null,
  staff_access boolean not null,
  protected_cols text[] not null default '{}'   -- columns a phone can never change through sync
);
insert into private.synced_tables values
  ('shops', false, true, '{}'),
  ('users', false, true, '{auth_user_id,role,active}'),
  ('categories', false, true, '{}'),
  ('products', false, true, '{stock_qty}'),
  ('product_barcodes', false, true, '{}'),
  ('customers', false, true, '{}'),
  ('khata_entries', true, true, '{}'),
  ('suppliers', false, false, '{}'),
  ('purchases', true, false, '{}'),
  ('purchase_items', true, false, '{}'),
  ('supplier_payments', true, false, '{}'),
  ('bills', true, true, '{}'),
  ('bill_items', true, true, '{}'),
  ('payments', true, true, '{}'),
  ('stock_movements', true, true, '{}'),
  ('expenses', false, false, '{}'),
  ('cash_closings', false, false, '{}'),
  ('audit_log', true, false, '{}');

do $$
declare t text;
begin
  for t in select name from private.synced_tables loop
    execute format('create index %I on public.%I(shop_id, server_seq)', t || '_sync', t);
    execute format('create trigger stamp_sync before insert or update on public.%I for each row execute function private.stamp_sync()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- stock: the cloud adds up movements

create or replace function private.movement_to_stock() returns trigger language plpgsql as $$
begin
  perform set_config('app.stock_write', 'on', true);
  update public.products set stock_qty = stock_qty + new.qty_change where id = new.product_id;
  perform set_config('app.stock_write', 'off', true);
  return null;
end $$;
create trigger movement_to_stock after insert on public.stock_movements
  for each row when (not new.deleted) execute function private.movement_to_stock();

-- A phone sends its own stock number with every product edit. The cloud never takes it.
create or replace function private.guard_stock() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    -- movements may arrive before their product: start from whatever has arrived
    new.stock_qty := coalesce((select sum(qty_change) from public.stock_movements where product_id = new.id and not deleted), 0);
  elsif coalesce(current_setting('app.stock_write', true), 'off') <> 'on' then
    new.stock_qty := old.stock_qty;
  end if;
  return new;
end $$;
create trigger guard_stock before insert or update on public.products for each row execute function private.guard_stock();

-- ---------------------------------------------------------------- who is calling

-- The signed-in owner/staff user row. Customers and visitors have none.
create or replace function private.me() returns table (user_id uuid, shop_id uuid, role text)
language sql stable security definer set search_path = '' as $$
  select u.id, u.shop_id, u.role from public.users u
  where u.auth_user_id = auth.uid() and u.active and not u.deleted and u.role in ('owner','staff')
  limit 1
$$;
create or replace function private.my_shop() returns uuid language sql stable security definer set search_path = '' as
  $$ select shop_id from private.me() $$;
create or replace function private.my_role() returns text language sql stable security definer set search_path = '' as
  $$ select role from private.me() $$;
create or replace function private.is_anonymous() returns boolean language sql stable as
  $$ select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) $$;

-- ---------------------------------------------------------------- read access (row level security)

do $$
declare r record;
begin
  for r in select * from private.synced_tables loop
    execute format('alter table public.%I enable row level security', r.name);
    execute format('revoke all on public.%I from anon, authenticated', r.name);
    execute format('grant select on public.%I to authenticated', r.name);
    execute format($p$create policy owner_read on public.%I for select to authenticated
      using (shop_id = private.my_shop() and private.my_role() = 'owner')$p$, r.name);
    if r.staff_access then
      execute format($p$create policy staff_read on public.%I for select to authenticated
        using (shop_id = private.my_shop() and private.my_role() = 'staff')$p$, r.name);
    end if;
  end loop;
end $$;
-- No insert/update/delete policies: all writes go through the functions below.

-- ---------------------------------------------------------------- push: phone → cloud

-- Saves one row. Master data: newer updated_at wins. Append-only data: inserted once, never changed,
-- except bills, which may change status (cancel). Columns the phone didn't send keep their value/default.
create or replace function private.push_row(p_table text, p_row jsonb, p_shop uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  st private.synced_tables;
  cols text[]; upd text[]; sql text;
begin
  select * into st from private.synced_tables where name = p_table;
  if not found then raise exception 'Unknown table %', p_table; end if;
  if p_role = 'staff' and not st.staff_access then raise exception 'Not allowed for staff: %', p_table using errcode = '42501'; end if;
  if (p_row->>'shop_id')::uuid is distinct from p_shop then raise exception 'Row belongs to another shop' using errcode = '42501'; end if;
  if p_table = 'shops' and (p_row->>'id')::uuid is distinct from p_shop then raise exception 'Not your shop' using errcode = '42501'; end if;

  -- only real columns the phone actually sent (column names come from the catalog, never from the input)
  select array_agg(c.column_name::text order by c.ordinal_position) into cols
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = p_table
    and c.column_name::text not in ('server_seq', 'server_updated_at')
    and p_row ? c.column_name::text;
  if cols is null or not ('id' = any(cols)) then raise exception 'Row has no id'; end if;

  sql := format('insert into public.%I as t (%s) select %s from jsonb_populate_record(null::public.%I, $1) on conflict (id) do ',
    p_table,
    (select string_agg(quote_ident(x), ',') from unnest(cols) x),
    (select string_agg(quote_ident(x), ',') from unnest(cols) x),
    p_table);

  if st.append_only and p_table <> 'bills' then
    sql := sql || 'nothing';
  else
    if p_table = 'bills' then
      upd := array(select x from unnest(cols) x where x in ('status','cancel_reason','cancelled_at','cancelled_by','updated_at'));
    else
      upd := array(select x from unnest(cols) x where x not in ('id','shop_id','created_at') and not (x = any(st.protected_cols)));
    end if;
    if coalesce(array_length(upd, 1), 0) = 0 then
      sql := sql || 'nothing';
    else
      sql := sql || 'update set ' || (select string_agg(format('%I = excluded.%I', x, x), ',') from unnest(upd) x)
        || ' where t.shop_id = excluded.shop_id and t.updated_at < excluded.updated_at';
      if p_table = 'bills' then
        -- a cancelled bill stays cancelled
        sql := sql || ' and t.status <> ''cancelled''';
      end if;
    end if;
  end if;
  execute sql using p_row;
end $$;

-- Upload a batch of queued rows: [{"t": "bills", "r": {...}}, ...]. Each row succeeds or fails on its own.
create or replace function public.sync_push(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  shop uuid := private.my_shop(); role text := private.my_role();
  item jsonb; results jsonb := '[]'::jsonb;
begin
  if shop is null then raise exception 'Not signed in as owner or staff' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Send between 1 and 500 rows'; end if;
  for item in select * from jsonb_array_elements(p_rows) loop
    begin
      perform private.push_row(item->>'t', item->'r', shop, role);
      results := results || jsonb_build_object('id', item->'r'->>'id', 'ok', true);
    exception when others then
      results := results || jsonb_build_object('id', item->'r'->>'id', 'ok', false, 'error', sqlerrm);
    end;
  end loop;
  return results;
end $$;

-- ---------------------------------------------------------------- first-time cloud setup

create table private.instance (one boolean primary key default true check (one), claimed_by uuid, claimed_shop uuid, claimed_at timestamptz);
insert into private.instance(one) values (true);

-- The owner's phone uploads its shop and owner row the first time. Allowed once per cloud project,
-- by a real (not guest) signed-in account. After that only that shop's owner can sync.
create or replace function public.claim_shop(p_shop jsonb, p_owner jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare inst private.instance; sid uuid := (p_shop->>'id')::uuid; uid uuid := auth.uid();
begin
  if uid is null or private.is_anonymous() then raise exception 'Sign in with your owner account first' using errcode = '42501'; end if;
  select * into inst from private.instance for update;
  if inst.claimed_by is not null then
    if inst.claimed_by = uid and inst.claimed_shop = sid then return jsonb_build_object('ok', true, 'shop_id', sid); end if;
    raise exception 'This cloud is already set up for another shop or account' using errcode = '42501';
  end if;
  if (p_owner->>'shop_id')::uuid is distinct from sid then raise exception 'Owner does not belong to this shop'; end if;
  perform private.push_row('shops', p_shop, sid, 'owner');
  perform private.push_row('users', p_owner || jsonb_build_object('auth_user_id', uid, 'role', 'owner', 'active', true, 'deleted', false), sid, 'owner');
  update private.instance set claimed_by = uid, claimed_shop = sid, claimed_at = now();
  return jsonb_build_object('ok', true, 'shop_id', sid);
end $$;

-- ---------------------------------------------------------------- pull: cloud → phone

-- Everything changed after `p_since`, oldest first. `next` only moves past rows older than a minute,
-- so a row from a transaction that was still running is never skipped (pulling a row twice is harmless).
create or replace function public.sync_pull(p_since bigint, p_limit integer default 500) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  shop uuid := private.my_shop(); role text := private.my_role();
  q text; rows jsonb; lim integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
begin
  if shop is null then raise exception 'Not signed in as owner or staff' using errcode = '42501'; end if;
  select string_agg(format(
    'select %L as t, x.server_seq as s, x.server_updated_at as u, to_jsonb(x) - ''server_seq'' - ''server_updated_at'' as r from public.%I x where x.shop_id = $1 and x.server_seq > $2',
    name, name), ' union all ')
  into q from private.synced_tables where role = 'owner' or staff_access;
  q := format('select coalesce(jsonb_agg(jsonb_build_object(''t'', t, ''s'', s, ''u'', u, ''r'', r) order by s), ''[]'') from (select * from (%s) a order by s limit %s) b', q, lim);
  execute q into rows using shop, p_since;
  return jsonb_build_object(
    'rows', rows,
    'more', jsonb_array_length(rows) = lim,
    'next', coalesce((select max((e->>'s')::bigint) from jsonb_array_elements(rows) e
                      where (e->>'u')::timestamptz < now() - interval '1 minute'), p_since),
    'last', coalesce((select max((e->>'s')::bigint) from jsonb_array_elements(rows) e), p_since));
end $$;

-- Who am I (for the owner app after sign-in).
create or replace function public.whoami() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('user_id', user_id, 'shop_id', shop_id, 'role', role) from private.me()),
    jsonb_build_object('user_id', null, 'shop_id', null, 'role', null,
      'claimed', (select claimed_by is not null from private.instance)))
$$;

revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;  -- RLS policies call private.my_shop(); the functions stay non-executable directly…
grant execute on function private.my_shop(), private.my_role(), private.is_anonymous() to authenticated;  -- …except these read-only helpers
revoke all on function public.claim_shop(jsonb, jsonb), public.sync_push(jsonb), public.sync_pull(bigint, integer), public.whoami() from public, anon;
grant execute on function public.claim_shop(jsonb, jsonb), public.sync_push(jsonb), public.sync_pull(bigint, integer), public.whoami() to authenticated;
