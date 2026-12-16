import { createClient } from '@supabase/supabase-js'
import { PhotoCleanupError, type PhotoCleanupStore } from './photo-cleanup-handler.js'

interface UnusedFileRow {
  bucket_id: string
  name: string
}

function failure(what: string, error: { status?: unknown; code?: unknown }): PhotoCleanupError {
  const detail = [error.status, error.code].filter((part) => part != null && part !== '').join(' ')
  return new PhotoCleanupError(`${what} failed${detail ? `: ${detail}` : ''}`)
}

// The secret key bypasses RLS and is server only: never give it a VITE_ or NEXT_PUBLIC_ name.
export function supabasePhotoCleanupStore(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): PhotoCleanupStore {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new PhotoCleanupError('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SECRET_KEY.')
  }
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchImpl },
  })

  return {
    async unusedFiles(maxRows) {
      const { data, error } = await admin.rpc('unused_photo_files', { max_rows: maxRows })
      if (error) throw failure('Listing unused photos', error)
      return (data as UnusedFileRow[]).map((row) => ({ bucket: row.bucket_id, name: row.name }))
    },

    async remove(bucket, names) {
      const { data, error } = await admin.storage.from(bucket).remove(names)
      if (error) throw failure(`Removing photos from ${bucket}`, error)
      return data.length
    },
  }
}
