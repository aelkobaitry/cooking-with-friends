-- T-32: the app shows only usernames and sign-up no longer sends a name.
-- display_name stays (it may come back) and now defaults to the username.

create or replace function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted_username text := case when jsonb_typeof(meta -> 'username') = 'string'
    then lower(btrim(meta ->> 'username')) end;
  wanted_name text := case when jsonb_typeof(meta -> 'display_name') = 'string'
    then btrim(meta ->> 'display_name') end;
  fallback_username text := 'user_' || left(replace(new.id::text, '-', ''), 25);
  final_username text;
  has_name boolean := char_length(wanted_name) between 1 and 60 and wanted_name ~ '\S';
begin
  if wanted_username ~ '^[a-z0-9_]{3,30}$'
     and wanted_username ~ '[a-z0-9]'
     and not exists (select 1 from public.profiles where username = wanted_username) then
    final_username := wanted_username;
  else
    final_username := fallback_username;
  end if;

  begin
    begin
      insert into public.profiles (id, username, display_name)
      values (new.id, final_username,
              case when has_name then wanted_name else final_username end);
    exception when unique_violation then
      -- Someone took the username between the check and the insert.
      insert into public.profiles (id, username, display_name)
      values (new.id, fallback_username,
              case when has_name then wanted_name else fallback_username end);
    end;
  exception when others then
    -- Must never raise: that fails the whole sign-up. The owner can insert the profile later.
    raise warning 'handle_new_user: no profile for %: %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

-- Lets the app create a profile (the edit-profile upsert) without sending a name.
create function public.default_display_name() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.display_name := coalesce(new.display_name, new.username);
  return new;
end;
$$;

revoke execute on function public.default_display_name() from public, anon, authenticated;

create trigger profiles_default_display_name
  before insert on public.profiles
  for each row execute function public.default_display_name();
