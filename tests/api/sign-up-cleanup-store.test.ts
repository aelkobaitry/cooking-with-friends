// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { SignUpCleanupError } from '../../server/sign-up-cleanup-handler.js'
import { supabaseSignUpCleanupStore } from '../../server/sign-up-cleanup-store.js'

const ENV = { SUPABASE_URL: 'https://project.example', SUPABASE_SECRET_KEY: 'sb_secret_test' }
const ID = '3f1c3c1e-1111-4222-8333-444455556666'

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
  return { fetchStub: fetchStub as typeof fetch, calls }
}

describe('supabaseSignUpCleanupStore', () => {
  it('lists stale sign-ups through the RPC with the secret key', async () => {
    const { fetchStub, calls } = stubFetch(() => Response.json([{ id: ID }]))
    expect(await supabaseSignUpCleanupStore(ENV, fetchStub).staleUserIds(100)).toEqual([ID])
    const [call] = calls
    expect(call.method).toBe('POST')
    expect(call.url.href).toBe('https://project.example/rest/v1/rpc/stale_unconfirmed_users')
    expect(call.body).toEqual({ max_rows: 100 })
    expect(call.headers.get('apikey')).toBe('sb_secret_test')
  })

  it('deletes a user through the Auth admin API, and says when they were already gone', async () => {
    let gone = false
    const { fetchStub, calls } = stubFetch((call) => {
      if (gone)
        return Response.json({ code: 'user_not_found', msg: 'User not found' }, { status: 404 })
      if (call.method === 'DELETE') gone = true
      return Response.json({ id: ID })
    })
    const store = supabaseSignUpCleanupStore(ENV, fetchStub)
    expect(await store.deleteUser(ID)).toBe(true)
    expect(await store.deleteUser(ID)).toBe(false)
    const deletes = calls.filter((call) => call.method === 'DELETE')
    expect(deletes).toHaveLength(1)
    expect(deletes[0].url.href).toBe(`https://project.example/auth/v1/admin/users/${ID}`)
    expect(deletes[0].headers.get('authorization')).toBe('Bearer sb_secret_test')
  })

  it('fails with errors that name no users', async () => {
    const { fetchStub } = stubFetch((call) =>
      call.url.pathname.startsWith('/auth/')
        ? Response.json(
            { code: 'unexpected_failure', msg: `could not delete ${ID}` },
            { status: 500 },
          )
        : Response.json({ code: 'PGRST202', message: `no function for ${ID}` }, { status: 404 }),
    )
    const store = supabaseSignUpCleanupStore(ENV, fetchStub)
    for (const attempt of [store.deleteUser(ID), store.staleUserIds(100)]) {
      const error = await attempt.then(
        () => null,
        (e: unknown) => e,
      )
      expect(error).toBeInstanceOf(SignUpCleanupError)
      expect((error as Error).message).not.toContain(ID)
    }
  })

  it('needs the URL and secret key', () => {
    expect(() => supabaseSignUpCleanupStore({})).toThrow(/SUPABASE_SECRET_KEY/)
    expect(() =>
      supabaseSignUpCleanupStore({
        VITE_SUPABASE_URL: 'https://project.example',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test',
      }),
    ).not.toThrow()
  })
})
