-- T-11: recipes.
--
-- Each variation of a dish can have one recipe: a list of ingredients and a
-- list of steps, in order. A new variation gets its own recipe, so the version
-- history shows how the recipe changed. Lists are stored as text arrays so the
-- app can save the whole recipe in one write and reorder lines freely.
-- Borrowing someone's recipe copies their lists into your own variation.

-- True when every line is non-blank and at most max_len characters, and the
-- list has at most max_lines lines. An empty list is fine.
create function public.recipe_lines_valid(lines text[], max_lines integer, max_len integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_ndims(lines), 1) = 1
    and coalesce(cardinality(lines), 0) <= max_lines
    and not exists (
      select 1 from unnest(lines) as line
      where line is null or line !~ '\S' or char_length(line) > max_len
    );
$$;

create table public.recipes (
  variation_id uuid primary key,
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- One ingredient per line, e.g. "200 g spaghetti".
  ingredients text[] not null default '{}'
    constraint recipes_ingredients_valid check (public.recipe_lines_valid(ingredients, 100, 300)),
  -- One step per line, in order.
  steps text[] not null default '{}'
    constraint recipes_steps_valid check (public.recipe_lines_valid(steps, 100, 2000)),
  servings smallint
    constraint recipes_servings_range check (servings between 1 and 100),
  total_minutes integer
    constraint recipes_total_minutes_range check (total_minutes between 1 and 10080),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Only the variation's owner can write its recipe.
  constraint recipes_variation_fkey foreign key (variation_id, owner_id)
    references public.variations (id, owner_id) on delete cascade
);

comment on table public.recipes is 'Ingredients and steps for one variation of a dish. Public in v1.';

create index recipes_owner_id_idx on public.recipes (owner_id);

create trigger recipes_set_updated_at
  before update on public.recipes
  for each row execute function public.set_updated_at();

alter table public.recipes enable row level security;

revoke all on public.recipes from anon, authenticated;
grant select on public.recipes to anon, authenticated;
grant all on public.recipes to service_role;
grant insert (variation_id, owner_id, ingredients, steps, servings, total_minutes), delete
  on public.recipes to authenticated;
-- variation_id is in the update grant only so supabase-js upsert works; the
-- composite foreign key keeps it on one of the owner's own variations.
grant update (variation_id, ingredients, steps, servings, total_minutes)
  on public.recipes to authenticated;

create policy "Recipes are public" on public.recipes for select to anon, authenticated
  using (true);
create policy "People add recipes to their own variations" on public.recipes for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy "People edit their own recipes" on public.recipes for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "People delete their own recipes" on public.recipes for delete to authenticated
  using (owner_id = (select auth.uid()));
