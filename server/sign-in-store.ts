import { createClient } from '@supabase/supabase-js'
import type { SignInStore } from './sign-in-handler.js'

const SERVER_ONLY = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }

// The secret key bypasses RLS and is server only: never give it a VITE_ or NEXT_PUBLIC_ name.
export function supabaseSignInStore(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): SignInStore {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SECRET_KEY.')
  }
  const options = { auth: SERVER_ONLY, global: { fetch: fetchImpl } }
  const admin = createClient(url, key, options)

  return {
    async emailForUsername(username) {
      const { data, error } = await admin
        .from('profiles')
        .select('id')
        .eq('username', username)
        .maybeSingle<{ id: string }>()
      if (error) throw error
      if (!data) return null
      const found = await admin.auth.admin.getUserById(data.id)
      if (found.error) {
        if (found.error.status === 404) return null
        throw found.error
      }
      return found.data.user.email || null
    },

    async signIn(email, password) {
      // A fresh client per sign-in, so one person's session never reaches another request.
      const { data, error } = await createClient(url, key, options).auth.signInWithPassword({
        email,
        password,
      })
      if (error) {
        if (error.code === 'invalid_credentials') return 'invalid_credentials'
        if (error.code === 'email_not_confirmed') return 'email_not_confirmed'
        if (error.status === 429) return 'over_request_rate_limit'
        throw new Error(`Supabase sign-in failed: ${error.status} ${error.code ?? error.name}`)
      }
      if (!data.session) throw new Error('Supabase sign-in returned no session.')
      return { access_token: data.session.access_token, refresh_token: data.session.refresh_token }
    },
  }
}
