import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { supabaseData } from './data'

type Result = { data?: unknown; error?: unknown; count?: number | null }
type Call = [method: string, args: unknown[]]

function fakeClient(results: Record<string, Result[]>) {
  const queries: { table: string; calls: Call[] }[] = []
  function builderFor(table: string) {
    const calls: Call[] = []
    queries.push({ table, calls })
    const builder: object = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            const result = results[table]?.shift() ?? { data: null, error: null }
            return (resolve: (value: Result) => void) => resolve({ error: null, ...result })
          }
          return (...args: unknown[]) => {
            calls.push([String(prop), args])
            return builder
          }
        },
      },
    )
    return builder
  }
  const from = (table: string) => builderFor(table)
  const buckets = new Map<
    string,
    {
      upload: ReturnType<
        typeof vi.fn<(path: string, body: Blob, options: object) => Promise<Result>>
      >
      remove: ReturnType<typeof vi.fn<(paths: string[]) => Promise<Result>>>
    }
  >()
  const storage = {
    from(bucket: string) {
      if (!buckets.has(bucket)) {
        buckets.set(bucket, {
          upload: vi.fn<(path: string, body: Blob, options: object) => Promise<Result>>(
            async () => ({ data: {}, error: null }),
          ),
          remove: vi.fn<(paths: string[]) => Promise<Result>>(async () => ({
            data: [],
            error: null,
          })),
        })
      }
      return {
        ...buckets.get(bucket)!,
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://cdn.test/${bucket}/${path}` },
        }),
      }
    },
  }
  const rpc = vi.fn<(name: string, args: object) => object>((name) => builderFor(`rpc:${name}`))
  const client = { from, storage, rpc } as unknown as SupabaseClient
  const bucket = (name: string) => {
    storage.from(name)
    return buckets.get(name)!
  }
  return { client, queries, bucket, rpc }
}

const ID = '00000000-0000-0000-0000-000000000001'
const DISH_ID = '00000000-0000-0000-0000-0000000000d1'
const row = { id: ID, username: 'ada', bio: null, avatar_path: null }

describe('supabaseData', () => {
  it('finds a profile by username, in lower case', async () => {
    const { client, queries } = fakeClient({ profiles: [{ data: row }] })
    expect(await supabaseData(client).profileByUsername('Ada')).toEqual({
      id: ID,
      username: 'ada',
      bio: null,
      avatarPath: null,
    })
    expect(queries[0].calls).toContainEqual(['eq', ['username', 'ada']])
  })

  it('returns null for a missing profile, and throws when the read fails', async () => {
    const { client } = fakeClient({ profiles: [{ data: null }, { error: { message: 'offline' } }] })
    const data = supabaseData(client)
    expect(await data.profileById(ID)).toBeNull()
    await expect(data.profileById(ID)).rejects.toThrow(/offline/)
  })

  it('counts dishes, followers and following', async () => {
    const { client, queries } = fakeClient({
      dishes: [{ count: 23 }],
      follows: [{ count: 58 }, { count: 41 }],
    })
    expect(await supabaseData(client).profileStats(ID)).toEqual({
      dishes: 23,
      followers: 58,
      following: 41,
    })
    expect(queries.map((q) => q.calls.find(([m]) => m === 'eq')?.[1])).toEqual([
      ['owner_id', ID],
      ['followee_id', ID],
      ['follower_id', ID],
    ])
    expect(queries[0].calls[0]).toEqual(['select', ['*', { count: 'exact', head: true }]])
  })

  it('reads every page of dishes and works out their scores', async () => {
    const dish = (id: string) => ({
      id,
      name: id,
      category: 'mains',
      variations: [
        {
          id: `v-${id}`,
          created_at: '2026-12-01',
          // PostgREST returns this embed as a list.
          variation_scores: [{ score: 8, manual_score: null }],
        },
      ],
    })
    const { client, queries } = fakeClient({
      dishes: [{ data: [dish('a'), dish('b')] }, { data: [dish('c')] }, { data: [] }],
    })
    const dishes = await supabaseData(client).dishesOf(ID)
    expect(dishes.map((d) => [d.id, d.score])).toEqual([
      ['a', 8],
      ['b', 8],
      ['c', 8],
    ])
    // A server cap can return a short page; the next page must start after the last row read.
    expect(queries.map((q) => q.calls.find(([m]) => m === 'range')?.[1])).toEqual([
      [0, 999],
      [2, 1001],
      [3, 1002],
    ])
    expect(String(queries[0].calls[0][1][0])).toContain('variation_scores(score, manual_score)')
  })

  it('counts someone’s dishes in one category', async () => {
    const { client, queries } = fakeClient({
      dishes: [{ count: 2 }, { count: null }, { error: { message: 'offline' } }],
    })
    const data = supabaseData(client)
    expect(await data.dishCount(ID, 'mains')).toBe(2)
    expect(await data.dishCount(ID, 'mains')).toBe(0)
    await expect(data.dishCount(ID, 'mains')).rejects.toThrow(/offline/)
    expect(queries[0].calls).toEqual([
      ['select', ['*', { count: 'exact', head: true }]],
      ['eq', ['owner_id', ID]],
      ['eq', ['category', 'mains']],
    ])
  })

  it('follows and unfollows, treating a repeat follow as done', async () => {
    const { client, queries } = fakeClient({
      follows: [
        { data: { follower_id: ID } },
        { data: null },
        { error: null },
        { error: { code: '23505', message: 'duplicate' } },
        { error: { code: '42501', message: 'denied' } },
        { error: null },
        { error: { code: 'x', message: 'x' } },
      ],
    })
    const data = supabaseData(client)
    expect(await data.isFollowing(ID, 'jess')).toBe(true)
    expect(await data.isFollowing(ID, 'cy')).toBe(false)
    expect(queries[0].calls).toContainEqual(['eq', ['follower_id', ID]])
    expect(queries[0].calls).toContainEqual(['eq', ['followee_id', 'jess']])
    expect(await data.follow(ID, 'jess')).toEqual({ error: null })
    expect(queries[2].calls).toContainEqual(['insert', [{ follower_id: ID, followee_id: 'jess' }]])
    expect(await data.follow(ID, 'jess')).toEqual({ error: null })
    expect(await data.follow(ID, 'jess')).toEqual({ error: 'Couldn’t follow them. Try again.' })
    expect(await data.unfollow(ID, 'jess')).toEqual({ error: null })
    expect(queries[5].calls.map(([m]) => m)).toEqual(['delete', 'eq', 'eq'])
    expect(await data.unfollow(ID, 'jess')).toEqual({
      error: 'Couldn’t unfollow them. Try again.',
    })
  })

  it('throws when it can’t tell whether you follow someone', async () => {
    const { client } = fakeClient({ follows: [{ error: { message: 'down' } }] })
    await expect(supabaseData(client).isFollowing(ID, 'jess')).rejects.toThrow('down')
  })

  it('lists followers and following page by page, newest first', async () => {
    const followRow = (id: string) => ({
      profile: { id, username: id, bio: null, avatar_path: null },
    })
    const { client, queries } = fakeClient({
      follows: [
        { data: [followRow('ben'), { profile: null }] },
        { data: [followRow('cy'), followRow('ben')] },
        { data: [] },
        { data: [{ profile: [followRow('dee').profile] }] },
        { data: [] },
      ],
    })
    const data = supabaseData(client)
    expect((await data.followersOf(ID)).map((p) => p.username)).toEqual(['ben', 'cy'])
    expect(queries.slice(0, 3).map((q) => q.calls.find(([m]) => m === 'range')?.[1])).toEqual([
      [0, 999],
      [2, 1001],
      [4, 1003],
    ])
    expect(queries[0].calls).toContainEqual(['eq', ['followee_id', ID]])
    expect(String(queries[0].calls[0][1][0])).toContain('profiles!follows_follower_id_fkey')
    expect(queries[0].calls).toContainEqual(['order', ['created_at', { ascending: false }]])

    expect((await data.followingOf(ID)).map((p) => p.username)).toEqual(['dee'])
    expect(queries[3].calls).toContainEqual(['eq', ['follower_id', ID]])
    expect(String(queries[3].calls[0][1][0])).toContain('profiles!follows_followee_id_fkey')
  })

  it('checks whether someone else has a username', async () => {
    const { client, queries } = fakeClient({
      profiles: [{ data: { id: 'x' } }, { data: null }, { error: { message: 'offline' } }],
    })
    const data = supabaseData(client)
    expect(await data.isUsernameTaken('jess', ID)).toBe(true)
    expect(await data.isUsernameTaken('ada', ID)).toBe(false)
    expect(await data.isUsernameTaken('ada', ID)).toBeNull()
    expect(queries[0].calls).toContainEqual(['neq', ['id', ID]])
  })

  it('saves a profile with an upsert, and explains a taken username', async () => {
    const { client, queries } = fakeClient({
      profiles: [
        { error: null },
        { error: { code: '23505', message: 'duplicate' } },
        { error: { code: 'x', message: 'x' } },
      ],
    })
    const data = supabaseData(client)
    const changes = { username: 'ada', bio: '' }
    expect(await data.saveProfile(ID, changes)).toEqual({ error: null })
    expect(queries[0].calls[0]).toEqual([
      'upsert',
      [{ id: ID, username: 'ada', bio: null }, { onConflict: 'id' }],
    ])
    expect((await data.saveProfile(ID, changes)).error).toMatch(/username is taken/)
    expect((await data.saveProfile(ID, changes)).error).toMatch(/Try again/)
  })

  it('uploads a picture to a new file in your folder, then removes the old one', async () => {
    const { client, queries, bucket } = fakeClient({ profiles: [{ error: null }] })
    const photo = { blob: new Blob(['x']), width: 400, height: 400, ext: 'webp' as const }
    expect(await supabaseData(client).saveAvatar(ID, photo, `${ID}/old.webp`)).toEqual({
      error: null,
    })
    const avatars = bucket('avatars')
    const [path, body, options] = avatars.upload.mock.calls[0]
    expect(path).toMatch(new RegExp(`^${ID}/[0-9a-f-]{36}\\.webp$`))
    expect(body).toBe(photo.blob)
    expect(options).toEqual({ contentType: 'image/webp', upsert: false })
    expect(queries[0].calls).toEqual([
      ['update', [{ avatar_path: path }]],
      ['eq', ['id', ID]],
    ])
    expect(avatars.remove).toHaveBeenCalledWith([`${ID}/old.webp`])
  })

  it('removes the new picture again if the profile can’t point at it', async () => {
    const { client, bucket } = fakeClient({ profiles: [{ error: { message: 'nope' } }] })
    const photo = { blob: new Blob(['x']), width: 1, height: 1, ext: 'jpg' as const }
    const result = await supabaseData(client).saveAvatar(ID, photo, `${ID}/old.webp`)
    expect(result.error).toMatch(/Try again/)
    const avatars = bucket('avatars')
    const uploaded = avatars.upload.mock.calls[0][0]
    expect(avatars.remove).toHaveBeenCalledExactlyOnceWith([uploaded])
  })

  it('stops if the upload fails', async () => {
    const { client, queries, bucket } = fakeClient({})
    bucket('avatars').upload.mockResolvedValueOnce({ data: null, error: { message: 'too big' } })
    const photo = { blob: new Blob(['x']), width: 1, height: 1, ext: 'jpg' as const }
    expect((await supabaseData(client).saveAvatar(ID, photo, null)).error).toMatch(/upload/)
    expect(queries).toHaveLength(0)
  })

  it('builds public links for pictures', () => {
    const { client } = fakeClient({})
    const data = supabaseData(client)
    expect(data.avatarUrl('a/b.webp')).toBe('https://cdn.test/avatars/a/b.webp')
    expect(data.photoUrl('a/b.webp')).toBe('https://cdn.test/post-photos/a/b.webp')
  })

  describe('post', () => {
    const POST_ID = '00000000-0000-0000-0000-0000000000aa'
    const postRow = {
      id: POST_ID,
      notes: 'Smoky',
      created_at: '2026-12-13T19:00:00Z',
      author: row,
      post_photos: [
        { full_path: 'b.webp', thumb_path: 'b-t.webp', width: 800, height: 600, position: 1 },
        { full_path: 'a.webp', thumb_path: 'a-t.webp', width: null, height: null, position: 0 },
      ],
      variation: {
        id: 'v2',
        version: 2,
        recipes: [{ ingredients: ['beans'], steps: ['Simmer.'] }],
        variation_scores: [{ score: '7.9', manual_score: null }],
        dish: {
          id: 'dish-1',
          name: 'Chili',
          category: 'mains',
          categories: { name: 'Mains' },
          variations: [
            { id: 'v1', version: 1, variation_scores: [{ score: '6.0' }] },
            { id: 'v2', version: 2, variation_scores: [{ score: '7.9' }] },
            { id: 'v3', version: 4, variation_scores: [] },
          ],
        },
      },
      comments: [{ count: 3 }],
      likes: [{ count: '5' }],
      liked_by_me: true,
    }

    it('reads one post with its dish, recipe, photos and scores', async () => {
      const { client, queries } = fakeClient({ posts: [{ data: postRow }] })
      expect(await supabaseData(client).post(POST_ID)).toEqual({
        id: POST_ID,
        notes: 'Smoky',
        createdAt: '2026-12-13T19:00:00Z',
        author: { id: ID, username: 'ada', bio: null, avatarPath: null },
        dish: { id: 'dish-1', name: 'Chili', category: 'mains', categoryName: 'Mains' },
        variationId: 'v2',
        version: 2,
        versions: 3,
        photos: [
          { fullPath: 'a.webp', thumbPath: 'a-t.webp', width: null, height: null },
          { fullPath: 'b.webp', thumbPath: 'b-t.webp', width: 800, height: 600 },
        ],
        ingredients: ['beans'],
        steps: ['Simmer.'],
        score: 7.9,
        manual: false,
        dishScore: 7.9,
        bestVariationId: 'v2',
        previous: { version: 1, score: 6 },
        commentCount: 3,
        likeCount: 5,
        likedByMe: true,
      })
      const [select] = queries[0].calls.find(([method]) => method === 'select')![1] as string[]
      expect(select).toContain('author:profiles!posts_author_id_fkey(')
      expect(select).toContain('comments!comments_post_id_fkey(count)')
      expect(select).toContain('likes!likes_post_id_fkey(count)')
      expect(select).toContain('liked_by_me')
      expect(select).toContain('variation:variations!posts_variation_fkey(')
      expect(select).toContain('dish:dishes!variations_dish_fkey(')
      expect(queries[0].calls).toContainEqual(['eq', ['id', POST_ID]])
    })

    it('copes with a missing recipe and score, and a manual score', async () => {
      const bare = {
        ...postRow,
        post_photos: null,
        comments: null,
        likes: null,
        liked_by_me: null,
        variation: {
          ...postRow.variation,
          recipes: [],
          variation_scores: { score: '9.0', manual_score: '9' },
          dish: {
            ...postRow.variation.dish,
            categories: null,
            variations: { id: 'v2', version: 2 },
          },
        },
      }
      const { client } = fakeClient({ posts: [{ data: bare }] })
      expect(await supabaseData(client).post(POST_ID)).toMatchObject({
        dish: { categoryName: 'mains' },
        versions: 1,
        photos: [],
        ingredients: [],
        steps: [],
        score: 9,
        manual: true,
        dishScore: null,
        bestVariationId: null,
        previous: null,
        commentCount: 0,
        likeCount: 0,
        likedByMe: false,
      })
    })

    it('gives the best version to the newer one on a tie, as the versions page does', async () => {
      const tied = {
        ...postRow,
        variation: {
          ...postRow.variation,
          dish: {
            ...postRow.variation.dish,
            variations: [
              { id: 'v3', version: 4, variation_scores: [{ score: '7.9' }] },
              { id: 'v1', version: 1, variation_scores: [{ score: '6.0' }] },
              { id: 'v2', version: 2, variation_scores: [{ score: '7.9' }] },
            ],
          },
        },
      }
      const { client } = fakeClient({ posts: [{ data: tied }] })
      expect(await supabaseData(client).post(POST_ID)).toMatchObject({
        score: 7.9,
        dishScore: 7.9,
        bestVariationId: 'v3',
      })
    })

    it('counts the version among those left after one was deleted', async () => {
      const gap = {
        ...postRow,
        variation: {
          ...postRow.variation,
          version: 3,
          dish: {
            ...postRow.variation.dish,
            variations: [
              { id: 'v1', version: 1, variation_scores: [] },
              { id: 'v3', version: 3, variation_scores: [] },
            ],
          },
        },
      }
      const { client } = fakeClient({ posts: [{ data: gap }] })
      expect(await supabaseData(client).post(POST_ID)).toMatchObject({
        version: 2,
        versions: 2,
        previous: { version: 1, score: null },
      })
    })

    it('returns null for a missing post or one whose parts can’t be read', async () => {
      const { client } = fakeClient({
        posts: [{ data: null }, { data: { ...postRow, author: null } }],
      })
      const data = supabaseData(client)
      expect(await data.post(POST_ID)).toBeNull()
      expect(await data.post(POST_ID)).toBeNull()
    })

    it('doesn’t ask the database about something that isn’t an id', async () => {
      const { client, queries } = fakeClient({})
      expect(await supabaseData(client).post('123')).toBeNull()
      expect(queries).toHaveLength(0)
    })

    it('throws when the read fails', async () => {
      const { client } = fakeClient({ posts: [{ error: { message: 'boom' } }] })
      await expect(supabaseData(client).post(POST_ID)).rejects.toThrow(/boom/)
    })
  })

  describe('feed', () => {
    const feedRow = (n: number) => ({
      id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`,
      notes: null,
      created_at: `2026-12-01T00:00:${String(n % 60).padStart(2, '0')}+00:00`,
      author: row,
      post_photos: [],
      variation: {
        version: 1,
        variation_scores: [],
        dish: {
          id: `dish-${n}`,
          name: `Dish ${n}`,
          category: 'mains',
          categories: { name: 'Mains' },
          variations: [{ id: `v${n}`, version: 1, variation_scores: [] }],
        },
      },
      comments: [{ count: n }],
      likes: [{ count: n * 2 }],
      liked_by_me: n % 2 === 0,
    })

    it('asks for one more than a page, newest first, and returns where to go on', async () => {
      const rows = Array.from({ length: 21 }, (_, i) => feedRow(21 - i))
      const { client, rpc, queries } = fakeClient({ 'rpc:feed_posts': [{ data: rows }] })
      const page = await supabaseData(client).feed({ category: 'mains', after: null })
      expect(rpc).toHaveBeenCalledWith('feed_posts', {
        p_category: 'mains',
        p_before_created_at: null,
        p_before_id: null,
        p_limit: 21,
      })
      const calls = queries.find((q) => q.table === 'rpc:feed_posts')!.calls
      const [select] = calls.find(([method]) => method === 'select')![1] as string[]
      expect(select).toContain('variation:variations!posts_variation_fkey(')
      expect(select).not.toContain('recipes')
      expect(select).toContain('comments!comments_post_id_fkey(count)')
      expect(select).toContain('likes!likes_post_id_fkey(count)')
      expect(select).toContain('liked_by_me')
      expect(calls).toContainEqual(['order', ['created_at', { ascending: false }]])
      expect(calls).toContainEqual(['order', ['id', { ascending: false }]])
      expect(page.posts).toHaveLength(20)
      expect(page.posts[0]).not.toHaveProperty('ingredients')
      expect(page.posts[0].commentCount).toBe(21)
      expect(page.posts[0]).toMatchObject({ likeCount: 42, likedByMe: false })
      expect(page.posts[1]).toMatchObject({ likeCount: 40, likedByMe: true })
      expect(page.next).toEqual({ createdAt: rows[19].created_at, id: rows[19].id })
    })

    it('passes the cursor on, and stops at the last page', async () => {
      const { client, rpc } = fakeClient({ 'rpc:feed_posts': [{ data: [feedRow(1)] }] })
      const after = { createdAt: '2026-12-01T00:00:05+00:00', id: 'x' }
      const page = await supabaseData(client).feed({ category: null, after })
      expect(rpc.mock.calls[0][1]).toMatchObject({
        p_category: null,
        p_before_created_at: after.createdAt,
        p_before_id: 'x',
      })
      expect(page.posts.map((p) => p.dish.name)).toEqual(['Dish 1'])
      expect(page.next).toBeNull()
    })

    it('throws when the feed can’t load', async () => {
      const { client } = fakeClient({ 'rpc:feed_posts': [{ error: { message: 'boom' } }] })
      await expect(supabaseData(client).feed({ category: null, after: null })).rejects.toThrow(
        /boom/,
      )
    })
  })

  describe('searchProfiles', () => {
    const named = (username: string) => ({ ...row, id: crypto.randomUUID(), username })

    it('asks for 20 profiles matching the trimmed, lowercased search, starts of names first', async () => {
      const { client, rpc, queries } = fakeClient({
        'rpc:search_profiles': [{ data: [named('mojess'), named('jessie'), named('jess')] }],
      })
      const people = await supabaseData(client).searchProfiles('  @JeSS ')
      expect(rpc).toHaveBeenCalledWith('search_profiles', { p_query: 'jess', p_limit: 20 })
      const calls = queries.find((q) => q.table === 'rpc:search_profiles')!.calls
      expect(calls).toContainEqual(['select', ['id, username, bio, avatar_path']])
      expect(people.map((p) => p.username)).toEqual(['jess', 'jessie', 'mojess'])
      expect(people[0]).toEqual({
        id: expect.any(String),
        username: 'jess',
        bio: null,
        avatarPath: null,
      })
    })

    it('doesn’t ask the database about an empty search, and throws when the search fails', async () => {
      const { client, rpc } = fakeClient({
        'rpc:search_profiles': [{ error: { message: 'boom' } }],
      })
      expect(await supabaseData(client).searchProfiles(' @ ')).toEqual([])
      expect(rpc).not.toHaveBeenCalled()
      await expect(supabaseData(client).searchProfiles('ben')).rejects.toThrow(/boom/)
    })
  })

  describe('comments', () => {
    const POST_ID = '00000000-0000-0000-0000-0000000000aa'
    const COMMENT_ID = '00000000-0000-0000-0000-0000000000c1'
    const commentRow = (id: string, author: unknown = row) => ({
      id,
      body: `Comment ${id}`,
      created_at: '2026-12-14T09:00:00Z',
      author,
    })

    it('reads every page of a post’s comments, oldest first, with their writers', async () => {
      const full = Array.from({ length: 1000 }, (_, i) =>
        commentRow(`a${String(i).padStart(4, '0')}`, i === 1 ? null : row),
      )
      const last = { ...full[999], created_at: '2026-12-14T09:00:00.123456+00:00' }
      const { client, queries } = fakeClient({
        comments: [
          { data: [...full.slice(0, 999), last] },
          { data: [commentRow('c', [row])] },
          { data: [] },
        ],
      })
      const comments = await supabaseData(client).comments(POST_ID)
      expect(comments).toHaveLength(1000)
      expect(comments[0]).toEqual({
        id: 'a0000',
        body: 'Comment a0000',
        createdAt: '2026-12-14T09:00:00Z',
        author: { id: ID, username: 'ada', bio: null, avatarPath: null },
      })
      expect(comments.at(-1)).toEqual(
        expect.objectContaining({ id: 'c', author: expect.objectContaining({ username: 'ada' }) }),
      )
      expect(String(queries[0].calls[0][1][0])).toContain(
        'author:profiles!comments_author_id_fkey(',
      )
      for (const query of queries) {
        expect(query.calls).toContainEqual(['eq', ['post_id', POST_ID]])
        expect(query.calls).toContainEqual(['limit', [1000]])
        expect(query.calls.filter(([m]) => m === 'order')).toEqual([
          ['order', ['created_at']],
          ['order', ['id']],
        ])
      }
      expect(queries).toHaveLength(3)
      expect(queries[0].calls.find(([m]) => m === 'or')).toBeUndefined()
      expect(queries[1].calls).toContainEqual([
        'or',
        [
          'created_at.gt."2026-12-14T09:00:00.123456+00:00",' +
            'and(created_at.eq."2026-12-14T09:00:00.123456+00:00",id.gt."a0999")',
        ],
      ])
    })

    it('throws when the comments can’t load, and skips a post id that isn’t an id', async () => {
      const { client, queries } = fakeClient({ comments: [{ error: { message: 'boom' } }] })
      const data = supabaseData(client)
      await expect(data.comments(POST_ID)).rejects.toThrow(/boom/)
      expect(await data.comments('p1')).toEqual([])
      expect(queries).toHaveLength(1)
    })

    it('posts a trimmed comment and reads it back with its writer', async () => {
      const { client, queries } = fakeClient({ comments: [{ data: commentRow(COMMENT_ID) }] })
      const result = await supabaseData(client).addComment(POST_ID, '  So good \n')
      expect(result).toEqual({
        error: null,
        comment: expect.objectContaining({ id: COMMENT_ID, author: expect.any(Object) }),
      })
      expect(queries[0].calls[0]).toEqual(['insert', [{ post_id: POST_ID, body: 'So good' }]])
      expect(String(queries[0].calls[1][1][0])).toContain('profiles!comments_author_id_fkey')
      expect(queries[0].calls[2][0]).toBe('single')
    })

    it('explains why a comment wasn’t posted', async () => {
      const { client, queries } = fakeClient({
        comments: [
          { error: { code: '23503', message: 'fk' } },
          { error: { code: '', message: 'fetch failed' } },
          { error: { code: '42501', message: 'denied' } },
          { error: { code: '23514', message: 'check' } },
          { error: { code: 'x', message: 'x' } },
          { data: commentRow(COMMENT_ID, null) },
        ],
      })
      const data = supabaseData(client)
      const results = []
      for (let i = 0; i < 6; i++) {
        const { error, posted } = await data.addComment(POST_ID, 'Hi')
        results.push({ error, posted })
      }
      expect(results).toEqual([
        { error: 'This post has been deleted.' },
        { error: expect.stringMatching(/^Couldn’t tell whether/), posted: 'maybe' },
        { error: 'Sign in again to comment.' },
        { error: 'Comments can be up to 1,000 characters.' },
        { error: 'Couldn’t post your comment. Try again.' },
        { error: expect.stringMatching(/^Your comment was posted, but/), posted: true },
      ])
      expect((await data.addComment(POST_ID, '   ')).error).toMatch(/Try again/)
      expect(queries).toHaveLength(6)
    })

    it('deletes a comment, and says when it can’t', async () => {
      const { client, queries } = fakeClient({
        comments: [{ error: null }, { error: { code: 'x', message: 'x' } }],
      })
      const data = supabaseData(client)
      expect(await data.deleteComment(COMMENT_ID)).toEqual({ error: null })
      expect(queries[0].calls).toEqual([
        ['delete', []],
        ['eq', ['id', COMMENT_ID]],
      ])
      expect(await data.deleteComment(COMMENT_ID)).toEqual({
        error: 'Couldn’t delete your comment. Try again.',
      })
      expect((await data.deleteComment('c1')).error).toMatch(/Try again/)
      expect(queries).toHaveLength(2)
    })
  })

  describe('likes', () => {
    const POST_ID = '00000000-0000-0000-0000-0000000000aa'

    it('likes a post as whoever is signed in, and a second like is no error', async () => {
      const { client, queries } = fakeClient({
        likes: [{ error: null }, { error: { code: '23505', message: 'duplicate' } }],
      })
      const data = supabaseData(client)
      expect(await data.like(POST_ID)).toEqual({ error: null })
      expect(await data.like(POST_ID)).toEqual({ error: null })
      expect(queries[0].calls).toEqual([['insert', [{ post_id: POST_ID }]]])
    })

    it('explains why a like didn’t work', async () => {
      const { client, queries } = fakeClient({
        likes: [
          { error: { code: '23503', message: 'fk' } },
          { error: { code: '42501', message: 'denied' } },
          { error: { code: '', message: 'fetch failed' } },
        ],
      })
      const data = supabaseData(client)
      expect(await data.like(POST_ID)).toEqual({ error: 'This post has been deleted.' })
      expect(await data.like(POST_ID)).toEqual({ error: 'Sign in again to like this dish.' })
      expect(await data.like(POST_ID)).toEqual({ error: 'Couldn’t like this dish. Try again.' })
      expect((await data.like('p1')).error).toMatch(/Try again/)
      expect(queries).toHaveLength(3)
    })

    it('unlikes a post, counting one that’s already gone as done', async () => {
      const { client, queries } = fakeClient({
        likes: [{ data: null, error: null }, { error: { code: 'x', message: 'x' } }],
      })
      const data = supabaseData(client)
      expect(await data.unlike(POST_ID)).toEqual({ error: null })
      expect(queries[0].calls).toEqual([
        ['delete', []],
        ['eq', ['post_id', POST_ID]],
      ])
      expect(await data.unlike(POST_ID)).toEqual({
        error: 'Couldn’t unlike this dish. Try again.',
      })
      expect((await data.unlike('p1')).error).toMatch(/Try again/)
      expect(queries).toHaveLength(2)
    })
  })

  describe('createDishPost', () => {
    const version = (ext: 'webp' | 'jpg', w: number) => ({
      blob: new Blob([String(w)]),
      width: w,
      height: w / 2,
      ext,
    })
    const post = {
      name: 'Shakshuka',
      category: 'mains',
      ingredients: ['6 eggs'],
      steps: ['Crack the eggs.'],
      notes: '',
      photos: [
        { full: version('webp', 1600), thumb: version('webp', 600) },
        { full: version('jpg', 1200), thumb: version('jpg', 600) },
      ],
    }

    it('uploads both versions of each photo, then saves everything in one call', async () => {
      const { client, bucket, rpc } = fakeClient({})
      const result = await supabaseData(client).createDishPost(ID, post)
      expect(result.error).toBeNull()
      const { upload, remove } = bucket('post-photos')
      const paths = upload.mock.calls.map(([path]) => path)
      expect(paths).toHaveLength(4)
      for (const path of paths) expect(path.startsWith(`${ID}/${result.postId}/`)).toBe(true)
      expect(paths[0]).toMatch(/-full\.webp$/)
      expect(paths[1]).toMatch(/-thumb\.webp$/)
      expect(paths[2]).toMatch(/-full\.jpg$/)
      expect(upload.mock.calls[2][2]).toEqual({ contentType: 'image/jpeg', upsert: false })
      expect(rpc).toHaveBeenCalledTimes(1)
      const [name, args] = rpc.mock.calls[0]
      expect(name).toBe('create_dish_post')
      expect(args).toMatchObject({
        p_post_id: result.postId,
        p_category: 'mains',
        p_name: 'Shakshuka',
        p_ingredients: ['6 eggs'],
        p_steps: ['Crack the eggs.'],
        p_notes: null,
        p_photos: [
          { full_path: paths[0], thumb_path: paths[1], width: 1600, height: 800 },
          { full_path: paths[2], thumb_path: paths[3], width: 1200, height: 600 },
        ],
      })
      expect(remove).not.toHaveBeenCalled()
    })

    it('removes the uploaded files when an upload fails', async () => {
      const { client, bucket, rpc } = fakeClient({})
      const { upload, remove } = bucket('post-photos')
      upload
        .mockResolvedValueOnce({ data: {}, error: null })
        .mockResolvedValueOnce({ data: {}, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
      const result = await supabaseData(client).createDishPost(ID, post)
      expect(result.error).toMatch(/upload your photos/)
      expect(remove).toHaveBeenCalledWith(upload.mock.calls.slice(0, 2).map(([path]) => path))
      expect(rpc).not.toHaveBeenCalled()
    })

    it('keeps the files when it can’t tell whether the save went through', async () => {
      const { client, bucket } = fakeClient({
        'rpc:create_dish_post': [{ error: { code: '', message: 'TypeError: Failed to fetch' } }],
      })
      const result = await supabaseData(client).createDishPost(ID, post)
      expect(result.error).toMatch(/Couldn’t tell whether your dish was saved/)
      expect(bucket('post-photos').remove).not.toHaveBeenCalled()
    })

    it('removes the uploaded files when saving fails', async () => {
      const { client, bucket } = fakeClient({
        'rpc:create_dish_post': [{ error: { code: '23514', message: 'check' } }],
      })
      const result = await supabaseData(client).createDishPost(ID, post)
      expect(result).toEqual({ error: 'Couldn’t save your dish. Try again.' })
      const { upload, remove } = bucket('post-photos')
      expect(remove).toHaveBeenCalledWith(upload.mock.calls.map(([path]) => path))
    })

    it('shares the photo handling with a new version, and explains a dish that isn’t yours', async () => {
      const { client, bucket } = fakeClient({
        'rpc:create_variation_post': [{ error: { code: '42501', message: 'not yours' } }],
      })
      const result = await supabaseData(client).createVersionPost(ID, {
        ...post,
        dishId: DISH_ID,
        label: 'More cumin',
      })
      expect(result).toEqual({ error: 'This dish isn’t yours, or it has been deleted.' })
      const { upload, remove } = bucket('post-photos')
      expect(remove).toHaveBeenCalledWith(upload.mock.calls.map(([path]) => path))
    })
  })

  describe('createVersionPost', () => {
    const version = (w: number) => ({
      blob: new Blob([String(w)]),
      width: w,
      height: w,
      ext: 'webp' as const,
    })
    const post = {
      dishId: DISH_ID,
      label: 'More cumin',
      ingredients: ['6 eggs', 'cumin'],
      steps: ['Crack the eggs.'],
      notes: 'Better',
      photos: [{ full: version(1600), thumb: version(600) }],
    }

    it('uploads the photos, then saves the version, recipe, post and photos in one call', async () => {
      const { client, bucket, rpc } = fakeClient({})
      const result = await supabaseData(client).createVersionPost(ID, post)
      expect(result.error).toBeNull()
      const paths = bucket('post-photos').upload.mock.calls.map(([path]) => path)
      expect(paths).toHaveLength(2)
      for (const path of paths) expect(path.startsWith(`${ID}/${result.postId}/`)).toBe(true)
      expect(rpc).toHaveBeenCalledTimes(1)
      const [name, args] = rpc.mock.calls[0]
      expect(name).toBe('create_variation_post')
      expect(args).toMatchObject({
        p_dish_id: DISH_ID,
        p_post_id: result.postId,
        p_label: 'More cumin',
        p_ingredients: ['6 eggs', 'cumin'],
        p_steps: ['Crack the eggs.'],
        p_notes: 'Better',
        p_photos: [{ full_path: paths[0], thumb_path: paths[1], width: 1600, height: 1600 }],
      })
      expect(args).toHaveProperty('p_variation_id', expect.stringMatching(/^[0-9a-f-]{36}$/))
      expect(bucket('post-photos').remove).not.toHaveBeenCalled()
    })

    it('removes the files when saving fails, and keeps them when it can’t tell', async () => {
      const { client, bucket } = fakeClient({
        'rpc:create_variation_post': [
          { error: { code: '23514', message: 'check' } },
          { error: { code: '', message: 'Failed to fetch' } },
        ],
      })
      const data = supabaseData(client)
      expect(await data.createVersionPost(ID, post)).toEqual({
        error: 'Couldn’t save your new version. Try again.',
      })
      const { upload, remove } = bucket('post-photos')
      expect(remove).toHaveBeenCalledExactlyOnceWith(upload.mock.calls.map(([path]) => path))
      expect((await data.createVersionPost(ID, post)).error).toMatch(
        /Couldn’t tell whether your new version was saved/,
      )
      expect(remove).toHaveBeenCalledTimes(1)
    })

    it('doesn’t upload anything for a dish id that isn’t an id', async () => {
      const { client, bucket, rpc } = fakeClient({})
      const result = await supabaseData(client).createVersionPost(ID, { ...post, dishId: 'x' })
      expect(result.error).toMatch(/Try again/)
      expect(bucket('post-photos').upload).not.toHaveBeenCalled()
      expect(rpc).not.toHaveBeenCalled()
    })
  })

  describe('dishVersions', () => {
    const historyRow = {
      id: DISH_ID,
      name: 'Chili',
      category: 'mains',
      categories: [{ name: 'Mains' }],
      owner: [row],
      variations: [
        {
          id: 'v3',
          version: 4,
          label: 'Short rib',
          created_at: '2026-12-10T00:00:00Z',
          recipes: { ingredients: ['short rib'], steps: ['Sear.'] },
          variation_scores: { score: '8.9', manual_score: null },
          posts: [
            {
              id: 'p-old',
              created_at: '2026-12-11T00:00:00Z',
              post_photos: [{ thumb_path: 'old.webp', position: 0 }],
            },
            {
              id: 'p-new',
              created_at: '2026-12-13T00:00:00Z',
              post_photos: [
                { thumb_path: 'second.webp', position: 1 },
                { thumb_path: 'cover.webp', position: 0 },
              ],
            },
          ],
        },
        {
          id: 'v1',
          version: 1,
          label: null,
          created_at: '2026-10-30T00:00:00Z',
          recipes: [],
          variation_scores: [{ score: '6.8', manual_score: '6.8' }],
          posts: [],
        },
      ],
    }

    it('reads a dish with its owner and versions, oldest first, numbered from 1', async () => {
      const { client, queries } = fakeClient({ dishes: [{ data: historyRow }] })
      expect(await supabaseData(client).dishVersions(DISH_ID)).toEqual({
        dish: { id: DISH_ID, name: 'Chili', category: 'mains', categoryName: 'Mains' },
        owner: { id: ID, username: 'ada', bio: null, avatarPath: null },
        versions: [
          {
            variationId: 'v1',
            version: 1,
            label: null,
            cookedAt: '2026-10-30T00:00:00Z',
            score: 6.8,
            manual: true,
            ingredients: [],
            steps: [],
            postId: null,
            thumbPath: null,
          },
          {
            variationId: 'v3',
            version: 2,
            label: 'Short rib',
            cookedAt: '2026-12-13T00:00:00Z',
            score: 8.9,
            manual: false,
            ingredients: ['short rib'],
            steps: ['Sear.'],
            postId: 'p-new',
            thumbPath: 'cover.webp',
          },
        ],
      })
      const [select] = queries[0].calls.find(([method]) => method === 'select')![1] as string[]
      expect(select).toContain('owner:profiles!dishes_owner_id_fkey(')
      expect(select).toContain('variations!variations_dish_fkey( id, version, label, created_at,')
      expect(select).toContain('posts!posts_variation_fkey(')
      expect(select).toContain('post_photos!post_photos_post_fkey(')
      expect(queries[0].calls).toContainEqual(['eq', ['id', DISH_ID]])
    })

    it('returns null for a missing dish, one whose owner can’t be read, or a non-id', async () => {
      const { client, queries } = fakeClient({
        dishes: [{ data: null }, { data: { ...historyRow, owner: null } }],
      })
      const data = supabaseData(client)
      expect(await data.dishVersions(DISH_ID)).toBeNull()
      expect(await data.dishVersions(DISH_ID)).toBeNull()
      expect(await data.dishVersions('chili')).toBeNull()
      expect(queries).toHaveLength(2)
    })

    it('copes with no versions, and throws when the read fails', async () => {
      const { client } = fakeClient({
        dishes: [
          { data: { ...historyRow, categories: null, variations: null } },
          { error: { message: 'boom' } },
        ],
      })
      const data = supabaseData(client)
      expect(await data.dishVersions(DISH_ID)).toMatchObject({
        dish: { categoryName: 'mains' },
        versions: [],
      })
      await expect(data.dishVersions(DISH_ID)).rejects.toThrow(/boom/)
    })
  })
})

describe('saving comparisons and reranking', () => {
  const NEW = '00000000-0000-0000-0000-00000000000a'
  const OLD = '00000000-0000-0000-0000-00000000000b'

  it('saves each pair with the better one, replacing an earlier answer for the pair', async () => {
    const { client, queries } = fakeClient({})
    const result = await supabaseData(client).saveComparisons(NEW, [
      { otherVariationId: OLD, newWasBetter: false },
    ])
    expect(result).toEqual({ error: null })
    expect(queries.map((q) => q.table)).toEqual(['comparisons'])
    expect(queries[0].calls).toEqual([
      [
        'upsert',
        [
          [{ variation_a_id: NEW, variation_b_id: OLD, better_variation_id: OLD }],
          { onConflict: 'owner_id,variation_a_id,variation_b_id' },
        ],
      ],
    ])
  })

  it('saves nothing when there are no answers, and says when saving fails', async () => {
    const { client, queries } = fakeClient({ comparisons: [{ error: { message: 'no' } }] })
    const data = supabaseData(client)
    expect(await data.saveComparisons(NEW, [])).toEqual({ error: null })
    expect(queries).toHaveLength(0)
    expect(
      await data.saveComparisons(NEW, [{ otherVariationId: OLD, newWasBetter: true }]),
    ).toEqual({ error: 'Couldn’t save your answers. Try again.' })
  })

  it('takes back answers from the round being redone that weren’t given again', async () => {
    const THIRD = '00000000-0000-0000-0000-00000000000c'
    const { client, queries } = fakeClient({})
    const result = await supabaseData(client).saveComparisons(
      NEW,
      [{ otherVariationId: OLD, newWasBetter: true }],
      [OLD, THIRD],
    )
    expect(result).toEqual({ error: null })
    expect(queries.map((q) => q.table)).toEqual(['comparisons', 'comparisons'])
    expect(queries[1].calls).toEqual([
      ['delete', []],
      [
        'or',
        [
          `and(variation_a_id.eq.${NEW},variation_b_id.in.(${THIRD})),` +
            `and(variation_b_id.eq.${NEW},variation_a_id.in.(${THIRD}))`,
        ],
      ],
    ])
    expect(await supabaseData(client).saveComparisons(NEW, [], ['x),id.neq.(y'])).toEqual({
      error: 'Couldn’t save your answers. Try again.',
    })
    expect(queries).toHaveLength(2)
  })

  it('saves your own score for a version, or clears it', async () => {
    const { client, queries } = fakeClient({})
    const data = supabaseData(client)
    expect(await data.setManualScore(NEW, 8.5)).toEqual({ error: null })
    expect(await data.setManualScore(NEW, null)).toEqual({ error: null })
    expect(queries.map((q) => q.calls)).toEqual([
      [['upsert', [{ variation_id: NEW, manual_score: 8.5 }, { onConflict: 'variation_id' }]]],
      [['upsert', [{ variation_id: NEW, manual_score: null }, { onConflict: 'variation_id' }]]],
    ])
  })

  it('only saves scores from 0 to 10 in steps of 0.1, and says when saving fails', async () => {
    const { client, queries } = fakeClient({ variation_scores: [{ error: { message: 'no' } }] })
    const data = supabaseData(client)
    const failed = { error: 'Couldn’t save your score. Try again.' }
    for (const bad of [-0.1, 10.1, 7.25, Number.NaN]) {
      expect(await data.setManualScore(NEW, bad)).toEqual(failed)
    }
    expect(await data.setManualScore('not-an-id', 5)).toEqual(failed)
    expect(queries).toHaveLength(0)
    expect(await data.setManualScore(NEW, 0.3)).toEqual(failed)
    expect(queries).toHaveLength(1)
  })

  function withSession(client: SupabaseClient, token: string | null) {
    Object.assign(client, {
      auth: {
        getSession: async () => ({
          data: { session: token ? { access_token: token } : null },
          error: null,
        }),
      },
    })
  }

  it('asks the server to rank the category with your access token', async () => {
    const { client } = fakeClient({})
    withSession(client, 'token-1')
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ category: 'mains', scores: [] }))
    expect(await supabaseData(client).rerank('mains')).toEqual({ error: null })
    expect(fetch).toHaveBeenCalledWith('/api/rank', {
      method: 'POST',
      headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/json' },
      body: '{"category":"mains"}',
    })
    fetch.mockRestore()
  })

  it('says so when the ranking fails or you aren’t signed in', async () => {
    const { client } = fakeClient({})
    const data = supabaseData(client)
    const failed = { error: 'Couldn’t update your rankings. Try again.' }
    withSession(client, 'token-1')
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ error: 'Sign in first.' }, { status: 401 }))
      .mockRejectedValueOnce(new TypeError('offline'))
    expect(await data.rerank('mains')).toEqual(failed)
    expect(await data.rerank('mains')).toEqual(failed)
    withSession(client, null)
    expect(await data.rerank('mains')).toEqual({
      error: 'Sign in again to update your rankings.',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockRestore()
  })
})
