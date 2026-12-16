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
  const variationId = variation.rows[0].id as string
  await db.client.query(
    "insert into public.recipes (variation_id, owner_id, ingredients, steps) values ($1, $2, '{pasta}', '{boil}')",
    [variationId, owner],
  )
  const post = await db.client.query(
    'insert into public.posts (variation_id, author_id) values ($1, $2) returning id',
    [variationId, owner],
  )
  return { postId: post.rows[0].id as string, recipeId: variationId }
}

async function addComment(author: string, target: { post_id?: string; recipe?: string }) {
  const result = await db.client.query(
    'insert into public.comments (author_id, post_id, recipe_variation_id, body) values ($1, $2, $3, $4) returning id',
    [author, target.post_id ?? null, target.recipe ?? null, 'Looks great'],
  )
  return result.rows[0].id as string
}

describe('comments', () => {
  it('can be left on a post or a recipe and read by anyone', async () => {
    const { postId, recipeId } = await addPost(ada)
    const rows = await db.as('authenticated', ben, async (q) => {
      await q.query('insert into public.comments (post_id, body) values ($1, $2)', [
        postId,
        'Making this tonight',
      ])
      await q.query('insert into public.comments (recipe_variation_id, body) values ($1, $2)', [
        recipeId,
        'How long do the eggs rest?',
      ])
      await q.query('set local role anon')
      return (
        await q.query(
          `select author_id, post_id is not null as on_post, body from public.comments
           where post_id = $1 or recipe_variation_id = $2 order by on_post desc`,
          [postId, recipeId],
        )
      ).rows
    })
    expect(rows).toEqual([
      { author_id: ben, on_post: true, body: 'Making this tonight' },
      { author_id: ben, on_post: false, body: 'How long do the eggs rest?' },
    ])
  })

  it('are on exactly one thing', async () => {
    const { postId, recipeId } = await addPost(ada)
    const pairs: (string | null)[][] = [
      [postId, recipeId],
      [null, null],
    ]
    for (const params of pairs) {
      await expect(
        db.as('authenticated', ben, (q) =>
          q.query(
            "insert into public.comments (post_id, recipe_variation_id, body) values ($1, $2, 'Hi')",
            params,
          ),
        ),
      ).rejects.toThrow(/comments_one_target/)
    }
  })

  it('need some text, up to 1000 characters', async () => {
    const { postId } = await addPost(ada)
    for (const body of ['', '   ', '\n', 'x'.repeat(1001)]) {
      await expect(
        db.as('authenticated', ben, (q) =>
          q.query('insert into public.comments (post_id, body) values ($1, $2)', [postId, body]),
        ),
      ).rejects.toThrow(/comments_body_length/)
    }
    await db.as('authenticated', ben, (q) =>
      q.query('insert into public.comments (post_id, body) values ($1, $2)', [
        postId,
        'x'.repeat(1000),
      ]),
    )
  })

  it("can't be written as someone else or by someone signed out", async () => {
    const { postId } = await addPost(ada)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query("insert into public.comments (author_id, post_id, body) values ($1, $2, 'Hi')", [
          ada,
          postId,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
    await expect(
      db.as('anon', null, (q) =>
        q.query("insert into public.comments (post_id, body) values ($1, 'Hi')", [postId]),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('can only be on a post or recipe that exists', async () => {
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query("insert into public.comments (post_id, body) values (gen_random_uuid(), 'Hi')"),
      ),
    ).rejects.toThrow(/foreign key/)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query(
          "insert into public.comments (recipe_variation_id, body) values (gen_random_uuid(), 'Hi')",
        ),
      ),
    ).rejects.toThrow(/foreign key/)
  })

  it('can be edited by the writer, but not moved', async () => {
    const { postId } = await addPost(ada)
    const other = await addPost(ada)
    const commentId = await addComment(ben, { post_id: postId })
    await db.client.query("update public.comments set created_at = '2000-01-01' where id = $1", [
      commentId,
    ])
    const rows = await db.as('authenticated', ben, async (q) => {
      await q.query("update public.comments set body = 'Even better the next day' where id = $1", [
        commentId,
      ])
      return (
        await q.query(
          'select body, updated_at > created_at as edited from public.comments where id = $1',
          [commentId],
        )
      ).rows
    })
    expect(rows).toEqual([{ body: 'Even better the next day', edited: true }])

    for (const [column, value] of [
      ['post_id', other.postId],
      ['recipe_variation_id', other.recipeId],
      ['author_id', ada],
      ['created_at', '2000-01-01'],
    ]) {
      await expect(
        db.as('authenticated', ben, (q) =>
          q.query(`update public.comments set ${column} = $1 where id = $2`, [value, commentId]),
        ),
      ).rejects.toThrow(/permission denied/)
    }
  })

  it("can't be edited or deleted by anyone else, the post's author included", async () => {
    const { postId } = await addPost(ada)
    const commentId = await addComment(ben, { post_id: postId })
    const counts = await db.as('authenticated', ada, async (q) => {
      const updated = await q.query("update public.comments set body = 'Edited' where id = $1", [
        commentId,
      ])
      const deleted = await q.query('delete from public.comments where id = $1', [commentId])
      return [updated.rowCount, deleted.rowCount]
    })
    expect(counts).toEqual([0, 0])
  })

  it('on a recipe can be edited and deleted by the writer, and not by someone signed out', async () => {
    const { recipeId } = await addPost(ada)
    const commentId = await addComment(ben, { recipe: recipeId })
    for (const sql of [
      "update public.comments set body = 'Hi' where id = $1",
      'delete from public.comments where id = $1',
    ]) {
      await expect(db.as('anon', null, (q) => q.query(sql, [commentId]))).rejects.toThrow(
        /permission denied/,
      )
    }
    const counts = await db.as('authenticated', ben, async (q) => {
      const updated = await q.query("update public.comments set body = 'Hi' where id = $1", [
        commentId,
      ])
      const deleted = await q.query('delete from public.comments where id = $1', [commentId])
      return [updated.rowCount, deleted.rowCount]
    })
    expect(counts).toEqual([1, 1])
  })

  it('can be deleted by the writer', async () => {
    const { postId } = await addPost(ada)
    const commentId = await addComment(ben, { post_id: postId })
    const deleted = await db.as('authenticated', ben, async (q) => {
      return (await q.query('delete from public.comments where id = $1', [commentId])).rowCount
    })
    expect(deleted).toBe(1)
  })

  it('go away with their post, recipe or writer', async () => {
    const first = await addPost(ada)
    const onPost = await addComment(ben, { post_id: first.postId })
    const onRecipe = await addComment(ben, { recipe: first.recipeId })
    await db.client.query('delete from public.posts where id = $1', [first.postId])
    await db.client.query('delete from public.recipes where variation_id = $1', [first.recipeId])

    const second = await addPost(ada)
    const carl = await db.createUser('carl@example.com', { username: 'carl' })
    const byCarl = await addComment(carl, { post_id: second.postId })
    await db.client.query('delete from auth.users where id = $1', [carl])

    const left = await db.client.query(
      'select count(*)::int as n from public.comments where id = any($1)',
      [[onPost, onRecipe, byCarl]],
    )
    expect(left.rows[0].n).toBe(0)
  })
})

describe('what the post page reads and writes', () => {
  it('posts a comment and reads it back with its writer, as the app does', async () => {
    const { postId } = await addPost(ada)
    const rows = await db.as('authenticated', ben, async (q) => {
      const inserted = await q.query(
        "insert into public.comments (post_id, body) values ($1, 'So good') returning id, body, author_id",
        [postId],
      )
      const writer = await q.query('select username from public.profiles where id = $1', [
        inserted.rows[0].author_id,
      ])
      return [inserted.rows[0].body, writer.rows[0].username]
    })
    expect(rows).toEqual(['So good', 'ben'])
  })

  it('lets anyone read a post’s comments, oldest first, their writers and how many there are', async () => {
    const { postId } = await addPost(ada)
    const first = await addComment(ben, { post_id: postId })
    const second = await addComment(ada, { post_id: postId })
    await db.client.query("update public.comments set created_at = '2026-12-01' where id = $1", [
      second,
    ])
    for (const [role, user] of [
      ['anon', null],
      ['authenticated', ben],
    ] as const) {
      const result = await db.as(role, user, async (q) => {
        const thread = await q.query(
          `select c.id, p.username from public.comments c
           join public.profiles p on p.id = c.author_id
           where c.post_id = $1 order by c.created_at, c.id`,
          [postId],
        )
        const counted = await q.query(
          `select (select count(*)::int from public.comments c where c.post_id = posts.id) as n
           from public.posts where id = $1`,
          [postId],
        )
        return { thread: thread.rows, count: counted.rows[0].n }
      })
      expect(result).toEqual({
        thread: [
          { id: second, username: 'ada' },
          { id: first, username: 'ben' },
        ],
        count: 2,
      })
    }
  })

  // The app's selects name these keys to embed a comment's writer and count a post's comments.
  it('keeps the foreign key names', async () => {
    const { rows } = await db.client.query(
      `select conname from pg_constraint
       where conrelid = 'public.comments'::regclass and contype = 'f' order by conname`,
    )
    expect(rows.map((r) => r.conname)).toEqual([
      'comments_author_id_fkey',
      'comments_post_id_fkey',
      'comments_recipe_variation_id_fkey',
    ])
  })
})
