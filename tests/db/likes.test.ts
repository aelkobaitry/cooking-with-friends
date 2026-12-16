import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let ben: string

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com', { username: 'ada' })
  ben = await db.createUser('ben@example.com', { username: 'ben' })
})

afterAll(async () => {
  await db?.drop()
})

async function addPost(owner: string) {
  const dish = await db.client.query(
    "insert into public.dishes (owner_id, category, name) values ($1, 'mains', 'Carbonara') returning id",
    [owner],
  )
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id',
    [dish.rows[0].id, owner],
  )
  const post = await db.client.query(
    'insert into public.posts (variation_id, author_id) values ($1, $2) returning id',
    [variation.rows[0].id, owner],
  )
  return post.rows[0].id as string
}

async function addLike(user: string, postId: string) {
  await db.client.query('insert into public.likes (post_id, user_id) values ($1, $2)', [
    postId,
    user,
  ])
}

async function likers(postId: string) {
  const { rows } = await db.client.query(
    'select user_id from public.likes where post_id = $1 order by user_id',
    [postId],
  )
  return rows.map((row) => row.user_id as string)
}

describe('likes', () => {
  it('can be added as yourself and read by anyone', async () => {
    const postId = await addPost(ada)
    const added = await db.as('authenticated', ben, async (q) => {
      return (
        await q.query('insert into public.likes (post_id) values ($1) returning user_id', [postId])
      ).rows
    })
    expect(added).toEqual([{ user_id: ben }])
    await addLike(ben, postId)
    for (const [role, user] of [
      ['anon', null],
      ['authenticated', ada],
    ] as const) {
      const rows = await db.as(role, user, async (q) => {
        return (await q.query('select user_id from public.likes where post_id = $1', [postId])).rows
      })
      expect(rows).toEqual([{ user_id: ben }])
    }
  })

  it("can't be added as someone else or by someone signed out", async () => {
    const postId = await addPost(ada)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.likes (post_id, user_id) values ($1, $2)', [postId, ada]),
      ),
    ).rejects.toThrow(/row-level security/)
    await expect(
      db.as('anon', null, (q) =>
        q.query('insert into public.likes (post_id) values ($1)', [postId]),
      ),
    ).rejects.toThrow(/permission denied/)
    expect(await likers(postId)).toEqual([])
  })

  it('count once per person', async () => {
    const postId = await addPost(ada)
    await addLike(ben, postId)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.likes (post_id) values ($1)', [postId]),
      ),
    ).rejects.toMatchObject({ code: '23505' })
  })

  it('can only be on a post that exists', async () => {
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.likes (post_id) values (gen_random_uuid())'),
      ),
    ).rejects.toThrow(/foreign key/)
  })

  it('can be removed only by the person who liked', async () => {
    const postId = await addPost(ada)
    await addLike(ben, postId)
    const byAuthor = await db.as('authenticated', ada, async (q) => {
      return (await q.query('delete from public.likes where post_id = $1', [postId])).rowCount
    })
    expect(byAuthor).toBe(0)
    await expect(
      db.as('anon', null, (q) => q.query('delete from public.likes where post_id = $1', [postId])),
    ).rejects.toThrow(/permission denied/)
    expect(await likers(postId)).toEqual([ben])

    const byBen = await db.as('authenticated', ben, async (q) => {
      return (await q.query('delete from public.likes where post_id = $1', [postId])).rowCount
    })
    expect(byBen).toBe(1)
  })

  it("can't be changed", async () => {
    const postId = await addPost(ada)
    const other = await addPost(ada)
    await addLike(ben, postId)
    for (const [column, value] of [
      ['post_id', other],
      ['user_id', ada],
      ['created_at', '2000-01-01'],
    ]) {
      await expect(
        db.as('authenticated', ben, (q) =>
          q.query(`update public.likes set ${column} = $1 where post_id = $2`, [value, postId]),
        ),
      ).rejects.toThrow(/permission denied/)
    }
  })

  it('go away with their post or the person who liked', async () => {
    const first = await addPost(ada)
    await addLike(ben, first)
    await db.client.query('delete from public.posts where id = $1', [first])
    expect(await likers(first)).toEqual([])

    const second = await addPost(ada)
    const carl = await db.createUser('carl@example.com', { username: 'carl' })
    await addLike(carl, second)
    await addLike(ben, second)
    await db.client.query('delete from auth.users where id = $1', [carl])
    expect(await likers(second)).toEqual([ben])
  })
})

describe('what the feed and post page read', () => {
  it('counts a post’s likes and says whether you like it', async () => {
    const postId = await addPost(ada)
    await addLike(ada, postId)
    await addLike(ben, postId)
    const carl = await db.createUser('carl2@example.com', { username: 'carl2' })
    const read = (role: 'anon' | 'authenticated', user: string | null) =>
      db.as(role, user, async (q) => {
        const { rows } = await q.query(
          `select (select count(*)::int from public.likes l where l.post_id = p.id) as n,
             public.liked_by_me(p) as mine
           from public.posts p where p.id = $1`,
          [postId],
        )
        return rows[0]
      })
    expect(await read('authenticated', ben)).toEqual({ n: 2, mine: true })
    expect(await read('authenticated', carl)).toEqual({ n: 2, mine: false })
    expect(await read('anon', null)).toEqual({ n: 2, mine: false })
  })

  it('works on the feed’s rows', async () => {
    const postId = await addPost(ada)
    await db.client.query('insert into public.follows (follower_id, followee_id) values ($1, $2)', [
      ben,
      ada,
    ])
    await addLike(ben, postId)
    const rows = await db.as('authenticated', ben, async (q) => {
      return (
        await q.query(
          'select f.id, public.liked_by_me(f) as mine from public.feed_posts() f where f.id = $1',
          [postId],
        )
      ).rows
    })
    expect(rows).toEqual([{ id: postId, mine: true }])
  })

  // The app's selects name this key to count a post's likes.
  it('keeps the foreign key names', async () => {
    const { rows } = await db.client.query(
      `select conname from pg_constraint
       where conrelid = 'public.likes'::regclass and contype = 'f' order by conname`,
    )
    expect(rows.map((r) => r.conname)).toEqual(['likes_post_id_fkey', 'likes_user_id_fkey'])
  })
})
