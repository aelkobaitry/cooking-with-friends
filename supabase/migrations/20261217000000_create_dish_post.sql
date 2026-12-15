-- T-20: post a new dish in one step.
--
-- Posting a new dish writes up to five tables: the dish, its first variation,
-- the variation's recipe, the post and the post's photos. Doing that from the
-- browser one insert at a time could leave half a dish behind if a step fails
-- or the tab closes, so this function does it in one transaction.
--
-- It runs as the caller (security invoker): row-level security, column grants
-- and every check constraint apply exactly as they would to separate inserts.
-- The owner and author columns default to auth.uid().
--
-- The browser picks the ids, uploads the photo files first (their paths
-- include the post id), then calls this with the paths. If the call fails, the
-- browser removes the files it uploaded.
--
-- p_photos is a JSON array, in display order, of
--   {"id": uuid, "full_path": text, "thumb_path": text, "width": int, "height": int}
-- A new take on an existing dish (T-26) is a separate function.

create function public.create_dish_post(
  p_dish_id uuid,
  p_variation_id uuid,
  p_post_id uuid,
  p_category text,
  p_name text,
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

  insert into public.dishes (id, category, name)
  values (p_dish_id, p_category, p_name);

  insert into public.variations (id, dish_id)
  values (p_variation_id, p_dish_id);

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

comment on function public.create_dish_post is
  'Posts a new dish (dish, first version, recipe, post and photos) in one transaction, as the caller.';

revoke execute on function public.create_dish_post from public, anon;
grant execute on function public.create_dish_post to authenticated, service_role;
