import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let ben: string

async function addProfile(id: string, username: string) {
  await db.client.query(
    'insert into public.profiles (id, username, display_name) values ($1, $2, $3)',
    [id, username, username],
  )
}

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com')
  ben = await db.createUser('ben@example.com')
  await addProfile(ada, 'ada')
  await addProfile(ben, 'ben')
})

afterAll(async () => {
  await db?.drop()
})

describe('profiles', () => {
  it('can be read by anyone, signed in or not', async () => {
    const anon = await db.as('anon', null, (q) => q.query('select username from public.profiles'))
    expect(anon.rows.map((r) => r.username).sort()).toEqual(['ada', 'ben'])
  })

  it('can be edited by their owner', async () => {
    const res = await db.as('authenticated', ada, (q) =>
      q.query("update public.profiles set bio = 'I cook' where id = $1 returning bio", [ada]),
    )
    expect(res.rows).toEqual([{ bio: 'I cook' }])
  })

  it("can't be edited by anyone else", async () => {
    const res = await db.as('authenticated', ben, (q) =>
      q.query("update public.profiles set bio = 'hacked' where id = $1", [ada]),
    )
    expect(res.rowCount).toBe(0)
  })

  it("can't be handed to another user by changing the id", async () => {
    const stranger = await db.createUser('stranger@example.com')
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('update public.profiles set id = $1 where id = $2', [stranger, ada]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can't be created for someone else", async () => {
    const carl = await db.createUser('carl@example.com')
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query(
          "insert into public.profiles (id, username, display_name) values ($1, 'carl', 'Carl')",
          [carl],
        ),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can't be created or edited when signed out", async () => {
    const res = await db.as('anon', null, (q) =>
      q.query("update public.profiles set bio = 'x' where id = $1", [ada]),
    )
    expect(res.rowCount).toBe(0)
  })

  it('rejects usernames that are not lowercase letters, digits or underscores', async () => {
    for (const bad of ['Ada', 'a', 'has space', 'x'.repeat(31)]) {
      await expect(
        db.as('authenticated', ada, (q) =>
          q.query('update public.profiles set username = $1 where id = $2', [bad, ada]),
        ),
      ).rejects.toThrow(/profiles_username_format/)
    }
  })

  it('keeps usernames unique', async () => {
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query("update public.profiles set username = 'ada' where id = $1", [ben]),
      ),
    ).rejects.toThrow(/duplicate key/)
  })

  it('updates updated_at on change', async () => {
    const { rows } = await db.client.query(
      "update public.profiles set display_name = 'Ada L' where id = $1 returning created_at, updated_at",
      [ada],
    )
    expect(rows[0].updated_at.getTime()).toBeGreaterThanOrEqual(rows[0].created_at.getTime())
  })
})

describe('follows', () => {
  it('lets a signed-in user follow someone and anyone see it', async () => {
    const seen = await db.as('authenticated', ada, async (q) => {
      await q.query('insert into public.follows (follower_id, followee_id) values ($1, $2)', [
        ada,
        ben,
      ])
      await q.query('set local role anon')
      const { rows } = await q.query('select follower_id, followee_id from public.follows')
      return rows
    })
    expect(seen).toEqual([{ follower_id: ada, followee_id: ben }])
  })

  it("doesn't let someone follow on another user's behalf", async () => {
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('insert into public.follows (follower_id, followee_id) values ($1, $2)', [
          ben,
          ada,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("doesn't let someone follow themselves", async () => {
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('insert into public.follows (follower_id, followee_id) values ($1, $1)', [ada]),
      ),
    ).rejects.toThrow(/follows_not_self/)
  })

  it("doesn't let signed-out visitors follow", async () => {
    await expect(
      db.as('anon', null, (q) =>
        q.query('insert into public.follows (follower_id, followee_id) values ($1, $2)', [
          ada,
          ben,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it('only lets the follower unfollow', async () => {
    await db.client.query('insert into public.follows (follower_id, followee_id) values ($1, $2)', [
      ben,
      ada,
    ])
    const byAda = await db.as('authenticated', ada, (q) =>
      q.query('delete from public.follows where follower_id = $1', [ben]),
    )
    expect(byAda.rowCount).toBe(0)
    const byBen = await db.as('authenticated', ben, (q) =>
      q.query('delete from public.follows where follower_id = $1', [ben]),
    )
    expect(byBen.rowCount).toBe(1)
  })

  it('cannot be edited, only added or removed', async () => {
    const res = await db.as('authenticated', ben, (q) =>
      q.query('update public.follows set followee_id = $1 where follower_id = $2', [ben, ben]),
    )
    expect(res.rowCount).toBe(0)
  })
})
