-- 0012_abuse_guard: protection against spam orders.
--
-- Guest accounts cost nothing to make and the phone number is typed, not checked, so the per-account and
-- per-phone rate limits in place_order (0005) can be got around by a script. This adds limits that hold
-- even then, checked by a trigger on every new order so place_order itself does not change:
--
-- 1. Open orders per customer: a customer (same account OR same phone) can have at most N pickup orders
--    open and not paid online at once (default 2). Collect or cancel one to place another.
-- 2. Open orders from new customers, shop-wide: customers who have never collected an order can have at
--    most M open unpaid pickup orders between them (default 10). A flood of fake orders fills this cap,
--    not the shop: regulars (anyone with a collected order) can still order. Online-paid orders don't count.
-- 3. Blocked customers: the owner can block the customer of an order. That blocks both the phone number
--    and the guest account, and rejects their other open orders (not ones already paid online).
--
-- Also: a pickup slot's place is given back when its order is rejected or cancelled. Before this, a
-- rejected order kept its place, so rejecting spam orders did not free the pickup times.

-- ---------------------------------------------------------------- tables (private: only reached through functions)

create table private.order_guard (
  shop_id uuid primary key references public.shops(id),
  max_open_per_customer integer not null default 2 check (max_open_per_customer between 1 and 20),
  max_open_new_customers integer not null default 10 check (max_open_new_customers between 1 and 500),
  updated_at timestamptz not null default now()
);

create table private.customer_blocks (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  phone text not null default '',
  account_id uuid references public.customer_accounts(id) on delete set null,
  name text not null default '' check (length(name) <= 60),
  reason text not null default '' check (length(reason) <= 200),
  blocked_at timestamptz not null default now(),
  blocked_by uuid
);
create index customer_blocks_phone on private.customer_blocks(shop_id, phone);
create index customer_blocks_account on private.customer_blocks(account_id);

revoke all on private.order_guard, private.customer_blocks from public, anon, authenticated;

-- ---------------------------------------------------------------- helpers

create or replace function private.open_pickup(p_status text) returns boolean language sql immutable as
  $$ select p_status in ('placed','accepted','packing','awaiting_confirmation','ready') $$;

-- Has this customer (account or phone) ever collected an order here?
create or replace function private.is_regular(p_shop uuid, p_account uuid, p_phone text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders r where r.shop_id = p_shop and r.status in ('collected','verified')
                 and (r.account_id = p_account or (p_phone <> '' and r.contact_phone = p_phone)))
$$;

create or replace function private.guard_settings(p_shop uuid) returns private.order_guard
language plpgsql security definer set search_path = '' as $$
declare g private.order_guard;
begin
  insert into private.order_guard(shop_id) values (p_shop) on conflict do nothing;
  select * into g from private.order_guard where shop_id = p_shop;
  return g;
end $$;

-- ---------------------------------------------------------------- the check on every new order

create or replace function private.order_guard_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare g private.order_guard; n integer;
begin
  if exists (select 1 from private.customer_blocks b where b.shop_id = new.shop_id
             and (b.account_id = new.account_id or (b.phone <> '' and b.phone = new.contact_phone))) then
    raise exception 'blocked: This shop is not taking online orders from you. Please talk to the shop.' using errcode = 'P0001';
  end if;
  if new.kind <> 'pickup' then return new; end if;   -- scan & pay already allows one open cart (0005)

  g := private.guard_settings(new.shop_id);

  -- one order at a time per customer, so two quick orders can't both slip under the limit
  perform pg_advisory_xact_lock(hashtextextended('order_guard:' || new.shop_id || ':' || new.contact_phone, 0));
  select count(*) into n from public.orders o
  where o.shop_id = new.shop_id and o.kind = 'pickup' and private.open_pickup(o.status) and o.paid_online_at is null
    and (o.account_id = new.account_id or o.contact_phone = new.contact_phone);
  if n >= g.max_open_per_customer then
    raise exception 'too_many_open: You already have % open orders. Please collect or cancel one before placing another.', n using errcode = 'P0001';
  end if;

  if not private.is_regular(new.shop_id, new.account_id, new.contact_phone) then
    perform pg_advisory_xact_lock(hashtextextended('order_guard_new:' || new.shop_id, 0));
    select count(*) into n from public.orders o
    where o.shop_id = new.shop_id and o.kind = 'pickup' and private.open_pickup(o.status) and o.paid_online_at is null
      and not private.is_regular(o.shop_id, o.account_id, o.contact_phone);
    if n >= g.max_open_new_customers then
      raise exception 'busy_new: The shop has a lot of orders from new customers right now. Please try again a little later, or call the shop.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger orders_guard before insert on public.orders for each row execute function private.order_guard_check();

-- ---------------------------------------------------------------- give the slot back when an order is rejected or cancelled

create or replace function private.free_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'pickup' and new.slot_start is not null and new.status in ('rejected','cancelled') and private.open_pickup(old.status) then
    update public.pickup_slots set booked = greatest(booked - 1, 0) where shop_id = new.shop_id and slot_start = new.slot_start;
  end if;
  return null;
end $$;
create trigger orders_free_slot after update of status on public.orders for each row execute function private.free_slot();

-- ---------------------------------------------------------------- owner: limits and the blocked list

create or replace function private.blocked_json(p_shop uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'phone', b.phone, 'name', b.name, 'reason', b.reason, 'blocked_at', b.blocked_at)
                            order by b.blocked_at desc), '[]')
  from private.customer_blocks b where b.shop_id = p_shop
$$;

create or replace function public.owner_get_order_guard() returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); g private.order_guard := private.guard_settings(sid);
begin
  return jsonb_build_object('max_open_per_customer', g.max_open_per_customer, 'max_open_new_customers', g.max_open_new_customers,
    'blocked', private.blocked_json(sid));
end $$;

create or replace function public.owner_save_order_guard(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); g private.order_guard := private.guard_settings(sid);
begin
  begin
    g.max_open_per_customer := coalesce((p->>'max_open_per_customer')::integer, g.max_open_per_customer);
    g.max_open_new_customers := coalesce((p->>'max_open_new_customers')::integer, g.max_open_new_customers);
  exception when others then raise exception 'bad_request: Please enter whole numbers' using errcode = 'P0001';
  end;
  if g.max_open_per_customer not between 1 and 20 then raise exception 'bad_request: Open orders per customer must be 1 to 20' using errcode = 'P0001'; end if;
  if g.max_open_new_customers not between 1 and 500 then raise exception 'bad_request: Orders from new customers must be 1 to 500' using errcode = 'P0001'; end if;
  update private.order_guard set max_open_per_customer = g.max_open_per_customer, max_open_new_customers = g.max_open_new_customers,
    updated_at = now() where shop_id = sid;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'order_guard', sid::text, 'order_limits_changed',
    jsonb_build_object('max_open_per_customer', g.max_open_per_customer, 'max_open_new_customers', g.max_open_new_customers),
    (select user_id from private.me()));
  return public.owner_get_order_guard();
end $$;

-- Block the customer of this order (owner or staff, from the order screen): their phone and their guest account.
-- Their other open orders are rejected, except ones already paid online (hand those over or refund them as usual).
create or replace function public.owner_block_customer(p_order uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders := private.shop_order_for_update(p_order); x public.orders; n integer := 0;
  why text := left(btrim(coalesce(p_reason, '')), 200);
begin
  if not exists (select 1 from private.customer_blocks b where b.shop_id = o.shop_id and b.account_id = o.account_id
                 and b.phone = o.contact_phone) then
    insert into private.customer_blocks(shop_id, phone, account_id, name, reason, blocked_by)
    values (o.shop_id, o.contact_phone, o.account_id, left(o.contact_name, 60), why, (select user_id from private.me()));
  end if;
  for x in select * from public.orders where shop_id = o.shop_id
      and (account_id = o.account_id or (o.contact_phone <> '' and contact_phone = o.contact_phone))
      and paid_online_at is null
      and (private.open_pickup(status) or status in ('awaiting_payment','payment_claimed'))
      order by id for update loop
    update public.orders set status = 'rejected', updated_at = now(), reject_reason = 'The shop cancelled this order' where id = x.id;
    perform private.release(x.id);
    perform private.log_event(x, coalesce(private.my_role(), 'owner'), 'status', x.status, 'rejected', 'Customer blocked' || case when why <> '' then ': ' || why else '' end);
    n := n + 1;
  end loop;
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), o.shop_id, 'customer_block', o.id::text, 'customer_blocked',
    jsonb_build_object('order_no', o.order_no, 'reason', why, 'orders_rejected', n), (select user_id from private.me()));
  return jsonb_build_object('rejected', n, 'order', private.order_json(o.id, true));
end $$;

-- Unblock (owner only): removes every block on that phone number, and the block itself.
create or replace function public.owner_unblock_customer(p_block uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); b private.customer_blocks;
begin
  select * into b from private.customer_blocks where id = p_block and shop_id = sid;
  if not found then raise exception 'not_found: Already unblocked' using errcode = 'P0001'; end if;
  delete from private.customer_blocks where shop_id = sid and (id = b.id or (b.phone <> '' and phone = b.phone)
    or (b.account_id is not null and account_id = b.account_id));
  insert into public.audit_log(id, shop_id, entity, entity_id, action, after, user_id)
  values (gen_random_uuid(), sid, 'customer_block', b.id::text, 'customer_unblocked', jsonb_build_object('phone', b.phone), (select user_id from private.me()));
  return private.blocked_json(sid);
end $$;

-- ---------------------------------------------------------------- grants

revoke all on function private.order_guard_check(), private.free_slot(), private.is_regular(uuid, uuid, text),
  private.guard_settings(uuid), private.blocked_json(uuid) from public, anon, authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('owner_get_order_guard','owner_save_order_guard','owner_block_customer','owner_unblock_customer') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
