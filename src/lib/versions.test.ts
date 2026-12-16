import { describe, expect, it } from 'vitest'
import { fakeVersion } from '../test/fake-data'
import {
  bestVersion,
  comparedWithPrevious,
  formatPoints,
  ingredientChanges,
  pointsSinceFirst,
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
