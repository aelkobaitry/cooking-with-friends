// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { format } from 'node:util'
import {
  BATCH_SIZE,
  MAX_ROUNDS,
  MAX_ROWS,
  PhotoCleanupError,
  handlePhotoCleanup,
  type PhotoCleanupStore,
  type PhotoFile,
} from '../../server/photo-cleanup-handler.js'

const SECRET = 'a-long-random-cron-secret'
const ENV = { CRON_SECRET: SECRET }

afterEach(() => {
  vi.restoreAllMocks()
})

function files(bucket: string, count: number, prefix = 'u/p/'): PhotoFile[] {
  return Array.from({ length: count }, (_, i) => ({ bucket, name: `${prefix}${i}-full.webp` }))
}

function fakeStore(rounds: PhotoFile[][], overrides: Partial<PhotoCleanupStore> = {}) {
  const listed: number[] = []
  const removals: { bucket: string; names: string[] }[] = []
  const store: PhotoCleanupStore = {
    unusedFiles: async (maxRows) => {
      listed.push(maxRows)
      return rounds[listed.length - 1] ?? []
    },
    remove: async (bucket, names) => {
      removals.push({ bucket, names })
      return names.length
    },
    ...overrides,
  }
  return { store, listed, removals }
}

function request(token: string | null = SECRET, method = 'GET') {
  return new Request('https://example.test/api/cleanup-photos', {
    method,
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  })
}

describe('GET /api/cleanup-photos', () => {
  it('removes unused files bucket by bucket and reports only the count', async () => {
    const { store, removals } = fakeStore([[...files('post-photos', 2), ...files('avatars', 1)]])
    const res = await handlePhotoCleanup(request(), () => store, ENV)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ removed: 3 })
    expect(removals).toEqual([
      { bucket: 'post-photos', names: ['u/p/0-full.webp', 'u/p/1-full.webp'] },
      { bucket: 'avatars', names: ['u/p/0-full.webp'] },
    ])
  })

  it(`deletes at most ${BATCH_SIZE} files per request`, async () => {
    const { store, removals } = fakeStore([files('post-photos', 250)])
    const res = await handlePhotoCleanup(request(), () => store, ENV)
    expect(await res.json()).toEqual({ removed: 250 })
    expect(removals.map((r) => r.names.length)).toEqual([100, 100, 50])
  })

  it('asks again while a full page comes back, up to a cap', async () => {
    const full = files('post-photos', MAX_ROWS)
    const { store, listed } = fakeStore([full, full, files('avatars', 3)])
    expect(await (await handlePhotoCleanup(request(), () => store, ENV)).json()).toEqual({
      removed: 2 * MAX_ROWS + 3,
    })
    expect(listed).toEqual([MAX_ROWS, MAX_ROWS, MAX_ROWS])

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const endless = fakeStore(Array.from({ length: MAX_ROUNDS + 3 }, () => full))
    const res = await handlePhotoCleanup(request(), () => endless.store, ENV)
    expect(await res.json()).toEqual({ removed: MAX_ROUNDS * MAX_ROWS })
    expect(endless.listed).toHaveLength(MAX_ROUNDS)
  })

  it('stops when a round removes nothing, instead of retrying the same files', async () => {
    const full = files('post-photos', MAX_ROWS)
    const { store, listed } = fakeStore([full, full], { remove: async () => 0 })
    const res = await handlePhotoCleanup(request(), () => store, ENV)
    expect(await res.json()).toEqual({ removed: 0 })
    expect(listed).toHaveLength(1)
  })

  it('refuses to run without CRON_SECRET, before touching the store', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const openStore = vi.fn<() => PhotoCleanupStore>(() => fakeStore([files('avatars', 1)]).store)
    for (const env of [{}, { CRON_SECRET: '' }]) {
      const res = await handlePhotoCleanup(request('undefined'), openStore, env)
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'not_configured' })
    }
    expect(openStore).not.toHaveBeenCalled()
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('CRON_SECRET'))
  })

  it('needs the exact secret as a bearer token', async () => {
    const openStore = vi.fn<() => PhotoCleanupStore>(() => fakeStore([files('avatars', 1)]).store)
    for (const req of [
      request(null),
      request('wrong'),
      request(`${SECRET}x`),
      request(SECRET.slice(0, -1)),
      new Request('https://example.test/api/cleanup-photos', {
        headers: { authorization: SECRET },
      }),
      new Request('https://example.test/api/cleanup-photos', {
        headers: { authorization: `Basic ${SECRET}` },
      }),
    ]) {
      const res = await handlePhotoCleanup(req, openStore, ENV)
      expect(res.status).toBe(401)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
    expect(openStore).not.toHaveBeenCalled()
  })

  it('answers only GET', async () => {
    const openStore = vi.fn<() => PhotoCleanupStore>(() => fakeStore([]).store)
    const res = await handlePhotoCleanup(request(SECRET, 'POST'), openStore, ENV)
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('GET')
    expect(openStore).not.toHaveBeenCalled()
  })

  it('fails with counts only, never file names', async () => {
    const secretName = 'user-1/post-1/private-full.webp'
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const thrown of [
      new PhotoCleanupError('Removing photos from avatars failed: 500'),
      new Error(`could not delete ${secretName}`),
    ]) {
      let calls = 0
      const { store } = fakeStore(
        [[...files('post-photos', 1), { bucket: 'avatars', name: secretName }]],
        {
          remove: async (_bucket, names) => {
            if (++calls > 1) throw thrown
            return names.length
          },
        },
      )
      const res = await handlePhotoCleanup(request(), () => store, ENV)
      expect(res.status).toBe(500)
      const body = await res.text()
      expect(JSON.parse(body)).toEqual({ error: 'cleanup_failed', removed: 1 })
    }
    const output = logged.mock.calls.map((args) => format(...args)).join('\n')
    expect(output).toContain('Removing photos from avatars failed: 500')
    expect(output).not.toContain(secretName)
    expect(output).not.toContain(SECRET)
  })
})
