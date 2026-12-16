// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { order, rankCategory, type Comparison, type VariationDish } from '../../server/ranking.js'

/** "x beat y" answers, stored the way the table stores them. */
function beats(...pairs: [string, string][]): Comparison[] {
  return pairs.map(([winner, loser]) => {
    const [a, b] = winner < loser ? [winner, loser] : [loser, winner]
    return { a, b, better: winner }
  })
}

function scoresOf(ids: string[], comparisons: Comparison[], manual?: Map<string, number>) {
  return Object.fromEntries(
    rankCategory(ids, comparisons, manual).map((s) => [s.variationId, s.rankedScore]),
  )
}

describe('order', () => {
  it('follows a chain of answers', () => {
    expect(order(['c', 'a', 'b'], beats(['a', 'b'], ['b', 'c']))).toEqual(['a', 'b', 'c'])
  })

  it('respects a direct answer even when the loser looks stronger overall', () => {
    const comparisons = beats(['a', 'b'], ['b', 'c'], ['b', 'd'], ['b', 'e'], ['b', 'f'])
    expect(order(['a', 'b', 'c', 'd', 'e', 'f'], comparisons).slice(0, 2)).toEqual(['a', 'b'])
  })

  it('places a new dish where the binary search put it', () => {
    // Existing order a > b > c > d; e is better than c but worse than b.
    const comparisons = beats(['a', 'b'], ['b', 'c'], ['c', 'd'], ['e', 'c'], ['b', 'e'])
    expect(order(['a', 'b', 'c', 'd', 'e'], comparisons)).toEqual(['a', 'b', 'e', 'c', 'd'])
  })

  it('still gives an order when answers go round in a circle', () => {
    const result = order(['a', 'b', 'c'], beats(['a', 'b'], ['b', 'c'], ['c', 'a']))
    expect([...result].sort()).toEqual(['a', 'b', 'c'])
  })

  it('breaks a circle in favour of the variation with more wins', () => {
    const comparisons = beats(['a', 'b'], ['b', 'c'], ['c', 'a'], ['a', 'd'], ['a', 'e'])
    expect(order(['a', 'b', 'c', 'd', 'e'], comparisons)[0]).toBe('a')
  })

  it('keeps a circle together and every answer outside it', () => {
    const comparisons = beats(
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'a'],
      ['c', 'x'],
      ...'defghijk'.split('').map((id): [string, string] => ['x', id]),
    )
    const result = order('abcxdefghijk'.split(''), comparisons)
    expect(new Set(result.slice(0, 3))).toEqual(new Set(['a', 'b', 'c']))
    expect(result[3]).toBe('x')
  })

  it('ignores repeated ids', () => {
    expect(order(['a', 'a', 'b'], beats(['b', 'a']))).toEqual(['b', 'a'])
    expect(scoresOf(['a', 'a', 'b'], beats(['b', 'a']))).toEqual({ a: 3.3, b: 6.7 })
  })

  it('keeps every answer in a long insertion-sorted list', () => {
    // Insert 300 dishes one by one with binary search, like the app does.
    const truth = Array.from({ length: 300 }, (_, i) => `d${String(i).padStart(3, '0')}`)
    const shuffled = [...truth].sort(
      (x, y) =>
        ((x.charCodeAt(3) * 7 + x.charCodeAt(2) * 13) % 17) -
          ((y.charCodeAt(3) * 7 + y.charCodeAt(2) * 13) % 17) || (x < y ? -1 : 1),
    )
    const sorted: string[] = []
    const comparisons: Comparison[] = []
    for (const dish of shuffled) {
      let lo = 0
      let hi = sorted.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        const better = dish < sorted[mid] ? dish : sorted[mid]
        comparisons.push(...beats([better, better === dish ? sorted[mid] : dish]))
        if (better === dish) hi = mid
        else lo = mid + 1
      }
      sorted.splice(lo, 0, dish)
    }
    const started = performance.now()
    expect(order(truth, comparisons)).toEqual(truth)
    expect(performance.now() - started).toBeLessThan(10000)
  })

  it('is the same whatever order the variations come in', () => {
    const comparisons = beats(['a', 'b'], ['c', 'd'])
    expect(order(['d', 'c', 'b', 'a'], comparisons)).toEqual(
      order(['a', 'b', 'c', 'd'], comparisons),
    )
  })
})

describe('rankCategory', () => {
  it('gives a lone variation 5.0', () => {
    expect(scoresOf(['a'], [])).toEqual({ a: 5 })
  })

  it('spreads scores evenly between 10 and 0', () => {
    expect(scoresOf(['a', 'b'], beats(['a', 'b']))).toEqual({ a: 6.7, b: 3.3 })
    const nine = 'abcdefghi'.split('')
    const chain = beats(...nine.slice(1).map((id, i): [string, string] => [nine[i], id]))
    expect(Object.values(scoresOf(nine, chain))).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1])
  })

  it("doesn't place variations with no answers yet", () => {
    expect(scoresOf(['a', 'b', 'c'], beats(['a', 'b']))).toEqual({ a: 6.7, b: 3.3, c: null })
    expect(scoresOf(['a', 'b'], [])).toEqual({ a: null, b: null })
  })

  describe('a lone dish with more than one version and no answers', () => {
    /** Versions 1, 2, 3... of one dish, or of the dish named in each id ("x2"). */
    function dishesOf(ids: string[]): Map<string, VariationDish> {
      return new Map(ids.map((id) => [id, { dishId: id[0], version: Number(id.slice(1)) }]))
    }
    function rank(
      ids: string[],
      current: [string, number | null][] = [],
      comparisons: Comparison[] = [],
    ) {
      return Object.fromEntries(
        rankCategory(ids, comparisons, new Map(), dishesOf(ids), new Map(current)).map((s) => [
          s.variationId,
          s.rankedScore,
        ]),
      )
    }

    it('keeps the version that already has a score at 5.0', () => {
      expect(rank(['d1', 'd2'], [['d1', 5]])).toEqual({ d1: 5, d2: null })
      expect(rank(['d1', 'd2', 'd3'], [['d1', 5]])).toEqual({ d1: 5, d2: null, d3: null })
      expect(rank(['d3', 'd1', 'd2'], [['d2', 5]])).toEqual({ d1: null, d2: 5, d3: null })
    })

    it('keeps the best-scored version when more than one has a score', () => {
      expect(
        rank(
          ['d1', 'd2'],
          [
            ['d1', 5],
            ['d2', 6.7],
          ],
        ),
      ).toEqual({ d1: null, d2: 5 })
      expect(
        rank(
          ['d1', 'd2', 'd3'],
          [
            ['d1', 6.7],
            ['d2', 3.3],
          ],
        ),
      ).toEqual({ d1: 5, d2: null, d3: null })
      // A tie goes to the newer version, as the dish's best version does.
      expect(
        rank(
          ['d1', 'd2'],
          [
            ['d1', 5],
            ['d2', 5],
          ],
        ),
      ).toEqual({ d1: null, d2: 5 })
    })

    it('places the lowest version when none has a score', () => {
      expect(rank(['d2', 'd3'])).toEqual({ d2: 5, d3: null })
      expect(rank(['d1', 'd2'], [['d1', null]])).toEqual({ d1: 5, d2: null })
    })

    it('places nothing new for two dishes with no answers', () => {
      // a1's stand-in stays until answers place something.
      expect(rank(['a1', 'b1'], [['a1', 5]])).toEqual({ a1: 5, b1: null })
      expect(rank(['a1', 'a2', 'b1'])).toEqual({ a1: null, a2: null, b1: null })
    })

    it('goes by the answers once versions have been compared', () => {
      const ids = ['d1', 'd2', 'd3']
      const result = rankCategory(ids, beats(['d2', 'd1']), new Map(), dishesOf(ids))
      expect(Object.fromEntries(result.map((s) => [s.variationId, s.rankedScore]))).toEqual({
        d1: 3.3,
        d2: 6.7,
        d3: null,
      })
    })

    it('hands over to the answers once the placed version is compared with a new one', () => {
      // Version 1 held the lone dish's 5.0; version 2 was compared with it.
      expect(rank(['d1', 'd2'], [['d1', 5]], beats(['d2', 'd1']))).toEqual({ d1: 3.3, d2: 6.7 })
      expect(rank(['d1', 'd2'], [['d1', 5]], beats(['d1', 'd2']))).toEqual({ d1: 6.7, d2: 3.3 })
      // A third version not compared yet waits for its own answers.
      expect(rank(['d1', 'd2', 'd3'], [['d1', 5]], beats(['d3', 'd1']))).toEqual({
        d1: 3.3,
        d2: null,
        d3: 6.7,
      })
    })

    it('keeps the versions in one order with the dishes they were compared with', () => {
      // Version 2 placed between two dishes, and against version 1.
      const comparisons = beats(['a1', 'd2'], ['d2', 'b1'], ['d2', 'd1'], ['b1', 'd1'])
      expect(rank(['a1', 'b1', 'd1', 'd2'], [], comparisons)).toEqual({
        a1: 8,
        d2: 6,
        b1: 4,
        d1: 2,
      })
    })

    it('keeps the stand-in 5.0 when two other versions are compared only with each other', () => {
      // Once a version holds a score, answers that never touch a scored
      // version have nothing to measure against, so they wait.
      expect(rank(['d1', 'd2', 'd3'], [['d1', 5]], beats(['d3', 'd2']))).toEqual({
        d1: 5,
        d2: null,
        d3: null,
      })
    })

    it('keeps the stand-in 5.0 when every answer was too close to call', () => {
      // "Too close to call" saves no answer, so nothing replaces the stand-in.
      expect(rank(['d1', 'd2'], [['d1', 5]], [])).toEqual({ d1: 5, d2: null })
    })

    it('needs to know the dishes to tell versions from dishes', () => {
      expect(scoresOf(['d1', 'd2'], [])).toEqual({ d1: null, d2: null })
    })
  })

  it('uses manual scores as anchors for the rest', () => {
    const comparisons = beats(['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e'])
    const manual = new Map([['c', 6]])
    expect(scoresOf(['a', 'b', 'c', 'd', 'e'], comparisons, manual)).toEqual({
      a: 8.7,
      b: 7.3,
      c: 6,
      d: 4,
      e: 2,
    })
  })

  it('puts a new dish between its two neighbours', () => {
    const comparisons = beats(['a', 'b'], ['b', 'c'], ['b', 'x'], ['x', 'c'])
    const manual = new Map([
      ['b', 8],
      ['c', 7],
    ])
    expect(scoresOf(['a', 'b', 'c', 'x'], comparisons, manual).x).toBe(7.5)
  })

  it('ignores answers about variations outside the list', () => {
    const comparisons = [...beats(['a', 'b']), ...beats(['z', 'a'])]
    expect(scoresOf(['a', 'b'], comparisons)).toEqual({ a: 6.7, b: 3.3 })
  })

  describe('answers that never reach a scored variation', () => {
    function rankWith(
      ids: string[],
      comparisons: Comparison[],
      current: [string, number | null][],
      manual: [string, number][] = [],
    ) {
      return Object.fromEntries(
        rankCategory(ids, comparisons, new Map(manual), undefined, new Map(current)).map((s) => [
          s.variationId,
          s.rankedScore,
        ]),
      )
    }

    it('wait while the list already has scores', () => {
      // a and b are ranked; x and y were only compared with each other.
      expect(
        rankWith(['a', 'b', 'x', 'y'], beats(['a', 'b'], ['x', 'y']), [
          ['a', 6.7],
          ['b', 3.3],
        ]),
      ).toEqual({ a: 6.7, b: 3.3, x: null, y: null })
    })

    it('are placed with the rest once one of them meets a scored variation', () => {
      expect(
        rankWith(['a', 'b', 'x', 'y'], beats(['a', 'b'], ['x', 'y'], ['y', 'a']), [
          ['a', 6.7],
          ['b', 3.3],
        ]),
      ).toEqual({ x: 8, y: 6, a: 4, b: 2 })
    })

    it('wait while a hand-set score is the only score', () => {
      // A hand-set score shows as set; it has no ranked score until placed.
      expect(rankWith(['m', 'x', 'y'], beats(['x', 'y']), [], [['m', 7]])).toEqual({
        m: null,
        x: null,
        y: null,
      })
    })
  })

  describe('a ranked score with no answers behind it', () => {
    function rankWith(ids: string[], comparisons: Comparison[], current: [string, number][]) {
      return Object.fromEntries(
        rankCategory(ids, comparisons, new Map(), undefined, new Map(current)).map((s) => [
          s.variationId,
          s.rankedScore,
        ]),
      )
    }

    it('keeps its place while another dish’s two versions were compared only with each other', () => {
      // x1 held the lone dish's 5.0; dish y joined, and y2 beat y1.
      expect(rankWith(['x1', 'y1', 'y2'], beats(['y2', 'y1']), [['x1', 5]])).toEqual({
        x1: 5,
        y1: null,
        y2: null,
      })
    })

    it('keeps its place when a new dish’s only answer was too close to call', () => {
      expect(rankWith(['x1', 'y1'], [], [['x1', 5]])).toEqual({ x1: 5, y1: null })
    })

    it('keeps its score beside a group anchored by a hand-set score', () => {
      // X held the lone dish's 5.0; Y was too close to call and then set to 8
      // by hand; Z lost to Y.
      expect(
        Object.fromEntries(
          rankCategory(
            ['X', 'Y', 'Z'],
            beats(['Y', 'Z']),
            new Map([['Y', 8]]),
            undefined,
            new Map([
              ['X', 5],
              ['Y', null],
              ['Z', null],
            ]),
          ).map((s) => [s.variationId, s.rankedScore]),
        ),
      ).toEqual({ X: 5, Y: 8, Z: 4 })
    })

    it('keeps its own score while the answers place the rest', () => {
      expect(
        rankWith(['x1', 'a', 'b'], beats(['a', 'b']), [
          ['x1', 3],
          ['a', 9],
          ['b', 7],
        ]),
      ).toEqual({ x1: 3, a: 6.7, b: 3.3 })
    })

    it('never moves the rest of the list, as after a redo with only too close to call', () => {
      // n was ranked at the top of a chain, then its redo was all "too close",
      // which took its answers away and left its score.
      const chain = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
      const answers = beats(
        ...chain.slice(1).map((loser, i): [string, string] => [chain[i], loser]),
      )
      const before = Object.fromEntries(
        rankCategory(chain, answers).map((s) => [s.variationId, s.rankedScore]),
      )
      const current = Object.entries(before) as [string, number][]
      expect(rankWith([...chain, 'n'], answers, [...current, ['n', 9]])).toEqual({
        ...before,
        n: 9,
      })
    })

    it('keeps its ranked score when it is also scored by hand', () => {
      expect(
        Object.fromEntries(
          rankCategory(
            ['x', 'a', 'b'],
            beats(['a', 'b']),
            new Map([['x', 6]]),
            undefined,
            new Map([
              ['x', 4],
              ['a', 9],
              ['b', 7],
            ]),
          ).map((s) => [s.variationId, s.rankedScore]),
        ),
      ).toEqual({ x: 4, a: 6.7, b: 3.3 })
    })

    it('hands over to the answers once a group reaches it', () => {
      expect(rankWith(['x1', 'y1', 'y2'], beats(['y2', 'y1'], ['y1', 'x1']), [['x1', 5]])).toEqual({
        y2: 7.5,
        y1: 5,
        x1: 2.5,
      })
    })
  })

  describe('scores where no answer decides', () => {
    function rankWith(
      ids: string[],
      comparisons: Comparison[],
      manual: [string, number][],
      current: [string, number][],
    ) {
      return Object.fromEntries(
        rankCategory(ids, comparisons, new Map(manual), undefined, new Map(current)).map((s) => [
          s.variationId,
          s.rankedScore,
        ]),
      )
    }

    it('goes by strength, not saved ranked scores, between a ranked and a hand-set score', () => {
      // x beat both; r's saved 7 doesn't keep it above m (set to 4).
      const ids = ['x', 'r', 'm']
      const comparisons = beats(['x', 'r'], ['x', 'm'])
      const low = rankWith(ids, comparisons, [['m', 4]], [['r', 1]])
      expect(rankWith(ids, comparisons, [['m', 4]], [['r', 7]])).toEqual(low)
    })

    it('lets an answer overrule a stale ranked score', () => {
      // r was ranked 9, but m beat c and c beat r since.
      expect(
        rankWith(['m', 'c', 'r'], beats(['m', 'c'], ['c', 'r']), [['m', 6]], [['r', 9]]),
      ).toEqual({ m: 6, c: 4, r: 2 })
    })

    it('orders hand-set scores in two groups with no answers between them', () => {
      // m (set to 5) beat c; n (set to 8) beat d.
      expect(
        rankWith(
          ['m', 'c', 'n', 'd'],
          beats(['m', 'c'], ['n', 'd']),
          [
            ['m', 5],
            ['n', 8],
          ],
          [],
        ),
      ).toEqual({ n: 8, m: 5, c: 3.3, d: 1.7 })
    })

    it('stays quick with a thousand hand-set scores', () => {
      // 1,000 variations, all set by hand, in pairs that each answered once, so
      // hardly any answer orders one hand-set score against another.
      const ids = Array.from({ length: 1000 }, (_, i) => `v${i}`)
      const comparisons = beats(
        ...ids.filter((_, i) => i % 2 === 0).map((id, i): [string, string] => [id, ids[2 * i + 1]]),
      )
      const manual = ids.map((id, i): [string, number] => [id, ((i * 37) % 1000) / 100])
      const started = performance.now()
      const scores = rankWith(ids, comparisons, manual, manual)
      expect(performance.now() - started).toBeLessThan(1000)
      expect(scores.v0).toBe(0)
      expect(scores.v1).toBe(0.4)
    })
  })

  it('orders hand-set scores by value where no answer decides', () => {
    // m and n are only compared with c, not with each other. By value n goes
    // above m, so c sits between m (4) and 0.
    const comparisons = beats(['m', 'c'], ['n', 'c'])
    const manual = new Map([
      ['m', 4],
      ['n', 8],
    ])
    const ids = ['m', 'n', 'c']
    expect(scoresOf(ids, comparisons, manual)).toEqual({ m: 4, n: 8, c: 2 })
  })

  describe('ranking again with nothing new', () => {
    function rerank(
      ids: string[],
      comparisons: Comparison[],
      manual: Map<string, number>,
      current: Map<string, number | null>,
    ) {
      return new Map(
        rankCategory(ids, comparisons, manual, undefined, current).map((s) => [
          s.variationId,
          s.rankedScore,
        ]),
      )
    }

    it('keeps a variation saved at an anchor’s value beside it', () => {
      // K holds 5 with no answers; X was saved at 5.0 too, and X beat Y beat Z.
      const ids = ['K', 'X', 'Y', 'Z']
      const comparisons = beats(['X', 'Y'], ['Y', 'Z'])
      const first = rerank(
        ids,
        comparisons,
        new Map(),
        new Map([
          ['K', 5],
          ['X', 5],
        ]),
      )
      expect(first.get('K')).toBe(5)
      expect(rerank(ids, comparisons, new Map(), first)).toEqual(first)
    })

    it('keeps a variation saved at a hand-set score’s value beside it', () => {
      // m is set to 4; v tied with it after rounding, below a and above b.
      const ids = ['a', 'm', 'v', 'b']
      const comparisons = beats(['a', 'm'], ['a', 'v'], ['v', 'b'], ['m', 'b'])
      const manual = new Map([['m', 4]])
      const first = rerank(
        ids,
        comparisons,
        manual,
        new Map([
          ['a', 7],
          ['v', 4],
          ['b', 2],
        ]),
      )
      expect(rerank(ids, comparisons, manual, first)).toEqual(first)
    })

    it('repeats when hand-set scores go against the answers', () => {
      // Hand-set scores in the opposite order to the answers, packed close together.
      const ids = Array.from({ length: 12 }, (_, i) => `v${i}`)
      const chain = beats(...ids.slice(1).map((id, i): [string, string] => [ids[i], id]))
      const manual = new Map([
        ['v1', 7.7],
        ['v4', 7.8],
        ['v7', 7.9],
        ['v10', 8.2],
      ])
      const first = rerank(ids, chain, manual, new Map())
      expect(rerank(ids, chain, manual, first)).toEqual(first)
    })

    it('leaves a newly placed variation where it is', () => {
      // n is new: placed by its answers, with no saved score yet.
      const ids = ['a', 'b', 'c', 'n']
      const comparisons = beats(['a', 'b'], ['b', 'c'], ['a', 'n'], ['n', 'c'])
      const manual = new Map([['b', 6]])
      const first = rerank(
        ids,
        comparisons,
        manual,
        new Map([
          ['a', 8],
          ['c', 3],
        ]),
      )
      expect(rerank(ids, comparisons, manual, first)).toEqual(first)
    })
  })

  it('keeps every score between 0 and 10 with one decimal place', () => {
    const ids = Array.from({ length: 40 }, (_, i) => `v${String(i).padStart(2, '0')}`)
    const chain = beats(...ids.slice(1).map((id, i): [string, string] => [ids[i], id]))
    for (const score of Object.values(scoresOf(ids, chain))) {
      expect(score).not.toBeNull()
      expect(score!).toBeGreaterThanOrEqual(0)
      expect(score!).toBeLessThanOrEqual(10)
      expect(Math.round(score! * 10) / 10).toBe(score)
    }
  })
})
