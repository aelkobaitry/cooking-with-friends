-- T-11: recipes.
--
-- Each variation of a dish can have one recipe: a list of ingredients and a
-- list of steps, in order. A new variation gets its own recipe, so the version
-- history shows how the recipe changed. Lists are stored as text arrays so the
-- app can save the whole recipe in one write and reorder lines freely.
-- Borrowing someone's recipe copies their lists into your own variation.
-- Lines have no ids of their own, so comments (T-14) attach to a whole recipe,
-- not to single lines.

-- True when the list is a plain one-dimensional array starting at 1 with at
-- most max_lines lines, and every line is non-blank, has no line breaks and is
-- at most max_len characters. An empty list is fine.
-- EXECUTE stays granted to everyone: the CHECK constraints below run it as the
-- person writing the row, so revoking it would block every recipe save.
create function public.recipe_lines_valid(lines text[], max_lines integer, max_len integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_ndims(lines), 1) = 1
    and coalesce(array_lower(lines, 1), 1) = 1
    and coalesce(cardinality(lines), 0) <= max_lines
    and not exists (
      select 1 from unnest(lines) as line
      where line is null
        or line !~ '\S'
        or line ~ '[\r\n]'
        or char_length(line) > max_len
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
-- variation_id is in the update grant only so supabase-js upsert works (it
-- sets every column it sends); the trigger below stops it from changing.
-- owner_id is not, so leave it out of upserts: it defaults to the caller.
grant update (variation_id, ingredients, steps, servings, total_minutes)
  on public.recipes to authenticated;

-- A recipe belongs to one variation for good: moving it would rewrite the
-- version history and detach it from that version's posts and scores.
create function public.keep_recipe_variation() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.variation_id is distinct from old.variation_id then
    raise exception 'a recipe cannot be moved to another variation'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke execute on function public.keep_recipe_variation() from public, anon, authenticated;

create trigger recipes_keep_variation
  before update on public.recipes
  for each row execute function public.keep_recipe_variation();

create policy "Recipes are public" on public.recipes for select to anon, authenticated
  using (true);
create policy "People add recipes to their own variations" on public.recipes for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy "People edit their own recipes" on public.recipes for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "People delete their own recipes" on public.recipes for delete to authenticated
  using (owner_id = (select auth.uid()));
