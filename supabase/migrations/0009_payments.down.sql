-- Undo 0009. Take a backup first: the record of online payments (gateway_payments) is deleted.
-- The gateways keep their own record of every payment in their dashboards.
drop function if exists public.owner_mark_refunded(uuid, text);
drop function if exists public.owner_online_payments(integer);
drop function if exists public.payment_failed(text, text, text);
drop function if exists public.payment_confirm(text, text, text, bigint, text);
drop function if exists public.payment_attach(uuid, text, text);
drop function if exists public.payment_lookup(uuid);
drop function if exists public.payment_start(uuid);

-- put the 0002 functions back where they were
drop function if exists public.owner_collect_order(uuid, text, jsonb);
alter function private.owner_collect_order(uuid, text, jsonb) set schema public;
drop function if exists private.order_json(uuid, boolean);
alter function private.order_json_0002(uuid, boolean) rename to order_json;
drop function if exists private.payment_json(uuid, boolean);

drop trigger if exists order_events_paid_online on public.order_events;
drop trigger if exists orders_paid_online_closed on public.orders;
drop trigger if exists orders_paid_online_guard on public.orders;
drop function if exists private.outbox_paid_online();
drop function if exists private.paid_online_closed();
drop function if exists private.paid_online_guard();
drop function if exists private.refund_needed(uuid, text);

delete from private.push_outbox where kind in ('paid_online','refund_needed');
alter table private.push_outbox drop constraint push_outbox_kind_check;
alter table private.push_outbox add constraint push_outbox_kind_check check (kind in (
  'order_status','confirm_total','order_changed','new_order','order_cancelled','scan_paid','pickup_paid','back_in_stock',
  'new_complaint','complaint_reply'));

update public.order_events set kind = 'note' where kind = 'payment';
alter table public.order_events drop constraint order_events_kind_check;
alter table public.order_events add constraint order_events_kind_check
  check (kind in ('status','edit','payment_claim','reprice','note'));

alter table public.orders drop column if exists paid_online_at;
drop table if exists public.gateway_payments;
