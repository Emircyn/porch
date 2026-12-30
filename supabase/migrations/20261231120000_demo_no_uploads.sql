-- The demo account is read-only in the tables (20260930210000_demo_account.sql), but whoever is logged in as
-- the demo could still call the Storage API with the demo's token and fill its avatars folder with files of
-- their own. Restrictive policies are ANDed with the existing ones, so everyone else keeps their own folder.

create policy "The demo account cannot upload" on storage.objects
  as restrictive for insert to authenticated
  with check (not exists (select 1 from public.profiles where id = (select auth.uid()) and is_demo));
create policy "The demo account cannot replace files" on storage.objects
  as restrictive for update to authenticated
  using (not exists (select 1 from public.profiles where id = (select auth.uid()) and is_demo));
create policy "The demo account cannot delete files" on storage.objects
  as restrictive for delete to authenticated
  using (not exists (select 1 from public.profiles where id = (select auth.uid()) and is_demo));
