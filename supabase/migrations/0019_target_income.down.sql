-- Undo 0019_target_income. Only the target income setting is lost.
create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 18 $$;
alter table public.shop_rules drop column if exists target_income;
