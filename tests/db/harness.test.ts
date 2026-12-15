import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase

beforeAll(async () => {
  db = await createTestDatabase()
})

afterAll(async () => {
  await db?.drop()
})

describe('database test harness', () => {
  it('applies every migration to a fresh database', async () => {
    const { rows } = await db.client.query('select 1 as ok')
    expect(rows[0].ok).toBe(1)
  })

  it('reports the signed-in user through auth.uid()', async () => {
    const id = await db.createUser('ada@example.com')
    const uid = await db.as('authenticated', id, async (q) => {
      const { rows } = await q.query('select auth.uid() as uid, current_user as role')
      return rows[0]
    })
    expect(uid).toEqual({ uid: id, role: 'authenticated' })
  })

  it('runs migrations as a non-superuser, like Supabase', async () => {
    const { rows } = await db.client.query(
      "select rolsuper, rolbypassrls from pg_roles where rolname = 'supabase_migrator'",
    )
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: true })
  })

  it('lets migrations create schemas and trusted extensions, as on Supabase', async () => {
    await db.client.query('begin')
    try {
      await db.client.query('set local role supabase_migrator')
      await db.client.query('create schema private')
      await db.client.query('create extension if not exists pg_trgm with schema extensions')
      const { rows } = await db.client.query(
        "select extensions.similarity('soup', 'soap') > 0 as ok",
      )
      expect(rows[0].ok).toBe(true)
    } finally {
      await db.client.query('rollback')
    }
  })

  it('refuses to create users inside as(), where it would run as the test role', async () => {
    await expect(
      db.as('authenticated', null, () => db.createUser('x@example.com')),
    ).rejects.toThrow(/inside as\(\)/)
  })

  it('has no signed-in user for anonymous requests', async () => {
    const uid = await db.as('anon', null, async (q) => {
      const { rows } = await q.query('select auth.uid() as uid')
      return rows[0].uid
    })
    expect(uid).toBeNull()
  })
})
