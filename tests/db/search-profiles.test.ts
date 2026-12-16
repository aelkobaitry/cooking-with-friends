import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let jess: string

const USERNAMES = ['jess', 'jessie_k', 'mojess', 'jess_b', 'jesse', 'benny', 'abenx', 'a_b', 'axb']

function search(q: pg.Client, ...args: unknown[]) {
  const params = args.map((_, i) => `$${i + 1}`).join(', ')
  return q
    .query<{ username: string }>(`select username from public.search_profiles(${params})`, args)
    .then((result) => result.rows.map((row) => row.username))
}

beforeAll(async () => {
  db = await createTestDatabase()
  for (const username of USERNAMES) {
    const id = await db.createUser(`${username}@example.com`, { username })
    if (username === 'jess') jess = id
  }
})

afterAll(async () => {
  await db?.drop()
})

describe('search_profiles', () => {
  it('lists usernames starting with the search, then those containing it, each alphabetically', async () => {
    const found = await db.as('authenticated', jess, (q) => search(q, 'jess'))
    expect(found).toEqual(['jess', 'jess_b', 'jesse', 'jessie_k', 'mojess'])
  })

  it('works signed out, since profiles are public', async () => {
    expect(await db.as('anon', null, (q) => search(q, 'mojess'))).toEqual(['mojess'])
  })

  it('puts starts of names first even where the alphabet wouldn’t, and drops the rest past the limit', async () => {
    const [all, one] = await db.as('anon', null, async (q) => [
      await search(q, 'ben'),
      await search(q, 'ben', 1),
    ])
    expect(all).toEqual(['benny', 'abenx'])
    expect(one).toEqual(['benny'])
  })

  it('ignores case, surrounding spaces and a leading @', async () => {
    expect(await db.as('anon', null, (q) => search(q, '  @JeSS_ '))).toEqual(['jess_b'])
  })

  it('matches _ and % as themselves', async () => {
    const [underscore, percent] = await db.as('anon', null, async (q) => [
      await search(q, 'a_'),
      await search(q, '%'),
    ])
    expect(underscore).toEqual(['a_b'])
    expect(percent).toEqual([])
  })

  it('returns nothing for an empty search', async () => {
    const [empty, spaces, at, none] = await db.as('anon', null, async (q) => [
      await search(q, ''),
      await search(q, '   '),
      await search(q, '@'),
      await search(q, null),
    ])
    expect([empty, spaces, at, none]).toEqual([[], [], [], []])
  })

  it('returns at most the limit asked for, between 1 and 50, starts of names first', async () => {
    const [two, zero, huge] = await db.as('anon', null, async (q) => [
      await search(q, 'jess', 2),
      await search(q, 'jess', 0),
      await search(q, 'e', 1000),
    ])
    expect(two).toEqual(['jess', 'jess_b'])
    expect(zero).toEqual(['jess'])
    expect(huge).toHaveLength(USERNAMES.filter((name) => name.includes('e')).length)
  })

  it('caps the limit at 50', async () => {
    await db.client.query(
      `insert into auth.users (email, raw_user_meta_data)
       select 'cook' || n || '@example.com', jsonb_build_object('username', 'cook_' || n)
       from generate_series(1, 60) n`,
    )
    expect(await db.as('anon', null, (q) => search(q, 'cook_', 100))).toHaveLength(50)
  })

  it('can be run signed in, signed out or by the server', async () => {
    const { rows } = await db.client.query<Record<string, boolean>>(
      `select has_function_privilege('anon', 'public.search_profiles(text, integer)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.search_profiles(text, integer)', 'execute') as authenticated,
              has_function_privilege('service_role', 'public.search_profiles(text, integer)', 'execute') as service_role`,
    )
    expect(rows[0]).toEqual({ anon: true, authenticated: true, service_role: true })
  })
})
