import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('getSupabase', () => {
  it('explains what is missing when the env vars are not set', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
    const mod = await import('./supabase')
    expect(mod.isSupabaseConfigured).toBe(false)
    expect(() => mod.getSupabase()).toThrow(/VITE_SUPABASE_URL/)
  })

  it('returns one shared client when configured', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-key')
    const mod = await import('./supabase')
    expect(mod.isSupabaseConfigured).toBe(true)
    expect(mod.getSupabase()).toBe(mod.getSupabase())
  })
})
