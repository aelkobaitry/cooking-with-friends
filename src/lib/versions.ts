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

/** The versions with a post to show, which the compare page can offer. */
export function comparableVersions<T extends { postId: string | null }>(versions: T[]): T[] {
  return versions.filter((v) => v.postId !== null)
}

/** Whether "Compare two versions" makes sense: two versions with posts. */
export function canCompareVersions(versions: { postId: string | null }[]): boolean {
  return comparableVersions(versions).length >= 2
}

/**
 * Which pairs of versions can be compared. One answer between two versions is
 * all that links them, so:
 * - `both-scored` once another of your dishes in the category has a score: a
 *   version with no score would be placed among those dishes by that one
 *   answer alone, so it's ranked against them first (the rank page);
 * - `one-scored` while only this dish has scores there: an unscored version
 *   needs a scored one to be placed beside;
 * - `any` while nothing in the category has a score (the first answers).
 */
export type PairRule = 'any' | 'one-scored' | 'both-scored'

export function pairRule(versions: { score: number | null }[], otherDishScored: boolean): PairRule {
  if (otherDishScored) return 'both-scored'
  return versions.some((v) => v.score !== null) ? 'one-scored' : 'any'
}

/** The versions the compare page offers under `rule`: with a post, and a score if both need one. */
export function pickableVersions<T extends DishVersion>(versions: T[], rule: PairRule): T[] {
  const posted = comparableVersions(versions)
  return rule === 'both-scored' ? posted.filter((v) => v.score !== null) : posted
}

/**
 * The pair the compare page starts with: the newest pickable version, against
 * the best of the others (the one to beat), or the one before it while none
 * of the others has a score. Null with fewer than two to pick from, or when
 * `rule` needs a score and none of them has one. `versions` must be oldest first.
 */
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

/** Why two versions can't be compared under `rule` (see PairRule), or null when they can. */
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
