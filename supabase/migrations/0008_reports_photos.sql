-- Phase 7: online-order report and abandoned carts for the owner; product photos for the customer app.
--
-- Photos live in Supabase Storage, bucket "product-images" (public to read: they are pictures of products on sale).
-- Only the owner and staff of a shop can upload, change or remove files, and only inside their own shop's folder
-- ("<shop id>/<product id>-<time>.jpg"). The phone saves the path on the product, which syncs like any other change.

-- ---------------------------------------------------------------- report

create or replace function public.owner_online_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner(); f timestamptz; t timestamptz; out jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'bad_request: Choose a period of at most a year' using errcode = 'P0001'; end if;
  f := p_from::timestamp at time zone 'Asia/Kolkata';
  t := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';

  with o as (select * from public.orders where shop_id = sid and created_at >= f and created_at < t),
  done as (select * from o where status in ('collected','verified'))
  select jsonb_build_object(
    'pickup', (select jsonb_build_object(
        'placed', count(*),
        'collected', count(*) filter (where status = 'collected'),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'rejected', count(*) filter (where status = 'rejected'),
        'expired', count(*) filter (where status = 'expired'),
        'open', count(*) filter (where status not in ('collected','cancelled','rejected','expired')),
        'sales', coalesce(sum(grand_total) filter (where status = 'collected'), 0),
        'avg_ready_minutes', round(avg(extract(epoch from ready_at - created_at) / 60) filter (where ready_at is not null)))
      from o where kind = 'pickup'),
    'scan', (select jsonb_build_object(
        'started', count(*),
        'verified', count(*) filter (where status = 'verified'),
        'rejected', count(*) filter (where status = 'rejected'),
        'abandoned', count(*) filter (where status in ('cancelled','expired')),
        'open', count(*) filter (where status in ('awaiting_payment','payment_claimed')),
        'sales', coalesce(sum(grand_total) filter (where status = 'verified'), 0),
        'flagged', (select count(*) from public.order_checks k where k.order_id in (select id from o where kind = 'self_checkout') and k.flagged))
      from o where kind = 'self_checkout'),
    'customers', (select count(distinct account_id) from done),
    'returning', (select count(distinct d.account_id) from done d where exists (
        select 1 from public.orders p where p.account_id = d.account_id and p.status in ('collected','verified') and p.created_at < f)),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'orders', n) order by h), '[]') from (
        select extract(hour from created_at at time zone 'Asia/Kolkata')::int h, count(*) n from o group by 1) x),
    'top_items', (select coalesce(jsonb_agg(to_jsonb(x) order by x.amount desc), '[]') from (
        select i.product_id, max(i.name_en) name_en, max(i.name_hi) name_hi, max(i.unit) unit, bool_or(i.is_loose) is_loose,
               sum(coalesce(i.final_qty, i.requested_qty)) qty, sum(i.line_total) amount
        from public.order_items i join done d on d.id = i.order_id
        where coalesce(i.final_qty, i.requested_qty) > 0
        group by i.product_id order by sum(i.line_total) desc limit 10) x),
    'complaints', jsonb_build_object(
        'new', (select count(*) from public.complaints where shop_id = sid and created_at >= f and created_at < t),
        'open_now', (select count(*) from public.complaints where shop_id = sid and status <> 'resolved'))
  ) into out;
  return out;
end $$;

-- Orders nobody came for, and scan & pay carts left without paying: who, when and how much, to call or learn from.
create or replace function public.owner_abandoned(p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := private.require_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'order_no', o.order_no, 'kind', o.kind, 'status', o.status, 'name', o.contact_name, 'phone', o.contact_phone,
      'total', o.grand_total, 'created_at', o.created_at,
      'items', (select count(*) from public.order_items i where i.order_id = o.id and coalesce(i.final_qty, i.requested_qty) > 0))
      order by o.created_at desc), '[]')
    from (select * from public.orders o
          where o.shop_id = sid and o.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
            and ((o.kind = 'pickup' and o.status = 'expired') or (o.kind = 'self_checkout' and o.status in ('cancelled','expired')))
          order by o.created_at desc limit 100) o);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('owner_online_report','owner_abandoned') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------- product photos (only where Supabase Storage exists)

do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('product-images', 'product-images', true, 204800, array['image/jpeg','image/webp'])
  on conflict (id) do nothing;
  create policy ck_product_images_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'product-images' and (storage.foldername(name))[1] = private.my_shop()::text
                and private.my_role() in ('owner','staff'));
  create policy ck_product_images_update on storage.objects for update to authenticated
    using (bucket_id = 'product-images' and (storage.foldername(name))[1] = private.my_shop()::text and private.my_role() in ('owner','staff'))
    with check (bucket_id = 'product-images' and (storage.foldername(name))[1] = private.my_shop()::text and private.my_role() in ('owner','staff'));
  create policy ck_product_images_delete on storage.objects for delete to authenticated
    using (bucket_id = 'product-images' and (storage.foldername(name))[1] = private.my_shop()::text and private.my_role() in ('owner','staff'));
  -- the owner app lists its own files (to replace a photo); reading the pictures themselves is public anyway
  create policy ck_product_images_select on storage.objects for select to authenticated
    using (bucket_id = 'product-images' and (storage.foldername(name))[1] = private.my_shop()::text);
end $$;
