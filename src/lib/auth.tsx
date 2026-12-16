import type { Session, User } from '@supabase/supabase-js'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AuthBackend } from './auth-backend'

// 'unavailable': Supabase isn't configured (local dev without .env).
export type AuthStatus = 'unavailable' | 'loading' | 'signed-out' | 'signed-in'

export interface Auth {
  status: AuthStatus
  session: Session | null
  user: User | null
  backend: AuthBackend | null
}

const AuthContext = createContext<Auth | null>(null)

export function AuthProvider({
  backend,
  children,
}: {
  backend: AuthBackend | null
  children: ReactNode
}) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    if (!backend) return
    let active = true
    // A change event is newer than the first read, so it must win.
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

// Only paths inside this app, so a crafted link can't redirect to another site (`//evil.example`).
export function safeRedirect(from: unknown): string {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return '/'
  // Browsers can treat backslashes and control characters in "/…" as another site.
  // oxlint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(from)) return '/'
  if (from.startsWith('/sign-in') || from.startsWith('/sign-up')) return '/'
  return from
}

// Supabase puts a failed email link's error in the hash (query with PKCE), e.g. otp_expired;
// tokens that still left them signed out count as failed.
export function emailLinkFailed({ hash, search }: { hash: string; search: string }): boolean {
  const fragment = new URLSearchParams(hash.slice(1))
  const query = new URLSearchParams(search)
  return (
    ['error', 'error_code', 'access_token'].some((key) => fragment.has(key)) ||
    query.has('error') ||
    query.has('error_code')
  )
}
