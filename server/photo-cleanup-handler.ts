import { cronReply as reply, refuseCronRequest } from './cron.js'

export interface PhotoFile {
  bucket: string
  name: string
}

export interface PhotoCleanupStore {
  unusedFiles(maxRows: number): Promise<PhotoFile[]>
  remove(bucket: string, names: string[]): Promise<number>
}

// Its message is logged, so it must never hold file names or keys.
export class PhotoCleanupError extends Error {
  override name = 'PhotoCleanupError'
}

// PostgREST's default max_rows; a lower server cap only ends each run after one round.
export const MAX_ROWS = 1000
export const BATCH_SIZE = 100
export const MAX_ROUNDS = 5

export async function handlePhotoCleanup(
  request: Request,
  openStore: () => PhotoCleanupStore,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Response> {
  const refused = refuseCronRequest(request, env, 'photo cleanup')
  if (refused) return refused

  let removed = 0
  try {
    const store = openStore()
    for (let round = 1; ; round++) {
      const files = await store.unusedFiles(MAX_ROWS)
      const byBucket = new Map<string, string[]>()
      for (const file of files) {
        const names = byBucket.get(file.bucket)
        if (names) names.push(file.name)
        else byBucket.set(file.bucket, [file.name])
      }
      const before = removed
      for (const [bucket, names] of byBucket) {
        for (let i = 0; i < names.length; i += BATCH_SIZE) {
          removed += await store.remove(bucket, names.slice(i, i + BATCH_SIZE))
        }
      }
      if (files.length < MAX_ROWS || removed === before) break
      if (round === MAX_ROUNDS) {
        console.warn(`photo cleanup stopped after ${round} rounds; the rest waits for tomorrow`)
        break
      }
    }
  } catch (cause) {
    const detail = cause instanceof PhotoCleanupError ? cause.message : 'unexpected error'
    console.error(`photo cleanup failed after removing ${removed} files: ${detail}`)
    return reply({ error: 'cleanup_failed', removed }, 500)
  }
  return reply({ removed })
}
