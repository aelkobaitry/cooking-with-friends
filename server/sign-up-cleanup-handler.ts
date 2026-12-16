import { cronReply as reply, refuseCronRequest } from './cron.js'

export interface SignUpCleanupStore {
  staleUserIds(maxRows: number): Promise<string[]>
  // false when the user was already gone.
  deleteUser(id: string): Promise<boolean>
}

// Its message is logged, so it must never hold user ids, emails or keys.
export class SignUpCleanupError extends Error {
  override name = 'SignUpCleanupError'
}

export const MAX_ROWS = 100
export const MAX_ROUNDS = 5

export async function handleSignUpCleanup(
  request: Request,
  openStore: () => SignUpCleanupStore,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Response> {
  const refused = refuseCronRequest(request, env, 'sign-up cleanup')
  if (refused) return refused

  let removed = 0
  try {
    const store = openStore()
    for (let round = 1; ; round++) {
      const ids = await store.staleUserIds(MAX_ROWS)
      const before = removed
      for (const id of ids) {
        if (await store.deleteUser(id)) removed++
      }
      if (ids.length < MAX_ROWS || removed === before) break
      if (round === MAX_ROUNDS) {
        console.warn(`sign-up cleanup stopped after ${round} rounds; the rest waits for tomorrow`)
        break
      }
    }
  } catch (cause) {
    const detail = cause instanceof SignUpCleanupError ? cause.message : 'unexpected error'
    console.error(`sign-up cleanup failed after removing ${removed} sign-ups: ${detail}`)
    return reply({ error: 'cleanup_failed', removed }, 500)
  }
  return reply({ removed })
}
