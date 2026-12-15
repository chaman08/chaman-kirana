-- Undo 0014_membership_pricing. Removes the member prices, memberships and fee payments saved in the cloud.
drop function if exists public.cloud_schema();
drop trigger if exists cloud_bill_prices on public.bill_items;
drop function if exists private.cloud_bill_prices();

drop view if exists public.public_catalogue;
drop function if exists private.catalogue_rows();
create function private.catalogue_rows() returns table (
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
create view public.public_catalogue as select * from private.catalogue_rows();
revoke all on public.public_catalogue from anon, authenticated;
grant select on public.public_catalogue to anon, authenticated;
revoke all on function private.catalogue_rows() from public, anon, authenticated;
grant execute on function private.catalogue_rows() to anon, authenticated;

drop function if exists private.member_price(public.products);
drop function if exists private.auto_member_price(bigint, text, boolean, integer, integer);
drop function if exists private.ceil_div(bigint, bigint);

delete from private.synced_tables where name in ('shop_rules','membership_plans','memberships','membership_payments');
drop table if exists public.membership_payments, public.memberships, public.membership_plans, public.shop_rules;

alter table public.bill_items drop column if exists regular_price, drop column if exists member_price, drop column if exists is_perishable;
alter table public.bills drop column if exists price_tier;
alter table public.products drop column if exists member_price, drop column if exists is_perishable, drop column if exists perishable_margin_bp;
