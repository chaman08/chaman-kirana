-- 0009: online payment gateways (Razorpay and Cashfree), phase 8.
--
-- Off until BOTH are true: the owner picks a gateway in Online shop (shop_settings.payment_gateway, from 0002), and the
-- gateway's keys are set as Supabase function secrets (README "Online payments"). Until then nothing changes:
-- "I have paid" stays a claim the owner checks.
--
-- How a payment is proven: the customer's phone never says "paid". The Edge Function "payments" (secrets live only
-- there) creates the payment at the gateway, and later hears back from the gateway, either a webhook whose signature it
-- checks, or by asking the gateway's API itself. Only then does it call payment_confirm() here, as the service role.
--   scan & pay → the bill is made at once (status verified), exactly as if the owner had pressed "verify"
--   pickup     → the order is marked "paid online"; at the counter the owner only checks the pickup code
-- If the money arrives for an order that is closed, or for the wrong amount, nothing is billed and the payment is marked
-- "refund needed" for the owner, with a notification.
--
-- Additive and reversible (0009_payments.down.sql). Two existing functions get a thin wrapper; the originals are kept
-- (moved, not changed) and put back by the down file.

-- ---------------------------------------------------------------- tables

create table public.gateway_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  order_id uuid not null references public.orders(id),
  gateway text not null check (gateway in ('razorpay','cashfree')),
  amount bigint not null check (amount > 0),                         -- paise, fixed when the payment is started
  status text not null default 'created' check (status in ('created','paid','failed','refund_needed','refunded')),
  gateway_order_id text check (length(gateway_order_id) between 1 and 80),
  checkout_ref text check (length(checkout_ref) <= 400),             -- Cashfree session id (the customer's phone gets it anyway)
  gateway_payment_id text check (length(gateway_payment_id) between 1 and 80),
  method text not null default '' check (length(method) <= 30),     -- upi, card, netbanking, … as the gateway reports it
  problem text not null default '' check (length(problem) <= 300),
  note text not null default '' check (length(note) <= 300),        -- owner's note when refunding
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), paid_at timestamptz,
  unique (gateway, gateway_order_id),
  unique (gateway, gateway_payment_id)
);
create index gateway_payments_order on public.gateway_payments(order_id, created_at desc);
create index gateway_payments_shop on public.gateway_payments(shop_id, created_at desc);
alter table public.gateway_payments enable row level security;
-- No policies on purpose: nobody reads or writes this table directly, only through the functions below.

alter table public.orders add column paid_online_at timestamptz;

alter table public.order_events drop constraint order_events_kind_check;
alter table public.order_events add constraint order_events_kind_check
  check (kind in ('status','edit','payment_claim','reprice','note','payment'));

alter table private.push_outbox drop constraint push_outbox_kind_check;
alter table private.push_outbox add constraint push_outbox_kind_check check (kind in (
  'order_status','confirm_total','order_changed','new_order','order_cancelled','scan_paid','pickup_paid','back_in_stock',
  'new_complaint','complaint_reply','paid_online','refund_needed'));

-- ---------------------------------------------------------------- what customers and the owner see

-- The order's online payment: the paid one if any, otherwise the latest attempt that got an answer.
create or replace function private.payment_json(p_order uuid, p_for_owner boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', g.id, 'gateway', g.gateway, 'amount', g.amount, 'status', g.status, 'paid_at', g.paid_at,
           'payment_ref', g.gateway_payment_id, 'method', g.method)
         || case when p_for_owner then jsonb_build_object('problem', g.problem, 'note', g.note, 'gateway_order_id', g.gateway_order_id)
            else '{}'::jsonb end
  from public.gateway_payments g
  where g.order_id = p_order and g.status <> 'created'
  order by (g.status in ('paid','refund_needed','refunded')) desc, g.created_at desc
  limit 1
$$;

-- order_json (0002) gains "online_payment". The original is kept under another name and called as is.
alter function private.order_json(uuid, boolean) rename to order_json_0002;
create function private.order_json(p_order uuid, p_for_owner boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_json_0002(p_order, p_for_owner) || jsonb_build_object('online_payment', private.payment_json(p_order, p_for_owner))
$$;

-- ---------------------------------------------------------------- rules that protect a paid order

-- Once paid online, the total can't change (the customer paid exactly that).
create or replace function private.paid_online_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.paid_online_at is not null and new.grand_total <> old.grand_total then
    raise exception 'paid_online: This order is already paid online, so its total can''t change. Hand it over as it is, or reject it and refund the customer.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger orders_paid_online_guard before update of grand_total on public.orders
  for each row execute function private.paid_online_guard();

-- A paid order that is rejected, cancelled or expires: the money must go back. Mark it and tell the owner.
create or replace function private.refund_needed(g_id uuid, p_problem text) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.gateway_payments; o public.orders;
begin
  update public.gateway_payments set status = 'refund_needed', problem = left(p_problem, 300), updated_at = now()
  where id = g_id returning * into g;
  select * into o from public.orders where id = g.order_id;
  insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'refund_needed',
    jsonb_build_object('order_id', o.id, 'order_no', o.order_no, 'order_kind', o.kind, 'total', g.amount, 'name', o.contact_name));
end $$;

create or replace function private.paid_online_closed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare g public.gateway_payments;
begin
  if new.status in ('rejected','cancelled','expired') and new.status is distinct from old.status then
    for g in select * from public.gateway_payments where order_id = new.id and status = 'paid' loop
      perform private.refund_needed(g.id, 'Order ' || new.status || ' after it was paid online');
    end loop;
  end if;
  return null;
end $$;
create trigger orders_paid_online_closed after update of status on public.orders
  for each row execute function private.paid_online_closed();

-- Tell the owner when a pickup order is paid online (scan & pay needs no alert: the customer is at the exit).
create or replace function private.outbox_paid_online() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = new.order_id;
  insert into private.push_outbox(shop_id, to_owner, kind, payload) values (o.shop_id, true, 'paid_online',
    jsonb_build_object('order_id', o.id, 'order_no', o.order_no, 'order_kind', o.kind, 'total', o.grand_total, 'name', o.contact_name));
  return null;
end $$;
create trigger order_events_paid_online after insert on public.order_events
  for each row when (new.kind = 'payment' and new.actor = 'system') execute function private.outbox_paid_online();

-- Collecting an order that was paid online: the bill records that payment; nothing more is taken at the counter.
-- The 0002 function is moved to the private schema unchanged and called from here.
alter function public.owner_collect_order(uuid, text, jsonb) set schema private;
create function public.owner_collect_order(p_order uuid, p_code text, p_payments jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders; pays jsonb := p_payments;
begin
  select * into o from public.orders where id = p_order and shop_id = private.my_shop();
  if found and o.paid_online_at is not null then
    pays := jsonb_build_array(jsonb_build_object('method', 'upi', 'amount', o.grand_total));
  end if;
  return private.owner_collect_order(p_order, p_code, pays);
end $$;

-- ---------------------------------------------------------------- customer: start and look up a payment

-- Called by the Edge Function with the CUSTOMER's sign-in (so it is their order, checked here), before it talks to the gateway.
create or replace function public.payment_start(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.my_order_for_update(p_order); s public.shop_settings; g public.gateway_payments; shop_name text;
begin
  s := private.settings(o.shop_id);
  if s.payment_gateway = 'none' then
    raise exception 'gateway_off: Online payment is not switched on in this shop' using errcode = 'P0001'; end if;
  if o.kind = 'self_checkout' then
    if o.status not in ('awaiting_payment','payment_claimed') then raise exception 'bad_state: This cart is closed' using errcode = 'P0001'; end if;
  elsif not s.pay_now_enabled or o.payment_choice <> 'upi_now' or o.status <> 'ready' then
    raise exception 'bad_state: You can pay once the order is ready and the final amount is set' using errcode = 'P0001';
  end if;
  if o.paid_online_at is not null or exists (select 1 from public.gateway_payments where order_id = o.id and status = 'paid') then
    raise exception 'already_paid: This order is already paid' using errcode = 'P0001'; end if;
  if o.grand_total <= 0 then raise exception 'bad_state: Nothing to pay' using errcode = 'P0001'; end if;
  perform private.hit('pay:' || o.account_id, 12, 3600);
  perform private.hit('pay_phone:' || o.contact_phone, 12, 3600);

  -- Tapping "Pay" again soon after reuses the same gateway order (no duplicate orders at the gateway).
  select * into g from public.gateway_payments
  where order_id = o.id and status = 'created' and gateway = s.payment_gateway and amount = o.grand_total
    and created_at > now() - interval '30 minutes'
  order by created_at desc limit 1;
  if not found then
    insert into public.gateway_payments(shop_id, order_id, gateway, amount) values (o.shop_id, o.id, s.payment_gateway, o.grand_total)
    returning * into g;
  end if;
  -- Scan & pay: keep the items held while the customer is in the payment window.
  if o.kind = 'self_checkout' then
    update public.orders set expires_at = greatest(expires_at, now() + interval '15 minutes'), updated_at = now() where id = o.id;
    update public.stock_reservations set expires_at = greatest(expires_at, now() + interval '15 minutes') where order_id = o.id and status = 'active';
  end if;
  select name into shop_name from public.shops where id = o.shop_id;
  return jsonb_build_object('payment_id', g.id, 'gateway', g.gateway, 'amount', g.amount, 'order_id', o.id, 'order_no', o.order_no,
    'kind', o.kind, 'name', o.contact_name, 'phone', o.contact_phone, 'shop_name', coalesce(shop_name, ''),
    'gateway_order_id', g.gateway_order_id, 'checkout_ref', g.checkout_ref);
end $$;

-- "Did my payment go through?" Only for the customer who owns the order, or the shop's own staff.
create or replace function public.payment_lookup(p_payment uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g public.gateway_payments;
begin
  if auth.uid() is null then raise exception 'forbidden: Sign in first' using errcode = '42501'; end if;
  perform private.hit('paycheck:' || auth.uid(), 120, 3600);
  select g2.* into g from public.gateway_payments g2 join public.orders o on o.id = g2.order_id
  where g2.id = p_payment and (
    o.shop_id = private.my_shop()
    or exists (select 1 from public.customer_accounts a where a.id = o.account_id and a.auth_user_id = auth.uid() and a.deleted_at is null));
  if not found then raise exception 'not_found: Payment not found' using errcode = 'P0001'; end if;
  return jsonb_build_object('payment_id', g.id, 'order_id', g.order_id, 'gateway', g.gateway, 'status', g.status,
    'gateway_order_id', g.gateway_order_id, 'amount', g.amount);
end $$;

-- ---------------------------------------------------------------- server only (Edge Function, service role)

-- Record the gateway's order for an attempt. If two taps raced, the first one wins and both phones get that one.
create or replace function public.payment_attach(p_payment uuid, p_gateway_order text, p_checkout_ref text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g public.gateway_payments;
begin
  update public.gateway_payments set gateway_order_id = p_gateway_order, checkout_ref = p_checkout_ref, updated_at = now()
  where id = p_payment and gateway_order_id is null;
  select * into g from public.gateway_payments where id = p_payment;
  if not found then raise exception 'not_found: Payment not found' using errcode = 'P0001'; end if;
  return jsonb_build_object('gateway_order_id', g.gateway_order_id, 'checkout_ref', g.checkout_ref);
end $$;

-- The gateway says this payment succeeded (signature or API checked by the Edge Function). Safe to call many times.
create or replace function public.payment_confirm(p_gateway text, p_gateway_order text, p_gateway_payment text, p_amount bigint, p_method text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.gateway_payments; o public.orders; b public.bills; ref text := left(coalesce(p_gateway_payment, ''), 80);
begin
  if coalesce(p_gateway_order, '') = '' or ref = '' then raise exception 'bad_request: Missing payment ids' using errcode = 'P0001'; end if;
  select * into g from public.gateway_payments where gateway = p_gateway and gateway_order_id = p_gateway_order for update;
  if not found then return jsonb_build_object('result', 'unknown'); end if;
  if g.status in ('paid','refund_needed','refunded') then
    return jsonb_build_object('result', 'already', 'status', g.status, 'order_id', g.order_id); end if;

  select * into o from public.orders where id = g.order_id for update;
  update public.gateway_payments set gateway_payment_id = ref, method = left(coalesce(p_method, ''), 30), paid_at = now(), updated_at = now()
  where id = g.id;

  if p_amount is distinct from g.amount or g.amount <> o.grand_total then
    perform private.refund_needed(g.id, format('Paid %s paise but the bill is %s paise', p_amount, o.grand_total));
    return jsonb_build_object('result', 'refund_needed', 'order_id', o.id);
  end if;

  if o.kind = 'self_checkout' and o.status in ('awaiting_payment','payment_claimed','expired') then
    update public.orders set upi_ref = left(ref, 40), paid_claimed_at = coalesce(paid_claimed_at, now()), paid_online_at = now(), updated_at = now()
    where id = o.id returning * into o;
    b := private.bill_from_order(o, jsonb_build_array(jsonb_build_object('method', 'upi', 'amount', o.grand_total)));
    update public.orders set status = 'verified', verified_at = now(), bill_id = b.id, bill_no = b.bill_no, updated_at = now() where id = o.id;
    perform private.log_event(o, 'system', 'status', o.status, 'verified', 'Paid online',
      jsonb_build_object('gateway', g.gateway, 'payment_ref', ref, 'bill_no', b.bill_no));
  elsif o.kind = 'pickup' and o.status = 'ready' then
    -- Paid: keep it waiting for the customer for a few days instead of letting it expire at the end of the slot.
    update public.orders set upi_ref = left(ref, 40), paid_claimed_at = coalesce(paid_claimed_at, now()), paid_online_at = now(),
      expires_at = greatest(expires_at, now() + interval '3 days'), updated_at = now()
    where id = o.id returning * into o;
    update public.stock_reservations set expires_at = greatest(expires_at, now() + interval '3 days') where order_id = o.id and status = 'active';
    perform private.log_event(o, 'system', 'payment', o.status, o.status, 'Paid online',
      jsonb_build_object('gateway', g.gateway, 'payment_ref', ref, 'amount', g.amount));
  else
    perform private.refund_needed(g.id, 'Payment arrived when the order was ' || o.status);
    return jsonb_build_object('result', 'refund_needed', 'order_id', o.id);
  end if;

  update public.gateway_payments set status = 'paid', updated_at = now() where id = g.id;
  return jsonb_build_object('result', 'paid', 'order_id', o.id);
end $$;

-- The gateway says an attempt failed. The customer may still pay in the same window, so a later success still counts.
create or replace function public.payment_failed(p_gateway text, p_gateway_order text, p_reason text default '') returns void
language sql security definer set search_path = '' as $$
  update public.gateway_payments set status = 'failed', problem = left(coalesce(p_reason, ''), 300), updated_at = now()
  where gateway = p_gateway and gateway_order_id = p_gateway_order and status = 'created'
$$;

-- ---------------------------------------------------------------- owner

create or replace function public.owner_online_payments(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return jsonb_build_object(
    'needs_refund', (select count(*) from public.gateway_payments where shop_id = sid and status = 'refund_needed'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'order_id', g.order_id, 'order_no', o.order_no, 'kind', o.kind,
        'name', o.contact_name, 'phone', o.contact_phone, 'gateway', g.gateway, 'amount', g.amount, 'status', g.status,
        'payment_ref', g.gateway_payment_id, 'gateway_order_id', g.gateway_order_id, 'method', g.method, 'problem', g.problem,
        'note', g.note, 'created_at', g.created_at, 'paid_at', g.paid_at, 'bill_no', o.bill_no)
        order by (g.status = 'refund_needed') desc, g.created_at desc)
      from (select * from public.gateway_payments
            where shop_id = sid and status <> 'created'
              and (status = 'refund_needed' or created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 400)))
            order by created_at desc limit 300) g
      join public.orders o on o.id = g.order_id), '[]'));
end $$;

-- The owner refunded the money in the gateway's dashboard: record it (the gateway does the actual refund).
create or replace function public.owner_mark_refunded(p_payment uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); g public.gateway_payments; o public.orders;
begin
  update public.gateway_payments set status = 'refunded', note = left(btrim(coalesce(p_note, '')), 300), updated_at = now()
  where id = p_payment and shop_id = sid and status = 'refund_needed' returning * into g;
  if not found then raise exception 'not_found: No refund is waiting for this payment' using errcode = 'P0001'; end if;
  select * into o from public.orders where id = g.order_id;
  perform private.log_event(o, 'owner', 'note', o.status, o.status, '',
    jsonb_build_object('refunded', g.amount, 'payment_ref', g.gateway_payment_id, 'note', g.note));
  return private.payment_json(g.order_id, true);
end $$;

-- ---------------------------------------------------------------- grants

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('owner_collect_order','payment_start','payment_lookup','payment_attach',
             'payment_confirm','payment_failed','owner_online_payments','owner_mark_refunded') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('payment_attach','payment_confirm','payment_failed') then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
