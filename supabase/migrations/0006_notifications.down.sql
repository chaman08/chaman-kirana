-- Undo 0006 (notifications and back-in-stock alerts). Subscriptions and alerts tables belong to 0002 and stay.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'send-push';
  end if;
end $$;

drop function if exists public.push_done(jsonb);
drop function if exists public.push_take(integer);
drop function if exists private.queue_stock_alerts();
drop function if exists public.my_stock_alerts(uuid);
drop function if exists public.remove_stock_alert(uuid, uuid);
drop function if exists public.add_stock_alert(uuid, uuid);
drop function if exists public.delete_push_subscription(text);
drop function if exists public.save_push_subscription(uuid, jsonb);
drop trigger if exists push_outbox_kick on private.push_outbox;
drop function if exists private.kick_push_trigger();
drop function if exists private.kick_push();
drop trigger if exists order_events_outbox on public.order_events;
drop function if exists private.outbox_from_event();
drop table if exists private.push_config;
drop table if exists private.push_outbox;
