-- T-07: user profiles and follow relationships.
-- Profiles are public in v1: anyone (signed in or not) can read them.
-- People can only change their own profile and their own follows.

-- Keeps updated_at current on any table that has one.
create function public.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- profiles ---------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  -- Lowercase handle used in profile URLs, e.g. /@theo_park.
  -- Needs at least one letter or digit, so '___' is not a username.
  username text not null unique
    constraint profiles_username_format
      check (username ~ '^[a-z0-9_]{3,30}$' and username ~ '[a-z0-9]'),
  display_name text not null
    constraint profiles_display_name_length
      check (char_length(display_name) between 1 and 60 and display_name ~ '\S'),
  bio text
    constraint profiles_bio_length check (char_length(bio) <= 280),
  -- Path of the avatar image in storage, if any. Must sit in the owner's
  -- own folder (<user id>/...), so nobody can point at someone else's file.
  avatar_path text
    constraint profiles_avatar_in_own_folder check (avatar_path ~ ('^' || id::text || '/[^/]+$') and avatar_path not like '%..%'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'One row per user. Public in v1.';

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

-- Explicit grants, so the API works whether or not the project exposes new
-- tables automatically, and so nobody can rewrite id or the timestamps.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant insert (id, username, display_name, bio, avatar_path) on public.profiles to authenticated;
-- id is in the update grant only so supabase-js upsert works; the policy pins it to the caller.
grant update (id, username, display_name, bio, avatar_path) on public.profiles to authenticated;
grant all on public.profiles to service_role;

create policy "Profiles are public"
  on public.profiles for select
  to anon, authenticated
  using (true);

create policy "People can create their own profile"
  on public.profiles for insert
  to authenticated
  with check (id = (select auth.uid()));

create policy "People can update their own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Profiles are removed only when the account itself is deleted (cascade).

-- follows ----------------------------------------------------------------

create table public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  constraint follows_not_self check (follower_id <> followee_id)
);

comment on table public.follows is 'follower_id follows followee_id.';

-- The primary key covers "who does X follow"; this covers "who follows X".
create index follows_followee_id_idx on public.follows (followee_id);

alter table public.follows enable row level security;

revoke all on public.follows from anon, authenticated;
grant select on public.follows to anon, authenticated;
grant insert (follower_id, followee_id), delete on public.follows to authenticated;
grant all on public.follows to service_role;

create policy "Follows are public"
  on public.follows for select
  to anon, authenticated
  using (true);

create policy "People can follow others as themselves"
  on public.follows for insert
  to authenticated
  with check (follower_id = (select auth.uid()));

create policy "People can unfollow as themselves"
  on public.follows for delete
  to authenticated
  using (follower_id = (select auth.uid()));
