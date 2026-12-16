-- T-37: sign-ups never confirmed, for the daily cleanup job (api/cleanup-sign-ups.ts), so they free their username.
-- It lists them only: the job deletes them through the Auth admin API, and their profiles cascade.

create function public.stale_unconfirmed_users(
  older_than interval default interval '7 days',
  max_rows integer default 100
) returns table (id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  select u.id
  from auth.users u
  where u.email_confirmed_at is null
    and u.created_at < now() - greatest(older_than, interval '1 day')
  order by u.created_at, u.id
  limit max_rows;
$$;

comment on function public.stale_unconfirmed_users is
  'Users who never confirmed their email, older than older_than. For the cleanup job only.';

revoke execute on function public.stale_unconfirmed_users from public, anon, authenticated;
grant execute on function public.stale_unconfirmed_users to service_role;
