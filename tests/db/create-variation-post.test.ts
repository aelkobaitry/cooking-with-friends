import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let ben: string
let chili: string

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com', { username: 'ada' })
  ben = await db.createUser('ben@example.com', { username: 'ben' })
  // Ada's chili, with its first version, set up as the superuser.
  chili = await newDish(ada, 'Chili')
})

afterAll(async () => {
  await db?.drop()
})

async function newDish(owner: string, name: string) {
  const dish = await db.client.query<{ id: string }>(
    "insert into public.dishes (owner_id, category, name) values ($1, 'mains', $2) returning id",
    [owner, name],
  )
  const id = dish.rows[0].id
  await db.client.query('insert into public.variations (owner_id, dish_id) values ($1, $2)', [
    owner,
    id,
  ])
  return id
}

interface Draft {
  dishId: string
  variationId: string
  postId: string
  label: string | null
  ingredients: string[] | null
  steps: string[] | null
  notes: string | null
  photos: unknown
}

function draft(owner: string, overrides: Partial<Draft> = {}): Draft {
  const postId = overrides.postId ?? randomUUID()
  const photo = (n: number) => ({
    id: randomUUID(),
    full_path: `${owner}/${postId}/p${n}-full.webp`,
    thumb_path: `${owner}/${postId}/p${n}-thumb.webp`,
    width: 1600,
    height: 1200,
  })
  return {
    dishId: chili,
    variationId: randomUUID(),
    postId,
    label: ' Extra chipotle, short rib ',
    ingredients: ['2 lb short rib', '4 chipotles in adobo'],
    steps: ['Sear the short rib.', 'Simmer for 3 hours.'],
    notes: 'Smokier',
    photos: [photo(1), photo(2)],
    ...overrides,
  }
}

function createVersion(q: pg.Client, d: Draft) {
  return q.query('select public.create_variation_post($1, $2, $3, $4, $5, $6, $7, $8) as id', [
    d.dishId,
    d.variationId,
    d.postId,
    d.label,
    d.ingredients,
    d.steps,
    d.notes,
    d.photos === undefined ? null : JSON.stringify(d.photos),
  ])
}

async function count(q: pg.Client, table: string, where: string, id: string) {
  const res = await q.query(`select count(*)::int as n from public.${table} where ${where} = $1`, [
    id,
  ])
  return res.rows[0].n as number
}

/** Runs `fn`, expecting it to fail, and rolls back to before it so the transaction goes on. */
async function failing(q: pg.Client, fn: () => Promise<unknown>, error: RegExp) {
  await q.query('savepoint before')
  await expect(fn()).rejects.toThrow(error)
  await q.query('rollback to savepoint before')
}

describe('create_variation_post', () => {
  it('adds the next version of your dish with its recipe, post and photos', async () => {
    const d = draft(ada)
    const saved = await db.as('authenticated', ada, async (q) => {
      const res = await createVersion(q, d)
      const variation = await q.query(
        'select dish_id, owner_id, version, label from public.variations where id = $1',
        [d.variationId],
      )
      const recipe = await q.query(
        'select owner_id, ingredients, steps from public.recipes where variation_id = $1',
        [d.variationId],
      )
      const post = await q.query(
        'select author_id, variation_id, notes from public.posts where id = $1',
        [d.postId],
      )
      const photos = await q.query(
        'select owner_id, position, full_path from public.post_photos where post_id = $1 order by position',
        [d.postId],
      )
      const dish = await q.query('select name, category from public.dishes where id = $1', [chili])
      return { id: res.rows[0].id, variation, recipe, post, photos, dish }
    })
    expect(saved.id).toBe(d.postId)
    expect(saved.variation.rows).toEqual([
      { dish_id: chili, owner_id: ada, version: 2, label: 'Extra chipotle, short rib' },
    ])
    expect(saved.recipe.rows).toEqual([
      { owner_id: ada, ingredients: d.ingredients, steps: d.steps },
    ])
    expect(saved.post.rows).toEqual([
      { author_id: ada, variation_id: d.variationId, notes: 'Smokier' },
    ])
    expect(saved.photos.rows).toEqual([
      { owner_id: ada, position: 0, full_path: `${ada}/${d.postId}/p1-full.webp` },
      { owner_id: ada, position: 1, full_path: `${ada}/${d.postId}/p2-full.webp` },
    ])
    // The dish keeps its name and category.
    expect(saved.dish.rows).toEqual([{ name: 'Chili', category: 'mains' }])
  })

  it('numbers versions in order, one after another', async () => {
    const versions = await db.as('authenticated', ada, async (q) => {
      const first = draft(ada)
      const second = draft(ada)
      await createVersion(q, first)
      await createVersion(q, second)
      const res = await q.query(
        'select version from public.variations where id = any($1) order by version',
        [[first.variationId, second.variationId]],
      )
      return res.rows.map((r) => r.version)
    })
    expect(versions).toEqual([2, 3])
  })

  it('skips the recipe when there is none, and allows no notes', async () => {
    const d = draft(ada, { ingredients: null, steps: [], notes: null })
    const recipes = await db.as('authenticated', ada, async (q) => {
      await createVersion(q, d)
      return count(q, 'recipes', 'variation_id', d.variationId)
    })
    expect(recipes).toBe(0)
  })

  it('only lets the cook add a version, and writes nothing otherwise', async () => {
    const d = draft(ben)
    const left = await db.as('authenticated', ben, async (q) => {
      await failing(q, () => createVersion(q, d), /dish not found or not yours/)
      return {
        variations: await count(q, 'variations', 'id', d.variationId),
        posts: await count(q, 'posts', 'id', d.postId),
        chili: await count(q, 'variations', 'dish_id', chili),
      }
    })
    expect(left).toEqual({ variations: 0, posts: 0, chili: 1 })
  })

  it('reports an unknown dish the same way', async () => {
    await expect(
      db.as('authenticated', ada, (q) => createVersion(q, draft(ada, { dishId: randomUUID() }))),
    ).rejects.toThrow(/dish not found or not yours/)
  })

  it('needs a note on what changed, of at most 80 characters', async () => {
    for (const label of [null, '', '   ']) {
      await expect(
        db.as('authenticated', ada, (q) => createVersion(q, draft(ada, { label }))),
      ).rejects.toThrow(/what changed/)
    }
    await expect(
      db.as('authenticated', ada, (q) => createVersion(q, draft(ada, { label: 'x'.repeat(81) }))),
    ).rejects.toThrow(/variations_label_length/)
  })

  it('trims tabs and line breaks from the note, not only spaces', async () => {
    const cases = [
      ['\t Less sugar\n\n', 'Less sugar'],
      ['\r\nBrown butter,\nno nuts \t', 'Brown butter,\nno nuts'],
      // Exactly 80 characters once trimmed: the padding doesn't count toward the limit.
      [`\n\t${'x'.repeat(80)}\r\n`, 'x'.repeat(80)],
    ]
    for (const [label, stored] of cases) {
      const d = draft(ada, { label })
      const saved = await db.as('authenticated', ada, async (q) => {
        await createVersion(q, d)
        const res = await q.query('select label from public.variations where id = $1', [
          d.variationId,
        ])
        return res.rows
      })
      expect(saved).toEqual([{ label: stored }])
    }
    await expect(
      db.as('authenticated', ada, (q) => createVersion(q, draft(ada, { label: '\t\n\r\n' }))),
    ).rejects.toThrow(/what changed/)
  })

  it('needs at least one photo', async () => {
    for (const photos of [[], null, { id: 'x' }]) {
      await expect(
        db.as('authenticated', ada, (q) => createVersion(q, draft(ada, { photos }))),
      ).rejects.toThrow(/at least one photo/)
    }
  })

  it('saves nothing when any part is invalid, and doesn’t use up a version number', async () => {
    const bad = draft(ada, { steps: ['Fine', ' '] })
    const after = await db.as('authenticated', ada, async (q) => {
      await failing(q, () => createVersion(q, bad), /recipes_steps_valid/)
      const good = draft(ada)
      await createVersion(q, good)
      const res = await q.query('select version from public.variations where id = $1', [
        good.variationId,
      ])
      return {
        bad: await count(q, 'variations', 'id', bad.variationId),
        version: res.rows[0].version,
      }
    })
    expect(after).toEqual({ bad: 0, version: 2 })
  })

  it('keeps photo paths inside your own folder for this post', async () => {
    const d = draft(ada)
    const photos = [
      {
        id: randomUUID(),
        full_path: `${ben}/${d.postId}/x-full.webp`,
        thumb_path: `${ben}/${d.postId}/x-thumb.webp`,
        width: 1,
        height: 1,
      },
    ]
    await expect(
      db.as('authenticated', ada, (q) => createVersion(q, { ...d, photos })),
    ).rejects.toThrow(/post_photos_paths_in_own_folder/)
  })

  it('can’t be called signed out', async () => {
    await expect(db.as('anon', null, (q) => createVersion(q, draft(ada)))).rejects.toThrow(
      /permission denied/,
    )
  })

  it('lets anyone read the new version, its post and score', async () => {
    const d = draft(ada)
    const seen = await db.as('authenticated', ada, async (q) => {
      await createVersion(q, d)
      // Switch to a signed-out reader in the same transaction.
      await q.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`)
      await q.query('set local role anon')
      const res = await q.query(
        `select v.version, v.label, p.id as post_id
         from public.variations v join public.posts p on p.variation_id = v.id
         where v.dish_id = $1 order by v.version`,
        [chili],
      )
      return res.rows
    })
    expect(seen).toEqual([{ version: 2, label: 'Extra chipotle, short rib', post_id: d.postId }])
  })
})
