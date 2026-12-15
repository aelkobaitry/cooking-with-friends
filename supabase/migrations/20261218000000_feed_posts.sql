-- T-22: the feed.
--
-- The feed is the newest posts by the people you follow. PostgREST can't join
-- through follows on its own without a long list of ids in the address, so
-- this function picks the posts and the app embeds the rest (author, photos,
-- dish) on its result, as it does for a table.
--
-- Paging is by position, not by offset: pass the created_at and id of the last
-- post you have, and you get the ones after it. A post written while you scroll
-- doesn't shift the pages. With a time and no id, you get posts strictly older.
--
-- Each page reads the followed people's posts older than the cursor and keeps
-- the newest few (posts_author_id_created_at_idx per author). Fine at friends
-- scale; a much larger follow graph would want a fan-out table.
--
-- It runs as the caller (security invoker), so row-level security applies, and
-- "you" is auth.uid(). Signed out, it returns nothing.

create function public.feed_posts(
  p_category text default null,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
) returns setof public.posts
language sql
stable
security invoker
set search_path = ''
as $$
  select p.*
  from public.posts p
  join public.follows f
    on f.followee_id = p.author_id
   and f.follower_id = (select auth.uid())
  join public.variations v on v.id = p.variation_id
  join public.dishes d on d.id = v.dish_id
  where (p_category is null or d.category = p_category)
    and (
      p_before_created_at is null
      or (p_before_id is null and p.created_at < p_before_created_at)
      or (p.created_at, p.id) < (p_before_created_at, p_before_id)
    )
  order by p.created_at desc, p.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

comment on function public.feed_posts is 'Newest posts by the people you follow, optionally in one category, one page at a time.';

revoke execute on function public.feed_posts from public, anon;
grant execute on function public.feed_posts to authenticated;

-- The feed reads follows by follower and posts by author, newest first; both
-- have indexes already (follows' primary key and posts_author_id_created_at_idx).
