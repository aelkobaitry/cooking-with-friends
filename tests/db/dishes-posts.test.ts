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

// Setup helpers write as the superuser so the rows outlive a test's as() block
// (which always rolls back). What a user may do is tested inside as().

/** Adds a dish with its first variation for `owner`. */
async function addDish(owner: string, name = 'Lasagna', category = 'mains') {
  const dish = await db.client.query(
    'insert into public.dishes (owner_id, category, name) values ($1, $2, $3) returning id',
    [owner, category, name],
  )
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id',
    [dish.rows[0].id, owner],
  )
  return { dishId: dish.rows[0].id as string, variationId: variation.rows[0].id as string }
}

function insertPost(q: typeof db.client, variationId: string, extra: Record<string, unknown>) {
  const cols = ['variation_id', ...Object.keys(extra)]
  const vals = [variationId, ...Object.values(extra)]
  const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ')
  return q.query(
    `insert into public.posts (${cols.join(', ')}) values (${placeholders}) returning id`,
    vals,
  )
}

/** Adds a post for `author` (setup, as the superuser). Returns its id. */
async function addPost(author: string, variationId: string, extra: Record<string, unknown> = {}) {
  const res = await insertPost(db.client, variationId, { author_id: author, ...extra })
  return res.rows[0].id as string
}

/** Tries to post as `user` through the API (rolled back afterwards). */
function postAs(user: string, variationId: string, extra: Record<string, unknown> = {}) {
  return db.as('authenticated', user, (q) => insertPost(q, variationId, extra))
}

describe('dishes and variations', () => {
  it('belong to whoever adds them and are numbered v1, v2, ...', async () => {
    const rows = await db.as('authenticated', ada, async (q) => {
      const dish = await q.query(
        "insert into public.dishes (category, name) values ('mains', 'Lasagna') returning id",
      )
      const dishId = dish.rows[0].id
      await q.query('insert into public.variations (dish_id) values ($1)', [dishId])
      await q.query("insert into public.variations (dish_id, label) values ($1, 'less salt')", [
        dishId,
      ])
      await q.query('set local role anon')
      const res = await q.query(
        'select d.owner_id, d.category, v.version, v.label from public.dishes d join public.variations v on v.dish_id = d.id where d.id = $1 order by v.version',
        [dishId],
      )
      return res.rows
    })
    expect(rows).toEqual([
      { owner_id: ada, category: 'mains', version: 1, label: null },
      { owner_id: ada, category: 'mains', version: 2, label: 'less salt' },
    ])
  })

  it("numbers versions itself, won't take a number from the app and never reuses one", async () => {
    const { dishId, variationId } = await addDish(ada, 'Gnocchi')
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('insert into public.variations (dish_id, version) values ($1, 32767)', [dishId]),
      ),
    ).rejects.toThrow(/permission denied/)
    const versions = await db.as('authenticated', ada, async (q) => {
      const v2 = await q.query(
        'insert into public.variations (dish_id) values ($1) returning id, version',
        [dishId],
      )
      await q.query('delete from public.variations where id = $1', [v2.rows[0].id])
      const v3 = await q.query(
        'insert into public.variations (dish_id) values ($1) returning version',
        [dishId],
      )
      await q.query('delete from public.variations where id = $1', [variationId])
      return [v2.rows[0].version, v3.rows[0].version]
    })
    expect(versions).toEqual([2, 3])
  })

  it("can't bump the version counter on someone else's dish", async () => {
    const { dishId } = await addDish(ada, 'Risotto')
    const { variationId: bensVariation } = await addDish(ben, 'Paella')
    // An insert that is skipped by ON CONFLICT must not touch Ada's counter.
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query(
          'insert into public.variations (id, dish_id) values ($1, $2) on conflict do nothing',
          [bensVariation, dishId],
        ),
      ),
    ).rejects.toThrow(/dish not found or not yours/)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.variations (dish_id) values (gen_random_uuid())'),
      ),
    ).rejects.toThrow(/dish not found or not yours/)
  })

  it('must use one of the fixed categories', async () => {
    await expect(addDish(ada, 'Chips', 'snacks')).rejects.toThrow(/foreign key/)
  })

  it("can't be added for someone else", async () => {
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query("insert into public.dishes (owner_id, category, name) values ($1, 'mains', 'X')", [
          ben,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can't get a variation added by someone else", async () => {
    const { dishId } = await addDish(ada, 'Pancakes', 'desserts')
    // Ben claiming the variation as his own fails the dish/owner match...
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.variations (dish_id) values ($1)', [dishId]),
      ),
    ).rejects.toThrow(/dish not found or not yours/)
    // ...and writing Ada's id as the owner fails row-level security.
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.variations (dish_id, owner_id) values ($1, $2)', [dishId, ada]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can be renamed by the owner but can't change category", async () => {
    const { dishId } = await addDish(ada, 'Soup')
    const renamed = await db.as('authenticated', ada, (q) =>
      q.query("update public.dishes set name = 'Tomato soup' where id = $1 returning name", [
        dishId,
      ]),
    )
    expect(renamed.rows).toEqual([{ name: 'Tomato soup' }])
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query("update public.dishes set category = 'drinks' where id = $1", [dishId]),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it("can't be changed or deleted by anyone else", async () => {
    const { dishId, variationId } = await addDish(ada, 'Curry')
    const res = await db.as('authenticated', ben, async (q) => [
      (await q.query("update public.dishes set name = 'Mine' where id = $1", [dishId])).rowCount,
      (await q.query("update public.variations set label = 'x' where id = $1", [variationId]))
        .rowCount,
      (await q.query('delete from public.variations where id = $1', [variationId])).rowCount,
      (await q.query('delete from public.dishes where id = $1', [dishId])).rowCount,
    ])
    expect(res).toEqual([0, 0, 0, 0])
  })

  it('are removed with all their variations and posts when the owner deletes the dish', async () => {
    const { dishId, variationId } = await addDish(ada, 'Stew')
    await addPost(ada, variationId)
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query('delete from public.dishes where id = $1', [dishId])
      const res = await q.query(
        'select (select count(*) from public.variations where dish_id = $1)::int as v, (select count(*) from public.posts where variation_id = $2)::int as p',
        [dishId, variationId],
      )
      return res.rows
    })
    expect(rows).toEqual([{ v: 0, p: 0 }])
  })

  it('are all removed when the account is deleted', async () => {
    const cy = await db.createUser('cy@example.com')
    const { variationId } = await addDish(cy, 'Toast')
    await addPost(cy, variationId)
    await db.client.query('delete from auth.users where id = $1', [cy])
    const { rows } = await db.client.query(
      `select (select count(*) from public.dishes where owner_id = $1)::int
            + (select count(*) from public.variations where owner_id = $1)::int
            + (select count(*) from public.posts where author_id = $1)::int as left_over`,
      [cy],
    )
    expect(rows).toEqual([{ left_over: 0 }])
  })

  it("can't be written when signed out", async () => {
    const { dishId, variationId } = await addDish(ada, 'Waffles', 'desserts')
    for (const sql of [
      "update public.dishes set name = 'x' where id = $1",
      'delete from public.dishes where id = $1',
    ]) {
      await expect(db.as('anon', null, (q) => q.query(sql, [dishId]))).rejects.toThrow(
        /permission denied/,
      )
    }
    for (const sql of [
      "update public.variations set label = 'x' where id = $1",
      'delete from public.variations where id = $1',
    ]) {
      await expect(db.as('anon', null, (q) => q.query(sql, [variationId]))).rejects.toThrow(
        /permission denied/,
      )
    }
    await expect(
      db.as('anon', null, (q) =>
        q.query("insert into public.dishes (owner_id, category, name) values ($1, 'mains', 'X')", [
          ada,
        ]),
      ),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('posts', () => {
  it('can be shared by the cook and read by anyone', async () => {
    const { variationId } = await addDish(ada, 'Ramen')
    const rows = await db.as('authenticated', ada, async (q) => {
      const post = await insertPost(q, variationId, {
        notes: 'Broth was great',
        recipe_source: 'original',
        inspiration_url: 'https://example.com/ramen',
      })
      await q.query('set local role anon')
      const res = await q.query('select author_id, notes from public.posts where id = $1', [
        post.rows[0].id,
      ])
      return res.rows
    })
    expect(rows).toEqual([{ author_id: ada, notes: 'Broth was great' }])
  })

  it("can't be posted for someone else's dish or on someone else's behalf", async () => {
    const { variationId } = await addDish(ada, 'Tacos')
    await expect(postAs(ben, variationId)).rejects.toThrow(/foreign key/)
    await expect(postAs(ben, variationId, { author_id: ada })).rejects.toThrow(/row-level security/)
  })

  it('can link to a borrowed recipe, and the original can count who made it', async () => {
    const { variationId: adaVariation } = await addDish(ada, 'Brownies', 'desserts')
    const original = await addPost(ada, adaVariation, { recipe_source: 'original' })
    const { variationId: benVariation } = await addDish(ben, "Ada's brownies", 'desserts')
    const rows = await db.as('authenticated', ben, async (q) => {
      await insertPost(q, benVariation, { recipe_source: 'borrowed', source_post_id: original })
      await q.query('set local role anon')
      const res = await q.query(
        'select count(*)::int as made from public.posts where source_post_id = $1',
        [original],
      )
      return res.rows
    })
    expect(rows).toEqual([{ made: 1 }])
  })

  it('keeps a borrowed post when the original is deleted', async () => {
    const { variationId: a } = await addDish(ada, 'Pie', 'desserts')
    const original = await addPost(ada, a)
    const { variationId: b } = await addDish(ben, 'Pie too', 'desserts')
    const copy = await addPost(ben, b, { recipe_source: 'borrowed', source_post_id: original })
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query('delete from public.posts where id = $1', [original])
      const res = await q.query(
        'select recipe_source, source_post_id from public.posts where id = $1',
        [copy],
      )
      return res.rows
    })
    expect(rows).toEqual([{ recipe_source: 'borrowed', source_post_id: null }])
  })

  it('are removed when their variation is deleted', async () => {
    const { variationId } = await addDish(ada, 'Omelette')
    const id = await addPost(ada, variationId)
    const left = await db.as('authenticated', ada, async (q) => {
      await q.query('delete from public.variations where id = $1', [variationId])
      return (await q.query('select count(*)::int as n from public.posts where id = $1', [id])).rows
    })
    expect(left).toEqual([{ n: 0 }])
  })

  it("can't be changed or deleted when signed out", async () => {
    const { variationId } = await addDish(ada, 'Granola')
    const id = await addPost(ada, variationId)
    for (const sql of [
      "update public.posts set notes = 'x' where id = $1",
      'delete from public.posts where id = $1',
    ]) {
      await expect(db.as('anon', null, (q) => q.query(sql, [id]))).rejects.toThrow(
        /permission denied/,
      )
    }
  })

  it('rejects bad recipe sources and links', async () => {
    const { variationId } = await addDish(ada, 'Salad')
    const original = await addPost(ada, variationId)
    await expect(postAs(ada, variationId, { recipe_source: 'stolen' })).rejects.toThrow(
      /posts_recipe_source_valid/,
    )
    await expect(
      postAs(ada, variationId, { recipe_source: 'original', source_post_id: original }),
    ).rejects.toThrow(/posts_source_needs_borrowed/)
    await expect(postAs(ada, variationId, { notes: '   ' })).rejects.toThrow(/posts_notes_length/)
    for (const bad of [
      'javascript:alert(1)',
      'example.com',
      'https://a b',
      'https://.',
      'https://localhost',
      'HTTP://x"><b>.com',
    ]) {
      await expect(postAs(ada, variationId, { inspiration_url: bad })).rejects.toThrow(
        /posts_inspiration_url_format/,
      )
    }
  })

  it('can be edited and deleted only by the author', async () => {
    const { variationId } = await addDish(ada, 'Bread')
    const id = await addPost(ada, variationId)
    const byBen = await db.as('authenticated', ben, async (q) => [
      (await q.query("update public.posts set notes = 'x' where id = $1", [id])).rowCount,
      (await q.query('delete from public.posts where id = $1', [id])).rowCount,
    ])
    expect(byBen).toEqual([0, 0])
    const byAda = await db.as('authenticated', ada, async (q) => [
      (await q.query("update public.posts set notes = 'Crusty' where id = $1", [id])).rowCount,
      (await q.query('delete from public.posts where id = $1', [id])).rowCount,
    ])
    expect(byAda).toEqual([1, 1])
  })

  it("can't be moved to another variation or author", async () => {
    const { variationId } = await addDish(ada, 'Rice')
    const { variationId: other } = await addDish(ada, 'Beans')
    const id = await addPost(ada, variationId)
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('update public.posts set variation_id = $1 where id = $2', [other, id]),
      ),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('names the post page relies on', () => {
  // The post page's query names these foreign keys to say which way to join.
  it('keeps the foreign key names', async () => {
    const { rows } = await db.client.query(
      `select conrelid::regclass::text as tbl, conname from pg_constraint
       where contype = 'f' and conrelid in ('public.posts'::regclass, 'public.variations'::regclass)
       order by 1, 2`,
    )
    const names = rows.map((r) => `${r.tbl}.${r.conname}`)
    expect(names).toEqual(
      expect.arrayContaining([
        'posts.posts_author_id_fkey',
        'posts.posts_variation_fkey',
        'variations.variations_dish_fkey',
      ]),
    )
  })
})
