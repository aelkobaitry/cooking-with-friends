// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { supabaseSignInStore } from '../../server/sign-in-store.js'

const USER_ID = '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d'
const ENV = { SUPABASE_URL: 'https://project.example', SUPABASE_SECRET_KEY: 'sb_secret_test' }

interface Call {
  method: string
  url: URL
  headers: Headers
  body: unknown
}

function stubFetch(respond: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchStub = async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }
    calls.push(call)
    return respond(call)
  }
  return { fetch: fetchStub as typeof fetch, calls }
}

function session() {
  return Response.json({
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: USER_ID, email: 'ada@example.com' },
  })
}

describe('supabaseSignInStore', () => {
  it('finds the email for a username with the secret key', async () => {
    const { fetch, calls } = stubFetch((call) =>
      call.url.pathname.endsWith('/profiles')
        ? Response.json([{ id: USER_ID }])
        : Response.json({ id: USER_ID, email: 'ada@example.com' }),
    )
    expect(await supabaseSignInStore(ENV, fetch).emailForUsername('ada')).toBe('ada@example.com')
    const [profiles, user] = calls
    expect(profiles.url.pathname).toBe('/rest/v1/profiles')
    expect(profiles.url.searchParams.get('select')).toBe('id')
    expect(profiles.url.searchParams.get('username')).toBe('eq.ada')
    expect(profiles.headers.get('apikey')).toBe('sb_secret_test')
    expect(user.url.pathname).toBe(`/auth/v1/admin/users/${USER_ID}`)
  })

  it('finds nothing for an unknown username, or a profile whose user is gone', async () => {
    const none = stubFetch(() => Response.json([]))
    expect(await supabaseSignInStore(ENV, none.fetch).emailForUsername('nobody')).toBeNull()
    expect(none.calls).toHaveLength(1)

    const gone = stubFetch((call) =>
      call.url.pathname.endsWith('/profiles')
        ? Response.json([{ id: USER_ID }])
        : Response.json({ error_code: 'user_not_found', msg: 'User not found' }, { status: 404 }),
    )
    expect(await supabaseSignInStore(ENV, gone.fetch).emailForUsername('ada')).toBeNull()
  })

  it('throws when the lookup fails, instead of treating it as no account', async () => {
    const { fetch } = stubFetch(() =>
      Response.json({ code: 'XX000', message: 'down' }, { status: 500 }),
    )
    await expect(supabaseSignInStore(ENV, fetch).emailForUsername('ada')).rejects.toBeTruthy()
  })

  it('signs in with the email and password, and returns only the tokens', async () => {
    const { fetch, calls } = stubFetch(() => session())
    const store = supabaseSignInStore(ENV, fetch)
    expect(await store.signIn('ada@example.com', 'bakes4ever')).toEqual({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
    })
    const [token] = calls
    expect(token.method).toBe('POST')
    expect(token.url.pathname).toBe('/auth/v1/token')
    expect(token.url.searchParams.get('grant_type')).toBe('password')
    expect(token.body).toMatchObject({ email: 'ada@example.com', password: 'bakes4ever' })
  })

  it.each([
    [400, 'invalid_credentials', 'invalid_credentials'],
    [400, 'email_not_confirmed', 'email_not_confirmed'],
    [429, 'over_request_rate_limit', 'over_request_rate_limit'],
  ])('turns a %i %s into %s', async (status, code, expected) => {
    const { fetch } = stubFetch(() => Response.json({ error_code: code, msg: code }, { status }))
    expect(await supabaseSignInStore(ENV, fetch).signIn('ada@example.com', 'pw')).toBe(expected)
  })

  it('throws on any other failure, without the email in the message', async () => {
    const { fetch } = stubFetch(() =>
      Response.json({ error_code: 'unexpected_failure', msg: 'boom' }, { status: 500 }),
    )
    const failed = supabaseSignInStore(ENV, fetch).signIn('ada@example.com', 'pw')
    await expect(failed).rejects.toThrow(/Supabase sign-in failed: 500/)
    await expect(failed).rejects.not.toThrow(/ada@example\.com/)
  })

  it('needs the URL and secret key, under the same names as ranking', () => {
    expect(() => supabaseSignInStore({})).toThrow(/SUPABASE_SECRET_KEY/)
    expect(() =>
      supabaseSignInStore({
        NEXT_PUBLIC_SUPABASE_URL: 'https://project.example',
        ...ENV,
        SUPABASE_URL: '',
      }),
    ).toThrow(/SUPABASE_URL/)
    expect(() =>
      supabaseSignInStore({
        VITE_SUPABASE_URL: 'https://project.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
      }),
    ).not.toThrow()
  })
})
