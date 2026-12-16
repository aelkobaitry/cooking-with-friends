import type { DishVersion } from './data'

// `versions` must be oldest first: `>=` then gives a tie to the newer one, as on the profile.
export function bestVersion<T extends { score: number | null }>(versions: T[]): T | null {
  let best: T | null = null
  for (const version of versions) {
    if (version.score === null) continue
    if (!best || best.score === null || version.score >= best.score) best = version
  }
  return best
}

// Ties go to the newer version so the first matches bestVersion.
export function rankVersions<T extends { score: number | null; version: number }>(
  versions: T[],
): T[] {
  const scored = versions
    .filter((v) => v.score !== null)
    .sort((a, b) => b.score! - a.score! || b.version - a.version)
  const rest = versions.filter((v) => v.score === null).sort((a, b) => b.version - a.version)
  return [...scored, ...rest]
}

export function comparableVersions<T extends { postId: string | null }>(versions: T[]): T[] {
  return versions.filter((v) => v.postId !== null)
}

export function canCompareVersions(versions: { postId: string | null }[]): boolean {
  return comparableVersions(versions).length >= 2
}

// One answer is all that links two versions, so an unscored one needs a scored partner, and once
// other dishes in the category have scores it must be ranked against those first (rank page).
export type PairRule = 'any' | 'one-scored' | 'both-scored'

export function pairRule(versions: { score: number | null }[], otherDishScored: boolean): PairRule {
  if (otherDishScored) return 'both-scored'
  return versions.some((v) => v.score !== null) ? 'one-scored' : 'any'
}

export function pickableVersions<T extends DishVersion>(versions: T[], rule: PairRule): T[] {
  const posted = comparableVersions(versions)
  return rule === 'both-scored' ? posted.filter((v) => v.score !== null) : posted
}

// `versions` must be oldest first.
export function defaultPair<T extends DishVersion>(
  versions: T[],
  rule: PairRule = 'any',
): [T, T] | null {
  const pickable = pickableVersions(versions, rule)
  const latest = pickable.at(-1)
  if (!latest || pickable.length < 2) return null
  if (rule === 'one-scored' && pickable.every((v) => v.score === null)) return null
  const others = pickable.filter((v) => v !== latest)
  return [latest, bestVersion(others) ?? others.at(-1)!]
}

export function pairProblem(
  first: DishVersion,
  second: DishVersion,
  rule: PairRule,
): string | null {
  if (first.variationId === second.variationId) return 'Pick two different versions.'
  const unscored = [first, second].filter((v) => v.score === null).length
  if (rule === 'both-scored' && unscored > 0) {
    return 'Pick two versions that have a score. Rank the others first, so they keep their place in your list.'
  }
  if (rule === 'one-scored' && unscored === 2) {
    return 'Pick at least one version that has a score, so these stay in order with the rest of your list.'
  }
  return null
}

// Scores have one decimal place; this drops floating-point noise.
function tenths(n: number) {
  return Math.round(n * 10) / 10
}

export function pointsSinceFirst(versions: DishVersion[]): number | null {
  const first = versions[0]
  const best = bestVersion(versions)
  if (!first || !best || best === first || first.score === null || best.score === null) return null
  return tenths(best.score - first.score)
}

export function formatPoints(points: number): string {
  const size = Math.abs(points)
  const sign = points > 0 ? '+' : points < 0 ? '−' : ''
  return `${sign}${size.toFixed(1)} ${size === 1 ? 'point' : 'points'}`
}

function key(line: string) {
  return line.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function ingredientChanges(
  before: string[],
  after: string[],
): { added: string[]; removed: string[] } {
  const remaining = new Map<string, number>()
  for (const line of before) remaining.set(key(line), (remaining.get(key(line)) ?? 0) + 1)
  const added: string[] = []
  for (const line of after) {
    const left = remaining.get(key(line)) ?? 0
    if (left > 0) remaining.set(key(line), left - 1)
    else added.push(line)
  }
  const removed: string[] = []
  for (const line of before) {
    const left = remaining.get(key(line)) ?? 0
    if (left > 0) {
      remaining.set(key(line), left - 1)
      removed.push(line)
    }
  }
  return { added, removed }
}

export function comparedWithPrevious(
  score: number | null,
  previous: { version: number; score: number | null } | null,
): string {
  if (!previous) return 'The original'
  if (score === null) return 'Not ranked yet'
  if (previous.score === null) return `Version ${previous.version} isn’t ranked yet`
  const change = tenths(score - previous.score)
  const before = previous.score.toFixed(1)
  if (change > 0) return `Up from ${before} on version ${previous.version}`
  if (change < 0) return `Down from ${before} on version ${previous.version}`
  return `Same as version ${previous.version}`
}
