/**
 * Builds one person's ranking within one category from their "which was
 * better?" answers, and turns it into ranked scores from 0 to 10.
 *
 * 1. Order: every answer is respected (a topological order of winner -> loser)
 *    except inside a group of answers that go round in a circle (A beat B, B
 *    beat C, C beat A). Such a group stays together, and overall strength
 *    orders it inside, from a Bradley-Terry fit with a light prior so a single
 *    answer doesn't count for too much. Strength also decides between
 *    variations that nothing else orders.
 * 2. Scores: variations the cook scored by hand keep that score and act as
 *    anchors. The rest are spread evenly between their neighbours in the order:
 *    between two anchors, between the top anchor and 10, or between the bottom
 *    anchor and 0. With no anchors, n variations get 10 * k / (n + 1), so one
 *    variation gets 5.0, two get 6.7 and 3.3, nine get 9.0 down to 1.0.
 *
 * Manual scores that disagree with the answers (a beat b, but a is scored
 * lower) are kept as set; variations between them are spread from one to the
 * other, so they can score above a variation that beat them.
 *
 * A variation with no answers yet isn't placed (its ranked score is null),
 * with one exception: when the category holds a single dish and none of its
 * versions has been compared yet, exactly one version is placed, at 5.0. That
 * is the version that already holds the best ranked score, if any (so adding
 * a second version doesn't take the dish's score away), or else the lowest version
 * number. Its other versions stay unplaced until there are answers, and then
 * the usual rule applies: the 5.0 was only a stand-in, so the version that
 * held it keeps a place only if it has answers too. The app makes sure it
 * does: ranking a new version always asks about the dish's placed versions
 * first, and comparing two versions on the versions page needs one of them to
 * have a score when any does.
 *
 * Versions of one dish are ranked like any other variations, in the same
 * order as the cook's other dishes, so a dish's score (its best version's)
 * and the order of its versions come from one ranking.
 */

export interface Comparison {
  a: string
  b: string
  better: string
}

/** Which dish a variation belongs to, and its version number in that dish. */
export interface VariationDish {
  dishId: string
  version: number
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

/**
 * Best first. Every answer is respected except inside a group of answers that
 * go round in a circle (A beat B, B beat C, C beat A); such a group stays
 * together, placed by the answers between it and the rest, and is ordered
 * inside by strength. Where nothing decides, the stronger variation goes first.
 */
export function order(ids: string[], comparisons: Comparison[]): string[] {
  const unique = [...new Set(ids)]
  const strength = strengths(unique, comparisons)
  const byStrength = (x: string, y: string) =>
    strength.get(y)! - strength.get(x)! || (x < y ? -1 : x > y ? 1 : 0)

  // Edges from winner to loser.
  const known = new Set(unique)
  const beat = new Map(unique.map((id) => [id, new Set<string>()]))
  for (const { a, b, better } of comparisons) {
    if (!known.has(a) || !known.has(b) || a === b) continue
    beat.get(better)!.add(better === a ? b : a)
  }

  // Groups of variations whose answers form circles (Tarjan's strongly
  // connected components, iterative so long chains can't overflow the stack).
  const group = new Map<string, number>()
  const groups: string[][] = []
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  let counter = 0
  for (const root of unique) {
    if (index.has(root)) continue
    const work: { id: string; next: Iterator<string> }[] = []
    const visit = (id: string) => {
      index.set(id, counter)
      low.set(id, counter)
      counter++
      stack.push(id)
      onStack.add(id)
      work.push({ id, next: beat.get(id)!.values() })
    }
    visit(root)
    while (work.length > 0) {
      const frame = work[work.length - 1]
      const step = frame.next.next()
      if (!step.done) {
        const child = step.value
        if (!index.has(child)) visit(child)
        else if (onStack.has(child))
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(child)!))
        continue
      }
      work.pop()
      if (work.length > 0) {
        const parent = work[work.length - 1].id
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.id)!))
      }
      if (low.get(frame.id) === index.get(frame.id)) {
        const members: string[] = []
        let member: string
        do {
          member = stack.pop()!
          onStack.delete(member)
          group.set(member, groups.length)
          members.push(member)
        } while (member !== frame.id)
        groups.push(members.sort(byStrength))
      }
    }
  }

  // Order the groups: a group goes once every group that beat it is placed;
  // among the groups that can go, the one with the strongest member first.
  const beatenBy = groups.map(() => new Set<number>())
  for (const [winner, losers] of beat) {
    for (const loser of losers) {
      const from = group.get(winner)!
      const to = group.get(loser)!
      if (from !== to) beatenBy[to].add(from)
    }
  }
  const groupOrder = groups.map((_, i) => i).sort((x, y) => byStrength(groups[x][0], groups[y][0]))
  const placed = new Set<number>()
  const result: string[] = []
  while (placed.size < groups.length) {
    const next = groupOrder.find(
      (g) => !placed.has(g) && [...beatenBy[g]].every((winner) => placed.has(winner)),
    )!
    placed.add(next)
    result.push(...groups[next])
  }
  return result
}

function roundScore(value: number): number {
  return Math.min(10, Math.max(0, Math.round(value * 10) / 10))
}

/**
 * The one version to place when the category holds a single dish and nothing
 * in it has been compared: the version that already holds a ranked score (the
 * one with the highest score, the newer winning a tie, if more than one does),
 * else the lowest version.
 * Null when that rule doesn't apply.
 */
function loneDishVersion(
  ids: string[],
  compared: Set<string>,
  dishes: Map<string, VariationDish> | undefined,
  currentScores: Map<string, number | null> | undefined,
): string | null {
  if (ids.length === 0 || compared.size > 0) return null
  if (ids.length === 1) return ids[0]
  if (!dishes) return null
  const versions = ids.map((id) => ({ id, dish: dishes.get(id) }))
  const dishId = versions[0].dish?.dishId
  if (dishId === undefined || versions.some((v) => v.dish?.dishId !== dishId)) return null
  const byVersion = (x: (typeof versions)[number], y: (typeof versions)[number]) =>
    x.dish!.version - y.dish!.version || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)
  const scoreOf = (v: (typeof versions)[number]) => currentScores?.get(v.id) ?? null
  const scored = versions.filter((v) => scoreOf(v) !== null)
  if (scored.length === 0) return versions.sort(byVersion)[0].id
  // The dish keeps its best score: highest first, the newer version on a tie.
  return scored.sort((x, y) => scoreOf(y)! - scoreOf(x)! || byVersion(y, x))[0].id
}

/**
 * Ranked scores for every variation in the category.
 *
 * @param ids all of the cook's variations in the category
 * @param comparisons the cook's answers in the category
 * @param manualScores the cook's own scores, which anchor the rest
 * @param dishes which dish each variation belongs to, and its version number;
 *   without it, only a category with a single variation counts as a lone dish
 * @param currentScores the ranked scores saved now, so a lone dish keeps the
 *   version that already has one
 */
export function rankCategory(
  ids: string[],
  comparisons: Comparison[],
  manualScores: Map<string, number> = new Map(),
  dishes?: Map<string, VariationDish>,
  currentScores?: Map<string, number | null>,
): RankedScore[] {
  ids = [...new Set(ids)]
  const known = new Set(ids)
  const compared = new Set<string>()
  for (const { a, b } of comparisons) {
    if (a !== b && known.has(a) && known.has(b)) {
      compared.add(a)
      compared.add(b)
    }
  }
  const lone = loneDishVersion(ids, compared, dishes, currentScores)
  const placedIds = lone !== null ? [lone] : ids.filter((id) => compared.has(id))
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
