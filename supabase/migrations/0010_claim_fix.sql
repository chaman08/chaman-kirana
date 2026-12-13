-- Fix: Supabase refuses an UPDATE without a WHERE clause on calls from the apps (its "safeupdate" guard),
-- so claim_shop failed with "UPDATE requires a WHERE clause" and "Start cloud backup" could not finish.
-- Same function as in 0001, with `where one` on its last update (private.instance has exactly one row).
-- Changes no data.

create or replace function public.claim_shop(p_shop jsonb, p_owner jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare inst private.instance; sid uuid := (p_shop->>'id')::uuid; uid uuid := auth.uid();
begin
  if uid is null or private.is_anonymous() then raise exception 'Sign in with your owner account first' using errcode = '42501'; end if;
  select * into inst from private.instance where one for update;
  if inst.claimed_by is not null then
    if inst.claimed_by = uid and inst.claimed_shop = sid then return jsonb_build_object('ok', true, 'shop_id', sid); end if;
    raise exception 'This cloud is already set up for another shop or account' using errcode = '42501';
  end if;
  if (p_owner->>'shop_id')::uuid is distinct from sid then raise exception 'Owner does not belong to this shop'; end if;
  perform private.push_row('shops', p_shop, sid, 'owner');
  perform private.push_row('users', p_owner || jsonb_build_object('auth_user_id', uid, 'role', 'owner', 'active', true, 'deleted', false), sid, 'owner');
  update private.instance set claimed_by = uid, claimed_shop = sid, claimed_at = now() where one;
  return jsonb_build_object('ok', true, 'shop_id', sid);
end $$;

revoke all on function public.claim_shop(jsonb, jsonb) from public, anon;
grant execute on function public.claim_shop(jsonb, jsonb) to authenticated;
