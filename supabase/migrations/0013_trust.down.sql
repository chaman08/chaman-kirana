-- Undo 0013_trust. Unpaid pay-first orders are closed (their slot and items are let go); paid ones are already normal orders.
-- The 0012 versions of the guard functions and the 0002/0009 functions that were wrapped are put back.

update public.orders set status = 'expired', updated_at = now() where status = 'awaiting_prepayment';
update public.stock_reservations r set status = 'released', updated_at = now()
  from public.orders o where o.id = r.order_id and r.status = 'active' and o.status = 'expired';

drop function if exists public.my_order_rules(uuid);

drop function if exists private.order_json(uuid, boolean);
alter function private.order_json_0009(uuid, boolean) rename to order_json;
drop function if exists private.expire_due(uuid);
alter function private.expire_due_0002(uuid) rename to expire_due;
drop function if exists public.cancel_my_order(uuid, text);
alter function private.cancel_my_order_0002(uuid, text) rename to cancel_my_order;
alter function private.cancel_my_order(uuid, text) set schema public;
drop function if exists public.payment_confirm(text, text, text, bigint, text);
alter function private.payment_confirm_0009(text, text, text, bigint, text) rename to payment_confirm;
alter function private.payment_confirm(text, text, text, bigint, text) set schema public;
drop function if exists public.payment_start(uuid);
alter function private.payment_start_0009(uuid) rename to payment_start;
alter function private.payment_start(uuid) set schema public;
revoke all on function public.cancel_my_order(uuid, text), public.payment_start(uuid), public.payment_confirm(text, text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.cancel_my_order(uuid, text), public.payment_start(uuid) to authenticated;
grant execute on function public.payment_confirm(text, text, text, bigint, text) to service_role;

-- 0012 versions
create or replace function private.open_pickup(p_status text) returns boolean language sql immutable as
  $$ select p_status in ('placed','accepted','packing','awaiting_confirmation','ready') $$;

create or replace function private.is_regular(p_shop uuid, p_account uuid, p_phone text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders r where r.shop_id = p_shop and r.status in ('collected','verified')
                 and (r.account_id = p_account or (p_phone <> '' and r.contact_phone = p_phone)))
$$;

create or replace function private.order_guard_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare g private.order_guard; n integer;
begin
  if exists (select 1 from private.customer_blocks b where b.shop_id = new.shop_id
             and (b.account_id = new.account_id or (b.phone <> '' and b.phone = new.contact_phone))) then
    raise exception 'blocked: This shop is not taking online orders from you. Please talk to the shop.' using errcode = 'P0001';
  end if;
  if new.kind <> 'pickup' then return new; end if;

  g := private.guard_settings(new.shop_id);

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

create or replace function private.free_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'pickup' and new.slot_start is not null and new.status in ('rejected','cancelled') and private.open_pickup(old.status) then
    update public.pickup_slots set booked = greatest(booked - 1, 0) where shop_id = new.shop_id and slot_start = new.slot_start;
  end if;
  return null;
end $$;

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

drop function if exists private.no_shows(uuid, uuid, text);
drop function if exists private.has_google();

alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status in (
  'placed','accepted','packing','awaiting_confirmation','ready','collected',
  'awaiting_payment','payment_claimed','verified',
  'rejected','cancelled','expired'));
alter table private.order_guard drop column max_open_per_guest, drop column prepay_after_no_shows;
alter table public.customer_accounts drop column google_at;
