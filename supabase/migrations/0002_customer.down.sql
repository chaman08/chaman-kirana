-- Undo 0002_customer. WARNING: deletes all online orders, customer accounts, consents and complaints in the cloud.
-- Bills already made from orders stay (they are normal bills). Take a backup first.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'get_shop_public','get_catalogue','get_slots','check_cart','save_profile','get_profile','get_my_orders','get_order',
             'place_order','cancel_my_order','confirm_revised_total','claim_paid','owner_list_orders','owner_set_status',
             'owner_edit_order','owner_collect_order','owner_review_self_checkout','owner_get_settings','owner_save_settings',
             'owner_rotate_qr','owner_save_announcement','owner_list_announcements','expire_reservations') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop view if exists public.public_catalogue, public.public_categories;
drop table if exists public.data_requests, public.complaints, public.push_subscriptions, public.stock_alerts, public.pickup_slots,
  public.stock_reservations, public.order_events, public.order_items, public.order_checks, public.orders, public.consents,
  public.customer_accounts, public.announcements, public.shop_settings, private.rate_limit_hits, private.counters cascade;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in (
             'div_round','line_amount','inclusive_tax','round_rupee','random_digits','random_code','ist_now','ist_today','my_account_ids',
             'reserved_qty','hold_back','few_left_level','available_qty','availability_label','catalogue_rows','hit','settings','my_account',
             'next_counter','log_event','qr_tokens','distance_m','valid_hours','is_open','slots','order_json','recalc_order','release',
             'my_order_for_update','shop_order_for_update','bill_from_order','expire_due','require_owner') loop
    execute format('drop function %s cascade', f.sig);
  end loop;
end $$;
alter table public.bills drop column if exists order_id;
alter table public.bills drop constraint if exists bills_source_check;
-- rows with source 'online_pickup' must be kept, so the narrower rule is only put back if none exist
do $$ begin
  if not exists (select 1 from public.bills where source = 'online_pickup') then
    alter table public.bills add constraint bills_source_check check (source in ('counter','self_checkout'));
  end if;
end $$;
alter table public.products drop column if exists hold_back_qty, drop column if exists few_left_qty, drop column if exists image_path,
  drop column if exists shelf_no, drop column if exists offer_label;
