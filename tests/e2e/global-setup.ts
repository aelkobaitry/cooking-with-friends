import { supabaseEnv } from './support.ts'

export default async function globalSetup() {
  const { url, publishableKey } = supabaseEnv()
  const response = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: publishableKey } })
  if (!response.ok) throw new Error(`Local Supabase auth answered ${response.status} at ${url}.`)
  const settings = (await response.json()) as { mailer_autoconfirm?: boolean }
  if (settings.mailer_autoconfirm !== false) {
    throw new Error(
      'Email confirmation is off in the local Supabase stack, so the sign-up test can’t confirm. ' +
        'Restart it with SUPABASE_AUTH_EMAIL_ENABLE_CONFIRMATIONS=true (see README, End-to-end tests).',
    )
  }
}
