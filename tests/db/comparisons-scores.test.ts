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
async function addVariation(owner: string, category = 'mains', dishId?: string) {
  const dish =
    dishId ??
    (
      await db.client.query(
        "insert into public.dishes (owner_id, category, name) values ($1, $2, 'Dish') returning id",
        [owner, category],
      )
    ).rows[0].id
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id, dish_id',
    [dish, owner],
  )
  return variation.rows[0].id as string
}

async function dishOf(variationId: string) {
  return (
    await db.client.query('select dish_id from public.variations where id = $1', [variationId])
  ).rows[0].dish_id as string
}

/** Returns the two ids in the order the table stores them (a < b). */
function ordered(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x]
}

const insertComparison = `insert into public.comparisons
  (category, variation_a_id, variation_b_id, better_variation_id) values ($1, $2, $3, $4)`

describe('comparisons', () => {
  it('records which of two dishes was better, visible only to the cook', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const result = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', a, b, b])
      const mine = (await q.query('select owner_id, better_variation_id from public.comparisons'))
        .rows
      await q.query(`set local request.jwt.claims = '{"sub":"${ben}","role":"authenticated"}'`)
      const bens = (await q.query('select id from public.comparisons')).rows
      await q.query('set local role anon')
      const anon = await q.query('select id from public.comparisons').catch((e: Error) => e)
      return { mine, bens, anon }
    })
    expect(result.mine).toEqual([{ owner_id: ada, better_variation_id: b }])
    expect(result.bens).toEqual([])
    expect(result.anon).toBeInstanceOf(Error)
    expect((result.anon as Error).message).toMatch(/permission denied/)
  })

  it('can compare two versions of the same dish', async () => {
    const first = await addVariation(ada)
    const second = await addVariation(ada, 'mains', await dishOf(first))
    const [a, b] = ordered(first, second)
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', a, b, a])
      return (await q.query('select better_variation_id from public.comparisons')).rows
    })
    expect(rows).toEqual([{ better_variation_id: a }])
  })

  it('keeps one answer per pair, and answering again replaces it', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', a, b, a])
      await q.query(
        `${insertComparison} on conflict (variation_a_id, variation_b_id) do update
         set category = excluded.category, variation_a_id = excluded.variation_a_id,
             variation_b_id = excluded.variation_b_id,
             better_variation_id = excluded.better_variation_id`,
        ['mains', a, b, b],
      )
      return (
        await q.query(
          'select better_variation_id from public.comparisons where variation_a_id = $1',
          [a],
        )
      ).rows
    })
    expect(rows).toEqual([{ better_variation_id: b }])
  })

  it('stores each pair one way round, with the winner in the pair', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const other = await addVariation(ada)
    for (const [x, y, better, error] of [
      [b, a, a, /comparisons_pair_ordered/],
      [a, a, a, /comparisons_pair_ordered/],
      [a, b, other, /comparisons_better_in_pair/],
    ] as const) {
      await expect(
        db.as('authenticated', ada, (q) => q.query(insertComparison, ['mains', x, y, better])),
      ).rejects.toThrow(error)
    }
  })

  it('only compares dishes in the same category, and the category given', async () => {
    const main = await addVariation(ada, 'mains')
    const dessert = await addVariation(ada, 'desserts')
    const [a, b] = ordered(main, dessert)
    await expect(
      db.as('authenticated', ada, (q) => q.query(insertComparison, ['mains', a, b, a])),
    ).rejects.toThrow(/must be in the mains category/)

    const [c, d] = ordered(await addVariation(ada), await addVariation(ada))
    await expect(
      db.as('authenticated', ada, (q) => q.query(insertComparison, ['desserts', c, d, c])),
    ).rejects.toThrow(/must be in the desserts category/)
  })

  it("can't use someone else's dishes or be recorded for someone else", async () => {
    const mine = await addVariation(ada)
    const theirs = await addVariation(ben)
    const [a, b] = ordered(mine, theirs)
    await expect(
      db.as('authenticated', ada, (q) => q.query(insertComparison, ['mains', a, b, a])),
    ).rejects.toThrow(/foreign key/)

    const [c, d] = ordered(await addVariation(ben), await addVariation(ben))
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query(
          `insert into public.comparisons
           (owner_id, category, variation_a_id, variation_b_id, better_variation_id)
           values ($1, 'mains', $2, $3, $2)`,
          [ben, c, d],
        ),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can't be changed or deleted by someone else, and goes away with the dish", async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    await db.client.query(
      `insert into public.comparisons
       (owner_id, category, variation_a_id, variation_b_id, better_variation_id)
       values ($1, 'mains', $2, $3, $2)`,
      [ada, a, b],
    )
    const counts = await db.as('authenticated', ben, async (q) => {
      const updated = await q.query(
        'update public.comparisons set better_variation_id = variation_b_id where variation_a_id = $1',
        [a],
      )
      const deleted = await q.query('delete from public.comparisons where variation_a_id = $1', [a])
      return [updated.rowCount, deleted.rowCount]
    })
    expect(counts).toEqual([0, 0])

    await db.client.query('delete from public.dishes where id = $1', [await dishOf(b)])
    const left = await db.client.query(
      'select count(*)::int as n from public.comparisons where variation_a_id = $1',
      [a],
    )
    expect(left.rows[0].n).toBe(0)
  })

  it('can be deleted by the cook', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const deleted = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', a, b, a])
      return (await q.query('delete from public.comparisons where variation_a_id = $1', [a]))
        .rowCount
    })
    expect(deleted).toBe(1)
  })
})

describe('variation scores', () => {
  it('lets the cook set a manual score that anyone can see', async () => {
    const variationId = await addVariation(ada)
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(
        'insert into public.variation_scores (variation_id, manual_score) values ($1, 8.5)',
        [variationId],
      )
      await q.query('set local role anon')
      return (
        await q.query(
          'select owner_id, manual_score, ranked_score, score from public.variation_scores where variation_id = $1',
          [variationId],
        )
      ).rows
    })
    expect(rows).toEqual([{ owner_id: ada, manual_score: '8.5', ranked_score: null, score: '8.5' }])
  })

  it('uses the manual score over the ranked score, and the ranked score otherwise', async () => {
    const variationId = await addVariation(ada)
    await db.client.query(
      'insert into public.variation_scores (variation_id, owner_id, ranked_score) values ($1, $2, 6.2)',
      [variationId, ada],
    )
    const scores = await db.as('authenticated', ada, async (q) => {
      const read = async () =>
        (
          await q.query('select score from public.variation_scores where variation_id = $1', [
            variationId,
          ])
        ).rows[0].score
      const ranked = await read()
      await q.query(
        `insert into public.variation_scores (variation_id, manual_score) values ($1, 9)
         on conflict (variation_id) do update
         set variation_id = excluded.variation_id, manual_score = excluded.manual_score`,
        [variationId],
      )
      const manual = await read()
      await q.query(
        'update public.variation_scores set manual_score = null where variation_id = $1',
        [variationId],
      )
      return [ranked, manual, await read()]
    })
    expect(scores).toEqual(['6.2', '9.0', '6.2'])
  })

  it('takes scores from 0 to 10 in steps of 0.1', async () => {
    const variationId = await addVariation(ada)
    for (const ok of [0, 0.1, 7.3, 10]) {
      await db.as('authenticated', ada, (q) =>
        q.query(
          'insert into public.variation_scores (variation_id, manual_score) values ($1, $2)',
          [variationId, ok],
        ),
      )
    }
    for (const bad of [-0.1, 10.1, 7.25, 11]) {
      await expect(
        db.as('authenticated', ada, (q) =>
          q.query(
            'insert into public.variation_scores (variation_id, manual_score) values ($1, $2)',
            [variationId, bad],
          ),
        ),
      ).rejects.toThrow(/variation_scores_manual_range/)
    }
    await expect(
      db.client.query(
        'insert into public.variation_scores (variation_id, owner_id, ranked_score) values ($1, $2, 10.5)',
        [variationId, ada],
      ),
    ).rejects.toThrow(/variation_scores_ranked_range|numeric field overflow/)
  })

  it("doesn't let the cook write the ranked score", async () => {
    const variationId = await addVariation(ada)
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('insert into public.variation_scores (variation_id, ranked_score) values ($1, 9)', [
          variationId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/)

    await db.client.query(
      'insert into public.variation_scores (variation_id, owner_id, ranked_score) values ($1, $2, 3)',
      [variationId, ada],
    )
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('update public.variation_scores set ranked_score = 9 where variation_id = $1', [
          variationId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('lets the ranking function (service role) write the ranked score', async () => {
    const variationId = await addVariation(ada)
    const rows = await db.as('service_role', null, async (q) => {
      await q.query(
        `insert into public.variation_scores (variation_id, owner_id, ranked_score, ranked_at)
         values ($1, $2, 7.4, now())`,
        [variationId, ada],
      )
      return (
        await q.query('select score from public.variation_scores where variation_id = $1', [
          variationId,
        ])
      ).rows
    })
    expect(rows).toEqual([{ score: '7.4' }])
  })

  it("can't score someone else's dish or move a score", async () => {
    const theirs = await addVariation(ben)
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query(
          'insert into public.variation_scores (variation_id, owner_id, manual_score) values ($1, $2, 1)',
          [theirs, ben],
        ),
      ),
    ).rejects.toThrow(/row-level security/)
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('insert into public.variation_scores (variation_id, manual_score) values ($1, 1)', [
          theirs,
        ]),
      ),
    ).rejects.toThrow(/foreign key/)

    await db.client.query(
      'insert into public.variation_scores (variation_id, owner_id, manual_score) values ($1, $2, 5)',
      [theirs, ben],
    )
    const updated = await db.as('authenticated', ada, async (q) => {
      return (
        await q.query(
          'update public.variation_scores set manual_score = 0 where variation_id = $1',
          [theirs],
        )
      ).rowCount
    })
    expect(updated).toBe(0)

    const other = await addVariation(ben)
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('update public.variation_scores set variation_id = $1 where variation_id = $2', [
          other,
          theirs,
        ]),
      ),
    ).rejects.toThrow(/cannot be moved/)
  })

  it("can't be deleted through the API, but goes away with the dish", async () => {
    const variationId = await addVariation(ada)
    await db.client.query(
      'insert into public.variation_scores (variation_id, owner_id, manual_score) values ($1, $2, 5)',
      [variationId, ada],
    )
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('delete from public.variation_scores where variation_id = $1', [variationId]),
      ),
    ).rejects.toThrow(/permission denied/)

    await db.client.query('delete from public.dishes where id = $1', [await dishOf(variationId)])
    const left = await db.client.query(
      'select count(*)::int as n from public.variation_scores where variation_id = $1',
      [variationId],
    )
    expect(left.rows[0].n).toBe(0)
  })
})
