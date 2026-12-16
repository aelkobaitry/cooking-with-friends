// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { format } from 'node:util'
import { GET } from '../../api/cleanup-photos.js'

const SECRET = 'a-long-random-cron-secret'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function cronRequest() {
  return new Request('https://example.test/api/cleanup-photos', {
    headers: { authorization: `Bearer ${SECRET}` },
  })
}

describe('GET /api/cleanup-photos', () => {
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
    expect(await res.json()).toEqual({ error: 'cleanup_failed', removed: 0 })
    expect(logged.mock.calls.map((args) => format(...args)).join('\n')).toContain(
      'SUPABASE_SECRET_KEY',
    )
  })

  it('lists and removes unused files with the secret key', async () => {
    vi.stubEnv('CRON_SECRET', SECRET)
    vi.stubEnv('SUPABASE_URL', 'https://project.example')
    vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test')
    const paths: string[] = []
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const { pathname } = new URL(String(input))
      paths.push(`${init?.method ?? 'GET'} ${pathname}`)
      if (pathname === '/rest/v1/rpc/unused_photo_files') {
        return Response.json([{ bucket_id: 'avatars', name: 'u/old.webp' }])
      }
      return Response.json([{ name: 'u/old.webp' }])
    })
    const res = await GET(cronRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: 1 })
    expect(paths).toEqual([
      'POST /rest/v1/rpc/unused_photo_files',
      'DELETE /storage/v1/object/avatars',
    ])
  })
})
