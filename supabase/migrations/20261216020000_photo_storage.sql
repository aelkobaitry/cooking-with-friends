-- T-12: photo storage.
--
-- Two public buckets: post photos and profile pictures. Public means anyone
-- with the link can view a file (profiles and posts are public in v1), but
-- only the owner can upload, replace or delete files, and only in their own
-- folder. Storage enforces each bucket's size and type limits on upload.
--
-- Resizing happens in the browser before upload (src/lib/photos.ts): each post
-- photo is saved as a large version for the post page and a small one for the
-- feed. That keeps uploads small and avoids Supabase's paid image transforms.
--
-- Paths (the extension is .webp, or .jpg where the browser can't write WebP):
--   post-photos/<user id>/<post id>/<photo id>-full.webp  (and -thumb.webp)
--   avatars/<user id>/<file id>.webp
-- Use a new id for every upload: public files are cached by Supabase's CDN, so
-- overwriting a name could keep showing the old picture.
--
-- Deleting a post (or its dish, or the account) removes its post_photos rows,
-- but not the files: Supabase only deletes files through the Storage API. The
-- app reads the paths, deletes the post, then removes the files. Files left
-- behind by cascades or abandoned uploads need a cleanup job later.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('post-photos', 'post-photos', true, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Files: owners manage files in their own top folder. Reading through a public
-- URL needs no policy; the select policy lets owners list, replace and delete
-- their own files through the API without exposing everyone's file listings.

create policy "People upload photos to their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id in ('post-photos', 'avatars')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "People see their own photo files"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('post-photos', 'avatars')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "People replace their own photo files"
  on storage.objects for update to authenticated
  using (
    bucket_id in ('post-photos', 'avatars')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id in ('post-photos', 'avatars')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "People delete their own photo files"
  on storage.objects for delete to authenticated
  using (
    bucket_id in ('post-photos', 'avatars')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- post_photos: which files belong to which post, in order ----------------

-- Target for the composite foreign key below.
alter table public.posts add constraint posts_id_author_key unique (id, author_id);

create table public.post_photos (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- 0 is the cover photo shown in the feed. Up to 10 photos per post.
  position smallint not null
    constraint post_photos_position_range check (position between 0 and 9),
  -- Object paths in the post-photos bucket, inside the owner's folder for this post.
  full_path text not null,
  thumb_path text not null,
  width integer constraint post_photos_width_positive check (width > 0),
  height integer constraint post_photos_height_positive check (height > 0),
  created_at timestamptz not null default now(),
  constraint post_photos_post_fkey foreign key (post_id, owner_id)
    references public.posts (id, author_id) on delete cascade,
  -- Deferrable so photos can swap places in one update statement.
  constraint post_photos_post_position_key unique (post_id, position) deferrable initially immediate,
  constraint post_photos_paths_in_own_folder check (
    full_path ~ ('^' || owner_id::text || '/' || post_id::text || '/[^/]+$')
    and thumb_path ~ ('^' || owner_id::text || '/' || post_id::text || '/[^/]+$')
    and full_path not like '%..%'
    and thumb_path not like '%..%'
  )
);

comment on table public.post_photos is 'Photos on a post, in order. Files live in the post-photos bucket.';

create index post_photos_owner_id_idx on public.post_photos (owner_id);

alter table public.post_photos enable row level security;

revoke all on public.post_photos from anon, authenticated;
grant select on public.post_photos to anon, authenticated;
grant all on public.post_photos to service_role;
grant insert (id, post_id, owner_id, position, full_path, thumb_path, width, height), delete
  on public.post_photos to authenticated;
-- Reordering only; a photo can't move to another post or point at other files.
grant update (position) on public.post_photos to authenticated;

create policy "Post photos are public" on public.post_photos for select to anon, authenticated
  using (true);
create policy "People add photos to their own posts" on public.post_photos for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy "People reorder their own photos" on public.post_photos for update
  to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "People remove their own photos" on public.post_photos for delete
  to authenticated using (owner_id = (select auth.uid()));
