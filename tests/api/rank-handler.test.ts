// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { handleRank, type RankingStore } from '../../server/rank-handler.js'
import type { RankedScore } from '../../server/ranking.js'

function fakeStore(overrides: Partial<RankingStore> = {}) {
  const saved: { userId: string; scores: RankedScore[] }[] = []
  const store: RankingStore = {
    userIdFromToken: async (token) => (token === 'good-token' ? 'user-1' : null),
    categoryExists: async (slug) => ['mains', 'desserts', 'drinks'].includes(slug),
    load: async () => ({
      variationIds: ['a', 'b', 'c'],
      comparisons: [{ a: 'a', b: 'b', better: 'a' }],
      manualScores: new Map(),
      currentScores: new Map<string, number | null>([
        ['a', 6.7],
        ['c', null],
      ]),
      dishes: new Map([
        ['a', { dishId: 'a', version: 1 }],
        ['b', { dishId: 'b', version: 1 }],
        ['c', { dishId: 'c', version: 1 }],
      ]),
    }),
    save: async (userId, scores) => {
      saved.push({ userId, scores })
    },
    ...overrides,
  }
  return { store, saved }
}

function request(body: unknown, token: string | null = 'good-token') {
  return new Request('https://example.test/api/rank', {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('POST /api/rank', () => {
  it("rebuilds the signed-in user's ranking and saves it", async () => {
    const { store, saved } = fakeStore()
    const res = await handleRank(request({ category: 'mains' }), store)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      category: 'mains',
      scores: [
        { variationId: 'a', rankedScore: 6.7 },
        { variationId: 'b', rankedScore: 3.3 },
        { variationId: 'c', rankedScore: null },
      ],
    })
    // a is unchanged, b is new, and c still has no place.
    expect(saved).toEqual([{ userId: 'user-1', scores: [{ variationId: 'b', rankedScore: 3.3 }] }])
  })

  it('writes a score that is taken away', async () => {
    // A lone dish's two versions with old scores and no answers: one keeps 5.0.
    const { store, saved } = fakeStore({
      load: async () => ({
        variationIds: ['v1', 'v2'],
        comparisons: [],
        manualScores: new Map(),
        currentScores: new Map<string, number | null>([
          ['v1', 6.7],
          ['v2', 3.3],
        ]),
        dishes: new Map([
          ['v1', { dishId: 'd', version: 1 }],
          ['v2', { dishId: 'd', version: 2 }],
        ]),
      }),
    })
    await handleRank(request({ category: 'mains' }), store)
    expect(saved).toEqual([
      {
        userId: 'user-1',
        scores: [
          { variationId: 'v1', rankedScore: 5 },
          { variationId: 'v2', rankedScore: null },
        ],
      },
    ])
  })

  it("doesn't write rows for variations that were never placed", async () => {
    const { store, saved } = fakeStore({
      load: async () => ({
        variationIds: ['a', 'b'],
        comparisons: [],
        manualScores: new Map(),
        currentScores: new Map(),
        dishes: new Map([
          ['a', { dishId: 'a', version: 1 }],
          ['b', { dishId: 'b', version: 1 }],
        ]),
      }),
    })
    await handleRank(request({ category: 'mains' }), store)
    expect(saved).toEqual([{ userId: 'user-1', scores: [] }])
  })

  it("keeps a lone dish's score when a second version is added", async () => {
    const { store, saved } = fakeStore({
      load: async () => ({
        variationIds: ['v1', 'v2'],
        comparisons: [],
        manualScores: new Map(),
        currentScores: new Map([['v1', 5]]),
        dishes: new Map([
          ['v1', { dishId: 'dish', version: 1 }],
          ['v2', { dishId: 'dish', version: 2 }],
        ]),
      }),
    })
    const res = await handleRank(request({ category: 'mains' }), store)
    expect(((await res.json()) as { scores: unknown }).scores).toEqual([
      { variationId: 'v1', rankedScore: 5 },
      { variationId: 'v2', rankedScore: null },
    ])
    // Version 1's 5.0 is unchanged, and version 2 never had a row: nothing to write.
    expect(saved).toEqual([{ userId: 'user-1', scores: [] }])
  })

  it('moves a lone dish from its 5.0 to the answers once two versions are compared', async () => {
    const { store, saved } = fakeStore({
      load: async () => ({
        variationIds: ['v1', 'v2'],
        comparisons: [{ a: 'v1', b: 'v2', better: 'v2' }],
        manualScores: new Map(),
        currentScores: new Map([['v1', 5]]),
        dishes: new Map([
          ['v1', { dishId: 'dish', version: 1 }],
          ['v2', { dishId: 'dish', version: 2 }],
        ]),
      }),
    })
    await handleRank(request({ category: 'mains' }), store)
    // Version 2 is the dish's best now, so the dish scores 6.7.
    expect(saved).toEqual([
      {
        userId: 'user-1',
        scores: [
          { variationId: 'v1', rankedScore: 3.3 },
          { variationId: 'v2', rankedScore: 6.7 },
        ],
      },
    ])
  })

  it('turns away requests without a valid sign-in', async () => {
    for (const token of [null, 'bad-token']) {
      const { store, saved } = fakeStore()
      const res = await handleRank(request({ category: 'mains' }, token), store)
      expect(res.status).toBe(401)
      expect(saved).toEqual([])
    }
  })

  it('turns away a missing or unknown category, and bad JSON', async () => {
    for (const body of [{}, { category: 'snacks' }, { category: 3 }, 'not json', 'null']) {
      const { store, saved } = fakeStore()
      const res = await handleRank(request(body), store)
      expect(res.status).toBe(400)
      expect(saved).toEqual([])
    }
  })
})
