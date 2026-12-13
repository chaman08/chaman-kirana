-- Phase 6: complaints, and the customer's rights over their data (India's DPDP Act 2023):
--   see and download it (export_my_data), correct it (save_profile, phase 3), withdraw consent (withdraw_consent),
--   erase it (delete_my_data), and complain to the shop's grievance officer (submit_complaint).
--
-- Erasing keeps sale records, because accounting and tax law require bills to be kept: the orders stay, but the
-- name, phone, notes and complaint text are removed and the account can no longer be used. The privacy page says so.
--
-- Also: private.purge_old() removes data that is no longer needed (old location distances and device hints,
-- old back-in-stock requests, old rate-limit counters). Daily with pg_cron when available.

-- ---------------------------------------------------------------- push messages about complaints
alter table private.push_outbox drop constraint push_outbox_kind_check;
alter table private.push_outbox add constraint push_outbox_kind_check check (kind in (
  'order_status','confirm_total','order_changed','new_order','order_cancelled','scan_paid','pickup_paid','back_in_stock',
  'new_complaint','complaint_reply'));

-- ---------------------------------------------------------------- complaints

create or replace function private.complaint_json(c public.complaints, p_for_owner boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'category', c.category, 'text', c.text, 'status', c.status, 'reply', c.reply,
    'created_at', c.created_at, 'updated_at', c.updated_at, 'order_id', c.order_id,
    'order_no', (select o.order_no from public.orders o where o.id = c.order_id))
  || case when p_for_owner then (
       select jsonb_build_object('name', case when a.deleted_at is null then a.name else '' end,
                                 'phone', case when a.deleted_at is null then a.phone else '' end,
                                 'deleted', a.deleted_at is not null)
       from public.customer_accounts a where a.id = c.account_id)
     else '{}'::jsonb end
$$;

create or replace function public.submit_complaint(p_shop uuid, p_category text, p_text text, p_order uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, true);
  txt text := btrim(coalesce(p_text, '')); c public.complaints;
begin
  perform private.hit('complaint:acct:' || a.id, 3, 86400);
  perform private.hit('complaint:phone:' || p_shop || ':' || a.phone, 3, 86400);
  if coalesce(p_category, '') not in ('order','payment','product','privacy','other') then
    raise exception 'bad_request: Please choose what it is about' using errcode = 'P0001'; end if;
  if length(txt) < 5 or length(txt) > 1000 then
    raise exception 'bad_text: Please write a few words (at most 1000 letters)' using errcode = 'P0001'; end if;
  if p_order is not null and not exists (select 1 from public.orders where id = p_order and account_id = a.id) then
    raise exception 'not_found: Order not found' using errcode = 'P0001'; end if;
  insert into public.complaints(shop_id, account_id, order_id, category, text)
  values (p_shop, a.id, p_order, p_category, txt) returning * into c;
  insert into private.push_outbox(shop_id, to_owner, kind, payload)
  values (p_shop, true, 'new_complaint', jsonb_build_object('complaint_id', c.id, 'category', c.category, 'name', a.name, 'message', left(txt, 140)));
  return private.complaint_json(c, false);
end $$;

create or replace function public.my_complaints(p_shop uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.complaint_json(c, false) order by c.created_at desc), '[]')
  from public.complaints c join public.customer_accounts a on a.id = c.account_id
  where c.shop_id = p_shop and a.auth_user_id = auth.uid() and a.deleted_at is null
$$;

-- Owner only (the owner is the grievance officer unless they name someone else in Online shop settings).
create or replace function public.owner_list_complaints(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return (select coalesce(jsonb_agg(private.complaint_json(c, true) order by (c.status = 'resolved'), c.created_at desc), '[]')
          from (select * from public.complaints c where c.shop_id = sid
                  and (p_status is null or c.status = p_status)
                  and (c.status <> 'resolved' or c.updated_at > now() - interval '90 days')
                order by c.created_at desc limit 200) c);
end $$;

create or replace function public.owner_answer_complaint(p_id uuid, p_status text, p_reply text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); c public.complaints; old public.complaints; r text := btrim(coalesce(p_reply, ''));
begin
  if coalesce(p_status, '') not in ('open','in_progress','resolved') then raise exception 'bad_request: Bad status' using errcode = 'P0001'; end if;
  if length(r) > 1000 then raise exception 'bad_text: The reply is too long (at most 1000 letters)' using errcode = 'P0001'; end if;
  select * into old from public.complaints where id = p_id and shop_id = sid for update;
  if not found then raise exception 'not_found: Complaint not found' using errcode = 'P0001'; end if;
  update public.complaints set status = p_status, reply = r, updated_at = now() where id = p_id returning * into c;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, user_id)
  values (gen_random_uuid(), sid, 'complaints', p_id::text, 'answered:' || p_status, (select user_id from private.me()));
  if (r <> old.reply and r <> '') or (p_status = 'resolved' and old.status <> 'resolved') then
    insert into private.push_outbox(shop_id, account_id, kind, payload)
    select sid, a.id, 'complaint_reply', jsonb_build_object('complaint_id', c.id, 'status', c.status, 'message', left(r, 140))
    from public.customer_accounts a where a.id = c.account_id and a.deleted_at is null;
  end if;
  return private.complaint_json(c, true);
end $$;

-- What customers asked for (download / delete), for the owner's records.
create or replace function public.owner_privacy_log() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'at', d.created_at) order by d.created_at desc), '[]')
          from (select * from public.data_requests where shop_id = sid order by created_at desc limit 200) d);
end $$;

-- ---------------------------------------------------------------- the customer's own data

-- Everything the shop holds about the calling customer, as one JSON file.
create or replace function public.export_my_data(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false); out jsonb;
begin
  perform private.hit('export:' || a.id, 5, 86400);
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'export');
  out := jsonb_build_object(
    'exported_at', now(),
    'shop', (select jsonb_build_object('name', s.name, 'address', s.address, 'phone', s.phone) from public.shops s where s.id = p_shop),
    'account', jsonb_build_object('name', a.name, 'phone', a.phone, 'phone_verified', a.phone_verified_at is not null,
                                  'language', a.lang, 'created_at', a.created_at, 'updated_at', a.updated_at),
    'consents', (select coalesce(jsonb_agg(jsonb_build_object('notice_version', c.notice_version, 'language', c.lang,
                   'accepted_at', c.accepted_at, 'withdrawn_at', c.withdrawn_at) order by c.accepted_at), '[]')
                 from public.consents c where c.account_id = a.id),
    'orders', (select coalesce(jsonb_agg(private.order_json(o.id, false) order by o.created_at), '[]')
               from public.orders o where o.account_id = a.id),
    'in_store_checks', (select coalesce(jsonb_agg(jsonb_build_object('order_no', o.order_no, 'distance_from_shop_m', k.distance_m,
                          'device', k.device_hint) order by o.created_at), '[]')
                        from public.orders o join public.order_checks k on k.order_id = o.id
                        where o.account_id = a.id and (k.distance_m is not null or k.device_hint <> '')),
    'complaints', (select coalesce(jsonb_agg(private.complaint_json(c, false) order by c.created_at), '[]')
                   from public.complaints c where c.account_id = a.id),
    'back_in_stock_requests', (select coalesce(jsonb_agg(jsonb_build_object('item', p.name_en, 'asked_at', s.created_at,
                                 'told_at', s.notified_at) order by s.created_at), '[]')
                               from public.stock_alerts s join public.products p on p.id = s.product_id where s.account_id = a.id),
    'phones_with_notifications', (select count(*) from public.push_subscriptions where account_id = a.id)
  );
  return out;
end $$;

-- Stop: no more orders until the notice is accepted again; notifications and back-in-stock requests are removed.
create or replace function public.withdraw_consent(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false);
begin
  perform private.hit('withdraw:' || a.id, 10, 86400);
  update public.consents set withdrawn_at = now() where account_id = a.id and withdrawn_at is null;
  delete from public.push_subscriptions where account_id = a.id;
  delete from public.stock_alerts where account_id = a.id and notified_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- Erase: name, phone, notes and complaint text are removed; bills and order amounts stay (the law requires them).
-- Refused while an order is still going, so the shop is never left with an order it cannot match to a person.
create or replace function public.delete_my_data(p_shop uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false);
begin
  perform private.hit('delete:' || a.id, 5, 86400);
  if exists (select 1 from public.orders where account_id = a.id
             and status not in ('collected','verified','rejected','cancelled','expired')) then
    raise exception 'open_orders: Please collect or cancel your open orders first' using errcode = 'P0001';
  end if;
  update public.orders set contact_name = 'Deleted customer', contact_phone = '', note = '', updated_at = now()
    where account_id = a.id;
  update public.order_items set note = '' where order_id in (select id from public.orders where account_id = a.id);
  update public.order_checks set distance_m = null, device_hint = '' where order_id in (select id from public.orders where account_id = a.id);
  update public.complaints set text = '(deleted at the customer''s request)', updated_at = now() where account_id = a.id;
  delete from public.stock_alerts where account_id = a.id;
  delete from public.push_subscriptions where account_id = a.id;
  update public.consents set withdrawn_at = coalesce(withdrawn_at, now()) where account_id = a.id;
  update public.customer_accounts set name = '', phone = '', deleted_at = now(), updated_at = now() where id = a.id;
  insert into public.data_requests(shop_id, account_id, kind) values (p_shop, a.id, 'delete');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- keep only what is needed

create or replace function private.purge_old() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n1 integer; n2 integer; n3 integer;
begin
  -- location distance and device hints are for checking scan & pay at the time; 90 days is plenty
  update public.order_checks k set distance_m = null, device_hint = ''
  from public.orders o where o.id = k.order_id and o.created_at < now() - interval '90 days'
    and (k.distance_m is not null or k.device_hint <> '');
  get diagnostics n1 = row_count;
  delete from public.stock_alerts where notified_at < now() - interval '30 days' or created_at < now() - interval '180 days';
  get diagnostics n2 = row_count;
  delete from private.rate_limit_hits where bucket_start < now() - interval '2 days';
  get diagnostics n3 = row_count;
  return jsonb_build_object('checks_cleared', n1, 'alerts_removed', n2, 'limits_removed', n3);
end $$;

-- ---------------------------------------------------------------- grants

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('submit_complaint','my_complaints','owner_list_complaints',
             'owner_answer_complaint','owner_privacy_log','export_my_data','withdraw_consent','delete_my_data') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-old', '17 3 * * *', 'select private.purge_old()'); -- every night at 03:17 UTC
  end if;
end $$;
