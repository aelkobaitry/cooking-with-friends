import { describe, expect, it } from 'vitest'
import { answer, nextOpponent, questionsLeft, startComparing, type Opponent } from './compare'

function opponents(scores: number[]): Opponent[] {
  return scores.map((score, i) => ({
    dishId: `d${i}`,
    variationId: `v${i}`,
    name: `Dish ${i}`,
    score,
    rank: i + 1,
    thumbPath: null,
  }))
}

/** Answers every question as if the new dish truly scored `truth`, and returns where it lands. */
function place(scores: number[], truth: number) {
  let state = startComparing(opponents(scores))
  let questions = 0
  for (let next = nextOpponent(state); next; next = nextOpponent(state)) {
    state = answer(state, truth > next.score! ? 'new' : 'other')
    questions++
  }
  return { position: state.lo, questions, answers: state.answers }
}

describe('comparing a new dish', () => {
  it('has nothing to ask with no other dishes', () => {
    const state = startComparing([])
    expect(nextOpponent(state)).toBeNull()
    expect(questionsLeft(state)).toBe(0)
  })

  it('starts in the middle of the list, best first', () => {
    const state = startComparing(opponents([3, 9, 6]))
    expect(state.candidates.map((o) => o.score)).toEqual([9, 6, 3])
    expect(nextOpponent(state)?.score).toBe(6)
  })

  it('finds the right place in a few questions', () => {
    const scores = [9.4, 8.6, 8.1, 7.6, 6.2, 5.0, 3.3]
    expect(place(scores, 10)).toMatchObject({ position: 0, questions: 3 })
    expect(place(scores, 8.3)).toMatchObject({ position: 2 })
    expect(place(scores, 1)).toMatchObject({ position: 7, questions: 3 })
    for (let truth = 0; truth <= 10; truth += 0.5) {
      const { position, questions } = place(scores, truth)
      expect(position).toBe(scores.filter((s) => s >= truth).length)
      expect(questions).toBeLessThanOrEqual(questionsLeft(startComparing(opponents(scores))))
    }
  })

  it('records which was better for each answer', () => {
    let state = startComparing(opponents([9, 5, 1]))
    state = answer(state, 'other')
    state = answer(state, 'new')
    expect(state.answers).toEqual([
      { otherVariationId: 'v1', newWasBetter: false },
      { otherVariationId: 'v2', newWasBetter: true },
    ])
    expect(nextOpponent(state)).toBeNull()
    expect(state.lo).toBe(2)
  })

  it('skips a dish that was too close to call and asks about another', () => {
    let state = startComparing(opponents([9, 5, 1]))
    state = answer(state, 'tie')
    expect(state.answers).toEqual([])
    expect(state.asked).toBe(1)
    expect(state.candidates.map((o) => o.score)).toEqual([9, 1])
    expect(nextOpponent(state)?.score).toBe(1)
    state = answer(state, 'tie')
    state = answer(state, 'tie')
    expect(nextOpponent(state)).toBeNull()
    expect(state.answers).toEqual([])
  })

  it('ignores answers once the place is found', () => {
    const state = startComparing([])
    expect(answer(state, 'new')).toBe(state)
  })
})

describe('comparing a new version of a dish', () => {
  /** Other dishes scored `dishes`, and the dish's other versions scored `versions` (version 1 first). */
  function mixed(dishes: number[], versions: number[]): Opponent[] {
    return [
      ...opponents(dishes),
      ...versions.map((score, i) => ({
        dishId: 'mine',
        variationId: `version-${i + 1}`,
        name: `Mine, version ${i + 1}`,
        score,
        rank: null,
        thumbPath: null,
        version: i + 1,
      })),
    ]
  }

  /** Answers as if the new version truly scored `truth`; returns where it lands and what was asked. */
  function placeAmong(list: Opponent[], truth: number) {
    let state = startComparing(list)
    const asked: Opponent[] = []
    const most = questionsLeft(state)
    for (let next = nextOpponent(state); next; next = nextOpponent(state)) {
      asked.push(next)
      state = answer(state, truth > next.score! ? 'new' : 'other')
    }
    return { position: state.lo, asked, most }
  }

  it('asks about the other version first, then the dishes', () => {
    const list = mixed([9.4, 8.1, 6, 3], [5])
    const state = startComparing(list)
    expect(state.candidates.map((o) => o.score)).toEqual([9.4, 8.1, 6, 5, 3])
    expect(nextOpponent(state)?.variationId).toBe('version-1')
    // One version, then at most two of the three dishes above it.
    expect(questionsLeft(state)).toBe(3)
    const better = answer(state, 'new')
    expect(nextOpponent(better)?.score).toBe(8.1)
    expect(questionsLeft(better)).toBe(2)
  })

  it('searches among the versions before the dishes between them', () => {
    const { asked } = placeAmong(mixed([9, 7, 5, 3, 1], [8, 6, 2]), 6.5)
    expect(asked.map((o) => o.variationId)).toEqual(['version-2', 'version-1', 'v1'])
  })

  it('always lands in the right place, within the questions it said', () => {
    const list = mixed([9.4, 8.6, 7.6, 6.2, 5.1, 3.3], [8.9, 7.1, 4.4])
    const scores = list.map((o) => o.score!)
    for (let truth = 0.25; truth <= 10; truth += 0.5) {
      const { position, asked, most } = placeAmong(list, truth)
      expect(position).toBe(scores.filter((s) => s >= truth).length)
      expect(asked.length).toBeLessThanOrEqual(most)
      // Compared with at least one other version every time.
      expect(asked.some((o) => o.version !== undefined)).toBe(true)
    }
  })

  it('keeps the number of questions close to a plain search', () => {
    const list = mixed([9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4], [7.2])
    // 13 candidates: a plain search takes 4 at most; this one 1, then 3 among
    // the 6 dishes on either side of the version.
    expect(questionsLeft(startComparing(list))).toBe(4)
    expect(questionsLeft(startComparing(mixed([9, 8, 7, 6, 5, 4, 3], [9.9])))).toBe(1 + 3)
  })

  it('moves on to the next version when one is too close to call', () => {
    let state = startComparing(mixed([9, 1], [6, 4]))
    expect(nextOpponent(state)?.variationId).toBe('version-2')
    state = answer(state, 'tie')
    expect(nextOpponent(state)?.variationId).toBe('version-1')
    state = answer(state, 'new')
    expect(nextOpponent(state)?.variationId).toBe('v0')
    expect(state.answers).toEqual([{ otherVariationId: 'version-1', newWasBetter: true }])
  })
})
