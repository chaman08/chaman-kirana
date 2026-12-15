-- 0019_target_income.sql: the owner's target income from membership fees. Run after 0018. Additive only; undo with 0019_target_income.down.sql.
--
--  * shop_rules.target_income: paise a month (₹50,000 to start). Only used by Reports → Membership on the owner's phones.
--    Customers and helpers can't read shop_rules, and no function gives it to them.

alter table public.shop_rules add column target_income integer not null default 5000000 check (target_income between 100 and 1000000000);

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 19 $$;
