-- Phase 5: notifications and back-in-stock alerts.
--
-- How a push notification travels:
--   1. Something happens to an order (a row in order_events) → a trigger writes a row to private.push_outbox
--      (who to tell, what happened). It never sends anything itself, so orders never wait for or fail on push.
--   2. The Edge Function "send-push" (supabase/functions/send-push) takes waiting rows with push_take(),
--      sends them with Web Push (VAPID keys live only in the function's secrets), and reports back with push_done().
--   3. It is woken at once by pg_net when a row is written (if you set private.push_config, see README),
--      and every minute by pg_cron as a backup. Without either, nothing breaks: the apps still check by themselves.
--
-- Back-in-stock: a customer asks to be told about an item (add_stock_alert). push_take() first looks for asked-for
-- items that are available again, queues one message each and marks the alert as done.

create table private.push_outbox (
  id bigint generated always as identity primary key,
  shop_id uuid not null,
  account_id uuid,                          -- tell this customer…
  to_owner boolean not null default false,  -- …or the owner and staff of the shop
  kind text not null check (kind in ('order_status','confirm_total','order_changed','new_order','order_cancelled',
                                     'scan_paid','pickup_paid','back_in_stock')),
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts integer not null default 0,
  check ((account_id is not null) <> to_owner)
);
create index push_outbox_waiting on private.push_outbox(created_at) where sent_at is null;

-- Where to wake the Edge Function. Set once by the owner (README "Notifications"); readable only by the database.
create table private.push_config (
  id boolean primary key default true check (id),
  function_url text not null,
  secret text not null
);

-- ---------------------------------------------------------------- 1. order events → outbox

create or replace function private.outbox_from_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
  base jsonb;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  base := jsonb_build_object('order_id', o.id, 'order_no', o.order_no, 'order_kind', o.kind, 'status', new.to_status,
    'total', o.grand_total, 'message', left(new.message, 140), 'name', o.contact_name,
    'slot_start', o.slot_start, 'exit_code', o.exit_code);

  if new.actor in ('owner','staff','system') then
    -- tell the customer
    if new.kind = 'status' and new.to_status in ('accepted','ready','rejected','expired','verified') then
      insert into private.push_outbox(shop_id, account_id, kind, payload) values (o.shop_id, o.account_id, 'order_status', base);
    elsif new.kind = 'reprice' then
      insert into private.push_outbox(shop_id, account_id, kind, payload) values (o.shop_id, o.account_id, 'confirm_total', base);
    elsif new.kind = 'edit' then
      insert into private.push_outbox(shop_id, account_id, kind, payload) values (o.shop_id, o.account_id, 'order_changed', base);
    end if;
  elsif new.actor = 'customer' then
    -- tell the owner
    if new.kind = 'status' and new.to_status = 'placed' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'new_order', base);
    elsif new.kind = 'status' and new.to_status = 'payment_claimed' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'scan_paid', base);
    elsif new.kind = 'payment_claim' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'pickup_paid', base);
    elsif new.kind = 'status' and new.to_status = 'cancelled' and o.kind = 'pickup' then
      insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'order_cancelled', base);
    end if;
  end if;
  return new;
end $$;

create trigger order_events_outbox after insert on public.order_events
  for each row execute function private.outbox_from_event();

-- Wake the Edge Function now (only if pg_net is installed and push_config is set). Never fails the order.
create or replace function private.kick_push() returns void
language plpgsql security definer set search_path = '' as $$
declare c private.push_config;
begin
  select * into c from private.push_config where id;
  if not found or to_regproc('net.http_post') is null then return; end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-push-secret'', $2))'
    using c.function_url, c.secret;
exception when others then
  null; -- the every-minute backup will pick the message up
end $$;

create or replace function private.kick_push_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.kick_push();
  return null;
end $$;

create trigger push_outbox_kick after insert on private.push_outbox
  for each statement execute function private.kick_push_trigger();

-- ---------------------------------------------------------------- 2. subscriptions (one per phone/browser)

-- sub: {"endpoint": "https://…", "keys": {"p256dh": "…", "auth": "…"}}
-- The owner/staff of the shop are saved as the shop's own phones; anyone else must be a customer with a profile.
create or replace function public.save_push_subscription(p_shop uuid, p_sub jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ep text := p_sub->>'endpoint'; k1 text := p_sub->'keys'->>'p256dh'; k2 text := p_sub->'keys'->>'auth';
  acct uuid; usr uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in: Please open the app again' using errcode = '42501'; end if;
  perform private.hit('push:' || auth.uid(), 20, 3600);
  if ep is null or ep !~ '^https://[^\s]+$' or length(ep) > 1000 then raise exception 'bad_request: Bad notification address' using errcode = 'P0001'; end if;
  if coalesce(k1, '') !~ '^[A-Za-z0-9_-]{40,200}=*$' or coalesce(k2, '') !~ '^[A-Za-z0-9_-]{10,100}=*$' then
    raise exception 'bad_request: Bad notification keys' using errcode = 'P0001'; end if;
  if private.my_shop() = p_shop then
    usr := (select user_id from private.me());
  else
    acct := (private.my_account(p_shop, false)).id;
  end if;
  insert into public.push_subscriptions(shop_id, account_id, user_id, endpoint, p256dh, auth)
  values (p_shop, acct, usr, ep, k1, k2)
  on conflict (endpoint) do update set shop_id = excluded.shop_id, account_id = excluded.account_id, user_id = excluded.user_id,
    p256dh = excluded.p256dh, auth = excluded.auth, failures = 0;
  return jsonb_build_object('ok', true, 'for', case when usr is not null then 'owner' else 'customer' end);
end $$;

-- Only the person who saved it (or the shop) can remove it; knowing the address is enough proof here.
create or replace function public.delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint
    and (account_id in (select private.my_account_ids()) or user_id = (select user_id from private.me()))
$$;

-- ---------------------------------------------------------------- 3. back-in-stock alerts

create or replace function public.add_stock_alert(p_shop uuid, p_product uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.customer_accounts := private.my_account(p_shop, false);
begin
  perform private.hit('alert:' || a.id, 30, 3600);
  if not exists (select 1 from public.products where id = p_product and shop_id = p_shop and is_public and not deleted) then
    raise exception 'not_found: Item not found' using errcode = 'P0001'; end if;
  if (select count(*) from public.stock_alerts where account_id = a.id and notified_at is null) >= 20 then
    raise exception 'too_many: You can ask for 20 items at a time' using errcode = 'P0001'; end if;
  insert into public.stock_alerts(shop_id, account_id, product_id) values (p_shop, a.id, p_product) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.remove_stock_alert(p_shop uuid, p_product uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.stock_alerts where shop_id = p_shop and product_id = p_product and notified_at is null
    and account_id in (select private.my_account_ids())
$$;

create or replace function public.my_stock_alerts(p_shop uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('product_id', s.product_id, 'created_at', s.created_at, 'notified_at', s.notified_at)
                            order by s.created_at desc), '[]')
  from public.stock_alerts s where s.shop_id = p_shop and s.account_id in (select private.my_account_ids())
    and (s.notified_at is null or s.notified_at > now() - interval '7 days')
$$;

-- Items asked for that can be ordered again: one message each, alert marked done.
create or replace function private.queue_stock_alerts() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    select sa.id, sa.shop_id, sa.account_id, p.id as product_id, p.name_en, p.name_hi
    from public.stock_alerts sa
    join public.products p on p.id = sa.product_id and p.is_public and not p.deleted
    join public.shop_settings s on s.shop_id = p.shop_id
    where sa.notified_at is null
      and private.availability_label(private.available_qty(p, s), private.few_left_level(p), true) <> 'out'
    for update of sa skip locked
  loop
    insert into private.push_outbox(shop_id, account_id, kind, payload)
    values (r.shop_id, r.account_id, 'back_in_stock', jsonb_build_object('product_id', r.product_id, 'name_en', r.name_en, 'name_hi', r.name_hi));
    update public.stock_alerts set notified_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- 4. for the Edge Function only (service role)

-- Take up to p_limit waiting messages with everyone they go to. Each message is tried at most 5 times.
create or replace function public.push_take(p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare out jsonb;
begin
  perform private.queue_stock_alerts();
  with picked as (
    select o.* from private.push_outbox o
    where o.sent_at is null and o.attempts < 5 and o.created_at > now() - interval '1 day'
    order by o.id limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), bumped as (
    update private.push_outbox x set attempts = x.attempts + 1 from picked where x.id = picked.id returning x.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'kind', b.kind, 'payload', b.payload,
      'lang', coalesce((select a.lang from public.customer_accounts a where a.id = b.account_id),
                       (select sh.default_language from public.shops sh where sh.id = b.shop_id), 'en'),
      'shop_name', (select sh.name from public.shops sh where sh.id = b.shop_id),
      'to_owner', b.to_owner,
      'subs', coalesce((select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
                        from public.push_subscriptions ps
                        where ps.shop_id = b.shop_id
                          and ((b.to_owner and ps.user_id is not null) or (not b.to_owner and ps.account_id = b.account_id))), '[]')
    ) order by b.id), '[]') into out
  from bumped b;
  return out;
end $$;

-- results: {"sent": [outbox ids], "gone": [subscription ids the push service says no longer exist], "failed": [subscription ids]}
create or replace function public.push_done(p_results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.push_outbox set sent_at = now()
  where id in (select (x)::bigint from jsonb_array_elements_text(coalesce(p_results->'sent', '[]')) x);
  delete from public.push_subscriptions
  where id in (select (x)::uuid from jsonb_array_elements_text(coalesce(p_results->'gone', '[]')) x);
  update public.push_subscriptions set failures = failures + 1
  where id in (select (x)::uuid from jsonb_array_elements_text(coalesce(p_results->'failed', '[]')) x);
  update public.push_subscriptions set last_ok_at = now(), failures = 0
  where id in (select (x)::uuid from jsonb_array_elements_text(coalesce(p_results->'ok', '[]')) x);
  delete from public.push_subscriptions where failures >= 10;
  delete from private.push_outbox where created_at < now() - interval '7 days';
end $$;

-- ---------------------------------------------------------------- grants

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('save_push_subscription','delete_push_subscription','add_stock_alert',
             'remove_stock_alert','my_stock_alerts','push_take','push_done') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('push_take','push_done') then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- Backup: try sending every minute (needs both pg_cron and pg_net; quietly skipped otherwise).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    create extension if not exists pg_cron;
    perform cron.schedule('send-push', '* * * * *', 'select private.kick_push()');
  end if;
end $$;
