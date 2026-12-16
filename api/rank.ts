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
