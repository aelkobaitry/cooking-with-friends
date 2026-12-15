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

/** Adds a dish with one variation for `owner` (setup, as the superuser). */
async function addVariation(owner: string) {
  const dish = await db.client.query(
    "insert into public.dishes (owner_id, category, name) values ($1, 'mains', 'Carbonara') returning id",
    [owner],
  )
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id',
    [dish.rows[0].id, owner],
  )
  return variation.rows[0].id as string
}

async function addRecipe(owner: string, variationId: string) {
  await db.client.query(
    "insert into public.recipes (variation_id, owner_id, ingredients, steps) values ($1, $2, '{pasta}', '{boil}')",
    [variationId, owner],
  )
}

const ingredients = ['200 g spaghetti', '2 eggs', '50 g pecorino']
const steps = ['Boil the pasta.', 'Whisk eggs and cheese.', 'Toss off the heat.']

describe('recipes', () => {
  it('can be saved by the cook and read by anyone, in order', async () => {
    const variationId = await addVariation(ada)
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(
        'insert into public.recipes (variation_id, ingredients, steps, servings, total_minutes) values ($1, $2, $3, 2, 20)',
        [variationId, ingredients, steps],
      )
      await q.query('set local role anon')
      return (
        await q.query(
          'select owner_id, ingredients, steps, servings from public.recipes where variation_id = $1',
          [variationId],
        )
      ).rows
    })
    expect(rows).toEqual([{ owner_id: ada, ingredients, steps, servings: 2 }])
  })

  it('can be saved in one upsert and edited by the cook', async () => {
    const variationId = await addVariation(ada)
    await addRecipe(ada, variationId)
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(
        `insert into public.recipes (variation_id, ingredients, steps) values ($1, $2, $3)
         on conflict (variation_id) do update
         set variation_id = excluded.variation_id, ingredients = excluded.ingredients, steps = excluded.steps`,
        [variationId, ingredients, steps],
      )
      return (
        await q.query('select ingredients from public.recipes where variation_id = $1', [
          variationId,
        ])
      ).rows
    })
    expect(rows).toEqual([{ ingredients }])
  })

  it("can't be added to someone else's variation", async () => {
    const variationId = await addVariation(ada)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query("insert into public.recipes (variation_id, steps) values ($1, '{x}')", [
          variationId,
        ]),
      ),
    ).rejects.toThrow(/foreign key/)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('insert into public.recipes (variation_id, owner_id) values ($1, $2)', [
          variationId,
          ada,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can't be changed or deleted by anyone else", async () => {
    const variationId = await addVariation(ada)
    await addRecipe(ada, variationId)
    const counts = await db.as('authenticated', ben, async (q) => [
      (
        await q.query("update public.recipes set steps = '{hacked}' where variation_id = $1", [
          variationId,
        ])
      ).rowCount,
      (await q.query('delete from public.recipes where variation_id = $1', [variationId])).rowCount,
    ])
    expect(counts).toEqual([0, 0])
    for (const sql of [
      "update public.recipes set steps = '{x}' where variation_id = $1",
      'delete from public.recipes where variation_id = $1',
    ]) {
      await expect(db.as('anon', null, (q) => q.query(sql, [variationId]))).rejects.toThrow(
        /permission denied/,
      )
    }
  })

  it("can't be moved to someone else's variation", async () => {
    const mine = await addVariation(ada)
    const theirs = await addVariation(ben)
    await addRecipe(ada, mine)
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('update public.recipes set variation_id = $1 where variation_id = $2', [
          theirs,
          mine,
        ]),
      ),
    ).rejects.toThrow(/foreign key/)
  })

  it('rejects blank, overlong or too many lines and odd numbers', async () => {
    const variationId = await addVariation(ada)
    const bad: [string, unknown][] = [
      ['ingredients', ['ok', '   ']],
      ['ingredients', ['x'.repeat(301)]],
      ['ingredients', Array.from({ length: 101 }, () => 'salt')],
      ['steps', ['ok', null]],
      ['steps', [['nested'], ['array']]],
      ['servings', 0],
      ['total_minutes', 0],
    ]
    for (const [column, value] of bad) {
      await expect(
        db.as('authenticated', ada, (q) =>
          q.query(`insert into public.recipes (variation_id, ${column}) values ($1, $2)`, [
            variationId,
            value,
          ]),
        ),
      ).rejects.toThrow(/recipes_/)
    }
  })

  it('go away with their variation', async () => {
    const variationId = await addVariation(ada)
    await addRecipe(ada, variationId)
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query('delete from public.variations where id = $1', [variationId])
      return (
        await q.query('select count(*)::int as n from public.recipes where variation_id = $1', [
          variationId,
        ])
      ).rows
    })
    expect(rows).toEqual([{ n: 0 }])
  })
})
