-- 0004_default_shop: the customer app asks "which shop is this?" instead of needing a shop id setting.
-- Returns the shop that claimed this cloud project (see claim_shop), once its online settings exist.
create or replace function public.get_default_shop() returns uuid language sql stable security definer set search_path = '' as $$
  select i.claimed_shop from private.instance i
  where exists (select 1 from public.shop_settings s where s.shop_id = i.claimed_shop)
$$;
revoke all on function public.get_default_shop() from public;
grant execute on function public.get_default_shop() to anon, authenticated;
