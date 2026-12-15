-- T-08: give every new account a profile row as soon as it signs up.
--
-- The sign-up form passes `username` and `display_name` as user metadata. That
-- metadata comes from the browser, so it is checked here and replaced with a
-- safe default when it is missing, malformed or the username is taken. This
-- function must never raise: an error here fails the whole sign-up with an
-- unhelpful "Database error saving new user". People can change both values
-- on their profile later.
--
-- The default username is derived from the account id, never the email, because
-- profiles are public and the email address is not.

create function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  -- Only plain strings count; numbers, objects and arrays are ignored.
  wanted_username text := case when jsonb_typeof(meta -> 'username') = 'string'
    then lower(btrim(meta ->> 'username')) end;
  wanted_name text := case when jsonb_typeof(meta -> 'display_name') = 'string'
    then btrim(meta ->> 'display_name') end;
  final_username text;
  final_name text;
begin
  if wanted_username ~ '^[a-z0-9_]{3,30}$'
     and wanted_username ~ '[a-z0-9]'
     and not exists (select 1 from public.profiles where username = wanted_username) then
    final_username := wanted_username;
  else
    final_username := 'user_' || left(replace(new.id::text, '-', ''), 25);
  end if;

  if char_length(wanted_name) between 1 and 60 and wanted_name ~ '\S' then
    final_name := wanted_name;
  else
    final_name := 'New cook';
  end if;

  begin
    begin
      insert into public.profiles (id, username, display_name)
      values (new.id, final_username, final_name);
    exception when unique_violation then
      -- Someone took the username between the check and the insert.
      insert into public.profiles (id, username, display_name)
      values (new.id, 'user_' || left(replace(new.id::text, '-', ''), 25), final_name);
    end;
  exception when others then
    -- Last resort: let the sign-up succeed without a profile. The app can
    -- create the profile afterwards (the insert policy allows the owner to).
    raise warning 'handle_new_user: no profile for %: %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

-- Only the trigger calls this; nobody should be able to call it through the API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
