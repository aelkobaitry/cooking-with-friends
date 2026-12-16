import { handleSignIn } from '../server/sign-in-handler.js'
import { supabaseSignInStore } from '../server/sign-in-store.js'

export async function POST(request: Request): Promise<Response> {
  try {
    return await handleSignIn(request, supabaseSignInStore())
  } catch (cause) {
    console.error('sign-in failed', cause)
    return Response.json(
      { error: 'unexpected_failure' },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    )
  }
}
