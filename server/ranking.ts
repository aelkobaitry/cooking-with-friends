/**
 * Builds one person's ranking within one category from their "which was
 * better?" answers, and turns it into ranked scores from 0 to 10.
 *
 * 1. Order: every answer is respected (a topological order of winner -> loser)
 *    except inside a group of answers that go round in a circle (A beat B, B
 *    beat C, C beat A). Such a group stays together, and overall strength
 *    orders it inside, from a Bradley-Terry fit with a light prior so a single
 *    answer doesn't count for too much. Where no answer decides between two
 *    anchors (see 2), their scores do: the higher goes first. Strength decides
 *    the rest. Saved ranked scores never decide the order, so ranking again
 *    with nothing new gives the same scores.
 * 2. Scores: variations the cook scored by hand keep that score and act as
 *    anchors. The rest are spread evenly between their neighbours in the
 *    order: between two anchors, between the top anchor and 10, or between
 *    the bottom anchor and 0. With no anchors, n variations get
 *    10 * k / (n + 1), so one variation gets 5.0, two get 6.7 and 3.3, nine
 *    get 9.0 down to 1.0.
 *
 * Manual scores that disagree with the answers (a beat b, but a is scored
 * lower) are kept as set; variations between them are spread from one to the
 * other, so they can score above a variation that beat them.
 *
 * Which variations are placed. Answers link variations into groups (a group
 * is everything connected by answers, directly or through others). Once
 * anything in the category holds a score (a ranked score saved now, or a
 * manual score), a group is placed only if one of its variations holds one:
 * two variations compared only with each other would otherwise be placed by
 * themselves, apart from the rest of the list, and move everyone else's
 * scores. Such a group waits, unplaced, until one of its variations is
 * compared with something placed; then the whole group is placed. While
 * nothing in the category holds a score, the answers place every variation
 * they touch, as for the first answers ever. A variation with no answers isn't
 * placed (its ranked score is null; a manual score still shows), with one
 * exception: when the category holds a single dish and no answers place
 * anything, exactly one version is placed, at 5.0. That is the version that
 * already holds the best ranked score, if any (so adding a second version
 * doesn't take the dish's score away), or else the lowest version number;
 * once answers that aren't about it exist, it keeps that place only if it
 * holds a score now, so answers that wait never take the stand-in's place. As
 * soon as answers place a group, the 5.0 was only a stand-in: the version
 * that held it keeps a place only if it has answers in a placed group. The
 * app makes sure it does: ranking a new version always asks about the dish's
 * placed versions first, and the versions page compares only versions that
 * have a score once another dish in the category has one. A variation that
 * holds a ranked score with no answers behind it (the stand-in, once a second
 * dish joins the category, or after "too close to call") keeps that score as
 * saved until answers reach it. A kept score neither orders nor anchors
 * anything, so it never moves the rest of the list, and answers about other
 * dishes never change it.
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

/** Edges from winner to loser, for answers between two of `ids`. */
function beatGraph(ids: string[], comparisons: Comparison[]): Map<string, Set<string>> {
  const beat = new Map(ids.map((id) => [id, new Set<string>()]))
  for (const { a, b, better } of comparisons) {
    if (!beat.has(a) || !beat.has(b) || a === b || (better !== a && better !== b)) continue
    beat.get(better)!.add(better === a ? b : a)
  }
  return beat
}

/**
 * Best first. Every answer is respected except inside a group of answers that
 * go round in a circle (A beat B, B beat C, C beat A); such a group stays
 * together, placed by the answers between it and the rest, and is ordered
 * inside by strength. `implied` adds orderings that aren't answers ([higher,
 * lower] pairs): they constrain the order the same way but don't count
 * towards strength. Where nothing decides, the stronger variation goes first.
 */
export function order(
  ids: string[],
  comparisons: Comparison[],
  implied: [string, string][] = [],
): string[] {
  const unique = [...new Set(ids)]
  const strength = strengths(unique, comparisons)
  const byStrength = (x: string, y: string) =>
    strength.get(y)! - strength.get(x)! || (x < y ? -1 : x > y ? 1 : 0)

  const beat = beatGraph(unique, comparisons)
  for (const [higher, lower] of implied) {
    if (higher !== lower && beat.has(higher) && beat.has(lower)) beat.get(higher)!.add(lower)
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
 * The one version of a lone dish to place when no answers place anything: the
 * version that already holds a ranked score (the one with the highest score,
 * the newer winning a tie, if more than one does), else the lowest version.
 * Null unless the category holds a single dish (or a single variation).
 */
function loneDishVersion(
  ids: string[],
  dishes: Map<string, VariationDish> | undefined,
  currentScores: Map<string, number | null> | undefined,
): string | null {
  if (ids.length === 0) return null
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

/** Groups of variations linked by answers, directly or through others. */
function answerGroups(ids: string[], beat: Map<string, Set<string>>): string[][] {
  const linked = new Map(ids.map((id) => [id, new Set<string>()]))
  for (const [winner, losers] of beat) {
    for (const loser of losers) {
      linked.get(winner)!.add(loser)
      linked.get(loser)!.add(winner)
    }
  }
  const seen = new Set<string>()
  const groups: string[][] = []
  for (const root of ids) {
    if (seen.has(root) || linked.get(root)!.size === 0) continue
    const group: string[] = []
    const queue = [root]
    seen.add(root)
    while (queue.length > 0) {
      const id = queue.pop()!
      group.push(id)
      for (const next of linked.get(id)!) {
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }
    groups.push(group)
  }
  return groups
}

/**
 * Which variations go in the order (see "Which variations are placed" at the
 * top of this file).
 */
function placedVariations(
  ids: string[],
  beat: Map<string, Set<string>>,
  manualScores: Map<string, number>,
  dishes: Map<string, VariationDish> | undefined,
  currentScores: Map<string, number | null> | undefined,
): { placed: string[]; kept: string[] } {
  const holdsScore = (id: string) =>
    manualScores.has(id) || (currentScores?.get(id) ?? null) !== null
  const groups = answerGroups(ids, beat)
  const anchored = groups.filter((group) => group.some(holdsScore))
  // A ranked score with no answers behind it (a lone dish's stand-in once a
  // second dish joins, or after "too close to call") stays as saved until
  // answers reach it, hand-set score or not.
  const grouped = new Set(groups.flat())
  const kept = ids.filter((id) => (currentScores?.get(id) ?? null) !== null && !grouped.has(id))
  if (anchored.length > 0) return { placed: [...anchored.flat(), ...kept], kept }

  // No group holds a score. A lone dish keeps (or gets) its stand-in, unless
  // answers would replace a stand-in that holds no score yet.
  const lone = loneDishVersion(ids, dishes, currentScores)
  if (lone !== null && (groups.length === 0 || holdsScore(lone)))
    return { placed: [lone], kept: [] }
  // Kept scores stay, so the groups wait to be linked to them.
  if (kept.length > 0) return { placed: kept, kept }
  // A manual score elsewhere shows as set, and the groups wait to be linked to it.
  if (ids.some((id) => manualScores.has(id))) return { placed: [], kept: [] }
  // Nothing will hold a score otherwise: these are the first answers.
  return { placed: groups.flat(), kept: [] }
}

/**
 * Orderings between anchors where no answer decides, the higher score first.
 * Each is added only if nothing already orders the pair the other way, so it
 * never overrides an answer and never makes a new circle.
 *
 * Anchors are linked from the lowest score up, each to the nearest lower
 * anchors it doesn't already reach, so a chain of hand-set scores needs one
 * link each and the work stays about one search per anchor.
 */
function scoreOrderings(
  placed: string[],
  beat: Map<string, Set<string>>,
  anchorScores: Map<string, number>,
): [string, string][] {
  const valueOf = (id: string) => anchorScores.get(id)!
  const anchors = placed
    .filter((id) => anchorScores.has(id))
    .sort((x, y) => valueOf(x) - valueOf(y) || (x < y ? -1 : x > y ? 1 : 0))

  const edges = new Map([...beat].map(([id, losers]) => [id, new Set(losers)]))
  const into = new Map(placed.map((id) => [id, new Set<string>()]))
  for (const [winner, losers] of edges) for (const loser of losers) into.get(loser)!.add(winner)
  // Adds everything reachable from start (over links) to seen.
  const spread = (start: string, links: Map<string, Set<string>>, seen: Set<string>) => {
    const queue = [start]
    seen.add(start)
    while (queue.length > 0) {
      for (const next of links.get(queue.pop()!)!) {
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }
  }

  const implied: [string, string][] = []
  anchors.forEach((higher, index) => {
    // What higher already comes before, and what already comes before it.
    // Links added here only leave higher, and never to anything above it, so
    // above stays true while higher is linked.
    const below = new Set<string>()
    spread(higher, edges, below)
    const above = new Set<string>()
    spread(higher, into, above)
    for (let next = index - 1; next >= 0; next--) {
      const lower = anchors[next]
      if (valueOf(lower) === valueOf(higher) || below.has(lower) || above.has(lower)) continue
      edges.get(higher)!.add(lower)
      into.get(lower)!.add(higher)
      implied.push([higher, lower])
      spread(lower, edges, below)
    }
  })
  return implied
}

/**
 * Ranked scores for every variation in the category.
 *
 * @param ids all of the cook's variations in the category
 * @param comparisons the cook's answers in the category
 * @param manualScores the cook's own scores, which anchor the rest
 * @param dishes which dish each variation belongs to, and its version number;
 *   without it, only a category with a single variation counts as a lone dish
 * @param currentScores the ranked scores saved now: which groups of answers
 *   are linked to the list, which version a lone dish keeps, and the score a
 *   variation with no answers keeps (never the order of the rest)
 */
export function rankCategory(
  ids: string[],
  comparisons: Comparison[],
  manualScores: Map<string, number> = new Map(),
  dishes?: Map<string, VariationDish>,
  currentScores?: Map<string, number | null>,
): RankedScore[] {
  ids = [...new Set(ids)]
  const beat = beatGraph(ids, comparisons)
  const { placed: placedIds, kept } = placedVariations(
    ids,
    beat,
    manualScores,
    dishes,
    currentScores,
  )
  // Kept scores stay as saved and take no part in the order, so a score with
  // no answers behind it never moves the rest of the list.
  const keptSet = new Set(kept)
  const orderIds = placedIds.filter((id) => !keptSet.has(id))
  const anchors = manualScores
  const implied = scoreOrderings(orderIds, beatGraph(orderIds, comparisons), anchors)
  const ranked = order(orderIds, comparisons, implied)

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
    const manual = anchors.get(id)
    if (manual === undefined) {
      run.push(id)
      continue
    }
    flush(manual)
    scores.set(id, roundScore(manual))
    upperValue = manual
  }
  flush(0)
  for (const id of kept) scores.set(id, currentScores!.get(id)!)

  return ids.map((variationId) => ({ variationId, rankedScore: scores.get(variationId) ?? null }))
}
