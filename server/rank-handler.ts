import { rankCategory, type Comparison, type RankedScore } from './ranking.js'

/** What the ranking endpoint reads and writes. The Supabase version is in rank-store.ts. */
export interface RankingStore {
  /** The signed-in user's id for an access token, or null if it isn't valid. */
  userIdFromToken(token: string): Promise<string | null>
  categoryExists(slug: string): Promise<boolean>
  /** The user's variations in the category, their answers there, and their manual scores. */
  load(
    userId: string,
    category: string,
  ): Promise<{
    variationIds: string[]
    comparisons: Comparison[]
    manualScores: Map<string, number>
    /** Variations that already have a score row (so a cleared score is written as null). */
    scoredIds: Set<string>
  }>
  save(userId: string, scores: RankedScore[], rankedAt: Date): Promise<void>
}

function error(status: number, message: string): Response {
  return Response.json({ error: message }, { status })
}

/**
 * POST /api/rank with `Authorization: Bearer <access token>` and a JSON body
 * `{ "category": "mains" }`. Rebuilds the signed-in user's ranking in that
 * category and returns `{ category, scores: [{ variationId, rankedScore }] }`.
 * The app calls it after each answer and after a manual score changes.
 */
export async function handleRank(request: Request, store: RankingStore): Promise<Response> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return error(401, 'Sign in first.')
  const userId = await store.userIdFromToken(token)
  if (!userId) return error(401, 'Sign in first.')

  let category: unknown
  try {
    category = ((await request.json()) as { category?: unknown } | null)?.category
  } catch {
    return error(400, 'Send JSON like {"category":"mains"}.')
  }
  if (typeof category !== 'string' || !(await store.categoryExists(category))) {
    return error(400, 'Unknown category.')
  }

  const { variationIds, comparisons, manualScores, scoredIds } = await store.load(userId, category)
  const scores = rankCategory(variationIds, comparisons, manualScores)
  // Write placed variations, and clear the ones that were placed before but aren't now.
  const changed = scores.filter((s) => s.rankedScore !== null || scoredIds.has(s.variationId))
  await store.save(userId, changed, new Date())
  return Response.json({ category, scores })
}
