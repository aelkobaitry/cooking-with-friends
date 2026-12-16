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

  it.each([
    ['confirmed a phone number', 'phone_confirmed_at = now() - interval $$20 days$$'],
    ['is anonymous', 'is_anonymous = true'],
    ['was invited', 'invited_at = now() - interval $$30 days$$'],
    ['has signed in', 'last_sign_in_at = now() - interval $$20 days$$'],
    ['signed in with single sign-on', 'is_sso_user = true'],
    [
      'had the confirmation email resent this week',
      'confirmation_sent_at = now() - interval $$2 days$$',
    ],
  ])('skips a sign-up that %s', async (_, set) => {
    const kept = await addUser('kept@example.com', '30 days')
    const skipped = await addUser('skipped@example.com', '30 days')
    await db.client.query(`update auth.users set ${set} where id = $1`, [skipped])
    expect(await stale()).toEqual([kept])
  })

  it('skips a sign-up that also has an OAuth identity, but not one with only its email identity', async () => {
    const emailOnly = await addUser('email@example.com', '30 days')
    const oauth = await addUser('oauth@example.com', '30 days')
    await db.client.query(
      `insert into auth.identities (provider_id, user_id, provider)
       values ($1::text, $1::uuid, 'email'), ($2::text, $2::uuid, 'email'), ('google-123', $2::uuid, 'google')`,
      [emailOnly, oauth],
    )
    expect(await stale()).toEqual([emailOnly])
  })

  it('counts the week from the last confirmation email', async () => {
    const id = await addUser('resent@example.com', '30 days')
    await db.client.query(
      `update auth.users set confirmation_sent_at = now() - interval '8 days' where id = $1`,
      [id],
    )
    expect(await stale()).toEqual([id])
  })

  it('takes a shorter cutoff, but never under a day', async () => {
    const days = await addUser('days@example.com', '3 days')
    await addUser('hours@example.com', '23 hours')
    const sql = 'select * from public.stale_unconfirmed_users(older_than => $1)'
    expect(await stale(sql, ['2 days'])).toEqual([days])
    expect(await stale(sql, ['0'])).toEqual([days])
  })

  it('returns at most max_rows users, and never more than 1000', async () => {
    for (let i = 0; i < 5; i++) await addUser(`u${i}@example.com`, '10 days')
    expect(await stale('select * from public.stale_unconfirmed_users(max_rows => 2)')).toHaveLength(
      2,
    )
    expect(await stale()).toHaveLength(5)

    await db.client.query(
      `insert into auth.users (email, raw_user_meta_data, created_at)
       select 'bulk' || g || '@example.com', jsonb_build_object('username', 'bulk' || g),
              now() - interval '10 days'
       from generate_series(1, 1000) g`,
    )
    expect(
      await stale('select * from public.stale_unconfirmed_users(max_rows => 5000)'),
    ).toHaveLength(1000)
  })

  it('lists no one when an argument is null', async () => {
    await addUser('ada@example.com', '10 days')
    await addUser('bob@example.com', '2 days')
    for (const args of ['older_than => null', 'max_rows => null']) {
      expect(await stale(`select * from public.stale_unconfirmed_users(${args})`)).toEqual([])
    }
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

  it('runs as its owner, so the server needs no rights on auth.users', async () => {
    await expect(
      db.as('service_role', null, (q) => q.query('select id from auth.users')),
    ).rejects.toThrow(/permission denied/)
    const id = await addUser('ada@example.com', '10 days')
    expect(await stale()).toEqual([id])
  })
})
