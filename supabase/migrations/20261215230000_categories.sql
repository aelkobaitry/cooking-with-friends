-- T-09: the fixed list of dish categories.
-- v1 has three categories and no custom ones. Dishes are only compared and
-- ranked within their category. The list changes only through migrations.

create table public.categories (
  -- Short stable key used in URLs and code, e.g. 'mains'.
  slug text primary key
    constraint categories_slug_format check (slug ~ '^[a-z][a-z0-9_]{1,29}$'),
  name text not null unique
    constraint categories_name_length check (char_length(name) between 1 and 40 and name ~ '\S'),
  -- Order the categories appear in on profiles and filters.
  sort_order smallint not null unique constraint categories_sort_order_positive check (sort_order > 0),
  created_at timestamptz not null default now()
);

comment on table public.categories is 'Fixed list of dish categories. Read-only through the API.';

insert into public.categories (slug, name, sort_order) values
  ('mains', 'Mains', 1),
  ('desserts', 'Desserts', 2),
  ('drinks', 'Drinks', 3);

alter table public.categories enable row level security;

revoke all on public.categories from anon, authenticated;
grant select on public.categories to anon, authenticated;
grant all on public.categories to service_role;

create policy "Categories are public"
  on public.categories for select
  to anon, authenticated
  using (true);
