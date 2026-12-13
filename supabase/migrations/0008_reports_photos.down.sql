-- Undo 0008. Photos already uploaded stay in Storage (delete the bucket by hand in the Supabase dashboard if wanted).
drop function if exists public.owner_online_report(date, date);
drop function if exists public.owner_abandoned(integer);
do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  drop policy if exists ck_product_images_insert on storage.objects;
  drop policy if exists ck_product_images_update on storage.objects;
  drop policy if exists ck_product_images_delete on storage.objects;
  drop policy if exists ck_product_images_select on storage.objects;
end $$;
