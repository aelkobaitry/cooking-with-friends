// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { format } from 'node:util'
import {
  MAX_FAILURES_IN_A_ROW,
  MAX_ROUNDS,
  MAX_ROWS,
  SignUpCleanupError,
  handleSignUpCleanup,
  type SignUpCleanupStore,
} from '../../server/sign-up-cleanup-handler.js'

const SECRET = 'a-long-random-cron-secret'
const ENV = { CRON_SECRET: SECRET }

afterEach(() => {
  vi.restoreAllMocks()
})

function ids(count: number, prefix = 'user-') {
  return Array.from({ length: count }, (_, i) => `${prefix}${i}`)
}

function fakeStore(rounds: string[][], overrides: Partial<SignUpCleanupStore> = {}) {
  const listed: number[] = []
  const deleted: string[] = []
  const store: SignUpCleanupStore = {
    staleUserIds: async (maxRows) => {
      listed.push(maxRows)
      return rounds[listed.length - 1] ?? []
    },
    deleteUser: async (id) => {
      deleted.push(id)
      return true
    },
    ...overrides,
  }
  return { store, listed, deleted }
}

function request(token: string | null = SECRET, method = 'GET') {
  return new Request('https://example.test/api/cleanup-sign-ups', {
    method,
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  })
}

describe('GET /api/cleanup-sign-ups', () => {
  it('deletes each stale sign-up and reports only the count', async () => {
    const { store, deleted } = fakeStore([ids(3)])
    const res = await handleSignUpCleanup(request(), () => store, ENV)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ removed: 3 })
    expect(deleted).toEqual(ids(3))
  })

  it('doesn’t count a sign-up that was already gone', async () => {
    const { store } = fakeStore([ids(3)], { deleteUser: async (id) => id !== 'user-1' })
    expect(await (await handleSignUpCleanup(request(), () => store, ENV)).json()).toEqual({
      removed: 2,
    })
  })

  it('asks again while a full page comes back, up to a cap', async () => {
    const { store, listed } = fakeStore([ids(MAX_ROWS, 'a'), ids(MAX_ROWS, 'b'), ids(2, 'c')])
    expect(await (await handleSignUpCleanup(request(), () => store, ENV)).json()).toEqual({
      removed: 2 * MAX_ROWS + 2,
    })
    expect(listed).toEqual([MAX_ROWS, MAX_ROWS, MAX_ROWS])

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const endless = fakeStore(
      Array.from({ length: MAX_ROUNDS + 3 }, (_, i) => ids(MAX_ROWS, `${i}-`)),
    )
    const res = await handleSignUpCleanup(request(), () => endless.store, ENV)
    expect(await res.json()).toEqual({ removed: MAX_ROUNDS * MAX_ROWS })
    expect(endless.listed).toHaveLength(MAX_ROUNDS)
  })

  it('stops when a round deletes nothing, instead of retrying the same sign-ups', async () => {
    const full = ids(MAX_ROWS)
    const { store, listed } = fakeStore([full, full], { deleteUser: async () => false })
    const res = await handleSignUpCleanup(request(), () => store, ENV)
    expect(await res.json()).toEqual({ removed: 0 })
    expect(listed).toHaveLength(1)
  })

  it('refuses to run without CRON_SECRET, before touching the store', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const openStore = vi.fn<() => SignUpCleanupStore>(() => fakeStore([ids(1)]).store)
    for (const env of [{}, { CRON_SECRET: '' }]) {
      const res = await handleSignUpCleanup(request('undefined'), openStore, env)
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'not_configured' })
    }
    expect(openStore).not.toHaveBeenCalled()
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('sign-up cleanup'))
  })

  it('needs the exact secret as a bearer token, and answers only GET', async () => {
    const openStore = vi.fn<() => SignUpCleanupStore>(() => fakeStore([ids(1)]).store)
    for (const req of [
      request(null),
      request('wrong'),
      request(`${SECRET}x`),
      new Request('https://example.test/api/cleanup-sign-ups', {
        headers: { authorization: SECRET },
      }),
    ]) {
      const res = await handleSignUpCleanup(req, openStore, ENV)
      expect(res.status).toBe(401)
    }
    const res = await handleSignUpCleanup(request(SECRET, 'POST'), openStore, ENV)
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('GET')
    expect(openStore).not.toHaveBeenCalled()
  })

  it('skips a sign-up that fails to delete and goes on with the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { store, deleted } = fakeStore([ids(4)], {
      deleteUser: async (id) => {
        deleted.push(id)
        if (id === 'user-1')
          throw new SignUpCleanupError('Deleting an unconfirmed sign-up failed: 500')
        return true
      },
    })
    const res = await handleSignUpCleanup(request(), () => store, ENV)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'cleanup_failed', removed: 3, failed: 1 })
    expect(deleted).toEqual(ids(4))
  })

  it('doesn’t retry a failed sign-up when it is listed again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = ids(MAX_ROWS)
    const attempts: string[] = []
    const { store } = fakeStore([first, ['user-0', 'next']], {
      deleteUser: async (id) => {
        attempts.push(id)
        if (id === 'user-0') throw new Error('boom')
        return true
      },
    })
    const res = await handleSignUpCleanup(request(), () => store, ENV)
    expect(await res.json()).toEqual({ error: 'cleanup_failed', removed: MAX_ROWS, failed: 1 })
    expect(attempts.filter((id) => id === 'user-0')).toHaveLength(1)
    expect(attempts).toContain('next')
  })

  it('stops the run after failures in a row', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const attempts: string[] = []
    const { store, listed } = fakeStore([ids(MAX_ROWS), ids(MAX_ROWS, 'b')], {
      deleteUser: async (id) => {
        attempts.push(id)
        if (id !== 'user-0') throw new Error('boom')
        return true
      },
    })
    const res = await handleSignUpCleanup(request(), () => store, ENV)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({
      error: 'cleanup_failed',
      removed: 1,
      failed: MAX_FAILURES_IN_A_ROW,
    })
    expect(attempts).toHaveLength(1 + MAX_FAILURES_IN_A_ROW)
    expect(listed).toHaveLength(1)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('failures in a row'))
  })

  it('fails with counts only, never user ids or emails', async () => {
    const secretId = '5b1c3c1e-0000-4000-8000-ada-lovelace'
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const thrown of [
      new SignUpCleanupError('Deleting an unconfirmed sign-up failed: 500'),
      new Error(`could not delete ${secretId} ada@example.com`),
    ]) {
      let calls = 0
      const { store } = fakeStore([['user-0', secretId]], {
        deleteUser: async () => {
          if (++calls > 1) throw thrown
          return true
        },
      })
      const res = await handleSignUpCleanup(request(), () => store, ENV)
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'cleanup_failed', removed: 1, failed: 1 })
    }
    for (const thrown of [
      new SignUpCleanupError('Listing unconfirmed sign-ups failed: 503'),
      new Error(`listing broke near ${secretId}`),
    ]) {
      const { store } = fakeStore([], {
        staleUserIds: async () => {
          throw thrown
        },
      })
      const res = await handleSignUpCleanup(request(), () => store, ENV)
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'cleanup_failed', removed: 0, failed: 0 })
    }
    const output = logged.mock.calls.map((args) => format(...args)).join('\n')
    expect(output).toContain('Deleting an unconfirmed sign-up failed: 500')
    expect(output).toContain('Listing unconfirmed sign-ups failed: 503')
    expect(output).not.toContain(secretId)
    expect(output).not.toContain('ada@example.com')
    expect(output).not.toContain(SECRET)
  })
})
