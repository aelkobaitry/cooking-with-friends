import { rankCategory, type Comparison, type RankedScore, type VariationDish } from './ranking.js'

export interface RankingStore {
  userIdFromToken(token: string): Promise<string | null>
  categoryExists(slug: string): Promise<boolean>
  load(
    userId: string,
    category: string,
  ): Promise<{
    variationIds: string[]
    comparisons: Comparison[]
    manualScores: Map<string, number>
    currentScores: Map<string, number | null>
    dishes: Map<string, VariationDish>
  }>
  save(userId: string, scores: RankedScore[], rankedAt: Date): Promise<void>
}

function error(status: number, message: string): Response {
  return Response.json({ error: message }, { status })
}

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

  const { variationIds, comparisons, manualScores, currentScores, dishes } = await store.load(
    userId,
    category,
  )
  const scores = rankCategory(variationIds, comparisons, manualScores, dishes, currentScores)
  const changed = scores.filter((s) => (currentScores.get(s.variationId) ?? null) !== s.rankedScore)
  await store.save(userId, changed, new Date())
  return Response.json({ category, scores })
}
