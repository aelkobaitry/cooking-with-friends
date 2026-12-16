/**
 * The version history of a dish: which version is best, how the score moved
 * and what changed in the ingredients. Kept free of React so it can be tested
 * on its own.
 */
import type { DishVersion } from './data'

/**
 * The best-scoring version, the newer one on a tie, as on the profile. Null
 * while none has a score. `versions` must be oldest first.
 */
export function bestVersion<T extends { score: number | null }>(versions: T[]): T | null {
  let best: T | null = null
  for (const version of versions) {
    if (version.score === null) continue
    if (!best || best.score === null || version.score >= best.score) best = version
  }
  return best
}

/**
 * Versions ranked against each other: scored ones best first (the newer on a
 * tie, so the first is `bestVersion`), then the rest newest first.
 */
export function rankVersions<T extends { score: number | null; version: number }>(
  versions: T[],
): T[] {
  const scored = versions
    .filter((v) => v.score !== null)
    .sort((a, b) => b.score! - a.score! || b.version - a.version)
  const rest = versions.filter((v) => v.score === null).sort((a, b) => b.version - a.version)
  return [...scored, ...rest]
}

/** The versions you can pick to compare: those with a post to show. */
export function comparableVersions<T extends { postId: string | null }>(versions: T[]): T[] {
  return versions.filter((v) => v.postId !== null)
}

/** Whether "Compare two versions" makes sense: two versions with posts. */
export function canCompareVersions(versions: { postId: string | null }[]): boolean {
  return comparableVersions(versions).length >= 2
}

/**
 * The pair the compare page starts with: the newest version, against the
 * best of the others (the one to beat), or the one before it while none of
 * the others has a score. Null with fewer than two versions to pick from.
 * `versions` must be oldest first.
 */
export function defaultPair<T extends DishVersion>(versions: T[]): [T, T] | null {
  const pickable = comparableVersions(versions)
  const latest = pickable.at(-1)
  if (!latest || pickable.length < 2) return null
  const others = pickable.filter((v) => v !== latest)
  return [latest, bestVersion(others) ?? others.at(-1)!]
}

/**
 * Why two versions can't be compared, or null when they can. Once anything in
 * the dish's category has a score (`listHasScores`: any of your dishes there,
 * this one's versions included, with or without a post), one of the two must
 * have one: two unranked versions compared only with each other would have
 * nothing to place them in your list, so the answer would change nothing.
 */
export function pairProblem(
  first: DishVersion,
  second: DishVersion,
  listHasScores: boolean,
): string | null {
  if (first.variationId === second.variationId) return 'Pick two different versions.'
  if (listHasScores && first.score === null && second.score === null) {
    return 'Pick at least one version that has a score, so these stay in order with the rest of your list.'
  }
  return null
}

/** Rounds away floating-point noise: scores have one decimal place. */
function tenths(n: number) {
  return Math.round(n * 10) / 10
}

/**
 * How far the best version's score is from the first version's, like the
 * design's "+2.1 points since take one". Null when there's nothing to compare:
 * one version, or the first or best has no score, or the first is the best.
 */
export function pointsSinceFirst(versions: DishVersion[]): number | null {
  const first = versions[0]
  const best = bestVersion(versions)
  if (!first || !best || best === first || first.score === null || best.score === null) return null
  return tenths(best.score - first.score)
}

/** "+2.1 points", "−0.4 points" or "1 point". */
export function formatPoints(points: number): string {
  const size = Math.abs(points)
  const sign = points > 0 ? '+' : points < 0 ? '−' : ''
  return `${sign}${size.toFixed(1)} ${size === 1 ? 'point' : 'points'}`
}

/** Compares ingredient lines loosely: case and spacing don't count as a change. */
function key(line: string) {
  return line.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Ingredient lines added and removed since the version before, in recipe
 * order. A line that only moved isn't a change; a repeated line counts each time.
 */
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

/**
 * The line under "Version 3 of 3" on a post: how its score compares with the
 * version before, like the design's "Up from 7.9 on take two".
 */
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
