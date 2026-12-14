-- 0011_owner_gate: the owner app asks "which shop owns this cloud?" before anyone signs in.
-- A phone that holds no shop, or a different shop, must then sign in with the owner account
-- (and gets the real shop from the cloud) instead of being able to set up its own.
-- Only the shop id is returned; it is already public through get_default_shop (0004).
create or replace function public.cloud_shop() returns uuid language sql stable security definer set search_path = '' as $$
  select claimed_shop from private.instance
$$;
revoke all on function public.cloud_shop() from public;
grant execute on function public.cloud_shop() to anon, authenticated;
