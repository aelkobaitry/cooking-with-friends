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

const upsertComparison = `${insertComparison}
  on conflict (owner_id, variation_a_id, variation_b_id) do update
  set category = excluded.category, variation_a_id = excluded.variation_a_id,
      variation_b_id = excluded.variation_b_id, better_variation_id = excluded.better_variation_id`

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

  it("takes the app's save for two versions of one dish, filling in the category", async () => {
    // Comparing two versions (T-27) sends the pair with no owner or category,
    // the later-picked version second, as data.ts saveComparisons does.
    const first = await addVariation(ada, 'desserts')
    const second = await addVariation(ada, 'desserts', await dishOf(first))
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(
        `insert into public.comparisons (variation_a_id, variation_b_id, better_variation_id)
          values ($1, $2, $3)
          on conflict (owner_id, variation_a_id, variation_b_id) do update
          set variation_a_id = excluded.variation_a_id, variation_b_id = excluded.variation_b_id,
              better_variation_id = excluded.better_variation_id`,
        [second, first, second],
      )
      return (
        await q.query(
          'select owner_id, category, better_variation_id from public.comparisons where $1 in (variation_a_id, variation_b_id)',
          [first],
        )
      ).rows
    })
    expect(rows).toEqual([{ owner_id: ada, category: 'desserts', better_variation_id: second }])
  })

  it('keeps one answer per pair, and answering again replaces it', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', a, b, a])
      // The pair the other way round, as supabase-js upsert sends it.
      await q.query(upsertComparison, ['mains', b, a, b])
      return (await q.query('select variation_a_id, better_variation_id from public.comparisons'))
        .rows
    })
    expect(rows).toEqual([{ variation_a_id: a, better_variation_id: b }])
  })

  it('stores each pair one way round, with the winner in the pair', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', b, a, a])
      return (await q.query('select variation_a_id, variation_b_id from public.comparisons')).rows
    })
    expect(rows).toEqual([{ variation_a_id: a, variation_b_id: b }])

    const other = await addVariation(ada)
    for (const [x, y, better, error] of [
      [a, a, a, /comparisons_pair_ordered/],
      [a, b, other, /comparisons_better_in_pair/],
    ] as const) {
      await expect(
        db.as('authenticated', ada, (q) => q.query(insertComparison, ['mains', x, y, better])),
      ).rejects.toThrow(error)
    }
  })

  it('only compares dishes in the same category, and fills the category in', async () => {
    const [a, b] = ordered(await addVariation(ada, 'mains'), await addVariation(ada, 'desserts'))
    await expect(
      db.as('authenticated', ada, (q) => q.query(insertComparison, ['mains', a, b, a])),
    ).rejects.toThrow(/same category/)

    const [c, d] = ordered(await addVariation(ada, 'drinks'), await addVariation(ada, 'drinks'))
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(insertComparison, ['mains', c, d, c])
      await q.query(
        "update public.comparisons set category = 'desserts' where variation_a_id = $1",
        [c],
      )
      return (await q.query('select category from public.comparisons')).rows
    })
    expect(rows).toEqual([{ category: 'drinks' }])
  })

  it('fills in the category when the app leaves it out', async () => {
    const [a, b] = ordered(await addVariation(ada, 'drinks'), await addVariation(ada, 'drinks'))
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(
        'insert into public.comparisons (variation_a_id, variation_b_id, better_variation_id) values ($2, $1, $1)',
        [a, b],
      )
      return (await q.query('select category, variation_a_id from public.comparisons')).rows
    })
    expect(rows).toEqual([{ category: 'drinks', variation_a_id: a }])
  })

  it("can't be moved to another pair", async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    const c = await addVariation(ada)
    await expect(
      db.as('authenticated', ada, async (q) => {
        await q.query(insertComparison, ['mains', a, b, a])
        await q.query(
          'update public.comparisons set variation_b_id = $1, better_variation_id = $1 where variation_a_id = $2',
          [c, a],
        )
      }),
    ).rejects.toThrow(/cannot be moved/)
    await expect(
      db.as('authenticated', ada, async (q) => {
        await q.query(insertComparison, ['mains', a, b, a])
        await q.query('update public.comparisons set owner_id = $1', [ben])
      }),
    ).rejects.toThrow(/permission denied/)
  })

  it("doesn't reveal which pairs someone else has compared", async () => {
    const [a, b] = ordered(await addVariation(ben), await addVariation(ben))
    const [c, d] = ordered(await addVariation(ben), await addVariation(ben))
    await db.client.query(
      `insert into public.comparisons
       (owner_id, category, variation_a_id, variation_b_id, better_variation_id)
       values ($1, 'mains', $2, $3, $2)`,
      [ben, a, b],
    )
    const doNothing = `${insertComparison} on conflict (owner_id, variation_a_id, variation_b_id) do nothing`
    for (const sql of [insertComparison, upsertComparison, doNothing]) {
      const errors = []
      for (const [x, y] of [
        [a, b],
        [c, d],
      ]) {
        errors.push(
          await db
            .as('authenticated', ada, (q) => q.query(sql, ['mains', x, y, x]))
            .then(
              () => 'ok',
              (e: Error) => e.message.replace(/"[^"]*"/g, '""'),
            ),
        )
      }
      expect(errors[0]).toMatch(/foreign key/)
      expect(errors[0]).toBe(errors[1])
    }
  })

  it('can be read by the ranking function (service role) for anyone', async () => {
    const [a, b] = ordered(await addVariation(ben), await addVariation(ben))
    await db.client.query(
      `insert into public.comparisons
       (owner_id, category, variation_a_id, variation_b_id, better_variation_id)
       values ($1, 'mains', $2, $3, $2)`,
      [ben, a, b],
    )
    const rows = await db.as('service_role', null, async (q) => {
      return (
        await q.query(
          "select better_variation_id from public.comparisons where owner_id = $1 and category = 'mains' and variation_a_id = $2",
          [ben, a],
        )
      ).rows
    })
    expect(rows).toEqual([{ better_variation_id: a }])
  })

  it("can't be recorded by someone signed out", async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    await expect(
      db.as('anon', null, (q) => q.query(insertComparison, ['mains', a, b, a])),
    ).rejects.toThrow(/permission denied/)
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

  it('goes away when one of its versions is deleted', async () => {
    const [a, b] = ordered(await addVariation(ada), await addVariation(ada))
    await db.client.query(
      `insert into public.comparisons
       (owner_id, category, variation_a_id, variation_b_id, better_variation_id)
       values ($1, 'mains', $2, $3, $2)`,
      [ada, a, b],
    )
    await db.client.query('delete from public.variations where id = $1', [a])
    const left = await db.client.query(
      'select count(*)::int as n from public.comparisons where variation_b_id = $1',
      [b],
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

  it("takes the app's save: a pair in either order, no category, a new answer replacing the old", async () => {
    const [low, high] = ordered(await addVariation(ada), await addVariation(ada))
    // What the app sends (data.ts saveComparisons): the new version first, which
    // may not be the stored order, and no owner or category.
    const save = `insert into public.comparisons (variation_a_id, variation_b_id, better_variation_id)
      values ($1, $2, $3)
      on conflict (owner_id, variation_a_id, variation_b_id) do update
      set variation_a_id = excluded.variation_a_id, variation_b_id = excluded.variation_b_id,
          better_variation_id = excluded.better_variation_id`
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(save, [high, low, high])
      await q.query(save, [high, low, low])
      return (
        await q.query(
          'select owner_id, category, variation_a_id, variation_b_id, better_variation_id from public.comparisons where $1 in (variation_a_id, variation_b_id)',
          [high],
        )
      ).rows
    })
    expect(rows).toEqual([
      {
        owner_id: ada,
        category: 'mains',
        variation_a_id: low,
        variation_b_id: high,
        better_variation_id: low,
      },
    ])
  })
  it("takes back a redone round's answer with the app's filter, leaving others", async () => {
    const mine = await addVariation(ada)
    const [x, y, z] = [await addVariation(ada), await addVariation(ada), await addVariation(ada)]
    const remaining = await db.as('authenticated', ada, async (q) => {
      for (const other of [x, y, z]) {
        const [a, b] = ordered(mine, other)
        await q.query(insertComparison, ['mains', a, b, mine])
      }
      // Another pair, not involving this version, that must stay.
      const [a, b] = ordered(x, y)
      await q.query(insertComparison, ['mains', a, b, x])
      // What PostgREST runs for data.ts saveComparisons with replacing [y]:
      // or=(and(a.eq.mine,b.in.(y)),and(b.eq.mine,a.in.(y))).
      await q.query(
        `delete from public.comparisons
         where (variation_a_id = $1 and variation_b_id = any($2))
            or (variation_b_id = $1 and variation_a_id = any($2))`,
        [mine, [y]],
      )
      return (await q.query('select variation_a_id, variation_b_id from public.comparisons')).rows
        .map((r) => [r.variation_a_id, r.variation_b_id].sort().join('/'))
        .sort()
    })
    expect(remaining).toEqual(
      [ordered(mine, x), ordered(mine, z), ordered(x, y)].map((p) => p.join('/')).sort(),
    )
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
      'insert into public.variation_scores (variation_id, owner_id, ranked_score, ranked_at) values ($1, $2, 6.2, now())',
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

  it('takes the app’s upsert, which sends only the manual score', async () => {
    const fresh = await addVariation(ada)
    const ranked = await addVariation(ada)
    await db.client.query(
      'insert into public.variation_scores (variation_id, owner_id, ranked_score, ranked_at) values ($1, $2, 6.2, now())',
      [ranked, ada],
    )
    // As supabase-js sends upsert({ variation_id, manual_score }, { onConflict: 'variation_id' }).
    const upsert = `insert into public.variation_scores (variation_id, manual_score) values ($1, $2)
      on conflict (variation_id) do update
      set variation_id = excluded.variation_id, manual_score = excluded.manual_score`
    const rows = await db.as('authenticated', ada, async (q) => {
      await q.query(upsert, [fresh, 7.5])
      await q.query(upsert, [ranked, 9.1])
      const set = (
        await q.query(
          'select variation_id, owner_id, manual_score, ranked_score, score from public.variation_scores where variation_id = any($1) order by score',
          [[fresh, ranked]],
        )
      ).rows
      await q.query(upsert, [ranked, null])
      await q.query(upsert, [fresh, null])
      const cleared = (
        await q.query(
          'select manual_score, ranked_score, score from public.variation_scores where variation_id = any($1) order by ranked_score',
          [[fresh, ranked]],
        )
      ).rows
      return { set, cleared }
    })
    expect(rows.set).toEqual([
      { variation_id: fresh, owner_id: ada, manual_score: '7.5', ranked_score: null, score: '7.5' },
      {
        variation_id: ranked,
        owner_id: ada,
        manual_score: '9.1',
        ranked_score: '6.2',
        score: '9.1',
      },
    ])
    expect(rows.cleared).toEqual([
      { manual_score: null, ranked_score: '6.2', score: '6.2' },
      { manual_score: null, ranked_score: null, score: null },
    ])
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
        'insert into public.variation_scores (variation_id, owner_id, ranked_score, ranked_at) values ($1, $2, 10.5, now())',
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
      'insert into public.variation_scores (variation_id, owner_id, ranked_score, ranked_at) values ($1, $2, 3, now())',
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

describe('dish scores', () => {
  it("are each dish's best version, readable by anyone", async () => {
    const first = await addVariation(ada, 'desserts')
    const dish = await dishOf(first)
    const second = await addVariation(ada, 'desserts', dish)
    await addVariation(ada, 'desserts', dish)
    await db.client.query(
      `insert into public.variation_scores (variation_id, owner_id, ranked_score, ranked_at, manual_score)
       values ($1, $3, 9.5, now(), 4), ($2, $3, 6.1, now(), null)`,
      [first, second, ada],
    )
    const rows = await db.as('anon', null, async (q) => {
      return (
        await q.query(
          'select owner_id, category, score from public.dish_scores where dish_id = $1',
          [dish],
        )
      ).rows
    })
    expect(rows).toEqual([{ owner_id: ada, category: 'desserts', score: '6.1' }])
  })

  it('leave out dishes with no score yet', async () => {
    const dish = await dishOf(await addVariation(ada))
    const rows = await db.client.query('select * from public.dish_scores where dish_id = $1', [
      dish,
    ])
    expect(rows.rows).toEqual([])
  })

  it('require ranked scores to say when they were ranked', async () => {
    const variationId = await addVariation(ada)
    await expect(
      db.client.query(
        'insert into public.variation_scores (variation_id, owner_id, ranked_score) values ($1, $2, 5)',
        [variationId, ada],
      ),
    ).rejects.toThrow(/variation_scores_ranked_at/)
  })
})
