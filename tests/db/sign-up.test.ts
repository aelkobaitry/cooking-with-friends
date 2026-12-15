import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase

beforeAll(async () => {
  db = await createTestDatabase()
})

afterAll(async () => {
  await db?.drop()
})

async function profileOf(id: string) {
  const { rows } = await db.client.query(
    'select username, display_name from public.profiles where id = $1',
    [id],
  )
  return rows[0]
}

const generated = (id: string) => 'user_' + id.replace(/-/g, '').slice(0, 12)

describe('signing up', () => {
  it('creates a profile with the username and display name from the sign-up form', async () => {
    const id = await db.createUser('maya@example.com', {
      username: 'Maya_Cooks',
      display_name: ' Maya ',
    })
    expect(await profileOf(id)).toEqual({ username: 'maya_cooks', display_name: 'Maya' })
  })

  it('falls back to a generated username and placeholder name when none are given', async () => {
    const id = await db.createUser('noname@example.com')
    expect(await profileOf(id)).toEqual({ username: generated(id), display_name: 'New cook' })
  })

  it('never uses the email address for the username', async () => {
    const id = await db.createUser('secret.person@example.com')
    expect((await profileOf(id)).username).not.toContain('secret')
  })

  it('still signs the person up when the username is taken', async () => {
    const id = await db.createUser('maya2@example.com', { username: 'maya_cooks' })
    expect((await profileOf(id)).username).toBe(generated(id))
  })

  it('still signs the person up when the form sends bad values', async () => {
    for (const [i, meta] of [
      { username: 'no spaces allowed', display_name: '   ' },
      { username: '___', display_name: 'x'.repeat(61) },
      { username: 42, display_name: { nested: true } },
    ].entries()) {
      const id = await db.createUser(`bad${i}@example.com`, meta)
      expect(await profileOf(id)).toEqual({ username: generated(id), display_name: 'New cook' })
    }
  })

  it("can't be called directly through the API", async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(
        db.as(role, null, (q) => q.query('select public.handle_new_user()')),
      ).rejects.toThrow(/permission denied/)
    }
  })
})
