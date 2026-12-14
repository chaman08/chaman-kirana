-- 0013_trust: customers signed in with Google are trusted more, guests less, and no-shows must pay first.
--
-- 1. Google: a customer whose sign-in includes Google (linked to their guest account, or signed in with it)
--    is remembered on their account (customer_accounts.google_at) and counts as a regular: the usual open-order
--    limit applies and they never use up the shared new-customer places. Email sign-in does NOT count, because
--    anyone can make email accounts.
-- 2. Guests (no Google, never collected an order) may have only max_open_per_guest open orders (default 1).
-- 3. No-shows: an order that was ready but never collected (it expired from "ready") is a no-show. After
--    prepay_after_no_shows of them (default 2; 0 = off) in the last 60 days and since the customer's last collected
--    order, a new order starts as "awaiting_prepayment": the shop does not see it until it is paid online through
--    the payment company (Razorpay/Cashfree), and it is let go after 20 minutes unpaid. Paying turns it into a
--    normal new order for the shop, already paid. If the shop has no payment company set up, such customers
--    are told to order at the shop instead. A self-declared "I paid by UPI" never counts as paying first.
--
-- Older functions that change are kept under another name and called from the new ones (as 0009 did),
-- so the .down file only has to put them back.

-- ---------------------------------------------------------------- columns and the new status

alter table public.customer_accounts add column google_at timestamptz;
alter table private.order_guard
  add column max_open_per_guest integer not null default 1 check (max_open_per_guest between 1 and 20),
  add column prepay_after_no_shows integer not null default 2 check (prepay_after_no_shows between 0 and 10);

alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status in (
  'placed','accepted','packing','awaiting_confirmation','ready','collected',
  'awaiting_payment','payment_claimed','verified',
  'awaiting_prepayment',
  'rejected','cancelled','expired'));

-- ---------------------------------------------------------------- helpers

-- Does the caller's sign-in include Google? (Supabase lists the sign-in methods in the token's app_metadata.)
create or replace function private.has_google() returns boolean language sql stable as
  $$ select coalesce((auth.jwt() -> 'app_metadata' -> 'providers') ? 'google', false) $$;

create or replace function private.open_pickup(p_status text) returns boolean language sql immutable as
  $$ select p_status in ('awaiting_prepayment','placed','accepted','packing','awaiting_confirmation','ready') $$;

-- A regular: has collected an order here (by account or phone), or has signed in with Google (by account only:
-- a phone number is typed, so it can't prove Google).
create or replace function private.is_regular(p_shop uuid, p_account uuid, p_phone text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders r where r.shop_id = p_shop and r.status in ('collected','verified')
                 and (r.account_id = p_account or (p_phone <> '' and r.contact_phone = p_phone)))
      or exists (select 1 from public.customer_accounts a where a.id = p_account and a.google_at is not null)
$$;

-- Orders that were ready but never collected, in the last 60 days and since this customer last collected one.
create or replace function private.no_shows(p_shop uuid, p_account uuid, p_phone text) returns integer
language sql stable security definer set search_path = '' as $$
  with mine as (
    select o.id, o.status, o.collected_at from public.orders o
    where o.shop_id = p_shop and o.kind = 'pickup' and (o.account_id = p_account or (coalesce(p_phone, '') <> '' and o.contact_phone = p_phone))
  )
  select count(distinct e.order_id)::integer from public.order_events e join mine m on m.id = e.order_id
  where e.kind = 'status' and e.from_status = 'ready' and e.to_status = 'expired' and e.at > now() - interval '60 days'
    and e.at > coalesce((select max(collected_at) from mine where status = 'collected'), '-infinity'::timestamptz)
$$;

-- ---------------------------------------------------------------- the check on every new order (replaces 0012's)

create or replace function private.order_guard_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare g private.order_guard; n integer; lim integer; regular boolean; ns integer; gw text;
begin
  if exists (select 1 from private.customer_blocks b where b.shop_id = new.shop_id
             and (b.account_id = new.account_id or (b.phone <> '' and b.phone = new.contact_phone))) then
    raise exception 'blocked: This shop is not taking online orders from you. Please talk to the shop.' using errcode = 'P0001';
  end if;
  if new.kind <> 'pickup' then return new; end if;   -- scan & pay already allows one open cart (0005)

  g := private.guard_settings(new.shop_id);
  if private.has_google() then
    update public.customer_accounts set google_at = coalesce(google_at, now()) where id = new.account_id;
  end if;
  regular := private.is_regular(new.shop_id, new.account_id, new.contact_phone);

  -- one order at a time per customer, so two quick orders can't both slip under the limit
  perform pg_advisory_xact_lock(hashtextextended('order_guard:' || new.shop_id || ':' || new.contact_phone, 0));
  select count(*) into n from public.orders o
  where o.shop_id = new.shop_id and o.kind = 'pickup' and private.open_pickup(o.status) and o.paid_online_at is null
    and (o.account_id = new.account_id or o.contact_phone = new.contact_phone);
  lim := case when regular then g.max_open_per_customer else least(g.max_open_per_guest, g.max_open_per_customer) end;
  if n >= lim then
    if regular then
      raise exception 'too_many_open: You already have % open orders. Please collect or cancel one before placing another.', n using errcode = 'P0001';
    end if;
    raise exception 'guest_limit: Without Google sign-in you can have % open order(s) at a time. Collect or cancel it, or sign in with Google.', lim
      using errcode = 'P0001';
  end if;

  if not regular then
    perform pg_advisory_xact_lock(hashtextextended('order_guard_new:' || new.shop_id, 0));
    select count(*) into n from public.orders o
    where o.shop_id = new.shop_id and o.kind = 'pickup' and private.open_pickup(o.status) and o.paid_online_at is null
      and not private.is_regular(o.shop_id, o.account_id, o.contact_phone);
    if n >= g.max_open_new_customers then
      raise exception 'busy_new: The shop has a lot of orders from new customers right now. Please try again a little later, or call the shop.' using errcode = 'P0001';
    end if;
  end if;

  -- missed pickups: pay first
  if g.prepay_after_no_shows > 0 then
    ns := private.no_shows(new.shop_id, new.account_id, new.contact_phone);
    if ns >= g.prepay_after_no_shows then
      select payment_gateway into gw from public.shop_settings where shop_id = new.shop_id;
      if coalesce(gw, 'none') = 'none' then
        raise exception 'prepay_unavailable: % earlier orders were not collected, so this shop needs payment first, which it can''t take online yet. Please order at the shop.', ns
          using errcode = 'P0001';
      end if;
      new.status := 'awaiting_prepayment';
      new.payment_choice := 'upi_now';
      new.expires_at := least(new.expires_at, now() + interval '20 minutes');
    end if;
  end if;
  return new;
end $$;

-- A slot's place comes back when its order is rejected or cancelled, or when an unpaid pay-first order lapses.
create or replace function private.free_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'pickup' and new.slot_start is not null and private.open_pickup(old.status)
     and (new.status in ('rejected','cancelled') or (new.status = 'expired' and old.status = 'awaiting_prepayment')) then
    update public.pickup_slots set booked = greatest(booked - 1, 0) where shop_id = new.shop_id and slot_start = new.slot_start;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- pay-first orders: start, confirm, cancel, lapse

alter function public.payment_start(uuid) set schema private;
alter function private.payment_start(uuid) rename to payment_start_0009;
create function public.payment_start(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders; s public.shop_settings; g public.gateway_payments; shop_name text;
begin
  select * into o from public.orders where id = p_order;
  if not found or o.status <> 'awaiting_prepayment' then return private.payment_start_0009(p_order); end if;
  o := private.my_order_for_update(p_order);   -- only the customer's own order
  s := private.settings(o.shop_id);
  if s.payment_gateway = 'none' then
    raise exception 'gateway_off: Online payment is not switched on in this shop' using errcode = 'P0001'; end if;
  if o.paid_online_at is not null or exists (select 1 from public.gateway_payments where order_id = o.id and status = 'paid') then
    raise exception 'already_paid: This order is already paid' using errcode = 'P0001'; end if;
  if o.grand_total <= 0 then raise exception 'bad_state: Nothing to pay' using errcode = 'P0001'; end if;
  perform private.hit('pay:' || o.account_id, 12, 3600);
  perform private.hit('pay_phone:' || o.contact_phone, 12, 3600);

  select * into g from public.gateway_payments
  where order_id = o.id and status = 'created' and gateway = s.payment_gateway and amount = o.grand_total
    and created_at > now() - interval '30 minutes'
  order by created_at desc limit 1;
  if not found then
    insert into public.gateway_payments(shop_id, order_id, gateway, amount) values (o.shop_id, o.id, s.payment_gateway, o.grand_total)
    returning * into g;
  end if;
  -- keep the slot and the items while the customer is in the payment window
  update public.orders set expires_at = greatest(expires_at, now() + interval '15 minutes'), updated_at = now() where id = o.id;
  update public.stock_reservations set expires_at = greatest(expires_at, now() + interval '15 minutes') where order_id = o.id and status = 'active';
  select name into shop_name from public.shops where id = o.shop_id;
  return jsonb_build_object('payment_id', g.id, 'gateway', g.gateway, 'amount', g.amount, 'order_id', o.id, 'order_no', o.order_no,
    'kind', o.kind, 'name', o.contact_name, 'phone', o.contact_phone, 'shop_name', coalesce(shop_name, ''),
    'gateway_order_id', g.gateway_order_id, 'checkout_ref', g.checkout_ref);
end $$;

alter function public.payment_confirm(text, text, text, bigint, text) set schema private;
alter function private.payment_confirm(text, text, text, bigint, text) rename to payment_confirm_0009;
create function public.payment_confirm(p_gateway text, p_gateway_order text, p_gateway_payment text, p_amount bigint, p_method text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.gateway_payments; o public.orders; ref text := left(coalesce(p_gateway_payment, ''), 80);
begin
  select * into g from public.gateway_payments where gateway = p_gateway and gateway_order_id = p_gateway_order for update;
  if found then select * into o from public.orders where id = g.order_id for update; end if;
  if g.id is null or o.status is distinct from 'awaiting_prepayment' or g.status in ('paid','refund_needed','refunded') or ref = '' then
    return private.payment_confirm_0009(p_gateway, p_gateway_order, p_gateway_payment, p_amount, p_method);
  end if;

  update public.gateway_payments set gateway_payment_id = ref, method = left(coalesce(p_method, ''), 30), paid_at = now(), updated_at = now()
  where id = g.id;
  if p_amount is distinct from g.amount or g.amount <> o.grand_total then
    perform private.refund_needed(g.id, format('Paid %s paise but the order is %s paise', p_amount, o.grand_total));
    return jsonb_build_object('result', 'refund_needed', 'order_id', o.id);
  end if;

  -- paid first: now it is a normal new order for the shop, already paid, kept for a few days like other paid orders
  update public.orders set status = 'placed', upi_ref = left(ref, 40), paid_claimed_at = now(), paid_online_at = now(),
    expires_at = greatest(coalesce(slot_end, now()), now()) + interval '3 days', updated_at = now()
  where id = o.id;
  update public.stock_reservations set expires_at = greatest(expires_at, now() + interval '3 days') where order_id = o.id and status = 'active';
  perform private.log_event(o, 'customer', 'status', 'awaiting_prepayment', 'placed', 'Paid first online',
    jsonb_build_object('gateway', g.gateway, 'payment_ref', ref, 'amount', g.amount));
  update public.gateway_payments set status = 'paid', updated_at = now() where id = g.id;
  return jsonb_build_object('result', 'paid', 'order_id', o.id);
end $$;

alter function public.cancel_my_order(uuid, text) set schema private;
alter function private.cancel_my_order(uuid, text) rename to cancel_my_order_0002;
create function public.cancel_my_order(p_order uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.my_order_for_update(p_order);
begin
  if o.status <> 'awaiting_prepayment' then return private.cancel_my_order_0002(p_order, p_reason); end if;
  update public.orders set status = 'cancelled', cancel_reason = left(coalesce(p_reason, ''), 200), updated_at = now() where id = o.id;
  perform private.release(o.id);
  -- the shop never saw it, so no message to the shop
  perform private.log_event(o, 'system', 'status', o.status, 'cancelled', 'Cancelled before paying');
  return private.order_json(o.id, false);
end $$;

alter function private.expire_due(uuid) rename to expire_due_0002;
create function private.expire_due(p_shop uuid default null) returns integer language plpgsql security definer set search_path = '' as $$
declare o public.orders; n integer := 0;
begin
  for o in select * from public.orders where status = 'awaiting_prepayment' and expires_at <= now()
      and (p_shop is null or shop_id = p_shop) for update skip locked loop
    update public.orders set status = 'expired', updated_at = now() where id = o.id;
    perform private.release(o.id);
    perform private.log_event(o, 'system', 'status', o.status, 'expired', 'Not paid in time');
    n := n + 1;
  end loop;
  return n + private.expire_due_0002(p_shop);
end $$;

-- the owner sees how many pickups this customer has missed
alter function private.order_json(uuid, boolean) rename to order_json_0009;
create function private.order_json(p_order uuid, p_for_owner boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_json_0009(p_order, p_for_owner)
    || case when p_for_owner then jsonb_build_object('no_shows', (select private.no_shows(o.shop_id, o.account_id, o.contact_phone)
                                                                  from public.orders o where o.id = p_order))
       else '{}'::jsonb end
$$;

-- ---------------------------------------------------------------- customer: what applies to me (shown before ordering)

create or replace function public.my_order_rules(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.customer_accounts; g private.order_guard; regular boolean; google boolean; ns integer := 0; gw text;
begin
  if auth.uid() is null then raise exception 'not_signed_in: Please open the app again' using errcode = '42501'; end if;
  select * into a from public.customer_accounts where shop_id = p_shop and auth_user_id = auth.uid() and deleted_at is null;
  select * into g from private.order_guard where shop_id = p_shop;
  if g.shop_id is null then g.max_open_per_customer := 2; g.max_open_per_guest := 1; g.prepay_after_no_shows := 2; end if;
  google := private.has_google() or a.google_at is not null;
  regular := google or (a.id is not null and private.is_regular(p_shop, a.id, a.phone));
  if a.id is not null then ns := private.no_shows(p_shop, a.id, a.phone); end if;
  select payment_gateway into gw from public.shop_settings where shop_id = p_shop;
  return jsonb_build_object('google', google, 'regular', regular,
    'open_limit', case when regular then g.max_open_per_customer else least(g.max_open_per_guest, g.max_open_per_customer) end,
    'no_shows', ns, 'prepay', g.prepay_after_no_shows > 0 and ns >= g.prepay_after_no_shows,
    'prepay_available', coalesce(gw, 'none') <> 'none');
end $$;

-- ---------------------------------------------------------------- owner settings (replace 0012's, with the two new numbers)

create or replace function public.owner_get_order_guard() returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); g private.order_guard := private.guard_settings(sid);
begin
  return jsonb_build_object('max_open_per_customer', g.max_open_per_customer, 'max_open_new_customers', g.max_open_new_customers,
    'max_open_per_guest', g.max_open_per_guest, 'prepay_after_no_shows', g.prepay_after_no_shows,
    'blocked', private.blocked_json(sid));
end $$;

create or replace function public.owner_save_order_guard(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); g private.order_guard := private.guard_settings(sid);
begin
  begin
    g.max_open_per_customer := coalesce((p->>'max_open_per_customer')::integer, g.max_open_per_customer);
    g.max_open_new_customers := coalesce((p->>'max_open_new_customers')::integer, g.max_open_new_customers);
    g.max_open_per_guest := coalesce((p->>'max_open_per_guest')::integer, g.max_open_per_guest);
    g.prepay_after_no_shows := coalesce((p->>'prepay_after_no_shows')::integer, g.prepay_after_no_shows);
  exception when others then raise exception 'bad_request: Please enter whole numbers' using errcode = 'P0001';
  end;
  if g.max_open_per_customer not between 1 and 20 then raise exception 'bad_request: Open orders per customer must be 1 to 20' using errcode = 'P0001'; end if;
  if g.max_open_new_customers not between 1 and 500 then raise exception 'bad_request: Orders from new customers must be 1 to 500' using errcode = 'P0001'; end if;
  if g.max_open_per_guest not between 1 and 20 then raise exception 'bad_request: Open orders per guest must be 1 to 20' using errcode = 'P0001'; end if;
  if g.prepay_after_no_shows not between 0 and 10 then raise exception 'bad_request: Missed pickups must be 0 to 10' using errcode = 'P0001'; end if;
  update private.order_guard set max_open_per_customer = g.max_open_per_customer, max_open_new_customers = g.max_open_new_customers,
    max_open_per_guest = g.max_open_per_guest, prepay_after_no_shows = g.prepay_after_no_shows, updated_at = now()
  where shop_id = sid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'order_guard', sid::text, 'order_limits_changed',
    jsonb_build_object('max_open_per_customer', g.max_open_per_customer, 'max_open_new_customers', g.max_open_new_customers,
      'max_open_per_guest', g.max_open_per_guest, 'prepay_after_no_shows', g.prepay_after_no_shows),
    (select user_id from private.me()));
  return public.owner_get_order_guard();
end $$;

-- ---------------------------------------------------------------- grants

revoke all on function private.no_shows(uuid, uuid, text), private.payment_start_0009(uuid),
  private.payment_confirm_0009(text, text, text, bigint, text), private.cancel_my_order_0002(uuid, text)
  from public, anon, authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('payment_start','payment_confirm','cancel_my_order','my_order_rules') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = 'payment_confirm' then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
