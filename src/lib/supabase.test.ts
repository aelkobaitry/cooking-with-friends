import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('getSupabase', () => {
  it('explains what is missing when the env vars are not set', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '')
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

  it("uses the NEXT_PUBLIC_ names from Vercel's Supabase integration", async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
    const mod = await import('./supabase')
    expect(mod.isSupabaseConfigured).toBe(true)
  })

  it('prefers the publishable key over the anon key', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
    const createClient = vi.fn<(url: string, key: string) => object>(() => ({}))
    vi.doMock('@supabase/supabase-js', () => ({ createClient }))
    const mod = await import('./supabase')
    mod.getSupabase()
    expect(createClient).toHaveBeenCalledWith('https://example.supabase.co', 'sb_publishable_test')
    vi.doUnmock('@supabase/supabase-js')
  })
})
