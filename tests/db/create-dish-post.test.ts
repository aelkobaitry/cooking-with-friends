import { randomUUID } from 'node:crypto'
import type pg from 'pg'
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

interface Draft {
  dishId: string
  variationId: string
  postId: string
  category: string
  name: string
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
    dishId: randomUUID(),
    variationId: randomUUID(),
    postId,
    category: 'mains',
    name: 'Shakshuka',
    ingredients: ['6 eggs', '28 oz crushed tomatoes'],
    steps: ['Soften the onion.', 'Crack in the eggs.'],
    notes: 'Needed more salt',
    photos: [photo(1), photo(2)],
    ...overrides,
  }
}

function createPost(q: pg.Client, d: Draft) {
  return q.query('select public.create_dish_post($1, $2, $3, $4, $5, $6, $7, $8, $9) as id', [
    d.dishId,
    d.variationId,
    d.postId,
    d.category,
    d.name,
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

describe('create_dish_post', () => {
  it('saves the dish, its first version, recipe, post and photos as the caller', async () => {
    const d = draft(ada)
    const saved = await db.as('authenticated', ada, async (q) => {
      const res = await createPost(q, d)
      const dish = await q.query(
        'select owner_id, category, name from public.dishes where id = $1',
        [d.dishId],
      )
      const variation = await q.query(
        'select dish_id, owner_id, version from public.variations where id = $1',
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
        'select owner_id, position, full_path, width from public.post_photos where post_id = $1 order by position',
        [d.postId],
      )
      return { id: res.rows[0].id, dish, variation, recipe, post, photos }
    })
    expect(saved.id).toBe(d.postId)
    expect(saved.dish.rows).toEqual([{ owner_id: ada, category: 'mains', name: 'Shakshuka' }])
    expect(saved.variation.rows).toEqual([{ dish_id: d.dishId, owner_id: ada, version: 1 }])
    expect(saved.recipe.rows).toEqual([
      { owner_id: ada, ingredients: d.ingredients, steps: d.steps },
    ])
    expect(saved.post.rows).toEqual([
      { author_id: ada, variation_id: d.variationId, notes: 'Needed more salt' },
    ])
    expect(saved.photos.rows).toEqual([
      { owner_id: ada, position: 0, full_path: `${ada}/${d.postId}/p1-full.webp`, width: 1600 },
      { owner_id: ada, position: 1, full_path: `${ada}/${d.postId}/p2-full.webp`, width: 1600 },
    ])
  })

  it('skips the recipe when there is none, and allows no notes', async () => {
    const d = draft(ada, { ingredients: [], steps: null, notes: null })
    const recipes = await db.as('authenticated', ada, async (q) => {
      await createPost(q, d)
      return count(q, 'recipes', 'variation_id', d.variationId)
    })
    expect(recipes).toBe(0)
  })

  it('needs at least one photo', async () => {
    for (const photos of [[], null, { id: 'x' }]) {
      await expect(
        db.as('authenticated', ada, (q) => createPost(q, draft(ada, { photos }))),
      ).rejects.toThrow(/at least one photo/)
    }
  })

  it('saves nothing when any part is invalid', async () => {
    const d = draft(ada, { steps: ['Fine', ' '] })
    const left = await db.as('authenticated', ada, async (q) => {
      await q.query('savepoint before')
      await expect(createPost(q, d)).rejects.toThrow(/recipes_steps_valid/)
      await q.query('rollback to savepoint before')
      return count(q, 'dishes', 'id', d.dishId)
    })
    expect(left).toBe(0)
  })

  it('keeps photo paths inside your own folder for this post', async () => {
    const d = draft(ada)
    const wrong = draft(ada, {
      postId: d.postId,
      photos: [
        {
          id: randomUUID(),
          full_path: `${ben}/${d.postId}/x-full.webp`,
          thumb_path: `${ben}/${d.postId}/x-thumb.webp`,
          width: 1,
          height: 1,
        },
      ],
    })
    await expect(db.as('authenticated', ada, (q) => createPost(q, wrong))).rejects.toThrow(
      /post_photos_paths_in_own_folder/,
    )
  })

  it('allows at most 10 photos', async () => {
    const d = draft(ada)
    const photos = Array.from({ length: 11 }, (_, n) => ({
      id: randomUUID(),
      full_path: `${ada}/${d.postId}/p${n}-full.webp`,
      thumb_path: `${ada}/${d.postId}/p${n}-thumb.webp`,
      width: 1,
      height: 1,
    }))
    await expect(
      db.as('authenticated', ada, (q) => createPost(q, { ...d, photos })),
    ).rejects.toThrow(/post_photos_position_range/)
  })

  it('rejects an unknown category', async () => {
    await expect(
      db.as('authenticated', ada, (q) => createPost(q, draft(ada, { category: 'snacks' }))),
    ).rejects.toThrow(/foreign key/)
  })

  it('can’t be called signed out', async () => {
    await expect(db.as('anon', null, (q) => createPost(q, draft(ada)))).rejects.toThrow(
      /permission denied/,
    )
  })
})
