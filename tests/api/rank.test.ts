// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from '../../api/rank.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/rank', () => {
  it('answers with a plain error, and no details, when the server is misconfigured', async () => {
    vi.stubEnv('SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('SUPABASE_SECRET_KEY', '')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(
      new Request('https://example.test/api/rank', {
        method: 'POST',
        headers: { authorization: 'Bearer token' },
        body: JSON.stringify({ category: 'mains' }),
      }),
    )
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Something went wrong. Try again.' })
    expect(logged).toHaveBeenCalled()
  })
})
