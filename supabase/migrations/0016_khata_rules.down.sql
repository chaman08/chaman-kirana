-- Undo 0016_khata_rules. Khata entries and customers' own limits stay.
create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 15 $$;
alter table public.customers drop column if exists khata_reminded_on;
alter table public.shop_rules drop column if exists credit_limit_default, drop column if exists khata_bill_day, drop column if exists khata_due_day;
