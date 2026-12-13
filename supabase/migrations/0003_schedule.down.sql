-- Undo 0003_schedule: stop the every-minute expiry job (the pg_cron extension itself is left installed).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('expire-reservations');
  end if;
end $$;
