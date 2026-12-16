-- T-38: find people by username, for the app's /people page.
-- Profiles are public, so anyone may search, signed in or not.

create function public.search_profiles(
  p_query text,
  p_limit integer default 20
) returns setof public.profiles
language sql
stable
security invoker
set search_path = ''
as $$
  with term as (
    select replace(replace(replace(t.text, '\', '\\'), '%', '\%'), '_', '\_') as pattern
    from (select lower(btrim(ltrim(btrim(coalesce(p_query, '')), '@'))) as text) t
    where t.text <> ''
  ),
  matches as (
    (
      select p.id, 0 as rank
      from public.profiles p, term
      where p.username like term.pattern || '%' escape '\'
      order by p.username collate "C"
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    )
    union all
    (
      select p.id, 1 as rank
      from public.profiles p, term
      where p.username like '%' || term.pattern || '%' escape '\'
        and p.username not like term.pattern || '%' escape '\'
      order by p.username collate "C"
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    )
  )
  select p.*
  from matches m
  join public.profiles p on p.id = m.id
  order by m.rank, p.username collate "C"
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

comment on function public.search_profiles is 'Profiles whose username starts with, then contains, the search.';

revoke execute on function public.search_profiles from public;
grant execute on function public.search_profiles to anon, authenticated;

-- The unique index follows the database's collation, which LIKE prefixes can't use unless it is C.
create index profiles_username_pattern_idx on public.profiles (username text_pattern_ops);
