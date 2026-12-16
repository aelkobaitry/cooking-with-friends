import { handleSignUpCleanup } from '../server/sign-up-cleanup-handler.js'
import { supabaseSignUpCleanupStore } from '../server/sign-up-cleanup-store.js'

export async function GET(request: Request): Promise<Response> {
  try {
    return await handleSignUpCleanup(request, () => supabaseSignUpCleanupStore())
  } catch {
    console.error('sign-up cleanup failed unexpectedly')
    return Response.json(
      { error: 'cleanup_failed' },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    )
  }
}
