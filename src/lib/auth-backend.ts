import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { safeRedirect } from './auth'

// An interface so tests can swap in a fake.
export interface AuthBackend {
  // Supabase keeps the session in localStorage, so it survives a reload.
  getSession(): Promise<Session | null>
  onChange(listener: (session: Session | null) => void): () => void
  onPasswordRecovery(listener: () => void): () => void
  // An identifier without "@" is a username, signed in through /api/sign-in.
  signIn(identifier: string, password: string): Promise<{ error: string | null }>
  sendSignInLink(email: string, next: string): Promise<{ error: string | null }>
  resetPassword(email: string): Promise<{ error: string | null }>
  updatePassword(password: string): Promise<UpdatePasswordResult>
  signUp(input: SignUpInput): Promise<SignUpResult>
  resendConfirmation(email: string): Promise<ResendResult>
  signOut(): Promise<{ error: string | null }>
  // null when it couldn't check.
  isUsernameTaken(username: string): Promise<boolean | null>
}

export interface SignUpInput {
  email: string
  password: string
  username: string
}

export type SignUpResult =
  | { error: string }
  // renamedTo: someone took the username between the check and the sign-up.
  | { error: null; needsConfirmation: boolean; renamedTo?: string }

export type ResendResult = { error: null } | { error: string; rateLimited: boolean }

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

// Answers Supabase may give for an address with no new account; the screen already covers that case.
const RESEND_SAME_AS_SENT = new Set(['user_not_found', 'email_exists', 'user_already_exists'])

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
      return 'Sign out, then use Forgot password? to get a reset link.'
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
          emailRedirectTo: confirmRedirect(),
        },
      })
      if (error) return { error: friendlyAuthError(error) }
      // No session means Supabase sent a confirmation email instead of signing in.
      const needsConfirmation = data.session === null
      // An email already registered comes back with no identities, or with the metadata of its first sign-up.
      const created =
        (data.user?.identities?.length ?? 0) > 0 && data.user?.user_metadata?.username === username
      if (!created || !data.user) return { error: null, needsConfirmation }
      const renamedTo = await usernameOf(client, data.user.id)
      if (renamedTo && renamedTo !== username) return { error: null, needsConfirmation, renamedTo }
      return { error: null, needsConfirmation }
    },

    async resendConfirmation(email) {
      const { error } = await client.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: confirmRedirect() },
      })
      if (!error || (error.code && RESEND_SAME_AS_SENT.has(error.code))) return { error: null }
      const rateLimited =
        error.status === 429 ||
        error.code === 'over_email_send_rate_limit' ||
        error.code === 'over_request_rate_limit'
      return { error: friendlyAuthError(error), rateLimited }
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
      return error ? null : data !== null
    },
  }
}

function confirmRedirect() {
  return `${window.location.origin}/`
}

async function usernameOf(client: SupabaseClient, id: string) {
  const { data, error } = await client
    .from('profiles')
    .select('username')
    .eq('id', id)
    .maybeSingle<{ username: string }>()
  return error ? null : (data?.username ?? null)
}
