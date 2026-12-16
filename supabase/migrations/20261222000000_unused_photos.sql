-- T-35: photo files no post or profile uses, for the daily cleanup job (api/cleanup-photos.ts).
-- It lists them only: the job deletes them through the Storage API, which also removes the files.

create index post_photos_full_path_idx on public.post_photos (full_path);
create index post_photos_thumb_path_idx on public.post_photos (thumb_path);
create index profiles_avatar_path_idx on public.profiles (avatar_path) where avatar_path is not null;

create function public.unused_photo_files(
  older_than interval default interval '1 day',
  max_rows integer default 1000
) returns table (bucket_id text, name text)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.bucket_id in ('post-photos', 'avatars')
    and o.created_at < now() - greatest(older_than, interval '1 hour')
    and (
      (
        o.bucket_id = 'post-photos'
        and not exists (select 1 from public.post_photos p where p.full_path = o.name)
        and not exists (select 1 from public.post_photos p where p.thumb_path = o.name)
      )
      or (
        o.bucket_id = 'avatars'
        and not exists (select 1 from public.profiles p where p.avatar_path = o.name)
      )
    )
  order by o.bucket_id, o.name
  limit max_rows;
$$;

comment on function public.unused_photo_files is
  'Photo files older than older_than that no post or profile uses. For the cleanup job only.';

revoke execute on function public.unused_photo_files from public, anon, authenticated;
grant execute on function public.unused_photo_files to service_role;
