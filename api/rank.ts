/**
 * POST /api/rank
 *
 * Rebuilds the signed-in user's ranking in one category from their "which was
 * better?" answers and saves the ranked scores. See server/rank-handler.ts.
 */
import { handleRank } from '../server/rank-handler.js'
import { supabaseRankingStore } from '../server/rank-store.js'

export async function POST(request: Request): Promise<Response> {
  try {
    return await handleRank(request, supabaseRankingStore())
  } catch (cause) {
    console.error('rank failed', cause)
    return Response.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
  }
}
