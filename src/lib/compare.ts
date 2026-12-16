// Other versions of the dish are searched first so a new version is always compared
// with one directly, at the cost of a few more questions than one search would take.

export interface Opponent {
  dishId: string
  variationId: string
  name: string
  score: number | null
  rank: number | null
  thumbPath: string | null
  version?: number
}

export type Choice = 'new' | 'other' | 'tie'

export interface Answer {
  otherVariationId: string
  newWasBetter: boolean
}

export interface Comparing {
  candidates: Opponent[]
  lo: number
  hi: number
  answers: Answer[]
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

function versionsOpen(state: Comparing): number[] {
  const found: number[] = []
  for (let i = state.lo; i < state.hi; i++) {
    if (state.candidates[i].version !== undefined) found.push(i)
  }
  return found
}

function pivot(state: Comparing): number {
  const versions = versionsOpen(state)
  if (versions.length > 0) return versions[Math.floor(versions.length / 2)]
  return Math.floor((state.lo + state.hi) / 2)
}

export function nextOpponent(state: Comparing): Opponent | null {
  return state.lo < state.hi ? state.candidates[pivot(state)] : null
}

function searchLength(n: number) {
  return n > 0 ? Math.ceil(Math.log2(n + 1)) : 0
}

export function questionsLeft(state: Comparing): number {
  const versions = versionsOpen(state)
  if (versions.length === 0) return searchLength(state.hi - state.lo)
  const edges = [state.lo - 1, ...versions, state.hi]
  let widest = 0
  for (let i = 1; i < edges.length; i++) widest = Math.max(widest, edges[i] - edges[i - 1] - 1)
  return searchLength(versions.length) + searchLength(widest)
}

export function answer(state: Comparing, choice: Choice): Comparing {
  const opponent = nextOpponent(state)
  if (!opponent) return state
  const mid = pivot(state)
  const asked = state.asked + 1
  if (choice === 'tie') {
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
