import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { safeRedirect } from './auth'

// An interface so tests can swap in a fake.
export interface AuthBackend {
  // Supabase keeps the session in localStorage, so it survives a reload.
  getSession(): Promise<Session | null>
  onChange(listener: (session: Session | null) => void): () => void
  // Fires when someone arrives signed in through a password reset link.
  onPasswordRecovery(listener: () => void): () => void
  // An identifier without "@" is a username, signed in through /api/sign-in.
  signIn(identifier: string, password: string): Promise<{ error: string | null }>
  sendSignInLink(email: string, next: string): Promise<{ error: string | null }>
  resetPassword(email: string): Promise<{ error: string | null }>
  updatePassword(password: string): Promise<UpdatePasswordResult>
  signUp(input: SignUpInput): Promise<SignUpResult>
  signOut(): Promise<{ error: string | null }>
  isUsernameTaken(username: string): Promise<boolean>
}

export interface SignUpInput {
  email: string
  password: string
  username: string
}

export type SignUpResult = { error: string } | { error: null; needsConfirmation: boolean }

// expired: the reset link's session is gone, so they need a new link.
export type UpdatePasswordResult = { error: null } | { error: string; expired: boolean }

const GENERIC_ERROR = 'Something went wrong. Try again.'
const NETWORK_ERROR = 'Couldn’t reach the server. Check your connection and try again.'
const USERNAME_MISMATCH = "That username and password don't match. Check them and try again."

// Supabase may answer the first three for an email with no account. Only a real account hits the
// per-email send limit, so it must look the same, or it would reveal the account.
const SAME_AS_SENT = new Set([
  'otp_disabled',
  'user_not_found',
  'signup_disabled',
  'over_email_send_rate_limit',
])

const SESSION_GONE = new Set([
  'session_not_found',
  'session_expired',
  'refresh_token_not_found',
  'refresh_token_already_used',
])

interface SignInReply {
  access_token?: unknown
  refresh_token?: unknown
  error?: unknown
}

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
    case 'same_password':
      return 'That’s already your password. Choose a different one.'
    case 'reauthentication_needed':
      return 'Sign in again before changing your password.'
  }
  if (error.status === 429) return 'Too many tries. Wait a minute and try again.'
  // Supabase reports a request that never got an answer as status 0.
  if (error.status === 0) return NETWORK_ERROR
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

    onPasswordRecovery(listener) {
      const { data } = client.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') listener()
      })
      return () => data.subscription.unsubscribe()
    },

    async signIn(identifier, password) {
      if (identifier.includes('@')) {
        const { error } = await client.auth.signInWithPassword({ email: identifier, password })
        return { error: error ? friendlyAuthError(error) : null }
      }
      let response: Response
      try {
        response = await fetch('/api/sign-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: identifier, password }),
        })
      } catch {
        return { error: NETWORK_ERROR }
      }
      const reply = (await response.json().catch(() => null)) as SignInReply | null
      const { access_token, refresh_token, error } = reply ?? {}
      if (!response.ok || typeof access_token !== 'string' || typeof refresh_token !== 'string') {
        if (error === 'invalid_credentials') return { error: USERNAME_MISMATCH }
        const code = typeof error === 'string' ? error : undefined
        return { error: friendlyAuthError({ code, status: response.status }) }
      }
      const session = await client.auth.setSession({ access_token, refresh_token })
      return { error: session.error ? friendlyAuthError(session.error) : null }
    },

    async sendSignInLink(email, next) {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/sign-in?next=${encodeURIComponent(safeRedirect(next))}`,
        },
      })
      if (!error || (error.code && SAME_AS_SENT.has(error.code))) return { error: null }
      return { error: friendlyAuthError(error) }
    },

    async resetPassword(email) {
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (!error || (error.code && SAME_AS_SENT.has(error.code))) return { error: null }
      return { error: friendlyAuthError(error) }
    },

    async updatePassword(password) {
      const { error } = await client.auth.updateUser({ password })
      if (!error) return { error: null }
      if (
        error.name === 'AuthSessionMissingError' ||
        (error.code && SESSION_GONE.has(error.code))
      ) {
        // The server no longer knows this session, so drop it here too.
        await client.auth.signOut({ scope: 'local' })
        return { error: 'This reset link has expired. Ask for a new one.', expired: true }
      }
      return { error: friendlyAuthError(error), expired: false }
    },

    async signUp({ email, password, username }) {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          // Read by the sign-up trigger to create the profile.
          data: { username },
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
