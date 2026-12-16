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
export const MAX_FAILURES_IN_A_ROW = 3

function failureDetail(cause: unknown): string {
  return cause instanceof SignUpCleanupError ? cause.message : 'unexpected error'
}

export async function handleSignUpCleanup(
  request: Request,
  openStore: () => SignUpCleanupStore,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Response> {
  const refused = refuseCronRequest(request, env, 'sign-up cleanup')
  if (refused) return refused

  let removed = 0
  const failedIds = new Set<string>()
  let failedInARow = 0
  let lastFailure = ''
  try {
    const store = openStore()
    rounds: for (let round = 1; ; round++) {
      const ids = await store.staleUserIds(MAX_ROWS)
      const before = removed
      for (const id of ids) {
        if (failedIds.has(id)) continue
        try {
          if (await store.deleteUser(id)) removed++
          failedInARow = 0
        } catch (cause) {
          failedIds.add(id)
          failedInARow++
          lastFailure = failureDetail(cause)
          if (failedInARow === MAX_FAILURES_IN_A_ROW) {
            console.error(`sign-up cleanup stopped after ${failedInARow} failures in a row`)
            break rounds
          }
        }
      }
      if (ids.length < MAX_ROWS || removed === before) break
      if (round === MAX_ROUNDS) {
        console.warn(`sign-up cleanup stopped after ${round} rounds; the rest waits for tomorrow`)
        break
      }
    }
  } catch (cause) {
    const failed = failedIds.size
    console.error(
      `sign-up cleanup failed after removing ${removed} sign-ups (${failed} failed): ${failureDetail(cause)}`,
    )
    return reply({ error: 'cleanup_failed', removed, failed }, 500)
  }
  const failed = failedIds.size
  if (failed > 0) {
    console.error(
      `sign-up cleanup removed ${removed} sign-ups; ${failed} failed, last: ${lastFailure}`,
    )
    return reply({ error: 'cleanup_failed', removed, failed }, 500)
  }
  return reply({ removed })
}
