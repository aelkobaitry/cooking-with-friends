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
