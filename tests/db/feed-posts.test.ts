import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let ben: string
let cy: string
const posts: Record<string, string> = {}

/** Adds a dish, its first version and one post (setup, as the superuser). */
async function addPost(author: string, name: string, category: string, createdAt: string) {
  const dish = await db.client.query(
    'insert into public.dishes (owner_id, category, name) values ($1, $2, $3) returning id',
    [author, category, name],
  )
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id',
    [dish.rows[0].id, author],
  )
  const post = await db.client.query(
    'insert into public.posts (variation_id, author_id, created_at) values ($1, $2, $3) returning id',
    [variation.rows[0].id, author, createdAt],
  )
  posts[name] = post.rows[0].id
}

function feed(q: pg.Client, ...args: unknown[]) {
  const params = args.map((_, i) => `$${i + 1}`).join(', ')
  return q.query<{ id: string; created_at: Date }>(
    `select id, created_at from public.feed_posts(${params})`,
    args,
  )
}

const names = (rows: { id: string }[]) =>
  rows.map((row) => Object.keys(posts).find((name) => posts[name] === row.id))

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com', { username: 'ada' })
  ben = await db.createUser('ben@example.com', { username: 'ben' })
  cy = await db.createUser('cy@example.com', { username: 'cy' })
  await db.client.query('insert into public.follows (follower_id, followee_id) values ($1, $2)', [
    ada,
    ben,
  ])
  await addPost(ben, 'Chili', 'mains', '2026-12-10T10:00:00Z')
  await addPost(ben, 'Brownies', 'desserts', '2026-12-11T10:00:00Z')
  await addPost(ben, 'Ragu', 'mains', '2026-12-12T10:00:00Z')
  await addPost(cy, 'Cy soup', 'mains', '2026-12-13T10:00:00Z')
  await addPost(ada, 'Ada pie', 'desserts', '2026-12-14T10:00:00Z')
})

afterAll(async () => {
  await db?.drop()
})

describe('feed_posts', () => {
  it('lists posts by the people you follow, newest first', async () => {
    const { rows } = await db.as('authenticated', ada, (q) => feed(q))
    expect(names(rows)).toEqual(['Ragu', 'Brownies', 'Chili'])
  })

  it('pages from the last post you have', async () => {
    const pages = await db.as('authenticated', ada, async (q) => {
      const first = await feed(q, null, null, null, 2)
      const last = first.rows.at(-1)!
      const second = await feed(q, null, last.created_at, last.id, 2)
      return [first.rows, second.rows]
    })
    expect(pages.map(names)).toEqual([['Ragu', 'Brownies'], ['Chili']])
  })

  it('pages correctly through posts made at the same moment', async () => {
    const pages = await db.as('authenticated', ada, async (q) => {
      // Move two of Ben's posts to the same moment as Ragu (as the superuser,
      // inside this rolled-back transaction), then read as Ada again.
      await q.query('reset role')
      await q.query(
        `update public.posts set created_at = '2026-12-12T10:00:00Z' where id in ($1, $2)`,
        [posts.Chili, posts.Brownies],
      )
      await q.query('set local role authenticated')
      const seen: string[] = []
      let before: { created_at: Date; id: string } | undefined
      for (let i = 0; i < 4; i++) {
        const page = await feed(q, null, before?.created_at ?? null, before?.id ?? null, 1)
        if (page.rows.length === 0) break
        seen.push(page.rows[0].id)
        before = page.rows[0]
      }
      return seen
    })
    expect(pages).toHaveLength(3)
    expect(new Set(pages).size).toBe(3)
  })

  it('with a time and no id, returns posts strictly older', async () => {
    const { rows } = await db.as('authenticated', ada, (q) =>
      feed(q, null, '2026-12-11T10:00:00Z', null),
    )
    expect(names(rows)).toEqual(['Chili'])
  })

  it('pages with a cursor sent as text with microseconds, as the app does', async () => {
    const pages = await db.as('authenticated', ada, async (q) => {
      await q.query('reset role')
      await q.query(
        `update public.posts set created_at = created_at + interval '123456 microseconds'
         where id = any($1)`,
        [[posts.Chili, posts.Brownies, posts.Ragu]],
      )
      await q.query('set local role authenticated')
      const first = await q.query<{ id: string; at: string }>(
        `select id, to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"') as at
         from public.feed_posts(null, null, null, 1)`,
      )
      const second = await feed(q, null, first.rows[0].at, first.rows[0].id, 5)
      return [first.rows, second.rows]
    })
    expect(pages.map(names)).toEqual([['Ragu'], ['Brownies', 'Chili']])
  })

  it('can keep to one category', async () => {
    const { rows } = await db.as('authenticated', ada, (q) => feed(q, 'mains'))
    expect(names(rows)).toEqual(['Ragu', 'Chili'])
  })

  it('is empty when you follow no one', async () => {
    const { rows } = await db.as('authenticated', ben, (q) => feed(q))
    expect(rows).toEqual([])
  })

  it('keeps a page to at most 50 posts', async () => {
    const { rows } = await db.as('authenticated', ada, (q) => feed(q, null, null, null, 1000))
    expect(rows).toHaveLength(3)
    const none = await db.as('authenticated', ada, (q) => feed(q, null, null, null, 0))
    expect(none.rows).toHaveLength(1)
  })

  it('can’t be called signed out', async () => {
    await expect(db.as('anon', null, (q) => feed(q))).rejects.toThrow(/permission denied/)
  })
})
