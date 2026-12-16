import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeSession } from '../test/fake-auth'
import { friendlyAuthError, supabaseAuthBackend } from './auth-backend'
import { emailLinkFailed, safeRedirect } from './auth'

type Result = { data: unknown; error: unknown }

function newUser(username: string) {
  return { id: 'new-id', identities: [{ provider: 'email' }], user_metadata: { username } }
}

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
    signOut: vi.fn<(options?: unknown) => Promise<{ error: unknown }>>(async () => ({
      error: null,
    })),
    setSession: vi.fn<(tokens: unknown) => Promise<Result>>(async () => ({
      data: { session: fakeSession() },
      error: null,
    })),
    signInWithOtp: vi.fn<(input: unknown) => Promise<Result>>(async () => ({
      data: {},
      error: null,
    })),
    resetPasswordForEmail: vi.fn<(email: string, options: unknown) => Promise<Result>>(
      async () => ({ data: {}, error: null }),
    ),
    updateUser: vi.fn<(attributes: unknown) => Promise<Result>>(async () => ({
      data: { user: {} },
      error: null,
    })),
    resend: vi.fn<(credentials: unknown) => Promise<Result>>(async () => ({
      data: { user: null, session: null },
      error: null,
    })),
  }
  const client = { auth, from } as unknown as SupabaseClient
  return { client, auth, from, select, eq, maybeSingle, unsubscribe }
}

afterEach(() => {
  vi.restoreAllMocks()
})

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

  it('tells only about password recovery, and stops listening when asked', () => {
    const { client, auth, unsubscribe } = fakeClient()
    const listener = vi.fn<() => void>()
    const stop = supabaseAuthBackend(client).onPasswordRecovery(listener)
    const notify = auth.onAuthStateChange.mock.calls[0][0]
    notify('SIGNED_IN', fakeSession())
    expect(listener).not.toHaveBeenCalled()
    notify('PASSWORD_RECOVERY', fakeSession())
    expect(listener).toHaveBeenCalledOnce()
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

  it('signs in with a username through the server, then keeps the session it returns', async () => {
    const { client, auth } = fakeClient()
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ access_token: 'at', refresh_token: 'rt' }))
    expect(await supabaseAuthBackend(client).signIn('ada', 'pw')).toEqual({ error: null })
    expect(fetch).toHaveBeenCalledWith('/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"username":"ada","password":"pw"}',
    })
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'at', refresh_token: 'rt' })
    expect(auth.signInWithPassword).not.toHaveBeenCalled()
  })

  it.each([
    [
      Response.json({ error: 'invalid_credentials' }, { status: 401 }),
      /username and password don't match/,
    ],
    [Response.json({ error: 'email_not_confirmed' }, { status: 403 }), /Confirm your email/],
    [Response.json({ error: 'over_request_rate_limit' }, { status: 429 }), /Too many tries/],
    [new Response('<html>Bad gateway</html>', { status: 502 }), /Something went wrong/],
    [Response.json({ access_token: 'at' }), /Something went wrong/],
  ])('explains a failed username sign-in (%#)', async (response, expected) => {
    const { client, auth } = fakeClient()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response)
    expect((await supabaseAuthBackend(client).signIn('ada', 'pw')).error).toMatch(expected)
    expect(auth.setSession).not.toHaveBeenCalled()
  })

  it('says to check the connection when the username sign-in never reaches the server', async () => {
    const { client } = fakeClient()
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    expect((await supabaseAuthBackend(client).signIn('ada', 'pw')).error).toMatch(
      /Check your connection/,
    )
  })

  it('says so when the returned session can’t be kept', async () => {
    const { client, auth } = fakeClient()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ access_token: 'at', refresh_token: 'rt' }),
    )
    auth.setSession.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'bad jwt', status: 403 },
    })
    expect((await supabaseAuthBackend(client).signIn('ada', 'pw')).error).toMatch(/Try again/)
  })

  it('emails a sign-in link to existing accounts only, coming back to the next page', async () => {
    const { client, auth } = fakeClient()
    expect(
      await supabaseAuthBackend(client).sendSignInLink('ada@example.com', '/u/ada?tab=x'),
    ).toEqual({
      error: null,
    })
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'ada@example.com',
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/sign-in?next=%2Fu%2Fada%3Ftab%3Dx`,
      },
    })
  })

  it('never puts another site in the link', async () => {
    const { client, auth } = fakeClient()
    await supabaseAuthBackend(client).sendSignInLink('ada@example.com', '//evil.example')
    expect(auth.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          emailRedirectTo: `${window.location.origin}/sign-in?next=%2F`,
        }),
      }),
    )
  })

  it('answers the same whether or not there is an account for the email', async () => {
    const { client, auth } = fakeClient()
    auth.signInWithOtp.mockResolvedValueOnce({
      data: {},
      error: { code: 'otp_disabled', message: 'Signups not allowed for otp', status: 422 },
    })
    expect(await supabaseAuthBackend(client).sendSignInLink('nobody@example.com', '/')).toEqual({
      error: null,
    })
  })

  it('answers a real account’s per-email send limit the same as an email with no account', async () => {
    const { client, auth } = fakeClient()
    const backend = supabaseAuthBackend(client)
    auth.signInWithOtp.mockResolvedValueOnce({
      data: {},
      error: { code: 'otp_disabled', message: 'Signups not allowed for otp', status: 422 },
    })
    const unknown = await backend.sendSignInLink('nobody@example.com', '/')
    auth.signInWithOtp.mockResolvedValueOnce({
      data: {},
      error: {
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 60 seconds.',
        status: 429,
      },
    })
    const known = await backend.sendSignInLink('ada@example.com', '/')
    expect(known).toEqual(unknown)
    expect(known).toEqual({ error: null })
  })

  it.each([
    [{ code: 'over_request_rate_limit', message: 'rate', status: 429 }, /Too many tries/],
    [{ message: 'Failed to fetch', status: 0 }, /Check your connection/],
    [{ code: 'unexpected_failure', message: 'boom', status: 500 }, /Something went wrong/],
  ])('explains a link that couldn’t be sent (%#)', async (error, expected) => {
    const { client, auth } = fakeClient()
    auth.signInWithOtp.mockResolvedValueOnce({ data: {}, error })
    expect(
      (await supabaseAuthBackend(client).sendSignInLink('ada@example.com', '/')).error,
    ).toMatch(expected)
  })

  it('emails a password reset link that comes back to the reset screen', async () => {
    const { client, auth } = fakeClient()
    expect(await supabaseAuthBackend(client).resetPassword('ada@example.com')).toEqual({
      error: null,
    })
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
      redirectTo: `${window.location.origin}/reset-password`,
    })
  })

  it.each([
    { code: 'user_not_found', message: 'User not found', status: 404 },
    {
      code: 'over_email_send_rate_limit',
      message: 'For security purposes, you can only request this after 60 seconds.',
      status: 429,
    },
  ])('answers a reset the same whether or not there is an account ($code)', async (error) => {
    const { client, auth } = fakeClient()
    auth.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error })
    expect(await supabaseAuthBackend(client).resetPassword('ada@example.com')).toEqual({
      error: null,
    })
  })

  it.each([
    [{ code: 'over_request_rate_limit', message: 'rate', status: 429 }, /Too many tries/],
    [{ message: 'Failed to fetch', status: 0 }, /Check your connection/],
    [{ code: 'email_address_invalid', message: 'invalid', status: 400 }, /Check the email/],
  ])('explains a reset link that couldn’t be sent (%#)', async (error, expected) => {
    const { client, auth } = fakeClient()
    auth.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error })
    expect((await supabaseAuthBackend(client).resetPassword('ada@example.com')).error).toMatch(
      expected,
    )
  })

  it('saves a new password', async () => {
    const { client, auth } = fakeClient()
    expect(await supabaseAuthBackend(client).updatePassword('bakes5ever')).toEqual({
      error: null,
    })
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'bakes5ever' })
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it.each([
    [{ code: 'same_password', message: 'same', status: 422 }, /already your password/],
    [{ code: 'weak_password', message: 'weak', status: 422 }, /stronger password/],
    [{ code: 'reauthentication_needed', message: 'reauth', status: 400 }, /Forgot password\?/],
    [{ message: 'Failed to fetch', status: 0 }, /Check your connection/],
  ])('explains a new password that wasn’t saved (%#)', async (error, expected) => {
    const { client, auth } = fakeClient()
    auth.updateUser.mockResolvedValueOnce({ data: { user: null }, error })
    const result = await supabaseAuthBackend(client).updatePassword('bakes5ever')
    expect(result).toEqual({ error: expect.stringMatching(expected), expired: false })
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 },
    { name: 'AuthApiError', code: 'session_not_found', message: 'gone', status: 403 },
    { name: 'AuthApiError', code: 'session_expired', message: 'gone', status: 403 },
    { name: 'AuthApiError', code: 'refresh_token_not_found', message: 'gone', status: 400 },
    { name: 'AuthApiError', code: 'refresh_token_already_used', message: 'gone', status: 400 },
  ])('treats a lost session ($name $code) as an expired link, and drops it', async (error) => {
    const { client, auth } = fakeClient()
    auth.updateUser.mockResolvedValueOnce({ data: { user: null }, error })
    expect(await supabaseAuthBackend(client).updatePassword('bakes5ever')).toEqual({
      error: 'This reset link has expired. Ask for a new one.',
      expired: true,
    })
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('sends the username for the profile, and says when email confirmation is needed', async () => {
    const { client, auth } = fakeClient()
    const result = await supabaseAuthBackend(client).signUp({
      email: 'ada@example.com',
      password: 'bakes4ever',
      username: 'ada',
    })
    expect(result).toEqual({ error: null, needsConfirmation: true })
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'ada@example.com',
      password: 'bakes4ever',
      options: {
        data: { username: 'ada' },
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

  it('checks whether a username is taken, and says when it couldn’t check', async () => {
    const { client, from, select, eq, maybeSingle } = fakeClient()
    const backend = supabaseAuthBackend(client)
    expect(await backend.isUsernameTaken('ada')).toBe(false)
    expect(from).toHaveBeenCalledWith('profiles')
    expect(select).toHaveBeenCalledWith('id')
    expect(eq).toHaveBeenCalledWith('username', 'ada')
    maybeSingle.mockResolvedValueOnce({ data: { id: 'x' }, error: null })
    expect(await backend.isUsernameTaken('ada')).toBe(true)
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
    expect(await backend.isUsernameTaken('ada')).toBeNull()
  })

  it('says when sign-up gave the profile a different username than the one chosen', async () => {
    const { client, auth, select, eq, maybeSingle } = fakeClient()
    const input = { email: 'ada@example.com', password: 'bakes4ever', username: 'ada' }
    auth.signUp.mockResolvedValue({ data: { session: null, user: newUser('ada') }, error: null })
    const backend = supabaseAuthBackend(client)

    maybeSingle.mockResolvedValueOnce({ data: { username: 'user_abc' }, error: null })
    expect(await backend.signUp(input)).toEqual({
      error: null,
      needsConfirmation: true,
      renamedTo: 'user_abc',
    })
    expect(select).toHaveBeenCalledWith('username')
    expect(eq).toHaveBeenCalledWith('id', 'new-id')

    maybeSingle.mockResolvedValueOnce({ data: { username: 'ada' }, error: null })
    expect(await backend.signUp(input)).toEqual({ error: null, needsConfirmation: true })
    maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    expect(await backend.signUp(input)).toEqual({ error: null, needsConfirmation: true })
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
    expect(await backend.signUp(input)).toEqual({ error: null, needsConfirmation: true })
  })

  it.each([
    ['comes back with no identities', { ...newUser('ada'), identities: [] }],
    ['still holds its first sign-up’s username', newUser('grace')],
  ])('says nothing about the profile of an email already signed up that %s', async (_, user) => {
    const { client, auth, from } = fakeClient()
    auth.signUp.mockResolvedValueOnce({ data: { session: null, user }, error: null })
    const result = await supabaseAuthBackend(client).signUp({
      email: 'ada@example.com',
      password: 'bakes4ever',
      username: 'ada',
    })
    expect(result).toEqual({ error: null, needsConfirmation: true })
    expect(from).not.toHaveBeenCalled()
  })

  it('sends the confirmation email again, back to the same place as sign-up', async () => {
    const { client, auth } = fakeClient()
    expect(await supabaseAuthBackend(client).resendConfirmation('ada@example.com')).toEqual({
      error: null,
    })
    expect(auth.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: 'ada@example.com',
      options: { emailRedirectTo: `${window.location.origin}/` },
    })
  })

  it.each([
    { code: 'over_email_send_rate_limit', status: 429, expected: /Wait a minute/, limited: true },
    { code: 'over_request_rate_limit', status: 429, expected: /Wait a minute/, limited: true },
    { code: undefined, status: 429, expected: /Wait a minute/, limited: true },
    { code: undefined, status: 0, expected: /Check your connection/, limited: false },
  ])('explains a failed resend ($code $status)', async ({ code, status, expected, limited }) => {
    const { client, auth } = fakeClient()
    auth.resend.mockResolvedValueOnce({ data: {}, error: { code, status, message: 'x' } })
    const result = await supabaseAuthBackend(client).resendConfirmation('ada@example.com')
    expect(result.error).toMatch(expected)
    expect(result).toHaveProperty('rateLimited', limited)
  })

  it.each([
    { code: 'user_not_found', status: 404 },
    { code: 'email_exists', status: 422 },
  ])('answers $code as sent, like the check-email screen does', async ({ code, status }) => {
    const { client, auth } = fakeClient()
    auth.resend.mockResolvedValueOnce({ data: {}, error: { code, status, message: 'x' } })
    const { error } = await supabaseAuthBackend(client).resendConfirmation('ada@example.com')
    expect(error).toBeNull()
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

describe('emailLinkFailed', () => {
  it.each([
    ['#error=access_denied&error_code=otp_expired', '', true],
    ['#access_token=x&type=magiclink', '', true],
    ['', '?error=access_denied&next=%2F', true],
    ['', '?error_code=otp_expired', true],
    ['#comments', '?next=%2Fadd', false],
    ['', '', false],
  ])('hash %j, query %j: %s', (hash, search, expected) => {
    expect(emailLinkFailed({ hash, search })).toBe(expected)
  })
})
