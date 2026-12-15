import type { SupabaseClient } from '@supabase/supabase-js'
import { avatarPath, AVATARS_BUCKET, POST_PHOTOS_BUCKET, type ResizedPhoto } from './photos'
import { toRankedDish, type DishRow, type RankedDish } from './rankings'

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

    avatarUrl: (path) => client.storage.from(AVATARS_BUCKET).getPublicUrl(path).data.publicUrl,
    photoUrl: (path) => client.storage.from(POST_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl,
  }
}
