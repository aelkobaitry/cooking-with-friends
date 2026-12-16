import type { SupabaseClient } from '@supabase/supabase-js'
import {
  avatarPath,
  AVATARS_BUCKET,
  POST_PHOTOS_BUCKET,
  postPhotoPaths,
  type ResizedPhoto,
} from './photos'
import { toRankedDish, type DishRow, type RankedDish } from './rankings'
import { bestVersion } from './versions'

export interface Profile {
  id: string
  username: string
  bio: string | null
  avatarPath: string | null
}

export interface ProfileStats {
  dishes: number
  followers: number
  following: number
}

export interface Category {
  slug: string
  name: string
}

export interface NewDishPost {
  name: string
  category: string
  ingredients: string[]
  steps: string[]
  notes: string
  photos: { full: ResizedPhoto; thumb: ResizedPhoto }[]
}

export interface NewVersionPost {
  dishId: string
  label: string
  ingredients: string[]
  steps: string[]
  notes: string
  photos: { full: ResizedPhoto; thumb: ResizedPhoto }[]
}

export interface DishVersion {
  variationId: string
  // Place among the remaining versions: database version numbers have gaps after deletes.
  version: number
  label: string | null
  cookedAt: string
  score: number | null
  manual: boolean
  ingredients: string[]
  steps: string[]
  postId: string | null
  thumbPath: string | null
}

export interface DishHistory {
  dish: { id: string; name: string; category: string; categoryName: string }
  owner: Profile
  versions: DishVersion[]
}

export interface PostPhoto {
  fullPath: string
  thumbPath: string
  width: number | null
  height: number | null
}

export interface PostDetail {
  id: string
  notes: string | null
  createdAt: string
  author: Profile
  dish: { id: string; name: string; category: string; categoryName: string }
  variationId: string
  version: number
  versions: number
  photos: PostPhoto[]
  ingredients: string[]
  steps: string[]
  score: number | null
  manual: boolean
  dishScore: number | null
  bestVariationId: string | null
  previous: { version: number; score: number | null } | null
  commentCount: number
  likeCount: number
  likedByMe: boolean
}

export interface PostComment {
  id: string
  body: string
  createdAt: string
  author: Profile
}

export type FeedPost = Omit<PostDetail, 'ingredients' | 'steps'>

export interface FeedCursor {
  createdAt: string
  id: string
}

export interface FeedPage {
  posts: FeedPost[]
  next: FeedCursor | null
}

export interface ProfileChanges {
  username: string
  bio: string
}

// An interface so tests can swap in a fake. Reads throw; writes return a message to show.
export interface DataBackend {
  profileByUsername(username: string): Promise<Profile | null>
  profileById(id: string): Promise<Profile | null>
  profileStats(id: string): Promise<ProfileStats>
  categories(): Promise<Category[]>
  dishesOf(ownerId: string): Promise<RankedDish[]>
  post(id: string): Promise<PostDetail | null>
  dishVersions(dishId: string): Promise<DishHistory | null>
  dishCount(ownerId: string, category: string): Promise<number>
  feed(options: { category: string | null; after: FeedCursor | null }): Promise<FeedPage>
  // null when it couldn't check.
  isUsernameTaken(username: string, exceptId: string): Promise<boolean | null>
  saveProfile(id: string, changes: ProfileChanges): Promise<{ error: string | null }>
  saveAvatar(
    id: string,
    photo: ResizedPhoto,
    oldPath: string | null,
  ): Promise<{ error: string | null }>
  isFollowing(followerId: string, followeeId: string): Promise<boolean>
  follow(followerId: string, followeeId: string): Promise<{ error: string | null }>
  unfollow(followerId: string, followeeId: string): Promise<{ error: string | null }>
  followersOf(id: string): Promise<Profile[]>
  followingOf(id: string): Promise<Profile[]>
  // Up to PEOPLE_SEARCH_LIMIT, usernames starting with the search before those containing it.
  searchProfiles(query: string): Promise<Profile[]>
  createDishPost(
    userId: string,
    post: NewDishPost,
  ): Promise<{ error: string; postId?: undefined } | { error: null; postId: string }>
  createVersionPost(
    userId: string,
    post: NewVersionPost,
  ): Promise<{ error: string; postId?: undefined } | { error: null; postId: string }>
  saveComparisons(
    variationId: string,
    answers: { otherVariationId: string; newWasBetter: boolean }[],
    replacing?: string[],
  ): Promise<{ error: string | null }>
  // Call rerank afterwards: the other dishes in the category move around a hand-set score.
  setManualScore(variationId: string, score: number | null): Promise<{ error: string | null }>
  rerank(category: string): Promise<{ error: string | null }>
  comments(postId: string): Promise<PostComment[]>
  addComment(
    postId: string,
    body: string,
  ): Promise<
    | { error: string; posted?: true | 'maybe'; comment?: undefined }
    | { error: null; posted?: undefined; comment: PostComment }
  >
  // A comment that's already gone counts as deleted.
  deleteComment(id: string): Promise<{ error: string | null }>
  like(postId: string): Promise<{ error: string | null }>
  unlike(postId: string): Promise<{ error: string | null }>
  avatarUrl(path: string): string
  photoUrl(path: string): string
}

const PAGE_SIZE = 1000
const GENERIC_ERROR = 'Something went wrong. Try again.'

interface ProfileRow {
  id: string
  username: string
  bio: string | null
  avatar_path: string | null
}

const PROFILE_COLUMNS = 'id, username, bio, avatar_path'

function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    username: row.username,
    bio: row.bio,
    avatarPath: row.avatar_path,
  }
}

export const PEOPLE_SEARCH_LIMIT = 20

// People often type the @ they see in handles elsewhere.
export function usernameQuery(text: string): string {
  return text.trim().replace(/^@+/, '').trim().toLowerCase()
}

export function byUsernameMatch(query: string) {
  return (a: Profile, b: Profile) =>
    Number(!a.username.startsWith(query)) - Number(!b.username.startsWith(query)) ||
    (a.username < b.username ? -1 : a.username > b.username ? 1 : 0)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Must match the database's check on manual scores.
export function isManualScore(score: number): boolean {
  return (
    Number.isFinite(score) &&
    score >= 0 &&
    score <= 10 &&
    Math.abs(score * 10 - Math.round(score * 10)) < 1e-9
  )
}

// PostgREST may return an embed as an object or as an array.
type OneOrMany<T> = T | T[] | null | undefined

function one<T>(value: OneOrMany<T>): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

interface PostDetailRow {
  id: string
  notes: string | null
  created_at: string
  author: OneOrMany<ProfileRow>
  post_photos: OneOrMany<{
    full_path: string
    thumb_path: string
    width: number | null
    height: number | null
    position: number
  }>
  variation: OneOrMany<{
    id: string
    version: number
    recipes: OneOrMany<{ ingredients: string[] | null; steps: string[] | null }>
    variation_scores: OneOrMany<{
      score: number | string | null
      manual_score: number | string | null
    }>
    dish: OneOrMany<{
      id: string
      name: string
      category: string
      categories: OneOrMany<{ name: string }>
      variations: OneOrMany<{
        id: string
        version: number
        variation_scores: OneOrMany<{ score: number | string | null }>
      }>
    }>
  }>
  comments: OneOrMany<{ count: number | string | null }>
  likes: OneOrMany<{ count: number | string | null }>
  liked_by_me: boolean | null
}

const FEED_PAGE_SIZE = 20

const POST_COLUMNS = `id, notes, created_at, liked_by_me,
  author:profiles!posts_author_id_fkey(${PROFILE_COLUMNS}),
  post_photos(full_path, thumb_path, width, height, position),
  variation:variations!posts_variation_fkey(
    id, version,
    recipes(ingredients, steps),
    variation_scores(score, manual_score),
    dish:dishes!variations_dish_fkey(
      id, name, category, categories(name), variations(id, version, variation_scores(score))
    )
  ),
  comments!comments_post_id_fkey(count),
  likes!likes_post_id_fkey(count)`.replace(/\s+/g, ' ')

// The feed skips the recipe, which can be long.
const FEED_COLUMNS = POST_COLUMNS.replace('recipes(ingredients, steps),', '')

function toPostDetail(row: PostDetailRow): PostDetail | null {
  const author = one(row.author)
  const variation = one(row.variation)
  const dish = one(variation?.dish)
  // Hidden or missing parts mean the post can't be shown.
  if (!author || !variation || !dish) return null
  const photos = (Array.isArray(row.post_photos) ? row.post_photos : [row.post_photos])
    .filter((photo) => photo != null)
    .sort((a, b) => a.position - b.position)
  const recipe = one(variation.recipes)
  const scores = one(variation.variation_scores)
  const versions = (Array.isArray(dish.variations) ? dish.variations : [dish.variations]).filter(
    (version) => version != null,
  )
  // Same rule as the dish_scores view and the versions page: best score, newer version on a tie.
  const best = bestVersion(
    [...versions]
      .sort((a, b) => a.version - b.version)
      .map((version) => ({
        id: version.id,
        score: toNumber(one(version.variation_scores)?.score),
      })),
  )
  const earlier = versions
    .filter((other) => other.version < variation.version)
    .sort((a, b) => a.version - b.version)
  const previous = earlier.at(-1)
  return {
    id: row.id,
    notes: row.notes,
    createdAt: row.created_at,
    author: toProfile(author),
    dish: {
      id: dish.id,
      name: dish.name,
      category: dish.category,
      categoryName: one(dish.categories)?.name ?? dish.category,
    },
    variationId: variation.id,
    version: versions.filter((other) => other.version <= variation.version).length || 1,
    versions: Math.max(versions.length, 1),
    photos: photos.map((photo) => ({
      fullPath: photo.full_path,
      thumbPath: photo.thumb_path,
      width: photo.width,
      height: photo.height,
    })),
    ingredients: recipe?.ingredients ?? [],
    steps: recipe?.steps ?? [],
    score: toNumber(scores?.score),
    manual: toNumber(scores?.manual_score) !== null,
    dishScore: best?.score ?? null,
    bestVariationId: best?.id ?? null,
    previous: previous
      ? {
          version: earlier.length,
          score: toNumber(one(previous.variation_scores)?.score),
        }
      : null,
    commentCount: toNumber(one(row.comments)?.count) ?? 0,
    likeCount: toNumber(one(row.likes)?.count) ?? 0,
    likedByMe: row.liked_by_me === true,
  }
}

interface CommentRow {
  id: string
  body: string
  created_at: string
  author: OneOrMany<ProfileRow>
}

const COMMENT_COLUMNS = `id, body, created_at, author:profiles!comments_author_id_fkey(${PROFILE_COLUMNS})`

function toComment(row: CommentRow): PostComment | null {
  const author = one(row.author)
  if (!author) return null
  return { id: row.id, body: row.body, createdAt: row.created_at, author: toProfile(author) }
}

interface DishHistoryRow {
  id: string
  name: string
  category: string
  categories: OneOrMany<{ name: string }>
  owner: OneOrMany<ProfileRow>
  variations: OneOrMany<{
    id: string
    version: number
    label: string | null
    created_at: string
    recipes: OneOrMany<{ ingredients: string[] | null; steps: string[] | null }>
    variation_scores: OneOrMany<{
      score: number | string | null
      manual_score: number | string | null
    }>
    posts: OneOrMany<{
      id: string
      created_at: string
      post_photos: OneOrMany<{ thumb_path: string; position: number }>
    }>
  }>
}

// Each embed names the foreign key it follows, so a second key between the same
// tables later can't make the query ambiguous.
const DISH_HISTORY_COLUMNS = `id, name, category, categories!dishes_category_fkey(name),
  owner:profiles!dishes_owner_id_fkey(${PROFILE_COLUMNS}),
  variations!variations_dish_fkey(
    id, version, label, created_at,
    recipes!recipes_variation_fkey(ingredients, steps),
    variation_scores!variation_scores_variation_fkey(score, manual_score),
    posts!posts_variation_fkey(
      id, created_at, post_photos!post_photos_post_fkey(thumb_path, position)
    )
  )`.replace(/\s+/g, ' ')

function many<T>(value: OneOrMany<T>): T[] {
  return (Array.isArray(value) ? value : [value]).filter((item) => item != null)
}

function toDishHistory(row: DishHistoryRow): DishHistory | null {
  const owner = one(row.owner)
  if (!owner) return null
  const versions = many(row.variations)
    .sort((a, b) => a.version - b.version)
    .map((variation, index): DishVersion => {
      const recipe = one(variation.recipes)
      const scores = one(variation.variation_scores)
      // The newest post shows for the version; a version cooked twice has two.
      const post = many(variation.posts).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      const cover = many(post?.post_photos).sort((a, b) => a.position - b.position)[0]
      return {
        variationId: variation.id,
        version: index + 1,
        label: variation.label,
        cookedAt: post?.created_at ?? variation.created_at,
        score: toNumber(scores?.score),
        manual: toNumber(scores?.manual_score) !== null,
        ingredients: recipe?.ingredients ?? [],
        steps: recipe?.steps ?? [],
        postId: post?.id ?? null,
        thumbPath: cover?.thumb_path ?? null,
      }
    })
  return {
    dish: {
      id: row.id,
      name: row.name,
      category: row.category,
      categoryName: one(row.categories)?.name ?? row.category,
    },
    owner: toProfile(owner),
    versions,
  }
}

// For a value inside a PostgREST or() filter, where commas and parentheses are syntax.
function quoted(value: string) {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`Couldn't load ${what}: ${error.message}`)
}

export function supabaseData(client: SupabaseClient): DataBackend {
  async function profileWhere(column: 'id' | 'username', value: string) {
    const { data, error } = await client
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq(column, value)
      .maybeSingle<ProfileRow>()
    if (error) fail('the profile', error)
    return data ? toProfile(data) : null
  }

  async function countRows(table: 'dishes' | 'follows', column: string, id: string) {
    const { count, error } = await client
      .from(table)
      .select('*', { count: 'exact', head: true })
      .eq(column, id)
    if (error) fail('the profile', error)
    return count ?? 0
  }

  // follows has two foreign keys to profiles, so each embed names the one it uses
  // (Postgres' default names for the columns' `references`).
  async function people(side: 'followers' | 'following', id: string) {
    const [match, other, fkey] =
      side === 'followers'
        ? ['followee_id', 'follower_id', 'follows_follower_id_fkey']
        : ['follower_id', 'followee_id', 'follows_followee_id_fkey']
    // Keyed by id: if someone follows while a long list is read, a row can shift
    // onto the next page and come back twice.
    const found = new Map<string, Profile>()
    for (let read = 0; ;) {
      const { data, error } = await client
        .from('follows')
        .select(`profile:profiles!${fkey}(${PROFILE_COLUMNS})`)
        .eq(match, id)
        .order('created_at', { ascending: false })
        .order(other)
        .range(read, read + PAGE_SIZE - 1)
      if (error) fail('the list', error)
      const rows = (data ?? []) as unknown as { profile: ProfileRow | ProfileRow[] | null }[]
      if (rows.length === 0) return [...found.values()]
      read += rows.length
      for (const row of rows) {
        const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile
        if (profile && !found.has(profile.id)) found.set(profile.id, toProfile(profile))
      }
    }
  }

  // Photos upload before the post is saved because their paths include the post id.
  async function postWithPhotos(
    userId: string,
    photos: { full: ResizedPhoto; thumb: ResizedPhoto }[],
    what: 'dish' | 'version',
    save: (
      postId: string,
      rows: { id: string; full_path: string; thumb_path: string; width: number; height: number }[],
    ) => PromiseLike<{ error: { code?: string; message: string } | null }>,
  ): Promise<{ error: string; postId?: undefined } | { error: null; postId: string }> {
    const postId = crypto.randomUUID()
    const bucket = client.storage.from(POST_PHOTOS_BUCKET)
    const uploaded: string[] = []
    const rows = []
    for (const photo of photos) {
      const id = crypto.randomUUID()
      const paths = postPhotoPaths(userId, postId, id, photo.full.ext)
      for (const [path, version] of [
        [paths.full, photo.full],
        [paths.thumb, photo.thumb],
      ] as const) {
        const result = await bucket.upload(path, version.blob, {
          contentType: version.ext === 'webp' ? 'image/webp' : 'image/jpeg',
          upsert: false,
        })
        if (result.error) {
          if (uploaded.length > 0) await bucket.remove(uploaded)
          return { error: 'Couldn’t upload your photos. Check your connection and try again.' }
        }
        uploaded.push(path)
      }
      rows.push({
        id,
        full_path: paths.full,
        thumb_path: paths.thumb,
        width: photo.full.width,
        height: photo.full.height,
      })
    }
    const { error } = await save(postId, rows)
    if (error) {
      // With no database code the request may never have got an answer (a
      // dropped connection), so the post may well be saved: keep its photos.
      if (!error.code) {
        return {
          error:
            what === 'dish'
              ? 'Couldn’t tell whether your dish was saved. Check your profile before posting it again.'
              : 'Couldn’t tell whether your new version was saved. Check the dish’s versions before posting it again.',
        }
      }
      await bucket.remove(uploaded)
      // 42501: the dish isn't yours, or it was deleted meanwhile.
      if (what === 'version' && error.code === '42501') {
        return { error: 'This dish isn’t yours, or it has been deleted.' }
      }
      return {
        error:
          what === 'dish'
            ? 'Couldn’t save your dish. Try again.'
            : 'Couldn’t save your new version. Try again.',
      }
    }
    return { error: null, postId }
  }

  return {
    profileByUsername: (username) => profileWhere('username', username.toLowerCase()),
    profileById: (id) => profileWhere('id', id),

    async profileStats(id) {
      const [dishes, followers, following] = await Promise.all([
        countRows('dishes', 'owner_id', id),
        countRows('follows', 'followee_id', id),
        countRows('follows', 'follower_id', id),
      ])
      return { dishes, followers, following }
    },

    async categories() {
      const { data, error } = await client
        .from('categories')
        .select('slug, name')
        .order('sort_order')
      if (error) fail('the categories', error)
      return data ?? []
    },

    async dishesOf(ownerId) {
      const dishes: RankedDish[] = []
      // The API caps how many rows one request returns (1000 by default, maybe
      // fewer), so read page by page and start each page where the last one ended.
      for (;;) {
        const from = dishes.length
        const { data, error } = await client
          .from('dishes')
          .select(
            'id, name, category, variations(id, created_at, variation_scores(score, manual_score), posts(id, created_at, post_photos(thumb_path, position)))',
          )
          .eq('owner_id', ownerId)
          .order('id')
          .range(from, from + PAGE_SIZE - 1)
        if (error) fail('the dishes', error)
        const rows = (data ?? []) as DishRow[]
        dishes.push(...rows.map(toRankedDish))
        if (rows.length === 0) return dishes
      }
    },

    async post(id) {
      // Not an id at all: there's no such post (and the database would reject it).
      if (!UUID.test(id)) return null
      const { data, error } = await client
        .from('posts')
        .select(POST_COLUMNS)
        .eq('id', id)
        .maybeSingle<PostDetailRow>()
      if (error) fail('the dish', error)
      return data ? toPostDetail(data) : null
    },

    async dishVersions(dishId) {
      if (!UUID.test(dishId)) return null
      const { data, error } = await client
        .from('dishes')
        .select(DISH_HISTORY_COLUMNS)
        .eq('id', dishId)
        .maybeSingle<DishHistoryRow>()
      if (error) fail('the dish', error)
      return data ? toDishHistory(data) : null
    },

    async dishCount(ownerId, category) {
      const { count, error } = await client
        .from('dishes')
        .select('*', { count: 'exact', head: true })
        .eq('owner_id', ownerId)
        .eq('category', category)
      if (error) fail('the dishes', error)
      return count ?? 0
    },

    async feed({ category, after }) {
      // Ask for one more than a page, to know whether there's another page.
      const { data, error } = await client
        .rpc('feed_posts', {
          p_category: category,
          p_before_created_at: after?.createdAt ?? null,
          p_before_id: after?.id ?? null,
          p_limit: FEED_PAGE_SIZE + 1,
        })
        .select(FEED_COLUMNS)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
      if (error) fail('your feed', error)
      const rows = (data ?? []) as unknown as PostDetailRow[]
      const page = rows.slice(0, FEED_PAGE_SIZE)
      const last = page.at(-1)
      const posts: FeedPost[] = []
      for (const row of page) {
        const post = toPostDetail(row)
        if (!post) continue
        const { ingredients: _ingredients, steps: _steps, ...rest } = post
        posts.push(rest)
      }
      return {
        posts,
        next:
          rows.length > FEED_PAGE_SIZE && last ? { createdAt: last.created_at, id: last.id } : null,
      }
    },

    async isUsernameTaken(username, exceptId) {
      const { data, error } = await client
        .from('profiles')
        .select('id')
        .eq('username', username)
        .neq('id', exceptId)
        .maybeSingle()
      return error ? null : data !== null
    },

    async saveProfile(id, { username, bio }) {
      // Upsert: creates the profile if sign-up didn't.
      const { error } = await client
        .from('profiles')
        .upsert({ id, username, bio: bio || null }, { onConflict: 'id' })
      if (!error) return { error: null }
      if (error.code === '23505') return { error: 'That username is taken. Try another.' }
      return { error: GENERIC_ERROR }
    },

    async saveAvatar(id, photo, oldPath) {
      const path = avatarPath(id, crypto.randomUUID(), photo.ext)
      const bucket = client.storage.from(AVATARS_BUCKET)
      const upload = await bucket.upload(path, photo.blob, {
        contentType: photo.ext === 'webp' ? 'image/webp' : 'image/jpeg',
        upsert: false,
      })
      if (upload.error) return { error: 'Couldn’t upload that picture. Try again.' }
      const { error } = await client.from('profiles').update({ avatar_path: path }).eq('id', id)
      if (error) {
        await bucket.remove([path])
        return { error: GENERIC_ERROR }
      }
      // The old picture is no longer used. If removing it fails, it just stays behind.
      if (oldPath && oldPath !== path) await bucket.remove([oldPath])
      return { error: null }
    },

    async isFollowing(followerId, followeeId) {
      const { data, error } = await client
        .from('follows')
        .select('follower_id')
        .eq('follower_id', followerId)
        .eq('followee_id', followeeId)
        .maybeSingle()
      if (error) fail('whether you follow them', error)
      return data !== null
    },

    async follow(followerId, followeeId) {
      const { error } = await client
        .from('follows')
        .insert({ follower_id: followerId, followee_id: followeeId })
      // 23505: already following, perhaps from another tab. That's what was asked for.
      if (!error || error.code === '23505') return { error: null }
      return { error: 'Couldn’t follow them. Try again.' }
    },

    async unfollow(followerId, followeeId) {
      const { error } = await client
        .from('follows')
        .delete()
        .eq('follower_id', followerId)
        .eq('followee_id', followeeId)
      return { error: error ? 'Couldn’t unfollow them. Try again.' : null }
    },

    followersOf: (id) => people('followers', id),
    followingOf: (id) => people('following', id),

    async searchProfiles(text) {
      const query = usernameQuery(text)
      if (!query) return []
      const { data, error } = await client
        .rpc('search_profiles', { p_query: query, p_limit: PEOPLE_SEARCH_LIMIT })
        .select(PROFILE_COLUMNS)
      if (error) fail('the search', error)
      // The function returns them in order, but PostgREST's select doesn't promise to keep it.
      return ((data ?? []) as unknown as ProfileRow[]).map(toProfile).sort(byUsernameMatch(query))
    },

    async createDishPost(userId, post) {
      return postWithPhotos(userId, post.photos, 'dish', (postId, photos) =>
        client.rpc('create_dish_post', {
          p_dish_id: crypto.randomUUID(),
          p_variation_id: crypto.randomUUID(),
          p_post_id: postId,
          p_category: post.category,
          p_name: post.name,
          p_ingredients: post.ingredients,
          p_steps: post.steps,
          p_notes: post.notes || null,
          p_photos: photos,
        }),
      )
    },

    async createVersionPost(userId, post) {
      if (!UUID.test(post.dishId)) return { error: 'Couldn’t save your new version. Try again.' }
      return postWithPhotos(userId, post.photos, 'version', (postId, photos) =>
        client.rpc('create_variation_post', {
          p_dish_id: post.dishId,
          p_variation_id: crypto.randomUUID(),
          p_post_id: postId,
          p_label: post.label,
          p_ingredients: post.ingredients,
          p_steps: post.steps,
          p_notes: post.notes || null,
          p_photos: photos,
        }),
      )
    },

    async saveComparisons(variationId, answers, replacing = []) {
      const failed = { error: 'Couldn’t save your answers. Try again.' }
      const answered = new Set(answers.map((a) => a.otherVariationId))
      const stale = replacing.filter((id) => !answered.has(id))
      // The ids are interpolated into the filter below, so only real UUIDs may get that far.
      if (![variationId, ...stale].every((id) => UUID.test(id))) return failed
      // The database fills owner_id and category and orders each pair, so re-answering replaces it.
      // Answers from earlier visits stay: other dishes may have been placed by them.
      if (answers.length > 0) {
        const { error } = await client.from('comparisons').upsert(
          answers.map(({ otherVariationId, newWasBetter }) => ({
            variation_a_id: variationId,
            variation_b_id: otherVariationId,
            better_variation_id: newWasBetter ? variationId : otherVariationId,
          })),
          { onConflict: 'owner_id,variation_a_id,variation_b_id' },
        )
        if (error) return failed
      }
      // A redo drops answers it didn't ask again so they can't contradict the new ones. An earlier
      // visit's answer that the redone round replaced stays gone: the newer rounds are what you meant.
      if (stale.length > 0) {
        const list = stale.join(',')
        const { error } = await client
          .from('comparisons')
          .delete()
          .or(
            `and(variation_a_id.eq.${variationId},variation_b_id.in.(${list})),` +
              `and(variation_b_id.eq.${variationId},variation_a_id.in.(${list}))`,
          )
        if (error) return failed
      }
      return { error: null }
    },

    async setManualScore(variationId, score) {
      const failed = { error: 'Couldn’t save your score. Try again.' }
      if (!UUID.test(variationId) || (score !== null && !isManualScore(score))) return failed
      // The database fills owner_id. A row may already hold a ranked score; only manual_score changes.
      const { error } = await client
        .from('variation_scores')
        .upsert({ variation_id: variationId, manual_score: score }, { onConflict: 'variation_id' })
      return error ? failed : { error: null }
    },

    async rerank(category) {
      const failed = { error: 'Couldn’t update your rankings. Try again.' }
      const { data } = await client.auth.getSession()
      const token = data.session?.access_token
      if (!token) return { error: 'Sign in again to update your rankings.' }
      try {
        const response = await fetch('/api/rank', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ category }),
        })
        return response.ok ? { error: null } : failed
      } catch {
        return failed
      }
    },

    async comments(postId) {
      if (!UUID.test(postId)) return []
      const found: PostComment[] = []
      let last: CommentRow | undefined
      for (;;) {
        let query = client
          .from('comments')
          .select(COMMENT_COLUMNS)
          .eq('post_id', postId)
          .order('created_at')
          .order('id')
          .limit(PAGE_SIZE)
        if (last) {
          const at = quoted(last.created_at)
          query = query.or(`created_at.gt.${at},and(created_at.eq.${at},id.gt.${quoted(last.id)})`)
        }
        const { data, error } = await query
        if (error) fail('the comments', error)
        const rows = (data ?? []) as unknown as CommentRow[]
        for (const row of rows) {
          const comment = toComment(row)
          if (comment) found.push(comment)
        }
        if (rows.length === 0) return found
        last = rows.at(-1)
      }
    },

    async addComment(postId, body) {
      const failed = { error: 'Couldn’t post your comment. Try again.' }
      const text = body.trim()
      if (!UUID.test(postId) || !text) return failed
      // The database fills author_id with whoever is signed in.
      const { data, error } = await client
        .from('comments')
        .insert({ post_id: postId, body: text })
        .select(COMMENT_COLUMNS)
        .single<CommentRow>()
      if (error) {
        if (!error.code) {
          return {
            error:
              'Couldn’t tell whether your comment was posted. Check the comments before posting it again.',
            posted: 'maybe',
          }
        }
        if (error.code === '23503') return { error: 'This post has been deleted.' }
        if (error.code === '23514') return { error: 'Comments can be up to 1,000 characters.' }
        if (error.code === '42501') return { error: 'Sign in again to comment.' }
        return failed
      }
      const comment = toComment(data)
      if (!comment) {
        return {
          error:
            'Your comment was posted, but this page didn’t update. Reload if it doesn’t show up.',
          posted: true,
        }
      }
      return { error: null, comment }
    },

    async deleteComment(id) {
      const failed = { error: 'Couldn’t delete your comment. Try again.' }
      if (!UUID.test(id)) return failed
      const { error } = await client.from('comments').delete().eq('id', id)
      return error ? failed : { error: null }
    },

    async like(postId) {
      const failed = { error: 'Couldn’t like this dish. Try again.' }
      if (!UUID.test(postId)) return failed
      // The database fills user_id with whoever is signed in.
      const { error } = await client.from('likes').insert({ post_id: postId })
      // 23505: already liked, perhaps from another tab.
      if (!error || error.code === '23505') return { error: null }
      if (error.code === '23503') return { error: 'This post has been deleted.' }
      if (error.code === '42501') return { error: 'Sign in again to like this dish.' }
      return failed
    },

    async unlike(postId) {
      const failed = { error: 'Couldn’t unlike this dish. Try again.' }
      if (!UUID.test(postId)) return failed
      // Row-level security limits this to your own like; one that's already gone is no error.
      const { error } = await client.from('likes').delete().eq('post_id', postId)
      return error ? failed : { error: null }
    },

    avatarUrl: (path) => client.storage.from(AVATARS_BUCKET).getPublicUrl(path).data.publicUrl,
    photoUrl: (path) => client.storage.from(POST_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl,
  }
}
