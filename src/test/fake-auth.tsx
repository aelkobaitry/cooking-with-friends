import type { Session } from '@supabase/supabase-js'
import { StrictMode } from 'react'
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import type { AuthBackend } from '../lib/auth-backend'
import { AuthProvider } from '../lib/auth'
import type { DataBackend } from '../lib/data'
import { DataProvider } from '../lib/data-context'
import { routes } from '../routes'

export function fakeSession(email = 'ada@example.com'): Session {
  return {
    access_token: 'access',
    refresh_token: 'refresh',
    expires_in: 3600,
    token_type: 'bearer',
    user: {
      id: '00000000-0000-0000-0000-000000000001',
      email,
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: '2026-12-15T00:00:00Z',
    },
  }
}

export function fakeAuth(saved: Session | null = null) {
  let session = saved
  const listeners = new Set<(session: Session | null) => void>()
  const recoveryListeners = new Set<() => void>()
  const setSession = (next: Session | null) => {
    session = next
    for (const listener of listeners) listener(next)
  }
  const recover = (next: Session = fakeSession()) => {
    setSession(next)
    for (const listener of recoveryListeners) listener()
  }
  const backend = {
    getSession: vi.fn<AuthBackend['getSession']>(async () => session),
    onChange: vi.fn<AuthBackend['onChange']>((listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    onPasswordRecovery: vi.fn<AuthBackend['onPasswordRecovery']>((listener) => {
      recoveryListeners.add(listener)
      return () => recoveryListeners.delete(listener)
    }),
    signIn: vi.fn<AuthBackend['signIn']>(async (identifier) => {
      setSession(fakeSession(identifier.includes('@') ? identifier : `${identifier}@example.com`))
      return { error: null }
    }),
    sendSignInLink: vi.fn<AuthBackend['sendSignInLink']>(async () => ({ error: null })),
    resetPassword: vi.fn<AuthBackend['resetPassword']>(async () => ({ error: null })),
    updatePassword: vi.fn<AuthBackend['updatePassword']>(async () => ({ error: null })),
    signUp: vi.fn<AuthBackend['signUp']>(async () => ({ error: null, needsConfirmation: true })),
    resendConfirmation: vi.fn<AuthBackend['resendConfirmation']>(async () => ({ error: null })),
    signOut: vi.fn<AuthBackend['signOut']>(async () => {
      setSession(null)
      return { error: null }
    }),
    isUsernameTaken: vi.fn<AuthBackend['isUsernameTaken']>(async () => false),
  } satisfies AuthBackend
  return { backend, setSession, recover }
}

export function renderApp(
  path: string,
  backend: AuthBackend | null,
  data: DataBackend | null = null,
  { strict = false } = {},
) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const app = (
    <AuthProvider backend={backend}>
      <DataProvider data={data}>
        <RouterProvider router={router} />
      </DataProvider>
    </AuthProvider>
  )
  // Like main.tsx: StrictMode runs effects twice, which catches work done twice.
  const result = render(strict ? <StrictMode>{app}</StrictMode> : app)
  return { ...result, router }
}
