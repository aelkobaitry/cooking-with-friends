-- Minimal stand-ins for the parts of Supabase that our migrations rely on,
-- so they can be applied and tested on a plain Postgres database (locally and in CI).
-- This file is never applied to the real Supabase project.
--
-- It mirrors how Supabase sets up permissions, so a migration that would fail
-- there also fails here:
--   * Migrations run as `supabase_migrator`, a non-superuser stand-in for
--     Supabase's `postgres` role (bypasses RLS, owns what it creates in public).
--   * auth.* belongs to `supabase_auth_admin` and storage.* to
--     `supabase_storage_admin`, as on Supabase. Sign-ups insert into auth.users
--     as supabase_auth_admin, so sign-up triggers run with its (small) rights.
--   * New tables, sequences and functions in public are granted to anon,
--     authenticated and service_role by default, as on Supabase. Row-level
--     security is what actually protects data.
--   * The migrator may create policies on storage.objects (Supabase allows this;
--     here it inherits the storage admin role, which is broader than Supabase)
--     but must not alter the table itself: avoid ALTER TABLE storage.objects.
--   * The migrator can create schemas and trusted extensions (pgcrypto,
--     pg_trgm, ...), and there is an `extensions` schema as on Supabase.
--     Untrusted extensions would have to be pre-installed here by a superuser.

do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'supabase_storage_admin', 'supabase_migrator']
  loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin noinherit', r);
    end if;
  end loop;
end
$$;

alter role service_role bypassrls;
alter role supabase_migrator bypassrls;
-- Supabase lets its postgres role act on storage and auth objects in the ways below.
grant supabase_storage_admin to supabase_migrator with inherit true;

-- Supabase's postgres role can create schemas and (trusted) extensions.
do $$
begin
  execute format('grant create on database %I to supabase_migrator', current_database());
end
$$;
create schema if not exists extensions authorization supabase_migrator;
grant usage on schema extensions to anon, authenticated, service_role;

-- The schema our migrations live in.
grant usage, create on schema public to supabase_migrator;
grant usage on schema public to anon, authenticated, service_role, supabase_auth_admin, supabase_storage_admin;

alter default privileges for role supabase_migrator in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role supabase_migrator in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges for role supabase_migrator in schema public
  grant all on functions to anon, authenticated, service_role;

-- auth --------------------------------------------------------------------

create schema if not exists auth authorization supabase_auth_admin;
grant usage on schema auth to anon, authenticated, service_role, supabase_migrator;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table auth.users owner to supabase_auth_admin;
grant select, insert, update, delete, references, trigger on auth.users to supabase_migrator;
grant all on auth.users to service_role;

-- Same definitions as Supabase: claims come from the request's JWT.
-- Tests set them with: select set_config('request.jwt.claims', '{"sub": "...", "role": "authenticated"}', true)
create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

alter function auth.jwt() owner to supabase_auth_admin;
alter function auth.uid() owner to supabase_auth_admin;
alter function auth.role() owner to supabase_auth_admin;
grant execute on function auth.jwt(), auth.uid(), auth.role()
  to anon, authenticated, service_role, supabase_migrator;

-- storage -----------------------------------------------------------------

create schema if not exists storage authorization supabase_storage_admin;
grant usage on schema storage to anon, authenticated, service_role, supabase_migrator;

create table if not exists storage.buckets (
  id text primary key,
  name text not null unique,
  owner uuid,
  owner_id text,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid,
  owner_id text,
  metadata jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket_id, name)
);

alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role, supabase_migrator;

-- Same behaviour as Supabase's helpers (case is kept).
create or replace function storage.foldername(name text) returns text[]
language plpgsql immutable as $$
declare
  _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end
$$;

create or replace function storage.filename(name text) returns text
language plpgsql immutable as $$
declare
  _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[array_length(_parts, 1)];
end
$$;

create or replace function storage.extension(name text) returns text
language plpgsql immutable as $$
declare
  _parts text[];
  _filename text;
begin
  select string_to_array(name, '/') into _parts;
  select _parts[array_length(_parts, 1)] into _filename;
  return reverse(split_part(reverse(_filename), '.', 1));
end
$$;

alter function storage.foldername(text) owner to supabase_storage_admin;
alter function storage.filename(text) owner to supabase_storage_admin;
alter function storage.extension(text) owner to supabase_storage_admin;
grant execute on function storage.foldername(text), storage.filename(text), storage.extension(text)
  to anon, authenticated, service_role, supabase_migrator;
