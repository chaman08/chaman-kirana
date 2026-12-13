-- Undo 0007_privacy. Data already erased at a customer's request stays erased (that cannot and should not be undone).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('purge-old');
  end if;
end $$;

drop function if exists public.submit_complaint(uuid, text, text, uuid);
drop function if exists public.my_complaints(uuid);
drop function if exists public.owner_list_complaints(text);
drop function if exists public.owner_answer_complaint(uuid, text, text);
drop function if exists public.owner_privacy_log();
drop function if exists public.export_my_data(uuid);
drop function if exists public.withdraw_consent(uuid);
drop function if exists public.delete_my_data(uuid);
drop function if exists private.purge_old();
drop function if exists private.complaint_json(public.complaints, boolean);

delete from private.push_outbox where kind in ('new_complaint','complaint_reply');
alter table private.push_outbox drop constraint push_outbox_kind_check;
alter table private.push_outbox add constraint push_outbox_kind_check check (kind in (
  'order_status','confirm_total','order_changed','new_order','order_cancelled','scan_paid','pickup_paid','back_in_stock'));
