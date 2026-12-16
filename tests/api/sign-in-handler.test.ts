// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { handleSignIn, NO_ACCOUNT_EMAIL, type SignInStore } from '../../server/sign-in-handler.js'

const EMAIL = 'ada.private@example.com'

function fakeStore(overrides: Partial<SignInStore> = {}) {
  const store = {
    emailForUsername: vi.fn<SignInStore['emailForUsername']>(async (username) =>
      username === 'ada' ? EMAIL : null,
    ),
    signIn: vi.fn<SignInStore['signIn']>(async (email, password) =>
      email === EMAIL && password === 'bakes4ever'
        ? { access_token: 'access-1', refresh_token: 'refresh-1' }
        : 'invalid_credentials',
    ),
    ...overrides,
  }
  return store
}

function request(body: unknown, init: RequestInit = {}) {
  return new Request('https://example.test/api/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  })
}

async function read(res: Response) {
  return { status: res.status, body: await res.text(), cache: res.headers.get('cache-control') }
}

describe('POST /api/sign-in', () => {
  it('signs in by username and answers with only the session tokens', async () => {
    const store = fakeStore()
    const res = await handleSignIn(request({ username: ' Ada ', password: 'bakes4ever' }), store)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ access_token: 'access-1', refresh_token: 'refresh-1' })
    expect(text).not.toContain(EMAIL)
    expect(store.emailForUsername).toHaveBeenCalledWith('ada')
    expect(store.signIn).toHaveBeenCalledWith(EMAIL, 'bakes4ever')
  })

  it('answers an unknown username exactly like a wrong password', async () => {
    const unknown = await read(
      await handleSignIn(request({ username: 'nobody', password: 'bakes4ever' }), fakeStore()),
    )
    const wrong = await read(
      await handleSignIn(request({ username: 'ada', password: 'wrong' }), fakeStore()),
    )
    expect(unknown).toEqual({
      status: 401,
      body: '{"error":"invalid_credentials"}',
      cache: 'no-store',
    })
    expect(wrong).toEqual(unknown)
  })

  it('never looks up a username that could not exist, but still asks Supabase', async () => {
    const store = fakeStore()
    const res = await handleSignIn(request({ username: 'a%b', password: 'pw' }), store)
    expect(await read(res)).toMatchObject({ status: 401, body: '{"error":"invalid_credentials"}' })
    expect(store.emailForUsername).not.toHaveBeenCalled()
    expect(store.signIn).toHaveBeenCalledExactlyOnceWith(NO_ACCOUNT_EMAIL, 'pw')
  })

  it('asks Supabase for an unknown username too, with an address no account can have', async () => {
    const store = fakeStore()
    await handleSignIn(request({ username: 'nobody', password: 'bakes4ever' }), store)
    expect(store.signIn).toHaveBeenCalledExactlyOnceWith(NO_ACCOUNT_EMAIL, 'bakes4ever')
    expect(NO_ACCOUNT_EMAIL).toMatch(/\.invalid$/)
  })

  it('never signs anyone in through the stand-in address', async () => {
    const store = fakeStore({
      signIn: async () => ({ access_token: 'access-x', refresh_token: 'refresh-x' }),
    })
    const res = await handleSignIn(request({ username: 'nobody', password: 'bakes4ever' }), store)
    const { body, ...rest } = await read(res)
    expect(rest).toEqual({ status: 401, cache: 'no-store' })
    expect(body).toBe('{"error":"invalid_credentials"}')
  })

  it('rate-limits an unknown username the same as a known one', async () => {
    const limited = () => fakeStore({ signIn: async () => 'over_request_rate_limit' })
    const unknown = await read(
      await handleSignIn(request({ username: 'nobody', password: 'pw' }), limited()),
    )
    const known = await read(
      await handleSignIn(request({ username: 'ada', password: 'pw' }), limited()),
    )
    expect(unknown).toEqual({
      status: 429,
      body: '{"error":"over_request_rate_limit"}',
      cache: 'no-store',
    })
    expect(known).toEqual(unknown)
  })

  it('answers an unknown username as a wrong password even if Supabase says unconfirmed', async () => {
    const store = fakeStore({ signIn: async () => 'email_not_confirmed' })
    const res = await handleSignIn(request({ username: 'nobody', password: 'pw' }), store)
    expect(await read(res)).toMatchObject({ status: 401, body: '{"error":"invalid_credentials"}' })
  })

  it.each([
    ['email_not_confirmed', 403],
    ['over_request_rate_limit', 429],
  ] as const)('passes on %s as %i, without the email', async (failure, status) => {
    const store = fakeStore({ signIn: async () => failure })
    const res = await handleSignIn(request({ username: 'ada', password: 'bakes4ever' }), store)
    const { body, ...rest } = await read(res)
    expect(rest).toEqual({ status, cache: 'no-store' })
    expect(JSON.parse(body)).toEqual({ error: failure })
    expect(body).not.toContain(EMAIL)
  })

  it('takes only POST', async () => {
    const store = fakeStore()
    const res = await handleSignIn(
      new Request('https://example.test/api/sign-in', { method: 'GET' }),
      store,
    )
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
    expect(store.emailForUsername).not.toHaveBeenCalled()
  })

  it('takes only JSON', async () => {
    const res = await handleSignIn(
      request('username=ada&password=bakes4ever', {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      }),
      fakeStore(),
    )
    expect(res.status).toBe(415)
    expect(await res.json()).toEqual({ error: 'json_required' })
  })

  it.each([
    ['not json', '{'],
    ['no body', 'null'],
    ['a list', [1, 2]],
    ['no password', { username: 'ada' }],
    ['an empty password', { username: 'ada', password: '' }],
    ['no username', { password: 'bakes4ever' }],
    ['a blank username', { username: '   ', password: 'bakes4ever' }],
    ['a number for a username', { username: 42, password: 'bakes4ever' }],
    ['a very long username', { username: 'a'.repeat(65), password: 'bakes4ever' }],
    ['a very long password', { username: 'ada', password: 'x'.repeat(1025) }],
  ])('rejects %s', async (_, body) => {
    const store = fakeStore()
    const res = await handleSignIn(request(body), store)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'bad_request' })
    expect(store.emailForUsername).not.toHaveBeenCalled()
    expect(store.signIn).not.toHaveBeenCalled()
  })

  it('lets an unexpected failure through for the route to report', async () => {
    const store = fakeStore({
      emailForUsername: async () => {
        throw new Error('database down')
      },
    })
    await expect(
      handleSignIn(request({ username: 'ada', password: 'bakes4ever' }), store),
    ).rejects.toThrow('database down')
  })
})
