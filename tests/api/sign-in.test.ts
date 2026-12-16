// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { format } from 'node:util'
import { POST } from '../../api/sign-in.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('POST /api/sign-in', () => {
  it('answers with a plain error, and no details, when the server is misconfigured', async () => {
    vi.stubEnv('SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('SUPABASE_SECRET_KEY', '')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(
      new Request('https://example.test/api/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'ada', password: 'bakes4ever' }),
      }),
    )
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'unexpected_failure' })
    expect(logged).toHaveBeenCalled()
  })

  it('never logs the email when signing in on the server fails', async () => {
    const email = 'ada.private@example.com'
    vi.stubEnv('SUPABASE_URL', 'https://project.example')
    vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_test')
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const { pathname } = new URL(String(input))
      if (pathname === '/rest/v1/profiles')
        return Response.json([{ id: '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d' }])
      if (pathname.startsWith('/auth/v1/admin/users/'))
        return Response.json({ id: '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d', email })
      return Response.json(
        { error_code: 'unexpected_failure', msg: `boom for ${email}` },
        { status: 500 },
      )
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(
      new Request('https://example.test/api/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'ada', password: 'bakes4ever' }),
      }),
    )
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain(email)
    expect(logged).toHaveBeenCalled()
    const output = logged.mock.calls.map((args) => format(...args)).join('\n')
    expect(output).toContain('Supabase sign-in failed: 500')
    expect(output).not.toContain(email)
  })
})
