-- Undo 0012_abuse_guard. Orders already rejected by a block stay rejected; slot counts already given back stay given back.
drop trigger if exists orders_guard on public.orders;
drop trigger if exists orders_free_slot on public.orders;
drop function if exists public.owner_get_order_guard();
drop function if exists public.owner_save_order_guard(jsonb);
drop function if exists public.owner_block_customer(uuid, text);
drop function if exists public.owner_unblock_customer(uuid);
drop function if exists private.order_guard_check();
drop function if exists private.free_slot();
drop function if exists private.blocked_json(uuid);
drop function if exists private.guard_settings(uuid);
drop function if exists private.is_regular(uuid, uuid, text);
drop function if exists private.open_pickup(text);
drop table if exists private.customer_blocks;
drop table if exists private.order_guard;
