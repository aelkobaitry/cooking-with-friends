-- T-37: sign-ups never confirmed, for the daily cleanup job (api/cleanup-sign-ups.ts), so they free their username.
-- It lists them only: the job deletes them through the Auth admin API, and their profiles cascade.

create function public.stale_unconfirmed_users(
  older_than interval default interval '7 days',
  max_rows integer default 100
) returns table (id uuid)
language sql
stable
strict
security definer
set search_path = ''
as $$
  select u.id
  from auth.users u
  cross join (select now() - greatest(older_than, interval '1 day') as cutoff) c
  where u.email is not null
    and u.email_confirmed_at is null
    and u.phone_confirmed_at is null
    and u.last_sign_in_at is null
    and u.invited_at is null
    and not coalesce(u.is_anonymous, false)
    and not coalesce(u.is_sso_user, false)
    -- Email sign-ups have an 'email' identity too; any other provider means the person reached us another way.
    and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'email')
    and u.created_at < c.cutoff
    and coalesce(u.confirmation_sent_at, u.created_at) < c.cutoff
  order by u.created_at, u.id
  limit greatest(least(max_rows, 1000), 0);
$$;

comment on function public.stale_unconfirmed_users is
  'Email sign-ups never confirmed or used, last emailed before older_than. For the cleanup job only.';

revoke execute on function public.stale_unconfirmed_users from public, anon, authenticated;
grant execute on function public.stale_unconfirmed_users to service_role;
