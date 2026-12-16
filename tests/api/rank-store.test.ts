// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { PAGE_SIZE, readAll, supabaseRankingStore } from '../../server/rank-store.js'

interface Call {
  method: string
  url: URL
  headers: Headers
  body: unknown
}

/** A Supabase client whose requests go to `respond` instead of the network. */
function stubClient(respond: (call: Call) => unknown) {
  const calls: Call[] = []
  const fetchStub = async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }
    calls.push(call)
    return Response.json(respond(call) ?? [])
  }
  const client = createClient('https://project.example', 'sb_secret_test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchStub },
  })
  return { client, calls }
}

describe('readAll', () => {
  it('reads pages until one comes back empty, even if pages are capped lower', async () => {
    const total = 2500
    const cap = 600 // a server max_rows below the page size
    const ranges: [number, number][] = []
    const rows = await readAll(async (from, to) => {
      ranges.push([from, to])
      const end = Math.min(to + 1, from + cap, total)
      return {
        data: Array.from({ length: Math.max(0, end - from) }, (_, i) => from + i),
        error: null,
      }
    })
    expect(rows).toEqual(Array.from({ length: total }, (_, i) => i))
    expect(ranges[0]).toEqual([0, PAGE_SIZE - 1])
    expect(ranges[1]).toEqual([cap, cap + PAGE_SIZE - 1])
  })

  it('throws on an error instead of ranking partial data', async () => {
    await expect(readAll(async () => ({ data: null, error: new Error('boom') }))).rejects.toThrow(
      'boom',
    )
  })
})

describe('supabaseRankingStore', () => {
  it("reads only the user's variations, scores and answers in the category", async () => {
    const { client, calls } = stubClient((call) => {
      if (call.url.searchParams.get('offset') !== '0') return []
      if (call.url.pathname.endsWith('/variations')) {
        return [
          {
            id: 'a',
            dish_id: 'dish-1',
            version: 1,
            variation_scores: { manual_score: 8, ranked_score: 6.7 },
          },
          {
            id: 'b',
            dish_id: 'dish-1',
            version: 2,
            variation_scores: [{ manual_score: null, ranked_score: '3.3' }],
          },
          { id: 'c', dish_id: 'dish-2', version: 1, variation_scores: null },
        ]
      }
      if (call.url.pathname.endsWith('/comparisons')) {
        return [{ variation_a_id: 'a', variation_b_id: 'b', better_variation_id: 'a' }]
      }
    })
    const store = supabaseRankingStore({}, client)
    const loaded = await store.load('user-1', 'mains')

    expect(loaded).toEqual({
      variationIds: ['a', 'b', 'c'],
      comparisons: [{ a: 'a', b: 'b', better: 'a' }],
      manualScores: new Map([['a', 8]]),
      currentScores: new Map([
        ['a', 6.7],
        ['b', 3.3],
      ]),
      dishes: new Map([
        ['a', { dishId: 'dish-1', version: 1 }],
        ['b', { dishId: 'dish-1', version: 2 }],
        ['c', { dishId: 'dish-2', version: 1 }],
      ]),
    })
    // One page with rows, then an empty page that ends each read.
    expect(calls).toHaveLength(4)
    const variations = calls.find((c) => c.url.pathname.endsWith('/variations'))!
    expect(variations.url.searchParams.get('owner_id')).toBe('eq.user-1')
    expect(variations.url.searchParams.get('dishes.category')).toBe('eq.mains')
    expect(variations.url.searchParams.get('select')).toContain('dishes!inner(category)')
    expect(variations.url.searchParams.get('select')).toContain('dish_id,version')
    expect(variations.url.searchParams.get('order')).toBe('id.asc')
    const comparisons = calls.find((c) => c.url.pathname.endsWith('/comparisons'))!
    expect(comparisons.url.searchParams.get('owner_id')).toBe('eq.user-1')
    expect(comparisons.url.searchParams.get('category')).toBe('eq.mains')
    for (const call of [variations, comparisons]) {
      expect(call.url.searchParams.get('offset')).toBe('0')
      expect(call.url.searchParams.get('limit')).toBe(String(PAGE_SIZE))
    }
  })

  it('writes ranked scores without touching manual scores', async () => {
    const { client, calls } = stubClient(() => null)
    const store = supabaseRankingStore({}, client)
    await store.save(
      'user-1',
      [
        { variationId: 'a', rankedScore: 6.7 },
        { variationId: 'c', rankedScore: null },
      ],
      new Date('2026-12-15T12:00:00Z'),
    )
    const [upsert] = calls
    expect(upsert.method).toBe('POST')
    expect(upsert.url.pathname).toMatch(/\/variation_scores$/)
    expect(upsert.url.searchParams.get('on_conflict')).toBe('variation_id')
    expect(upsert.url.searchParams.get('columns')).not.toContain('manual_score')
    expect(upsert.headers.get('prefer')).toContain('resolution=merge-duplicates')
    expect(upsert.body).toEqual([
      {
        variation_id: 'a',
        owner_id: 'user-1',
        ranked_score: 6.7,
        ranked_at: '2026-12-15T12:00:00.000Z',
      },
      { variation_id: 'c', owner_id: 'user-1', ranked_score: null, ranked_at: null },
    ])
  })

  it('sends nothing when nothing changed', async () => {
    const { client, calls } = stubClient(() => null)
    await supabaseRankingStore({}, client).save('user-1', [], new Date())
    expect(calls).toEqual([])
  })

  it('needs the URL and secret key', () => {
    expect(() => supabaseRankingStore({})).toThrow(/SUPABASE_SECRET_KEY/)
    expect(() =>
      supabaseRankingStore({
        SUPABASE_URL: '',
        VITE_SUPABASE_URL: 'https://project.example',
        SUPABASE_SECRET_KEY: 'sb_secret_test',
      }),
    ).not.toThrow()
  })
})
