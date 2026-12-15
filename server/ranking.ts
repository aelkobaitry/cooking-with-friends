/**
 * Builds one person's ranking within one category from their "which was
 * better?" answers, and turns it into ranked scores from 0 to 10.
 *
 * 1. Order: every answer is respected where the answers agree with each other
 *    (a topological order of winner -> loser). Where they don't (A beat B, B
 *    beat C, C beat A), or two variations were never compared, overall strength
 *    decides, from a Bradley-Terry fit with a light prior so a single answer
 *    doesn't count for too much.
 * 2. Scores: variations the cook scored by hand keep that score and act as
 *    anchors. The rest are spread evenly between their neighbours in the order:
 *    between two anchors, between the top anchor and 10, or between the bottom
 *    anchor and 0. With no anchors, n variations get 10 * k / (n + 1), so one
 *    variation gets 5.0, two get 6.7 and 3.3, nine get 9.0 down to 1.0.
 *
 * A variation with no answers yet isn't placed (its ranked score is null),
 * unless it is the only variation in the category.
 */

export interface Comparison {
  a: string
  b: string
  better: string
}

export interface RankedScore {
  variationId: string
  /** 0 to 10 in steps of 0.1, or null when not placed yet. */
  rankedScore: number | null
}

/** How strongly the fit pulls everyone toward average (virtual games each). */
const PRIOR_GAMES = 1
const ITERATIONS = 200

/** Relative strength of each variation (Bradley-Terry, MM updates). */
export function strengths(ids: string[], comparisons: Comparison[]): Map<string, number> {
  const wins = new Map<string, number>()
  const games = new Map<string, Map<string, number>>()
  for (const id of ids) {
    wins.set(id, 0)
    games.set(id, new Map())
  }
  for (const { a, b, better } of comparisons) {
    if (!games.has(a) || !games.has(b) || a === b) continue
    wins.set(better, (wins.get(better) ?? 0) + 1)
    const ga = games.get(a)!
    const gb = games.get(b)!
    ga.set(b, (ga.get(b) ?? 0) + 1)
    gb.set(a, (gb.get(a) ?? 0) + 1)
  }

  let p = new Map(ids.map((id) => [id, 1]))
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const next = new Map<string, number>()
    for (const id of ids) {
      const pi = p.get(id)!
      // Virtual games against an average opponent (strength 1): half won, half lost.
      let denominator = PRIOR_GAMES / (pi + 1)
      for (const [other, count] of games.get(id)!) {
        denominator += count / (pi + p.get(other)!)
      }
      next.set(id, (wins.get(id)! + PRIOR_GAMES / 2) / denominator)
    }
    p = next
  }
  return p
}

/** Best first. Respects every answer unless the answers contradict each other. */
export function order(ids: string[], comparisons: Comparison[]): string[] {
  const strength = strengths(ids, comparisons)
  const known = new Set(ids)
  const beatenBy = new Map(ids.map((id) => [id, new Set<string>()]))
  for (const { a, b, better } of comparisons) {
    if (!known.has(a) || !known.has(b) || a === b) continue
    const worse = better === a ? b : a
    beatenBy.get(worse)!.add(better)
  }

  const byStrength = [...ids].sort(
    (x, y) => strength.get(y)! - strength.get(x)! || (x < y ? -1 : x > y ? 1 : 0),
  )
  const result: string[] = []
  const placed = new Set<string>()
  while (result.length < ids.length) {
    const remaining = byStrength.filter((id) => !placed.has(id))
    // The strongest variation that nothing left beat; if every one was beaten
    // by something left (the answers go round in a circle), the strongest.
    const next =
      remaining.find((id) => [...beatenBy.get(id)!].every((winner) => placed.has(winner))) ??
      remaining[0]
    result.push(next)
    placed.add(next)
  }
  return result
}

function roundScore(value: number): number {
  return Math.min(10, Math.max(0, Math.round(value * 10) / 10))
}

/**
 * Ranked scores for every variation in the category.
 *
 * @param ids all of the cook's variations in the category
 * @param comparisons the cook's answers in the category
 * @param manualScores the cook's own scores, which anchor the rest
 */
export function rankCategory(
  ids: string[],
  comparisons: Comparison[],
  manualScores: Map<string, number> = new Map(),
): RankedScore[] {
  const compared = new Set<string>()
  for (const { a, b } of comparisons) {
    if (a !== b && ids.includes(a) && ids.includes(b)) {
      compared.add(a)
      compared.add(b)
    }
  }
  const placedIds = ids.length === 1 ? ids : ids.filter((id) => compared.has(id))
  const ranked = order(placedIds, comparisons)

  const scores = new Map<string, number>()
  // Walk the order in runs between anchors (the ends are 10 and 0).
  let upperValue = 10
  let run: string[] = []
  const flush = (lowerValue: number) => {
    run.forEach((id, index) => {
      const step = (index + 1) / (run.length + 1)
      scores.set(id, roundScore(upperValue + (lowerValue - upperValue) * step))
    })
    run = []
  }
  for (const id of ranked) {
    const manual = manualScores.get(id)
    if (manual === undefined) {
      run.push(id)
      continue
    }
    flush(manual)
    scores.set(id, roundScore(manual))
    upperValue = manual
  }
  flush(0)

  return ids.map((variationId) => ({ variationId, rankedScore: scores.get(variationId) ?? null }))
}
