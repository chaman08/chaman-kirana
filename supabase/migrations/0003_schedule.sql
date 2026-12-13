-- 0003_schedule: run expire_reservations() every minute with pg_cron (free on Supabase).
-- If pg_cron is not available (e.g. the local test database), this does nothing; place_order also expires
-- old reservations itself, so nothing breaks, the customer just sees "Expired" a little later.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('expire-reservations', '* * * * *', 'select public.expire_reservations()');
  end if;
end $$;
