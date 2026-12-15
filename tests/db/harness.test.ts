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

  it('has no signed-in user for anonymous requests', async () => {
    const uid = await db.as('anon', null, async (q) => {
      const { rows } = await q.query('select auth.uid() as uid')
      return rows[0].uid
    })
    expect(uid).toBeNull()
  })
})
