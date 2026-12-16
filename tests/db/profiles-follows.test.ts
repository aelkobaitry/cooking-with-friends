import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let ben: string
let cy: string

// Sign-up already creates the profile (see the sign-up migration), so only rename it.
async function setUsername(id: string, username: string) {
  await db.client.query(
    'update public.profiles set username = $2, display_name = $2 where id = $1',
    [id, username],
  )
}

async function removeProfile(id: string) {
  await db.client.query('delete from public.profiles where id = $1', [id])
}

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com')
  ben = await db.createUser('ben@example.com')
  cy = await db.createUser('cy@example.com')
  await setUsername(ada, 'ada')
  await setUsername(ben, 'ben')
  await setUsername(cy, 'cy_1')
})

afterAll(async () => {
  await db?.drop()
})

describe('profiles', () => {
  it('can be read by anyone, signed in or not', async () => {
    const anon = await db.as('anon', null, (q) => q.query('select username from public.profiles'))
    expect(anon.rows.map((r) => r.username).sort()).toEqual(['ada', 'ben', 'cy_1'])
  })

  it('can be created by a signed-in user for themselves', async () => {
    const dee = await db.createUser('dee@example.com')
    await removeProfile(dee)
    const res = await db.as('authenticated', dee, (q) =>
      q.query(
        "insert into public.profiles (id, username, display_name) values ($1, 'dee', 'Dee') returning username",
        [dee],
      ),
    )
    expect(res.rows).toEqual([{ username: 'dee' }])
  })

  it('use the username as display name when created without one, and keep it on renames', async () => {
    const fay = await db.createUser('fay@example.com')
    await removeProfile(fay)
    const upsert =
      'insert into public.profiles (id, username, bio) values ($1, $2, null) on conflict (id) do update set username = excluded.username, bio = excluded.bio returning username, display_name'
    const [created, renamed] = await db.as('authenticated', fay, async (q) => [
      await q.query(upsert, [fay, 'fay']),
      await q.query(upsert, [fay, 'fay_2']),
    ])
    expect(created.rows).toEqual([{ username: 'fay', display_name: 'fay' }])
    expect(renamed.rows).toEqual([{ username: 'fay_2', display_name: 'fay' }])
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
    ).rejects.toThrow(/permission denied|row-level security/)
  })

  it("can't be created for someone else", async () => {
    const carl = await db.createUser('carl@example.com')
    await removeProfile(carl)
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
    const eve = await db.createUser('eve@example.com')
    await removeProfile(eve)
    await expect(
      db.as('anon', null, (q) =>
        q.query(
          "insert into public.profiles (id, username, display_name) values ($1, 'eve', 'Eve')",
          [eve],
        ),
      ),
    ).rejects.toThrow(/permission denied|row-level security/)
    await expect(
      db.as('anon', null, (q) =>
        q.query("update public.profiles set bio = 'x' where id = $1", [ada]),
      ),
    ).rejects.toThrow(/permission denied|row-level security/)
  })

  it("can't be deleted through the API, even by the owner", async () => {
    for (const [role, user] of [
      ['authenticated', ada],
      ['authenticated', ben],
      ['anon', null],
    ] as const) {
      await expect(
        db.as(role, user, (q) => q.query('delete from public.profiles where id = $1', [ada])),
      ).rejects.toThrow(/permission denied/)
    }
  })

  it("doesn't let the owner rewrite created_at or updated_at", async () => {
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query("update public.profiles set created_at = '1999-01-01' where id = $1", [ada]),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('rejects blank or padded-out display names', async () => {
    for (const bad of ['', ' ', '\n\t', 'A' + ' '.repeat(100)]) {
      await expect(
        db.as('authenticated', ada, (q) =>
          q.query('update public.profiles set display_name = $1 where id = $2', [bad, ada]),
        ),
      ).rejects.toThrow(/profiles_display_name_length/)
    }
  })

  it("only accepts an avatar path in the owner's own folder", async () => {
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('update public.profiles set avatar_path = $1 where id = $2', [
          `${ben}/avatar.png`,
          ada,
        ]),
      ),
    ).rejects.toThrow(/profiles_avatar_in_own_folder/)
    for (const bad of [`${ada}/../${ben}/a.png`, `${ada}/`]) {
      await expect(
        db.as('authenticated', ada, (q) =>
          q.query('update public.profiles set avatar_path = $1 where id = $2', [bad, ada]),
        ),
      ).rejects.toThrow(/profiles_avatar_in_own_folder/)
    }
    const res = await db.as('authenticated', ada, (q) =>
      q.query('update public.profiles set avatar_path = $1 where id = $2 returning avatar_path', [
        `${ada}/avatar.png`,
        ada,
      ]),
    )
    expect(res.rows).toEqual([{ avatar_path: `${ada}/avatar.png` }])
  })

  it('rejects usernames that are not lowercase letters, digits or underscores', async () => {
    for (const bad of ['Ada', 'a', 'has space', 'x'.repeat(31), '___']) {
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
    await db.client.query("update public.profiles set updated_at = '2000-01-01' where id = $1", [
      ada,
    ])
    const { rows } = await db.client.query(
      "select updated_at > now() - interval '1 minute' as fresh from public.profiles where id = $1",
      [ada],
    )
    expect(rows).toEqual([{ fresh: true }])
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
    ).rejects.toThrow(/permission denied/)
  })

  it("doesn't let signed-out visitors unfollow anyone", async () => {
    await expect(
      db.as('anon', null, (q) =>
        q.query('delete from public.follows where follower_id = $1', [ada]),
      ),
    ).rejects.toThrow(/permission denied/)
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
    await expect(
      db.as('authenticated', ben, (q) =>
        q.query('update public.follows set followee_id = $1 where follower_id = $2', [cy, ben]),
      ),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('follows foreign keys', () => {
  // The app's followers and following lists name these keys in their embeds.
  it('keep the names the app relies on', async () => {
    const { rows } = await db.client.query(
      `select conname from pg_constraint
       where conrelid = 'public.follows'::regclass and contype = 'f' order by conname`,
    )
    expect(rows.map((r) => r.conname)).toEqual([
      'follows_followee_id_fkey',
      'follows_follower_id_fkey',
    ])
  })
})
