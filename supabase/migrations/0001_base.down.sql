-- Undo 0001_base. WARNING: this deletes the cloud copy of your shop data (your phone keeps its own copy).
-- Take a backup first (README: "Taking a backup").
drop function if exists public.whoami();
drop function if exists public.sync_pull(bigint, integer);
drop function if exists public.sync_push(jsonb);
drop function if exists public.claim_shop(jsonb, jsonb);
drop table if exists public.audit_log, public.cash_closings, public.expenses, public.stock_movements, public.payments,
  public.bill_items, public.bills, public.supplier_payments, public.purchase_items, public.purchases, public.suppliers,
  public.khata_entries, public.customers, public.product_barcodes, public.products, public.categories, public.users, public.shops cascade;
drop sequence if exists public.sync_seq;
drop schema if exists private cascade;
