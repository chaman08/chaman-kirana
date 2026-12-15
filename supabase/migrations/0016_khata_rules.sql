-- 0016_khata_rules.sql: khata like a credit card bill. Run after 0015. Additive only; undo with 0016_khata_rules.down.sql.
--
--  * Shop settings: the credit limit for customers without one of their own, the bill day and the pay day.
--  * customers.khata_reminded_on: when the last reminder about a khata bill was sent, so no phone sends it twice.
--  * Who owes what, what is late and when khata is stopped is never stored. The owner app works it out (src/lib/khata.ts).

alter table public.shop_rules
  add column credit_limit_default bigint not null default 200000 check (credit_limit_default >= 0),        -- paise
  add column khata_bill_day integer not null default 31 check (khata_bill_day between 1 and 28 or khata_bill_day = 31),  -- 31 = last day of the month
  add column khata_due_day integer not null default 10 check (khata_due_day between 1 and 28);
alter table public.customers add column khata_reminded_on date;

create or replace function public.cloud_schema() returns integer language sql immutable set search_path = '' as $$ select 16 $$;
