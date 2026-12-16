import { describe, expect, it } from 'vitest'
import { fakeDish } from '../test/fake-data'
import { dishMeta, rankDishes, toRankedDish, type DishRow } from './rankings'

const variation = (
  id: string,
  created_at: string,
  score: number | string | null,
  manual: number | null = null,
  posts: NonNullable<DishRow['variations']>[number]['posts'] = [],
) => ({
  id,
  created_at,
  variation_scores: score === null ? null : { score, manual_score: manual },
  posts,
})

describe('toRankedDish', () => {
  it('uses the best version’s score, and shows that version’s newest post and first photo', () => {
    const dish = toRankedDish({
      id: 'd1',
      name: 'Ragù',
      category: 'mains',
      variations: [
        variation('v1', '2026-11-01', 7.2, null, [
          { id: 'p-old', created_at: '2026-11-02', post_photos: [] },
        ]),
        variation('v2', '2026-11-10', '9.1', null, [
          { id: 'p1', created_at: '2026-11-11', post_photos: [{ thumb_path: 'b', position: 1 }] },
          {
            id: 'p2',
            created_at: '2026-11-12',
            post_photos: [
              { thumb_path: 'second', position: 1 },
              { thumb_path: 'first', position: 0 },
            ],
          },
        ]),
        variation('v3', '2026-11-20', null),
      ],
    })
    expect(dish).toEqual({
      id: 'd1',
      name: 'Ragù',
      category: 'mains',
      score: 9.1,
      manual: false,
      variationId: 'v2',
      versions: 3,
      lastCookedAt: '2026-11-12',
      postId: 'p2',
      thumbPath: 'first',
    })
  })

  it('marks a score set by hand, and reads a score embed given as an array', () => {
    const dish = toRankedDish({
      id: 'd1',
      name: 'Lemon bars',
      category: 'desserts',
      variations: [
        {
          id: 'v1',
          created_at: '2026-10-01',
          variation_scores: [{ score: 7.2, manual_score: 7.2 }],
        },
      ],
    })
    expect(dish.score).toBe(7.2)
    expect(dish.manual).toBe(true)
  })

  it('leaves a dish with no scores unranked, showing its newest post', () => {
    const dish = toRankedDish({
      id: 'd1',
      name: 'Toast',
      category: 'mains',
      variations: [
        variation('v1', '2026-10-01', null, null, [
          { id: 'p1', created_at: '2026-10-02', post_photos: null },
        ]),
      ],
    })
    expect(dish).toMatchObject({
      score: null,
      manual: false,
      variationId: 'v1',
      postId: 'p1',
      thumbPath: null,
    })
  })

  it('copes with a dish that has no versions', () => {
    expect(toRankedDish({ id: 'd1', name: 'Toast', category: 'mains' })).toMatchObject({
      versions: 0,
      score: null,
      lastCookedAt: null,
      postId: null,
    })
  })
})

describe('rankDishes', () => {
  it('ranks one category from highest score down, ties by name, unscored after', () => {
    const dishes = [
      fakeDish({ id: 'a', name: 'Bao', score: 8 }),
      fakeDish({ id: 'b', name: 'Arancini', score: 8 }),
      fakeDish({ id: 'c', name: 'Curry', score: 9.5 }),
      fakeDish({ id: 'd', name: 'Zucchini fritters', score: null }),
      fakeDish({ id: 'e', name: 'Anchovy toast', score: null }),
      fakeDish({ id: 'f', name: 'Cake', category: 'desserts', score: 10 }),
    ]
    const { ranked, unranked } = rankDishes(dishes, 'mains')
    expect(ranked.map((d) => d.id)).toEqual(['c', 'b', 'a'])
    expect(unranked.map((d) => d.id)).toEqual(['e', 'd'])
  })
})

describe('dishMeta', () => {
  const now = new Date('2026-12-15T12:00:00Z')
  it.each([
    [{ manual: true, versions: 3 }, 'Score set by hand'],
    [{ versions: 3 }, '3 versions'],
    [{ lastCookedAt: '2026-11-18T12:00:00Z' }, 'Cooked Nov 18'],
    [{ lastCookedAt: '2025-11-18T12:00:00Z' }, 'Cooked Nov 18, 2025'],
    [{}, ''],
  ])('describes %j as %j', (overrides, expected) => {
    expect(dishMeta(fakeDish(overrides), { now })).toBe(expected)
  })

  it('says a score you set is yours on your own profile', () => {
    expect(dishMeta(fakeDish({ manual: true }), { now, isMine: true })).toBe('Score set by you')
  })
})
