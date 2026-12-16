import { describe, expect, it } from 'vitest'
import { fakeVersion } from '../test/fake-data'
import {
  bestVersion,
  canCompareVersions,
  comparedWithPrevious,
  defaultPair,
  formatPoints,
  ingredientChanges,
  pairProblem,
  pairRule,
  pointsSinceFirst,
  rankVersions,
} from './versions'

const v = (version: number, score: number | null) => fakeVersion({ version, score })

describe('bestVersion', () => {
  it('picks the highest score, the newer version on a tie', () => {
    const versions = [v(1, 6.8), v(2, 8.9), v(3, 8.9), v(4, null)]
    expect(bestVersion(versions)).toBe(versions[2])
  })

  it('is null while no version has a score', () => {
    expect(bestVersion([v(1, null), v(2, null)])).toBeNull()
    expect(bestVersion([])).toBeNull()
  })
})

describe('pointsSinceFirst', () => {
  it('is how far the best version is from the first', () => {
    expect(pointsSinceFirst([v(1, 6.8), v(2, 7.9), v(3, 8.9)])).toBe(2.1)
  })

  it('is null when there is nothing to compare', () => {
    expect(pointsSinceFirst([v(1, 8)])).toBeNull()
    expect(pointsSinceFirst([v(1, 9), v(2, 8)])).toBeNull()
    expect(pointsSinceFirst([v(1, null), v(2, 8)])).toBeNull()
    expect(pointsSinceFirst([v(1, 8), v(2, null)])).toBeNull()
  })
})

describe('formatPoints', () => {
  it('signs the change and says point or points', () => {
    expect(formatPoints(2.1)).toBe('+2.1 points')
    expect(formatPoints(-0.4)).toBe('−0.4 points')
    expect(formatPoints(1)).toBe('+1.0 point')
    expect(formatPoints(0)).toBe('0.0 points')
  })
})

describe('ingredientChanges', () => {
  it('lists lines added and removed, in recipe order', () => {
    expect(
      ingredientChanges(
        ['1 lb ground beef', 'Kidney beans', 'Onion'],
        ['Onion', '2 lb short rib', 'Extra chipotle'],
      ),
    ).toEqual({
      added: ['2 lb short rib', 'Extra chipotle'],
      removed: ['1 lb ground beef', 'Kidney beans'],
    })
  })

  it('ignores lines that only moved or changed case and spacing', () => {
    expect(ingredientChanges(['Onion', 'Garlic'], ['garlic', '  onion '])).toEqual({
      added: [],
      removed: [],
    })
  })

  it('counts a repeated line each time', () => {
    expect(ingredientChanges(['Salt'], ['Salt', 'Salt'])).toEqual({ added: ['Salt'], removed: [] })
    expect(ingredientChanges(['Salt', 'Salt'], ['Salt'])).toEqual({ added: [], removed: ['Salt'] })
  })
})

describe('comparedWithPrevious', () => {
  it('says how the score moved since the version before', () => {
    expect(comparedWithPrevious(8.9, { version: 2, score: 7.9 })).toBe('Up from 7.9 on version 2')
    expect(comparedWithPrevious(7, { version: 2, score: 7.9 })).toBe('Down from 7.9 on version 2')
    expect(comparedWithPrevious(7.9, { version: 1, score: 7.9 })).toBe('Same as version 1')
  })

  it('covers the first version and versions without scores', () => {
    expect(comparedWithPrevious(8, null)).toBe('The original')
    expect(comparedWithPrevious(null, { version: 1, score: 7 })).toBe('Not ranked yet')
    expect(comparedWithPrevious(8, { version: 1, score: null })).toBe('Version 1 isn’t ranked yet')
  })
})

describe('rankVersions', () => {
  it('puts scored versions best first, the newer on a tie, then the rest newest first', () => {
    const versions = [v(1, 6.8), v(2, null), v(3, 8.9), v(4, 8.9), v(5, null), v(6, 7)]
    expect(rankVersions(versions).map((x) => x.version)).toEqual([4, 3, 6, 1, 5, 2])
    expect(rankVersions(versions)[0]).toBe(bestVersion(versions))
  })
})

describe('comparing two versions', () => {
  const unposted = (version: number, score: number | null) =>
    fakeVersion({ version, score, postId: null })

  it('needs two versions with a post', () => {
    expect(canCompareVersions([v(1, 5), v(2, null)])).toBe(true)
    expect(canCompareVersions([v(1, 5), unposted(2, null)])).toBe(false)
    expect(canCompareVersions([v(1, 5)])).toBe(false)
    expect(defaultPair([v(1, 5), unposted(2, null)])).toBeNull()
  })

  it('starts with the latest against the best of the others', () => {
    const versions = [v(1, 6.8), v(2, 7.9), v(3, 7.1), v(4, null)]
    expect(defaultPair(versions)?.map((x) => x.version)).toEqual([4, 2])
    // The latest is the best: the runner-up.
    expect(defaultPair([v(1, 6), v(2, 8), v(3, 9)])?.map((x) => x.version)).toEqual([3, 2])
    // Nothing scored: the one before the latest.
    expect(defaultPair([v(1, null), v(2, null), v(3, null)])?.map((x) => x.version)).toEqual([3, 2])
    // Only versions with a post.
    expect(
      defaultPair([v(1, 6), unposted(2, 9), v(3, null), unposted(4, null)])?.map((x) => x.version),
    ).toEqual([3, 1])
  })

  it('says why a pair can’t be compared', () => {
    const versions = [v(1, 5), v(2, null), v(3, null)]
    expect(pairProblem(versions[1], versions[1], 'one-scored')).toBe('Pick two different versions.')
    expect(pairProblem(versions[1], versions[2], 'one-scored')).toMatch(
      /^Pick at least one version/,
    )
    expect(pairProblem(versions[2], versions[0], 'one-scored')).toBeNull()
    // Once another dish has a score, both need one.
    expect(pairProblem(versions[2], versions[0], 'both-scored')).toMatch(/^Pick two versions/)
    // With no scores anywhere in the list, any two will do.
    const fresh = [v(1, null), v(2, null)]
    expect(pairProblem(fresh[0], fresh[1], 'any')).toBeNull()
  })

  it('picks the rule from the scores', () => {
    expect(pairRule([v(1, null)], true)).toBe('both-scored')
    expect(pairRule([v(1, null), v(2, 5)], false)).toBe('one-scored')
    expect(pairRule([v(1, null), v(2, null)], false)).toBe('any')
  })

  it('starts with scored versions when both need a score', () => {
    const pair = defaultPair([v(1, 6), v(2, 8), v(3, null)], 'both-scored')
    expect(pair?.map((x) => x.version)).toEqual([2, 1])
    expect(defaultPair([v(1, 6), v(2, null)], 'both-scored')).toBeNull()
    expect(defaultPair([v(1, null), v(2, null)], 'one-scored')).toBeNull()
  })
})
