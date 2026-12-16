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
  displayName: string
  bio: string | null
  /** Path in the avatars bucket, if they have a picture. */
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

/** A new dish, ready to post: text already trimmed and split into lines. */
export interface NewDishPost {
  name: string
  category: string
  ingredients: string[]
  steps: string[]
  notes: string
  /** In display order: each photo's large and small versions. */
  photos: { full: ResizedPhoto; thumb: ResizedPhoto }[]
}

/** A new version of one of your dishes, ready to post: text already trimmed and split into lines. */
export interface NewVersionPost {
  dishId: string
  /** What changed since the last version, like "less sugar". */
  label: string
  ingredients: string[]
  steps: string[]
  notes: string
  photos: { full: ResizedPhoto; thumb: ResizedPhoto }[]
}

/** One version of a dish in its history. */
export interface DishVersion {
  variationId: string
  /** Its place among the dish's versions, from 1 (numbers of deleted versions aren't counted). */
  version: number
  /** What changed in this version, as the cook put it. The first version usually has none. */
  label: string | null
  /** When it was cooked: its newest post, or when the version was added. */
  cookedAt: string
  score: number | null
  manual: boolean
  ingredients: string[]
  steps: string[]
  /** Its newest post and that post's first photo, if it has a post. */
  postId: string | null
  thumbPath: string | null
}

/** A dish with every version of it, oldest first. */
export interface DishHistory {
  dish: { id: string; name: string; category: string; categoryName: string }
  owner: Profile
  versions: DishVersion[]
}

/** One photo on a post, as stored: paths in the post-photos bucket and the full size. */
export interface PostPhoto {
  fullPath: string
  thumbPath: string
  width: number | null
  height: number | null
}

/** Everything the post page shows about one post. */
export interface PostDetail {
  id: string
  notes: string | null
  createdAt: string
  author: Profile
  dish: { id: string; name: string; category: string; categoryName: string }
  /** The version of the dish this post is about. */
  variationId: string
  /** Which version of the dish this post is (1 for the first), and how many versions there are. */
  version: number
  versions: number
  /** In display order. */
  photos: PostPhoto[]
  ingredients: string[]
  steps: string[]
  /** This version's score, and whether the cook set it by hand. Null until ranked. */
  score: number | null
  manual: boolean
  /** The dish's score: its best version's. Null until any version is ranked. */
  dishScore: number | null
  /** The dish's best version (the newer one on a tie, as on the versions page). Null until any version is ranked. */
  bestVariationId: string | null
  /** The version just before this one, and its score. Null for the first version. */
  previous: { version: number; score: number | null } | null
}

/** A post in the feed: the post page's details, without the recipe. */
export type FeedPost = Omit<PostDetail, 'ingredients' | 'steps'>

/** Where the next page of the feed starts: the last post you have. */
export interface FeedCursor {
  createdAt: string
  id: string
}

export interface FeedPage {
  posts: FeedPost[]
  /** Pass this back for the next page; null when there are no more. */
  next: FeedCursor | null
}

export interface ProfileChanges {
  displayName: string
  username: string
  bio: string
}

/**
 * What the screens read from and write to the database, so tests can swap in
 * a fake. Reads throw on failure; writes return a message to show.
 */
export interface DataBackend {
  profileByUsername(username: string): Promise<Profile | null>
  profileById(id: string): Promise<Profile | null>
  profileStats(id: string): Promise<ProfileStats>
  /** Every category, in display order. */
  categories(): Promise<Category[]>
  /** All of someone's dishes with their scores, in no particular order. */
  dishesOf(ownerId: string): Promise<RankedDish[]>
  /** One post with its dish, recipe, photos and score, or null if there's no such post. */
  post(id: string): Promise<PostDetail | null>
  /** A dish and all its versions, oldest first, or null if there's no such dish. */
  dishVersions(dishId: string): Promise<DishHistory | null>
  /** How many dishes someone has in one category. */
  dishCount(ownerId: string, category: string): Promise<number>
  /**
   * A page of your feed: posts by the people you follow, newest first,
   * optionally in one category. Start with `after` null.
   */
  feed(options: { category: string | null; after: FeedCursor | null }): Promise<FeedPage>
  /** Whether someone other than `exceptId` uses this username. Errors count as "not taken". */
  isUsernameTaken(username: string, exceptId: string): Promise<boolean>
  /** Saves your own profile, creating it if the sign-up didn't. */
  saveProfile(id: string, changes: ProfileChanges): Promise<{ error: string | null }>
  /** Uploads a new profile picture and points the profile at it. */
  saveAvatar(
    id: string,
    photo: ResizedPhoto,
    oldPath: string | null,
  ): Promise<{ error: string | null }>
  /** Whether `followerId` follows `followeeId`. */
  isFollowing(followerId: string, followeeId: string): Promise<boolean>
  /** `followerId` (you) starts following `followeeId`. Already following counts as done. */
  follow(followerId: string, followeeId: string): Promise<{ error: string | null }>
  /** `followerId` (you) stops following `followeeId`. Not following counts as done. */
  unfollow(followerId: string, followeeId: string): Promise<{ error: string | null }>
  /** The people who follow someone, newest first. */
  followersOf(id: string): Promise<Profile[]>
  /** The people someone follows, newest first. */
  followingOf(id: string): Promise<Profile[]>
  /**
   * Posts a new dish: uploads the photos, then saves the dish, its first
   * version, recipe, post and photos together. Returns the new post's id.
   */
  createDishPost(
    userId: string,
    post: NewDishPost,
  ): Promise<{ error: string; postId?: undefined } | { error: null; postId: string }>
  /**
   * Posts a new version of one of your dishes: uploads the photos, then saves
   * the version, its recipe, post and photos together. Returns the new post's id.
   */
  createVersionPost(
    userId: string,
    post: NewVersionPost,
  ): Promise<{ error: string; postId?: undefined } | { error: null; postId: string }>
  /**
   * Saves your "which was better?" answers for one version of a dish. A pair
   * answered before gets the new answer; other earlier answers stay, except
   * those listed in `replacing` (a redo) that weren't answered again.
   */
  saveComparisons(
    variationId: string,
    answers: { otherVariationId: string; newWasBetter: boolean }[],
    /** Versions it was compared with earlier in this round of asking; answers against those that weren't asked again are removed. */
    replacing?: string[],
  ): Promise<{ error: string | null }>
  /**
   * Sets your own score for one version of a dish, from 0 to 10 in steps of
   * 0.1. It shows in place of the score from your rankings. Null goes back to
   * the score from your rankings. Run `rerank` afterwards: the others in the
   * category move around a score set by hand.
   */
  setManualScore(variationId: string, score: number | null): Promise<{ error: string | null }>
  /** Rebuilds your ranked scores in a category from your answers (POST /api/rank). */
  rerank(category: string): Promise<{ error: string | null }>
  avatarUrl(path: string): string
  photoUrl(path: string): string
}

const PAGE_SIZE = 1000
const GENERIC_ERROR = 'Something went wrong. Try again.'

interface ProfileRow {
  id: string
  username: string
  display_name: string
  bio: string | null
  avatar_path: string | null
}

const PROFILE_COLUMNS = 'id, username, display_name, bio, avatar_path'

function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    avatarPath: row.avatar_path,
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A score the database takes: 0 to 10 with at most one decimal. */
export function isManualScore(score: number): boolean {
  return (
    Number.isFinite(score) &&
    score >= 0 &&
    score <= 10 &&
    Math.abs(score * 10 - Math.round(score * 10)) < 1e-9
  )
}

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

/** The shape PostgREST returns for the post query. Embeds may be objects or arrays. */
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
}

const FEED_PAGE_SIZE = 20

const POST_COLUMNS = `id, notes, created_at,
  author:profiles!posts_author_id_fkey(${PROFILE_COLUMNS}),
  post_photos(full_path, thumb_path, width, height, position),
  variation:variations!posts_variation_fkey(
    id, version,
    recipes(ingredients, steps),
    variation_scores(score, manual_score),
    dish:dishes!variations_dish_fkey(
      id, name, category, categories(name), variations(id, version, variation_scores(score))
    )
  )`.replace(/\s+/g, ' ')

/** The feed needs everything the post page does except the recipe, which can be long. */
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
  // Same rule as the dish_scores view and the versions page: the best version's
  // score, and the newer version on a tie.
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
    // Version numbers aren't reused after a delete, so count this one's place among those left.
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
  }
}

/** The shape PostgREST returns for a dish's history. Embeds may be objects or arrays. */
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
    // Read page by page, starting each page where the last one ended.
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

  /**
   * Uploads a new post's photos, then saves the post with `save`. The files go
   * first: their paths include the post id. If saving fails, they're removed.
   */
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
      return !error && data !== null
    },

    async saveProfile(id, { displayName, username, bio }) {
      const { error } = await client
        .from('profiles')
        .upsert({ id, display_name: displayName, username, bio: bio || null }, { onConflict: 'id' })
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
      // The ids go into a filter below, so only real ids get that far.
      if (![variationId, ...stale].every((id) => UUID.test(id))) return failed
      // owner_id and category are filled in by the database; it also puts each
      // pair in a fixed order, so answering the same pair again replaces the
      // old answer. Answers from earlier visits stay: other dishes may have
      // been placed by them.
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
      // A redo that didn't ask about a dish again takes back that answer, so
      // it can't contradict the new ones. If the round being redone had
      // replaced an answer from an earlier visit, that pair is gone now, not
      // put back: the newer rounds are what you meant.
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
      // owner_id is filled in by the database. A row may already be there with
      // a score from your rankings; only the manual score changes.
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

    avatarUrl: (path) => client.storage.from(AVATARS_BUCKET).getPublicUrl(path).data.publicUrl,
    photoUrl: (path) => client.storage.from(POST_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl,
  }
}
