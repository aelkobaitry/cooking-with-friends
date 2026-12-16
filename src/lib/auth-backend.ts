import type { Session, SupabaseClient } from '@supabase/supabase-js'

// An interface so tests can swap in a fake.
export interface AuthBackend {
  // Supabase keeps the session in localStorage, so it survives a reload.
  getSession(): Promise<Session | null>
  onChange(listener: (session: Session | null) => void): () => void
  signIn(email: string, password: string): Promise<{ error: string | null }>
  signUp(input: SignUpInput): Promise<SignUpResult>
  signOut(): Promise<{ error: string | null }>
  isUsernameTaken(username: string): Promise<boolean>
}

export interface SignUpInput {
  email: string
  password: string
  username: string
  displayName: string
}

export type SignUpResult = { error: string } | { error: null; needsConfirmation: boolean }

const GENERIC_ERROR = 'Something went wrong. Try again.'

export function friendlyAuthError(error: { code?: string; message?: string; status?: number }) {
  switch (error.code) {
    case 'invalid_credentials':
      return "That email and password don't match. Check them and try again."
    case 'email_not_confirmed':
      return 'Confirm your email first. The link is in the email we sent you.'
    case 'user_already_exists':
    case 'email_exists':
      return 'There is already an account with this email. Sign in instead.'
    case 'weak_password':
      return 'Choose a stronger password: at least 8 characters, with letters and numbers.'
    case 'email_address_invalid':
      return 'Check the email address. It doesn’t look right.'
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'Too many tries. Wait a minute and try again.'
    case 'signup_disabled':
      return 'New accounts are turned off right now.'
  }
  if (error.status === 429) return 'Too many tries. Wait a minute and try again.'
  return GENERIC_ERROR
}

export function supabaseAuthBackend(client: SupabaseClient): AuthBackend {
  return {
    async getSession() {
      const { data, error } = await client.auth.getSession()
      return error ? null : data.session
    },

    onChange(listener) {
      const { data } = client.auth.onAuthStateChange((_event, session) => listener(session))
      return () => data.subscription.unsubscribe()
    },

    async signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password })
      return { error: error ? friendlyAuthError(error) : null }
    },

    async signUp({ email, password, username, displayName }) {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          // Read by the sign-up trigger to create the profile.
          data: { username, display_name: displayName },
          emailRedirectTo: `${window.location.origin}/`,
        },
      })
      if (error) return { error: friendlyAuthError(error) }
      // No session means Supabase sent a confirmation email instead of signing in.
      return { error: null, needsConfirmation: data.session === null }
    },

    async signOut() {
      const { error } = await client.auth.signOut()
      return { error: error ? GENERIC_ERROR : null }
    },

    async isUsernameTaken(username) {
      const { data, error } = await client
        .from('profiles')
        .select('id')
        .eq('username', username)
        .maybeSingle()
      // On error, let sign-up go ahead: the sign-up trigger renames a taken username instead of failing.
      return !error && data !== null
    },
  }
}
