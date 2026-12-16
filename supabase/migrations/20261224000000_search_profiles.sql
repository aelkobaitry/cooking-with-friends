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
    select t.q
    from (select lower(btrim(ltrim(btrim(coalesce(p_query, '')), '@'))) as q) t
    where t.q <> ''
  ),
  matches as (
    (
      select p.id, 0 as rank
      from public.profiles p, term
      where starts_with(p.username, term.q)
      order by p.username collate "C"
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    )
    union all
    (
      select p.id, 1 as rank
      from public.profiles p, term
      where strpos(p.username, term.q) > 0
        and not starts_with(p.username, term.q)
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
grant execute on function public.search_profiles to anon, authenticated, service_role;
