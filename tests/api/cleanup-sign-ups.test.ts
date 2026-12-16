// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { format } from 'node:util'
import { GET } from '../../api/cleanup-sign-ups.js'

const SECRET = 'a-long-random-cron-secret'
const ID = '3f1c3c1e-1111-4222-8333-444455556666'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function cronRequest() {
  return new Request('https://example.test/api/cleanup-sign-ups', {
    headers: { authorization: `Bearer ${SECRET}` },
  })
}

describe('GET /api/cleanup-sign-ups', () => {
  it('refuses to run when CRON_SECRET is missing', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const fetched = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetched)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(cronRequest())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'not_configured' })
    expect(fetched).not.toHaveBeenCalled()
  })

  it('answers with a plain error when Supabase is not set up', async () => {
    vi.stubEnv('CRON_SECRET', SECRET)
    vi.stubEnv('SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('SUPABASE_SECRET_KEY', '')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(cronRequest())
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'cleanup_failed', removed: 0, failed: 0 })
    expect(logged.mock.calls.map((args) => format(...args)).join('\n')).toContain(
      'SUPABASE_SECRET_KEY',
    )
  })

  it('lists and deletes stale sign-ups with the secret key', async () => {
    vi.stubEnv('CRON_SECRET', SECRET)
    vi.stubEnv('SUPABASE_URL', 'https://project.example')
    vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test')
    const paths: string[] = []
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const { pathname } = new URL(String(input))
      paths.push(`${init?.method ?? 'GET'} ${pathname}`)
      if (pathname === '/rest/v1/rpc/stale_unconfirmed_users') return Response.json([{ id: ID }])
      return Response.json({ id: ID })
    })
    const res = await GET(cronRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: 1 })
    expect(paths[0]).toBe('POST /rest/v1/rpc/stale_unconfirmed_users')
    expect(paths).toContain(`DELETE /auth/v1/admin/users/${ID}`)
  })
})
