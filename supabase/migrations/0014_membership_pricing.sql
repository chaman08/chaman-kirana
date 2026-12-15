-- 0014_membership_pricing: two prices per item (regular and member), and who is a member.
--
-- Additive only: nothing that exists is changed or removed. Undo with 0014_membership_pricing.down.sql.
--
--   products.selling_price   is the REGULAR price, products.purchase_price is the COST price (names kept, so phones
--                            still running the previous version of the app keep working)
--   products.member_price    null = automatic: cost (perishable: cost + margin), rounded UP. A number = typed by the owner.
--   shop_rules               one row per shop (id = shop id): default margin, rounding, grace days
--   membership_plans         name and monthly fee; memberships: one per customer, paid_until decides active/grace/expired
--   membership_payments      fee payments, only ever added
--
-- The price rules below are the same as src/lib/pricing.ts (supabase/tests/pricing.test.ts checks that they agree).
-- Customers still pay the regular price online after this file; member prices are only shown to them.

-- ---------------------------------------------------------------- new columns

alter table public.products
  add column member_price bigint check (member_price is null or member_price >= 0),
  add column is_perishable boolean not null default false,
  add column perishable_margin_bp integer check (perishable_margin_bp is null or perishable_margin_bp between 0 and 10000);

alter table public.bills
  add column price_tier text not null default 'regular' check (price_tier in ('regular','member'));

-- What the item cost everyone else / a member on that day. null = sold before this existed.
alter table public.bill_items
  add column regular_price bigint,
  add column member_price bigint,
  add column is_perishable boolean not null default false;

-- ---------------------------------------------------------------- new tables

create table public.shop_rules (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  perishable_margin_bp integer not null default 500 check (perishable_margin_bp between 0 and 10000),
  member_round_to integer not null default 50 check (member_round_to in (50, 100)),   -- paise
  grace_days integer not null default 3 check (grace_days between 0 and 31),
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now(),
  check (id = shop_id)
);

create table public.membership_plans (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  name text not null default '', monthly_fee bigint not null check (monthly_fee >= 0), active boolean not null default true,
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);

create table public.memberships (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  customer_id uuid not null, plan_id uuid, start_date date not null, paid_until date not null,
  cancelled_at timestamptz,          -- no refund: benefits last until paid_until, then stop (no grace days)
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index memberships_customer on public.memberships(customer_id);

create table public.membership_payments (
  id uuid primary key, shop_id uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  membership_id uuid not null, customer_id uuid not null, plan_id uuid,
  receipt_no text not null, amount bigint not null check (amount > 0), method text not null check (method in ('cash','upi')),
  paid_on date not null, period_from date not null, period_to date not null, note text not null default '',
  server_seq bigint not null default 0, server_updated_at timestamptz not null default now()
);
create index membership_payments_membership on public.membership_payments(membership_id);
create unique index membership_payments_receipt on public.membership_payments(shop_id, receipt_no);

-- ---------------------------------------------------------------- sync and read access, like the tables in 0001

insert into private.synced_tables values
  ('shop_rules', false, true, '{}'),
  ('membership_plans', false, true, '{}'),
  ('memberships', false, true, '{}'),
  ('membership_payments', true, true, '{}');

do $$
declare t text;
begin
  foreach t in array array['shop_rules','membership_plans','memberships','membership_payments'] loop
    execute format('create index %I on public.%I(shop_id, server_seq)', t || '_sync', t);
    execute format('create trigger stamp_sync before insert or update on public.%I for each row execute function private.stamp_sync()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy owner_read on public.%I for select to authenticated
      using (shop_id = private.my_shop() and private.my_role() = 'owner')$p$, t);
    execute format($p$create policy staff_read on public.%I for select to authenticated
      using (shop_id = private.my_shop() and private.my_role() = 'staff')$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- the member price (same as src/lib/pricing.ts)

-- Divide and round up, positive whole numbers only.
create function private.ceil_div(n bigint, d bigint) returns bigint language sql immutable strict as
  $$ select (n + d - 1) / d $$;

-- Cost, plus the margin for perishables, rounded up. null when the cost is not known.
-- Items priced per gram or ml are only rounded to the paisa (50 paise on a ₹0.06 gram would be absurd).
create function private.auto_member_price(p_cost bigint, p_unit text, p_perishable boolean, p_margin_bp integer, p_round_to integer)
returns bigint language sql immutable as $$
  select case when coalesce(p_cost, 0) <= 0 then null else
    private.ceil_div(
      case when p_perishable then private.ceil_div(p_cost * (10000 + p_margin_bp), 10000) else p_cost end,
      case when p_unit in ('g','ml') then 1 else p_round_to end)
    * case when p_unit in ('g','ml') then 1 else p_round_to end end
$$;

-- What a member pays: never more than the regular price; the regular price when the cost is not known.
create function private.member_price(p public.products) returns bigint
language sql stable security definer set search_path = '' as $$
  select least(p.selling_price, coalesce(p.member_price, private.auto_member_price(p.purchase_price, p.unit, p.is_perishable,
    coalesce(p.perishable_margin_bp, (select r.perishable_margin_bp from public.shop_rules r where r.id = p.shop_id), 500),
    coalesce((select r.member_round_to from public.shop_rules r where r.id = p.shop_id), 50)), p.selling_price))
$$;

-- Bills made in the cloud (online orders, scan & pay) also remember both prices of the day.
create function private.cloud_bill_prices() returns trigger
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
create trigger cloud_bill_prices before insert on public.bill_items for each row execute function private.cloud_bill_prices();

-- ---------------------------------------------------------------- customers see the member price too (still never the cost)

drop view public.public_catalogue;
drop function private.catalogue_rows();
create function private.catalogue_rows() returns table (
    id uuid, shop_id uuid, name_en text, name_hi text, search_keys text[], barcodes text[], category_id uuid, unit text, is_loose boolean,
    selling_price bigint, mrp bigint, availability text, image_path text, offer_label text, has_offer boolean, shelf_no integer,
    member_price bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.shop_id, p.name_en, p.name_hi, p.search_keys,
    coalesce((select array_agg(b.barcode order by b.barcode) from public.product_barcodes b where b.product_id = p.id and not b.deleted), '{}') as barcodes,
    p.category_id, p.unit, p.is_loose, p.selling_price, p.mrp,
    private.availability_label(private.available_qty(p, s), private.few_left_level(p), true) as availability,
    p.image_path, p.offer_label, (p.offer_label <> '' or p.mrp > p.selling_price) as has_offer, p.shelf_no,
    private.member_price(p) as member_price
  from public.products p join public.shop_settings s on s.shop_id = p.shop_id
  where p.is_public and not p.deleted
$$;
create view public.public_catalogue as select * from private.catalogue_rows();

-- ---------------------------------------------------------------- which version is this database?

-- The owner app asks this before it sends anything. If the app is newer than the database, it waits: otherwise the
-- database would quietly ignore the new columns and that information would never arrive.
create function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 14 $$;

-- ---------------------------------------------------------------- permissions

revoke all on public.public_catalogue from anon, authenticated;
grant select on public.public_catalogue to anon, authenticated;
revoke all on function private.ceil_div(bigint, bigint), private.auto_member_price(bigint, text, boolean, integer, integer),
  private.member_price(public.products), private.cloud_bill_prices(), private.catalogue_rows(), public.cloud_schema()
  from public, anon, authenticated;
grant execute on function private.catalogue_rows() to anon, authenticated;
grant execute on function public.cloud_schema() to anon, authenticated;
