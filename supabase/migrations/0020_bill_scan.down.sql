-- Undo 0020_bill_scan. Removes what the app learned from bills, drafts, voids and the extra purchase details in the cloud.
-- The purchases and their stock stay. Bill pictures stay in Storage (delete the bucket purchase-bills by hand if wanted).
create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 19 $$;
do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  drop policy if exists ck_purchase_bills_select on storage.objects;
  drop policy if exists ck_purchase_bills_insert on storage.objects;
  drop policy if exists ck_purchase_bills_update on storage.objects;
  drop policy if exists ck_purchase_bills_delete on storage.objects;
end $$;
delete from private.synced_tables where name in ('purchase_documents','purchase_voids','supplier_item_aliases','supplier_layout_profiles',
  'product_pack_conversions','draft_purchase_scans','product_barcode_cache');
drop table if exists public.purchase_documents, public.purchase_voids, public.supplier_item_aliases, public.supplier_layout_profiles,
  public.product_pack_conversions, public.draft_purchase_scans, public.product_barcode_cache;
alter table public.purchase_items drop column if exists bill_text, drop column if exists bill_qty, drop column if exists bill_unit,
  drop column if exists pieces_per_unit, drop column if exists mrp, drop column if exists gst_rate, drop column if exists batch_no,
  drop column if exists expiry_date, drop column if exists is_free;
alter table public.purchases drop column if exists invoice_date, drop column if exists source, drop column if exists tax_total,
  drop column if exists round_off;
alter table public.suppliers drop column if exists gstin;
alter table public.products drop column if exists needs_details, drop column if exists avg_cost, drop column if exists brand, drop column if exists hsn;
