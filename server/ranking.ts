// How ranking works: see "Ranking" in README.md.

export interface Comparison {
  a: string
  b: string
  better: string
}

export interface VariationDish {
  dishId: string
  version: number
}

export interface RankedScore {
  variationId: string
  rankedScore: number | null
}

// A light prior so a single answer doesn't count for too much.
const PRIOR_GAMES = 1
const ITERATIONS = 200

// Bradley-Terry fit by MM updates.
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

function beatGraph(ids: string[], comparisons: Comparison[]): Map<string, Set<string>> {
  const beat = new Map(ids.map((id) => [id, new Set<string>()]))
  for (const { a, b, better } of comparisons) {
    if (!beat.has(a) || !beat.has(b) || a === b || (better !== a && better !== b)) continue
    beat.get(better)!.add(better === a ? b : a)
  }
  return beat
}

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

  // Tarjan's strongly connected components, iterative so long chains can't overflow the stack.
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
  return scored.sort((x, y) => scoreOf(y)! - scoreOf(x)! || byVersion(y, x))[0].id
}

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
  const grouped = new Set(groups.flat())
  const kept = ids.filter((id) => (currentScores?.get(id) ?? null) !== null && !grouped.has(id))
  if (anchored.length > 0) return { placed: [...anchored.flat(), ...kept], kept }

  const lone = loneDishVersion(ids, dishes, currentScores)
  if (lone !== null && (groups.length === 0 || holdsScore(lone)))
    return { placed: [lone], kept: [] }
  if (kept.length > 0) return { placed: kept, kept }
  if (ids.some((id) => manualScores.has(id))) return { placed: [], kept: [] }
  return { placed: groups.flat(), kept: [] }
}

// Skips pairs already ordered either way, so an added ordering never overrides an answer or makes a circle.
// Linking each anchor only to lower ones it doesn't already reach keeps this to about one search per anchor.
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
    // Links added below only leave higher, never to anything above it, so above stays valid.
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
  // Kept scores take no part in the order, so a score with no answers behind it never moves the rest.
  const keptSet = new Set(kept)
  const orderIds = placedIds.filter((id) => !keptSet.has(id))
  const anchors = manualScores
  const implied = scoreOrderings(orderIds, beatGraph(orderIds, comparisons), anchors)
  const ranked = order(orderIds, comparisons, implied)

  const scores = new Map<string, number>()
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
