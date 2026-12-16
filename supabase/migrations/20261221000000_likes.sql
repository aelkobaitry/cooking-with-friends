-- T-34: likes on posts. Public, like the posts they're on.

create table public.likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

comment on table public.likes is 'user_id likes post_id. Public.';

-- The primary key covers counting a post's likes; this covers deleting a profile.
create index likes_user_id_idx on public.likes (user_id);

alter table public.likes enable row level security;

revoke all on public.likes from anon, authenticated;
grant select on public.likes to anon, authenticated;
grant all on public.likes to service_role;
grant insert (post_id, user_id), delete on public.likes to authenticated;

create policy "Likes are public" on public.likes for select to anon, authenticated
  using (true);
create policy "People like as themselves" on public.likes for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "People remove their own likes" on public.likes for delete to authenticated
  using (user_id = (select auth.uid()));

-- A computed field: the app selects liked_by_me alongside a post's columns.
create function public.liked_by_me(p public.posts) returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.likes l where l.post_id = p.id and l.user_id = (select auth.uid())
  );
$$;

comment on function public.liked_by_me is 'Whether you like this post. False when signed out.';

revoke execute on function public.liked_by_me from public;
grant execute on function public.liked_by_me to anon, authenticated, service_role;
