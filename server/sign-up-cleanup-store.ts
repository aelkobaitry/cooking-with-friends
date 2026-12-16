import { createClient } from '@supabase/supabase-js'
import { SignUpCleanupError, type SignUpCleanupStore } from './sign-up-cleanup-handler.js'

function failure(what: string, error: { status?: unknown; code?: unknown }): SignUpCleanupError {
  const detail = [error.status, error.code].filter((part) => part != null && part !== '').join(' ')
  return new SignUpCleanupError(`${what} failed${detail ? `: ${detail}` : ''}`)
}

// The secret key bypasses RLS and is server only: never give it a VITE_ or NEXT_PUBLIC_ name.
export function supabaseSignUpCleanupStore(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): SignUpCleanupStore {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new SignUpCleanupError('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SECRET_KEY.')
  }
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchImpl },
  })

  return {
    async staleUserIds(maxRows) {
      const { data, error } = await admin.rpc('stale_unconfirmed_users', { max_rows: maxRows })
      if (error) throw failure('Listing unconfirmed sign-ups', error)
      return (data as { id: string }[]).map((row) => row.id)
    },

    async deleteUser(id) {
      const { error } = await admin.auth.admin.deleteUser(id)
      if (!error) return true
      if (error.status === 404) return false
      throw failure('Deleting an unconfirmed sign-up', error)
    },
  }
}
