// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { GET } from '../../api/health.js'

describe('GET /api/health', () => {
  it('reports that the API is up', async () => {
    const res = GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, service: 'cooking-with-friends' })
  })
})
