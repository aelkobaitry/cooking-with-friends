import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase

beforeAll(async () => {
  db = await createTestDatabase()
})

afterAll(async () => {
  await db?.drop()
})

beforeEach(async () => {
  await db.client.query('delete from auth.users')
})

async function addUser(email: string, age: string, confirmed = false) {
  const id = await db.createUser(email, { username: email.split('@')[0] })
  await db.client.query(
    `update auth.users
     set created_at = now() - $2::interval,
         email_confirmed_at = case when $3 then now() - $2::interval end
     where id = $1`,
    [id, age, confirmed],
  )
  return id
}

async function stale(
  sql = 'select * from public.stale_unconfirmed_users()',
  params: unknown[] = [],
) {
  const { rows } = await db.as('service_role', null, (q) => q.query(sql, params))
  return rows.map((r) => r.id as string)
}

describe('stale_unconfirmed_users', () => {
  it('lists only unconfirmed sign-ups older than a week, oldest first', async () => {
    const old = await addUser('old@example.com', '30 days')
    const week = await addUser('week@example.com', '8 days')
    await addUser('new@example.com', '6 days')
    await addUser('confirmed@example.com', '30 days', true)
    expect(await stale()).toEqual([old, week])
  })

  it('takes a shorter cutoff, but never under a day', async () => {
    const days = await addUser('days@example.com', '3 days')
    await addUser('hours@example.com', '23 hours')
    const sql = 'select * from public.stale_unconfirmed_users(older_than => $1)'
    expect(await stale(sql, ['2 days'])).toEqual([days])
    expect(await stale(sql, ['0'])).toEqual([days])
  })

  it('returns at most max_rows users', async () => {
    for (let i = 0; i < 5; i++) await addUser(`u${i}@example.com`, '10 days')
    expect(await stale('select * from public.stale_unconfirmed_users(max_rows => 2)')).toHaveLength(
      2,
    )
    expect(await stale()).toHaveLength(5)
  })

  it('frees the username once the user is deleted', async () => {
    const id = await addUser('ada@example.com', '10 days')
    await db.client.query('delete from auth.users where id = $1', [id])
    const { rows } = await db.client.query("select 1 from public.profiles where username = 'ada'")
    expect(rows).toHaveLength(0)
  })

  it('can only be run by the server', async () => {
    const id = await addUser('ada@example.com', '10 days')
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(
        db.as(role, role === 'anon' ? null : id, (q) =>
          q.query('select * from public.stale_unconfirmed_users()'),
        ),
      ).rejects.toThrow(/permission denied/)
    }
  })
})
