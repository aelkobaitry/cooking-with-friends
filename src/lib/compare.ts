/**
 * The "which was better?" questions after you post a dish. Your new dish is
 * placed in its category's ranked list by binary search: each answer halves
 * the part of the list it can still go in. Kept free of React so it can be
 * tested on its own.
 */

/** A dish your new one can be compared with: another of your dishes in the category. */
export interface Opponent {
  dishId: string
  /** The version that is compared: the dish's best, or its newest while it has no score. */
  variationId: string
  name: string
  /** Null for a dish that has no place yet. */
  score: number | null
  /** Its place in your list, from 1, or null for a dish that has no place yet. */
  rank: number | null
  thumbPath: string | null
}

export type Choice = 'new' | 'other' | 'tie'

/** One answer: the other dish's version, and which one was better. */
export interface Answer {
  otherVariationId: string
  newWasBetter: boolean
}

export interface Comparing {
  /** The dishes it can still be compared with, best first. */
  candidates: Opponent[]
  /** The new dish goes somewhere in candidates[lo..hi]: above candidates[hi], below candidates[lo - 1]. */
  lo: number
  hi: number
  answers: Answer[]
  /** How many questions have been asked, "too close to call" included. */
  asked: number
}

export function startComparing(opponents: Opponent[]): Comparing {
  const candidates = [...opponents].sort(
    (a, b) =>
      (b.score ?? -1) - (a.score ?? -1) ||
      (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER),
  )
  return { candidates, lo: 0, hi: candidates.length, answers: [], asked: 0 }
}

function middle(state: Comparing) {
  return Math.floor((state.lo + state.hi) / 2)
}

/** The dish to ask about next, or null when the new dish's place is found. */
export function nextOpponent(state: Comparing): Opponent | null {
  return state.lo < state.hi ? state.candidates[middle(state)] : null
}

/** How many more questions it can take at most, before any "too close to call". */
export function questionsLeft(state: Comparing): number {
  const open = state.hi - state.lo
  return open > 0 ? Math.ceil(Math.log2(open + 1)) : 0
}

export function answer(state: Comparing, choice: Choice): Comparing {
  const opponent = nextOpponent(state)
  if (!opponent) return state
  const mid = middle(state)
  const asked = state.asked + 1
  if (choice === 'tie') {
    // No answer is saved for a tie: the dish is dropped from this round and the
    // search goes on among the rest.
    const candidates = state.candidates.filter((_, i) => i !== mid)
    return { ...state, candidates, hi: state.hi - 1, asked }
  }
  const newWasBetter = choice === 'new'
  return {
    ...state,
    lo: newWasBetter ? state.lo : mid + 1,
    hi: newWasBetter ? mid : state.hi,
    answers: [...state.answers, { otherVariationId: opponent.variationId, newWasBetter }],
    asked,
  }
}
