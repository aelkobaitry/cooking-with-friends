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

const generated = (id: string) => 'user_' + id.replace(/-/g, '').slice(0, 25)

describe('signing up', () => {
  it('creates a profile with the username from the sign-up form as its display name too', async () => {
    const id = await db.createUser('maya@example.com', { username: 'Maya_Cooks' })
    expect(await profileOf(id)).toEqual({ username: 'maya_cooks', display_name: 'maya_cooks' })
  })

  it('still keeps a display name sent by an older sign-up form', async () => {
    const id = await db.createUser('old@example.com', {
      username: 'old_form',
      display_name: ' Ola ',
    })
    expect(await profileOf(id)).toEqual({ username: 'old_form', display_name: 'Ola' })
  })

  it('falls back to a generated username, used as the display name, when none is given', async () => {
    const id = await db.createUser('noname@example.com')
    expect(await profileOf(id)).toEqual({ username: generated(id), display_name: generated(id) })
  })

  it('never uses the email address for the username', async () => {
    // Supabase Auth copies the email into the metadata too.
    const id = await db.createUser('secret.person@example.com', {
      email: 'secret.person@example.com',
      sub: 'x',
    })
    const profile = await profileOf(id)
    expect(JSON.stringify(profile)).not.toContain('secret')
  })

  it('still signs the person up when the username is taken', async () => {
    const id = await db.createUser('maya2@example.com', { username: 'maya_cooks' })
    expect(await profileOf(id)).toEqual({ username: generated(id), display_name: generated(id) })
  })

  it('still signs the person up when the form sends bad values', async () => {
    for (const [i, meta] of [
      { username: 'no spaces allowed', display_name: '   ' },
      { username: '___', display_name: 'x'.repeat(61) },
      { username: 42, display_name: { nested: true } },
    ].entries()) {
      const id = await db.createUser(`bad${i}@example.com`, meta)
      expect(await profileOf(id)).toEqual({ username: generated(id), display_name: generated(id) })
    }
  })

  it('uses each value that is valid even when the other is not', async () => {
    const a = await db.createUser('a@example.com', { username: 'good_one', display_name: '' })
    expect(await profileOf(a)).toEqual({ username: 'good_one', display_name: 'good_one' })
    const b = await db.createUser('b@example.com', { username: 'x', display_name: 'Bea' })
    expect(await profileOf(b)).toEqual({ username: generated(b), display_name: 'Bea' })
  })

  it('accepts usernames of 3 and 30 characters', async () => {
    const a = await db.createUser('short@example.com', { username: 'abc' })
    expect(await profileOf(a)).toEqual({ username: 'abc', display_name: 'abc' })
    const b = await db.createUser('long@example.com', { username: 'a'.repeat(30) })
    expect(await profileOf(b)).toEqual({ username: 'a'.repeat(30), display_name: 'a'.repeat(30) })
    const c = await db.createUser('toolong@example.com', { username: 'b'.repeat(31) })
    expect((await profileOf(c)).username).toBe(generated(c))
  })

  it('still signs the person up if even the fallback profile cannot be saved', async () => {
    // Make every profile insert fail, as a future constraint change might.
    await db.client.query(
      'alter table public.profiles add constraint block_all check (false) not valid',
    )
    try {
      const id = await db.createUser('unlucky@example.com', { username: 'unlucky' })
      expect(id).toBeTruthy()
      expect(await profileOf(id)).toBeUndefined()
    } finally {
      await db.client.query('alter table public.profiles drop constraint block_all')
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
