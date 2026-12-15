import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { fakeSession } from '../test/fake-auth'
import { friendlyAuthError, supabaseAuthBackend } from './auth-backend'
import { safeRedirect } from './auth'

type Result = { data: unknown; error: unknown }

function fakeClient() {
  const unsubscribe = vi.fn<() => void>()
  const maybeSingle = vi.fn<() => Promise<Result>>(async () => ({ data: null, error: null }))
  const eq = vi.fn<(column: string, value: string) => unknown>(() => ({ maybeSingle }))
  const select = vi.fn<(columns: string) => unknown>(() => ({ eq }))
  const from = vi.fn<(table: string) => unknown>(() => ({ select }))
  const auth = {
    getSession: vi.fn<() => Promise<Result>>(async () => ({
      data: { session: fakeSession() },
      error: null,
    })),
    onAuthStateChange: vi.fn<(listener: (event: string, session: unknown) => void) => unknown>(
      () => ({ data: { subscription: { unsubscribe } } }),
    ),
    signInWithPassword: vi.fn<(input: unknown) => Promise<Result>>(async () => ({
      data: {},
      error: null,
    })),
    signUp: vi.fn<(input: unknown) => Promise<Result>>(async () => ({
      data: { session: null, user: {} },
      error: null,
    })),
    signOut: vi.fn<() => Promise<{ error: unknown }>>(async () => ({ error: null })),
  }
  const client = { auth, from } as unknown as SupabaseClient
  return { client, auth, from, select, eq, maybeSingle, unsubscribe }
}

describe('supabaseAuthBackend', () => {
  it('reads the saved session', async () => {
    const { client } = fakeClient()
    expect(await supabaseAuthBackend(client).getSession()).toEqual(fakeSession())
  })

  it('passes sign-in changes on, and stops listening when asked', () => {
    const { client, auth, unsubscribe } = fakeClient()
    const listener = vi.fn<(session: unknown) => void>()
    const stop = supabaseAuthBackend(client).onChange(listener)
    auth.onAuthStateChange.mock.calls[0][0]('SIGNED_IN', fakeSession())
    expect(listener).toHaveBeenCalledWith(fakeSession())
    stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('signs in with email and password, and explains a wrong password', async () => {
    const { client, auth } = fakeClient()
    const backend = supabaseAuthBackend(client)
    expect(await backend.signIn('ada@example.com', 'pw')).toEqual({ error: null })
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'ada@example.com',
      password: 'pw',
    })
    auth.signInWithPassword.mockResolvedValueOnce({
      data: {},
      error: { code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 },
    })
    expect((await backend.signIn('ada@example.com', 'nope')).error).toMatch(/don't match/)
  })

  it('sends the username and name for the profile, and says when email confirmation is needed', async () => {
    const { client, auth } = fakeClient()
    const result = await supabaseAuthBackend(client).signUp({
      email: 'ada@example.com',
      password: 'bakes4ever',
      username: 'ada',
      displayName: 'Ada',
    })
    expect(result).toEqual({ error: null, needsConfirmation: true })
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'ada@example.com',
      password: 'bakes4ever',
      options: {
        data: { username: 'ada', display_name: 'Ada' },
        emailRedirectTo: `${window.location.origin}/`,
      },
    })
  })

  it('says no confirmation is needed when sign-up returns a session', async () => {
    const { client, auth } = fakeClient()
    auth.signUp.mockResolvedValueOnce({
      data: { session: fakeSession(), user: {} },
      error: null,
    })
    const result = await supabaseAuthBackend(client).signUp({
      email: 'ada@example.com',
      password: 'bakes4ever',
      username: 'ada',
      displayName: 'Ada',
    })
    expect(result).toEqual({ error: null, needsConfirmation: false })
  })

  it('explains a sign-up error', async () => {
    const { client, auth } = fakeClient()
    auth.signUp.mockResolvedValueOnce({
      data: { session: null, user: {} },
      error: { code: 'weak_password', message: 'weak', status: 422 },
    })
    const result = await supabaseAuthBackend(client).signUp({
      email: 'ada@example.com',
      password: 'x',
      username: 'ada',
      displayName: 'Ada',
    })
    expect(result.error).toMatch(/stronger password/)
  })

  it('signs out', async () => {
    const { client, auth } = fakeClient()
    const backend = supabaseAuthBackend(client)
    expect(await backend.signOut()).toEqual({ error: null })
    auth.signOut.mockResolvedValueOnce({ error: { message: 'network' } })
    expect((await backend.signOut()).error).toMatch(/Try again/)
  })

  it('checks whether a username is taken, and lets sign-up go ahead if the check fails', async () => {
    const { client, from, select, eq, maybeSingle } = fakeClient()
    const backend = supabaseAuthBackend(client)
    expect(await backend.isUsernameTaken('ada')).toBe(false)
    expect(from).toHaveBeenCalledWith('profiles')
    expect(select).toHaveBeenCalledWith('id')
    expect(eq).toHaveBeenCalledWith('username', 'ada')
    maybeSingle.mockResolvedValueOnce({ data: { id: 'x' }, error: null })
    expect(await backend.isUsernameTaken('ada')).toBe(true)
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
    expect(await backend.isUsernameTaken('ada')).toBe(false)
  })
})

describe('friendlyAuthError', () => {
  it.each([
    ['email_not_confirmed', /Confirm your email/],
    ['user_already_exists', /already an account/],
    ['over_request_rate_limit', /Too many tries/],
    ['something_new', /Something went wrong/],
  ])('explains %s', (code, expected) => {
    expect(friendlyAuthError({ code })).toMatch(expected)
  })

  it('treats any 429 as too many tries', () => {
    expect(friendlyAuthError({ status: 429 })).toMatch(/Too many tries/)
  })
})

describe('safeRedirect', () => {
  it.each([
    ['/add', '/add'],
    ['/u/ada?tab=desserts#top', '/u/ada?tab=desserts#top'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['https://evil.example', '/'],
    ['/sign-in', '/'],
    [undefined, '/'],
    [42, '/'],
  ])('sends %j to %s', (from, expected) => {
    expect(safeRedirect(from)).toBe(expected)
  })
})
