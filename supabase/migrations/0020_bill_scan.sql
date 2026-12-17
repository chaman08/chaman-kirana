-- 0020_bill_scan.sql: add stock from a photo of the supplier's bill. Run after 0019. Undo with 0020_bill_scan.down.sql.
--
-- Additive only: new tables, new columns (all optional or with a default) and one private storage bucket.
-- Nothing that exists is changed or removed, and phones still running the previous version keep working.
--
--  * Everything here is for the owner only, like purchases: it shows what the shop pays its suppliers.
--  * purchases.purchase_date stays the day it was recorded (cash closing uses it). invoice_date is the date on the bill.
--    The supplier's bill number keeps its existing column, purchases.invoice_no.
--  * A saved purchase is never edited. Cancelling one adds a row to purchase_voids plus reversing stock movements.
--  * Money is paise, quantity is thousandths of a unit, as everywhere else.

-- ---------------------------------------------------------------- new columns

alter table public.products
  add column needs_details boolean not null default false,     -- made from a bill, to be finished later
  add column avg_cost bigint check (avg_cost is null or avg_cost >= 0),   -- weighted average, only shown; purchase_price stays the last cost
  add column brand text not null default '',
  add column hsn text not null default '';

alter table public.suppliers add column gstin text not null default '';

alter table public.purchases
  add column invoice_date date,
  add column source text not null default 'manual' check (source in ('manual','bill_scan')),
  add column tax_total bigint not null default 0,
  add column round_off bigint not null default 0;

alter table public.purchase_items
  add column bill_text text not null default '',               -- the item's name as printed on the bill
  add column bill_qty bigint,                                  -- quantity as printed, in bill_unit (2 cases)
  add column bill_unit text not null default '',
  add column pieces_per_unit bigint check (pieces_per_unit is null or pieces_per_unit > 0),  -- 1 case = 24 pieces = 24000
  add column mrp bigint,
  add column gst_rate integer check (gst_rate is null or gst_rate between 0 and 10000),
  add column batch_no text not null default '',
  add column expiry_date date,
  add column is_free boolean not null default false;

-- ---------------------------------------------------------------- new tables

-- Pictures of the bill. The file itself is in the private bucket purchase-bills.
create table public.purchase_documents (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  purchase_id uuid not null, page_no integer not null default 1 check (page_no between 1 and 99), storage_path text not null,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index purchase_documents_purchase on public.purchase_documents(purchase_id);

-- A purchase entered by mistake. One row per cancelled purchase, never removed.
create table public.purchase_voids (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  purchase_id uuid not null unique, reason text not null default '', created_by uuid,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

-- "This supplier's GD CASHW MRP 10/- is my Good Day Cashew". The phone makes the id from shop + supplier + bill_key,
-- so two phones that learn the same line offline end up with one row.
create table public.supplier_item_aliases (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  supplier_id uuid not null, bill_text text not null, bill_key text not null, product_id uuid not null,
  purchase_unit text not null default '', pieces_per_unit bigint check (pieces_per_unit is null or pieces_per_unit > 0),
  times_confirmed integer not null default 1 check (times_confirmed > 0),
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index supplier_item_aliases_key on public.supplier_item_aliases(supplier_id, bill_key);

-- Where the columns are on a supplier's bills. One supplier can have several designs (layout_key).
create table public.supplier_layout_profiles (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  supplier_id uuid not null, layout_key text not null, hints jsonb not null default '{}',
  times_used integer not null default 1 check (times_used > 0),
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index supplier_layout_profiles_supplier on public.supplier_layout_profiles(supplier_id);

-- 1 case of this product = 24 pieces (24000)
create table public.product_pack_conversions (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  product_id uuid not null, purchase_unit text not null, pieces_per_unit bigint not null check (pieces_per_unit > 0),
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index product_pack_conversions_product on public.product_pack_conversions(product_id);

-- Reviews not finished yet. The state is emptied once the purchase is saved or the draft thrown away.
create table public.draft_purchase_scans (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  status text not null default 'draft' check (status in ('draft','done','discarded')),
  supplier_id uuid, purchase_id uuid, state jsonb not null default '{}',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

-- Answers from Open Food Facts and its sister sites, so each barcode is asked only once. found = false: asked, not known there.
create table public.product_barcode_cache (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  barcode text not null, source text not null default '', found boolean not null default true,
  name text not null default '', brand text not null default '', quantity text not null default '', image_url text not null default '',
  fetched_at timestamptz not null default now(),
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index product_barcode_cache_code on public.product_barcode_cache(shop_id, barcode);

-- ---------------------------------------------------------------- sync and read access: owner only, like purchases in 0001

insert into private.synced_tables values
  ('purchase_documents', true, false, '{}'),
  ('purchase_voids', true, false, '{}'),
  ('supplier_item_aliases', false, false, '{}'),
  ('supplier_layout_profiles', false, false, '{}'),
  ('product_pack_conversions', false, false, '{}'),
  ('draft_purchase_scans', false, false, '{}'),
  ('product_barcode_cache', false, false, '{}');

do $$
declare t text;
begin
  foreach t in array array['purchase_documents','purchase_voids','supplier_item_aliases','supplier_layout_profiles',
                           'product_pack_conversions','draft_purchase_scans','product_barcode_cache'] loop
    execute format('create index %I on public.%I(shop_id, server_seq)', t || '_sync', t);
    execute format('create trigger stamp_sync before insert or update on public.%I for each row execute function private.stamp_sync()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy owner_read on public.%I for select to authenticated
      using (shop_id = private.my_shop() and private.my_role() = 'owner')$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- bill pictures: a PRIVATE bucket, owner only

do $$
declare mine text := $c$bucket_id = 'purchase-bills' and (storage.foldername(name))[1] = private.my_shop()::text and private.my_role() = 'owner'$c$;
begin
  if to_regclass('storage.objects') is null then return; end if;
  insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('purchase-bills', 'purchase-bills', false, 1048576, array['image/jpeg','image/webp'])
  on conflict (id) do nothing;
  execute format('create policy ck_purchase_bills_select on storage.objects for select to authenticated using (%s)', mine);
  execute format('create policy ck_purchase_bills_insert on storage.objects for insert to authenticated with check (%s)', mine);
  -- a retry after a dropped connection writes the same file again
  execute format('create policy ck_purchase_bills_update on storage.objects for update to authenticated using (%s) with check (%s)', mine, mine);
  execute format('create policy ck_purchase_bills_delete on storage.objects for delete to authenticated using (%s)', mine);
end $$;

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 20 $$;
