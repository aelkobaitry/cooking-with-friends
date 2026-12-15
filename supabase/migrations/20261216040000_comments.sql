-- T-14: comments on posts and on recipes.
--
-- Each comment is on exactly one thing: a post, or a recipe (a recipe belongs
-- to a variation, so it is identified by recipe_variation_id). Comments are
-- public, like the posts and recipes they sit under. Anyone signed in can
-- comment as themselves; only the writer can edit or delete a comment. What a
-- comment is on can't change after it's written.

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id uuid references public.posts (id) on delete cascade,
  recipe_variation_id uuid references public.recipes (variation_id) on delete cascade,
  body text not null
    constraint comments_body_length check (char_length(body) between 1 and 1000 and body ~ '\S'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint comments_one_target check (num_nonnulls(post_id, recipe_variation_id) = 1)
);

comment on table public.comments is 'Comments on posts and recipes. Public.';

-- Comment lists are read oldest first under one post or recipe.
create index comments_post_idx on public.comments (post_id, created_at, id)
  where post_id is not null;
create index comments_recipe_idx on public.comments (recipe_variation_id, created_at, id)
  where recipe_variation_id is not null;
create index comments_author_id_idx on public.comments (author_id);

create trigger comments_set_updated_at
  before update on public.comments
  for each row execute function public.set_updated_at();

alter table public.comments enable row level security;

revoke all on public.comments from anon, authenticated;
grant select on public.comments to anon, authenticated;
grant all on public.comments to service_role;
grant insert (id, post_id, recipe_variation_id, body, author_id) on public.comments to authenticated;
grant update (body) on public.comments to authenticated;
grant delete on public.comments to authenticated;

create policy "Comments are public" on public.comments for select to anon, authenticated
  using (true);
create policy "People comment as themselves" on public.comments for insert to authenticated
  with check (author_id = (select auth.uid()));
create policy "People edit their own comments" on public.comments for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
create policy "People delete their own comments" on public.comments for delete to authenticated
  using (author_id = (select auth.uid()));
