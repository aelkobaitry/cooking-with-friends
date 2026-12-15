import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com')
})

afterAll(async () => {
  await db?.drop()
})

describe('categories', () => {
  it('start with mains, desserts and drinks, in that order, readable by anyone', async () => {
    const { rows } = await db.as('anon', null, (q) =>
      q.query('select slug, name from public.categories order by sort_order'),
    )
    expect(rows).toEqual([
      { slug: 'mains', name: 'Mains' },
      { slug: 'desserts', name: 'Desserts' },
      { slug: 'drinks', name: 'Drinks' },
    ])
    const signedIn = await db.as('authenticated', ada, (q) =>
      q.query('select count(*)::int as n from public.categories'),
    )
    expect(signedIn.rows).toEqual([{ n: 3 }])
  })

  it("can't be added, changed or removed through the API", async () => {
    for (const [role, user] of [
      ['authenticated', ada],
      ['anon', null],
    ] as const) {
      for (const sql of [
        "insert into public.categories (slug, name, sort_order) values ('snacks', 'Snacks', 4)",
        "update public.categories set name = 'Food' where slug = 'mains'",
        "delete from public.categories where slug = 'drinks'",
      ]) {
        await expect(db.as(role, user, (q) => q.query(sql))).rejects.toThrow(/permission denied/)
      }
    }
  })
})
