// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PhotoCleanupError } from '../../server/photo-cleanup-handler.js'
import { supabasePhotoCleanupStore } from '../../server/photo-cleanup-store.js'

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
  return { fetchStub: fetchStub as typeof fetch, calls }
}

describe('supabasePhotoCleanupStore', () => {
  it('lists unused files through the RPC with the secret key', async () => {
    const { fetchStub, calls } = stubFetch(() =>
      Response.json([
        { bucket_id: 'post-photos', name: 'u/p/a-full.webp' },
        { bucket_id: 'avatars', name: 'u/me.webp' },
      ]),
    )
    const files = await supabasePhotoCleanupStore(ENV, fetchStub).unusedFiles(1000)
    expect(files).toEqual([
      { bucket: 'post-photos', name: 'u/p/a-full.webp' },
      { bucket: 'avatars', name: 'u/me.webp' },
    ])
    const [call] = calls
    expect(call.method).toBe('POST')
    expect(call.url.href).toBe('https://project.example/rest/v1/rpc/unused_photo_files')
    expect(call.body).toEqual({ max_rows: 1000 })
    expect(call.headers.get('apikey')).toBe('sb_secret_test')
  })

  it('removes files through the Storage API and counts what it removed', async () => {
    const { fetchStub, calls } = stubFetch(() => Response.json([{ name: 'u/me.webp' }]))
    const removed = await supabasePhotoCleanupStore(ENV, fetchStub).remove('avatars', [
      'u/me.webp',
      'u/gone.webp',
    ])
    expect(removed).toBe(1)
    const [call] = calls
    expect(call.method).toBe('DELETE')
    expect(call.url.href).toBe('https://project.example/storage/v1/object/avatars')
    expect(call.body).toEqual({ prefixes: ['u/me.webp', 'u/gone.webp'] })
  })

  it('fails with errors that name no files', async () => {
    const name = 'u/p/private-full.webp'
    const { fetchStub } = stubFetch((call) =>
      call.url.pathname.startsWith('/storage/')
        ? Response.json(
            { statusCode: '500', error: 'internal', message: `could not delete ${name}` },
            { status: 500 },
          )
        : Response.json({ code: 'PGRST202', message: `no function for ${name}` }, { status: 404 }),
    )
    const store = supabasePhotoCleanupStore(ENV, fetchStub)
    for (const attempt of [store.remove('post-photos', [name]), store.unusedFiles(1000)]) {
      const error = await attempt.then(
        () => null,
        (e: unknown) => e,
      )
      expect(error).toBeInstanceOf(PhotoCleanupError)
      expect((error as Error).message).not.toContain(name)
    }
  })

  it('needs the URL and secret key', () => {
    expect(() => supabasePhotoCleanupStore({})).toThrow(/SUPABASE_SECRET_KEY/)
    expect(() =>
      supabasePhotoCleanupStore({
        VITE_SUPABASE_URL: 'https://project.example',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test',
      }),
    ).not.toThrow()
  })
})
