-- T-13: "which was better?" answers and scores.
--
-- What gets rated is a variation: the version of a dish someone actually
-- cooked. A dish with one version is rated through that version.
--
-- comparisons: each answer to "which was better?" between two of a person's
--   own variations in the same category. Two versions of one dish compared with
--   each other rank versions within the dish (T-27); versions of different
--   dishes rank dishes within the category (T-23). Answering the same pair again
--   replaces the old answer. Only the person who answered can see them.
--
-- variation_scores: the score built from the answers (ranked_score, written
--   only by the ranking function in T-15, using the service role) and an
--   optional manual score the cook sets. Both are 0 to 10 in steps of 0.1. The
--   manual score always wins: score = coalesce(manual_score, ranked_score).
--   Scores are public, like the rest of a profile.

-- comparisons ------------------------------------------------------------

create table public.comparisons (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  category text not null references public.categories (slug),
  -- The pair is stored in a fixed order (a < b) so each pair has one row.
  variation_a_id uuid not null,
  variation_b_id uuid not null,
  better_variation_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint comparisons_pair_ordered check (variation_a_id < variation_b_id),
  constraint comparisons_better_in_pair
    check (better_variation_id in (variation_a_id, variation_b_id)),
  constraint comparisons_pair_key unique (variation_a_id, variation_b_id),
  -- Both variations must be the comparer's own.
  constraint comparisons_variation_a_fkey foreign key (variation_a_id, owner_id)
    references public.variations (id, owner_id) on delete cascade,
  constraint comparisons_variation_b_fkey foreign key (variation_b_id, owner_id)
    references public.variations (id, owner_id) on delete cascade
);

comment on table public.comparisons is 'Answers to "which was better?". Private to the person who answered.';

-- The ranking function reads one person's answers in one category.
create index comparisons_owner_category_idx on public.comparisons (owner_id, category);
create index comparisons_variation_b_id_idx on public.comparisons (variation_b_id);

-- Both variations must be in the comparison's category. Comparisons only happen
-- within a category.
create function public.check_comparison_category() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.variations v
    join public.dishes d on d.id = v.dish_id
    where v.id in (new.variation_a_id, new.variation_b_id)
      and d.category <> new.category
  ) then
    raise exception 'both dishes must be in the % category', new.category
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke execute on function public.check_comparison_category() from public, anon, authenticated;

create trigger comparisons_check_category
  before insert or update on public.comparisons
  for each row execute function public.check_comparison_category();

create trigger comparisons_set_updated_at
  before update on public.comparisons
  for each row execute function public.set_updated_at();

alter table public.comparisons enable row level security;

revoke all on public.comparisons from anon, authenticated;
grant all on public.comparisons to service_role;
grant select, delete on public.comparisons to authenticated;
grant insert (id, owner_id, category, variation_a_id, variation_b_id, better_variation_id)
  on public.comparisons to authenticated;
-- Answering a pair again is an upsert that changes only the winner (the other
-- columns are in the grant so supabase-js can send them; they can't change
-- because the pair is the conflict key and the trigger re-checks the category).
grant update (category, variation_a_id, variation_b_id, better_variation_id)
  on public.comparisons to authenticated;

create policy "People see their own comparisons" on public.comparisons for select
  to authenticated using (owner_id = (select auth.uid()));
create policy "People record their own comparisons" on public.comparisons for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy "People change their own comparisons" on public.comparisons for update
  to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "People delete their own comparisons" on public.comparisons for delete
  to authenticated using (owner_id = (select auth.uid()));

-- variation_scores -------------------------------------------------------

create table public.variation_scores (
  variation_id uuid primary key,
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- From the comparisons; written only by the ranking function (T-15).
  ranked_score numeric(3, 1)
    constraint variation_scores_ranked_range check (ranked_score between 0 and 10),
  -- Set by the cook; wins over the ranked score. Exactly one decimal place.
  manual_score numeric
    constraint variation_scores_manual_range
      check (manual_score between 0 and 10 and manual_score = round(manual_score, 1)),
  score numeric(3, 1) generated always as (coalesce(manual_score, ranked_score)) stored,
  ranked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint variation_scores_variation_fkey foreign key (variation_id, owner_id)
    references public.variations (id, owner_id) on delete cascade
);

comment on table public.variation_scores is 'Score of each variation: manual if set, else from comparisons. Public in v1.';

create index variation_scores_owner_id_idx on public.variation_scores (owner_id);

create trigger variation_scores_set_updated_at
  before update on public.variation_scores
  for each row execute function public.set_updated_at();

alter table public.variation_scores enable row level security;

revoke all on public.variation_scores from anon, authenticated;
grant select on public.variation_scores to anon, authenticated;
grant all on public.variation_scores to service_role;
-- People can only set or clear their manual score. variation_id is in the
-- update grant so supabase-js upsert works; the keep-variation trigger below
-- stops it from changing.
grant insert (variation_id, owner_id, manual_score) on public.variation_scores to authenticated;
grant update (variation_id, manual_score) on public.variation_scores to authenticated;

create function public.keep_score_variation() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.variation_id is distinct from old.variation_id then
    raise exception 'a score cannot be moved to another variation'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke execute on function public.keep_score_variation() from public, anon, authenticated;

create trigger variation_scores_keep_variation
  before update on public.variation_scores
  for each row execute function public.keep_score_variation();

create policy "Scores are public" on public.variation_scores for select to anon, authenticated
  using (true);
create policy "People score their own variations" on public.variation_scores for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy "People change their own manual scores" on public.variation_scores for update
  to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
