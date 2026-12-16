-- T-26: post a new version of a dish you've cooked before.
--
-- Cooking a dish again with changes adds a variation to the same dish (the
-- numbering trigger gives it the next version number), with its own recipe,
-- post and photos, all in one transaction like create_dish_post. The new
-- version's label is the short note on what changed ("less sugar"), which the
-- version history shows. The dish's name and category stay as they are.
--
-- It runs as the caller (security invoker): row-level security, column grants
-- and every check constraint apply exactly as they would to separate inserts.
-- The composite foreign keys already stop anyone adding a version to someone
-- else's dish; the ownership check up front just gives that a clear message
-- and error code (42501), before anything is written.
--
-- The browser picks the ids, uploads the photo files first (their paths
-- include the post id), then calls this with the paths. If the call fails, the
-- browser removes the files it uploaded.
--
-- p_photos is a JSON array, in display order, of
--   {"id": uuid, "full_path": text, "thumb_path": text, "width": int, "height": int}

create function public.create_variation_post(
  p_dish_id uuid,
  p_variation_id uuid,
  p_post_id uuid,
  p_label text,
  p_ingredients text[],
  p_steps text[],
  p_notes text,
  p_photos jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_photos is null
    or jsonb_typeof(p_photos) <> 'array'
    or jsonb_array_length(p_photos) = 0
  then
    raise exception 'a post needs at least one photo' using errcode = '22023';
  end if;

  if p_label is null or p_label !~ '\S' then
    raise exception 'a new version needs a note on what changed' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.dishes
    where id = p_dish_id and owner_id = (select auth.uid())
  ) then
    raise exception 'dish not found or not yours' using errcode = '42501';
  end if;

  -- Whitespace of any kind (tabs and line breaks too, not only spaces) is
  -- trimmed from both ends. The length check (1 to 80 characters) is the
  -- table's own constraint.
  insert into public.variations (id, dish_id, label)
  values (p_variation_id, p_dish_id, regexp_replace(p_label, '^\s+|\s+$', '', 'g'));

  if coalesce(cardinality(p_ingredients), 0) > 0 or coalesce(cardinality(p_steps), 0) > 0 then
    insert into public.recipes (variation_id, ingredients, steps)
    values (p_variation_id, coalesce(p_ingredients, '{}'), coalesce(p_steps, '{}'));
  end if;

  insert into public.posts (id, variation_id, notes)
  values (p_post_id, p_variation_id, p_notes);

  insert into public.post_photos (id, post_id, position, full_path, thumb_path, width, height)
  select
    (photo ->> 'id')::uuid,
    p_post_id,
    (place - 1)::smallint,
    photo ->> 'full_path',
    photo ->> 'thumb_path',
    (photo ->> 'width')::integer,
    (photo ->> 'height')::integer
  from jsonb_array_elements(p_photos) with ordinality as listed (photo, place);

  return p_post_id;
end;
$$;

comment on function public.create_variation_post is
  'Posts a new version of one of your dishes (version, recipe, post and photos) in one transaction, as the caller.';

revoke execute on function public.create_variation_post from public, anon;
grant execute on function public.create_variation_post to authenticated;
