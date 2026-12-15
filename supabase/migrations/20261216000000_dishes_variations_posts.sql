-- T-10: dishes, their variations (version history) and posts.
--
-- A dish belongs to one person and one category ("Grandma's lasagna", mains).
-- Each time the recipe changes it gets a new variation (v1, v2, ...); recipes
-- (T-11) and scores (T-13) hang off a variation. A post is someone sharing a
-- variation they cooked, with photos (T-12) and notes on how it turned out.
-- A post's category is always its dish's category; it is not stored twice.
--
-- owner_id/author_id is repeated on variations and posts so row-level security
-- and the feed don't need joins. Composite foreign keys keep it consistent:
-- you can only add a variation to your own dish and only post your own variation.
--
-- Everything is public to read in v1 (profiles are public). People can only
-- create, change or delete their own rows.

-- dishes -----------------------------------------------------------------

create table public.dishes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Fixed once the dish exists: rankings are per category.
  category text not null references public.categories (slug),
  name text not null
    constraint dishes_name_length check (char_length(name) between 1 and 80 and name ~ '\S'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of the composite foreign key from variations.
  constraint dishes_id_owner_key unique (id, owner_id)
);

comment on table public.dishes is 'A dish someone cooks, in one category. Public in v1.';

-- Profile page: someone's dishes by category. Also covers owner_id lookups.
create index dishes_owner_id_category_idx on public.dishes (owner_id, category);
create index dishes_category_idx on public.dishes (category);

create trigger dishes_set_updated_at
  before update on public.dishes
  for each row execute function public.set_updated_at();

-- variations -------------------------------------------------------------

create table public.variations (
  id uuid primary key default gen_random_uuid(),
  dish_id uuid not null,
  owner_id uuid not null default auth.uid(),
  -- 1 for the first version of the dish, then 2, 3, ... Filled in if left out.
  version smallint not null
    constraint variations_version_positive check (version > 0),
  -- Optional short label, e.g. "less sugar" or "with brown butter".
  label text
    constraint variations_label_length check (char_length(label) between 1 and 80 and label ~ '\S'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint variations_dish_fkey foreign key (dish_id, owner_id)
    references public.dishes (id, owner_id) on delete cascade,
  constraint variations_dish_version_key unique (dish_id, version),
  constraint variations_id_owner_key unique (id, owner_id)
);

comment on table public.variations is 'One version of a dish. Recipes and scores attach here.';

create index variations_owner_id_idx on public.variations (owner_id);

create function public.set_variation_version() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.version is null then
    select coalesce(max(v.version), 0) + 1 into new.version
    from public.variations v
    where v.dish_id = new.dish_id;
  end if;
  return new;
end;
$$;

revoke execute on function public.set_variation_version() from public, anon, authenticated;

create trigger variations_set_version
  before insert on public.variations
  for each row execute function public.set_variation_version();

create trigger variations_set_updated_at
  before update on public.variations
  for each row execute function public.set_updated_at();

-- posts ------------------------------------------------------------------

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null,
  author_id uuid not null default auth.uid(),
  -- How it turned out.
  notes text
    constraint posts_notes_length check (char_length(notes) <= 2000),
  -- Where the recipe came from: null (not said), 'original' (their own) or
  -- 'borrowed' (someone else's post, in source_post_id).
  recipe_source text
    constraint posts_recipe_source_valid check (recipe_source in ('original', 'borrowed')),
  -- The post whose recipe was borrowed. Cleared if that post is deleted, so a
  -- borrowed post may have none. The original shows how many people made it.
  source_post_id uuid references public.posts (id) on delete set null,
  -- Optional link to what inspired it, e.g. a video or blog.
  inspiration_url text
    constraint posts_inspiration_url_format
      check (inspiration_url ~* '^https?://[^\s]+$' and char_length(inspiration_url) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint posts_variation_fkey foreign key (variation_id, author_id)
    references public.variations (id, owner_id) on delete cascade,
  constraint posts_source_needs_borrowed
    check (source_post_id is null or recipe_source = 'borrowed'),
  constraint posts_not_own_source check (source_post_id <> id)
);

comment on table public.posts is 'Someone sharing a variation they cooked. Public in v1.';

-- Feed: newest posts by the people you follow.
create index posts_author_id_created_at_idx on public.posts (author_id, created_at desc);
create index posts_variation_id_idx on public.posts (variation_id);
-- "N people made this": borrowed posts pointing at an original.
create index posts_source_post_id_idx on public.posts (source_post_id);

create trigger posts_set_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

-- grants and row-level security -----------------------------------------

alter table public.dishes enable row level security;
alter table public.variations enable row level security;
alter table public.posts enable row level security;

revoke all on public.dishes, public.variations, public.posts from anon, authenticated;
grant select on public.dishes, public.variations, public.posts to anon, authenticated;
grant all on public.dishes, public.variations, public.posts to service_role;

grant insert (id, owner_id, category, name), update (name), delete
  on public.dishes to authenticated;
grant insert (id, dish_id, owner_id, version, label), update (label), delete
  on public.variations to authenticated;
grant insert (id, variation_id, author_id, notes, recipe_source, source_post_id, inspiration_url),
  update (notes, recipe_source, source_post_id, inspiration_url), delete
  on public.posts to authenticated;

create policy "Dishes are public" on public.dishes for select to anon, authenticated using (true);
create policy "People add their own dishes" on public.dishes for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "People edit their own dishes" on public.dishes for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "People delete their own dishes" on public.dishes for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "Variations are public" on public.variations for select to anon, authenticated
  using (true);
create policy "People add variations to their own dishes" on public.variations for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy "People edit their own variations" on public.variations for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "People delete their own variations" on public.variations for delete
  to authenticated using (owner_id = (select auth.uid()));

create policy "Posts are public" on public.posts for select to anon, authenticated using (true);
create policy "People post as themselves" on public.posts for insert to authenticated
  with check (author_id = (select auth.uid()));
create policy "People edit their own posts" on public.posts for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
create policy "People delete their own posts" on public.posts for delete to authenticated
  using (author_id = (select auth.uid()));
