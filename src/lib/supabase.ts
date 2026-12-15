import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// VITE_* for local .env files; NEXT_PUBLIC_* as Vercel's Supabase integration sets them.
// Read each name from import.meta.env directly: using the object as a whole would
// make Vite bundle every exposed variable, not just these.
const url = import.meta.env.VITE_SUPABASE_URL || import.meta.env.NEXT_PUBLIC_SUPABASE_URL
const key =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

/** True once the Supabase URL and publishable key are set (see .env.example). */
export const isSupabaseConfigured = Boolean(url && key)

let client: SupabaseClient | null = null

/**
 * The shared Supabase client. Throws a clear error if the env vars are missing,
 * so a misconfigured deploy fails loudly instead of making requests to nowhere.
 */
export function getSupabase(): SupabaseClient {
  if (!url || !key) {
    throw new Error(
      "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, or the NEXT_PUBLIC_SUPABASE_* values from Vercel's Supabase integration (see .env.example).",
    )
  }
  client ??= createClient(url, key)
  return client
}
