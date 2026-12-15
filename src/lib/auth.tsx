import type { Session, User } from '@supabase/supabase-js'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AuthBackend } from './auth-backend'

export type AuthStatus =
  /** Supabase isn't configured, so nobody can sign in (local dev without .env). */
  | 'unavailable'
  /** Still reading the saved session. */
  | 'loading'
  | 'signed-out'
  | 'signed-in'

export interface Auth {
  status: AuthStatus
  session: Session | null
  user: User | null
  /** Null when status is 'unavailable'. */
  backend: AuthBackend | null
}

const AuthContext = createContext<Auth | null>(null)

/** Keeps track of who is signed in, for every screen below it. */
export function AuthProvider({
  backend,
  children,
}: {
  backend: AuthBackend | null
  children: ReactNode
}) {
  // undefined: not known yet; null: signed out.
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    if (!backend) return
    let active = true
    // A change event wins over the first read, since it is newer.
    let changed = false
    const stop = backend.onChange((next) => {
      changed = true
      if (active) setSession(next)
    })
    backend.getSession().then(
      (saved) => {
        if (active && !changed) setSession(saved)
      },
      () => {
        if (active && !changed) setSession(null)
      },
    )
    return () => {
      active = false
      stop()
    }
  }, [backend])

  const status: AuthStatus = !backend
    ? 'unavailable'
    : session === undefined
      ? 'loading'
      : session === null
        ? 'signed-out'
        : 'signed-in'

  const value: Auth = {
    status,
    session: session ?? null,
    user: session?.user ?? null,
    backend,
  }
  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth must be used inside <AuthProvider>.')
  return auth
}

/**
 * Where to go after signing in: the page they were sent away from, if it is a
 * path inside this app. Anything else (another site, `//evil.example`) goes to the feed.
 */
export function safeRedirect(from: unknown): string {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return '/'
  // Backslashes and control characters can turn "/…" into another site in a browser.
  // oxlint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(from)) return '/'
  if (from.startsWith('/sign-in') || from.startsWith('/sign-up')) return '/'
  return from
}
