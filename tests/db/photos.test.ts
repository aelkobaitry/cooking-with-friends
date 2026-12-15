import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let ben: string
let adaPost: string

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com', { username: 'ada' })
  ben = await db.createUser('ben@example.com', { username: 'ben' })
  adaPost = await addPost(ada)
})

afterAll(async () => {
  await db?.drop()
})

/** Adds a dish, variation and post for `owner` (setup, as the superuser). */
async function addPost(owner: string) {
  const dish = await db.client.query(
    "insert into public.dishes (owner_id, category, name) values ($1, 'mains', 'Pizza') returning id",
    [owner],
  )
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id',
    [dish.rows[0].id, owner],
  )
  const post = await db.client.query(
    'insert into public.posts (variation_id, author_id) values ($1, $2) returning id',
    [variation.rows[0].id, owner],
  )
  return post.rows[0].id as string
}

const uploadAs = (user: string, bucket: string, name: string) =>
  db.as('authenticated', user, (q) =>
    q.query('insert into storage.objects (bucket_id, name, owner_id) values ($1, $2, $3)', [
      bucket,
      name,
      user,
    ]),
  )

const photoRow = (owner: string, post: string, position = 0, id = 'p') => ({
  owner,
  post,
  position,
  full: `${owner}/${post}/${id}-full.webp`,
  thumb: `${owner}/${post}/${id}-thumb.webp`,
})

async function insertPhoto(q: typeof db.client, r: ReturnType<typeof photoRow>, owner?: string) {
  return q.query(
    `insert into public.post_photos (post_id, position, full_path, thumb_path${owner ? ', owner_id' : ''})
     values ($1, $2, $3, $4${owner ? ', $5' : ''}) returning id`,
    owner ? [r.post, r.position, r.full, r.thumb, owner] : [r.post, r.position, r.full, r.thumb],
  )
}

describe('photo buckets', () => {
  it('are public with size and type limits', async () => {
    const { rows } = await db.client.query(
      'select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id',
    )
    expect(rows).toEqual([
      {
        id: 'avatars',
        public: true,
        file_size_limit: '2097152',
        allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'],
      },
      {
        id: 'post-photos',
        public: true,
        file_size_limit: '10485760',
        allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'],
      },
    ])
  })

  it('let people upload only into their own folder', async () => {
    await expect(uploadAs(ada, 'post-photos', `${ada}/x/1-full.webp`)).resolves.toBeTruthy()
    await expect(uploadAs(ada, 'avatars', `${ada}/me.webp`)).resolves.toBeTruthy()
    for (const [bucket, name] of [
      ['post-photos', `${ben}/x/1-full.webp`],
      ['post-photos', `x/${ada}/1.webp`],
      ['avatars', `${ben}/me.webp`],
      ['avatars', 'me.webp'],
    ]) {
      await expect(uploadAs(ada, bucket, name)).rejects.toThrow(/row-level security/)
    }
  })

  it("don't take uploads into other buckets or from signed-out visitors", async () => {
    await db.client.query("insert into storage.buckets (id, name) values ('other', 'other')")
    await expect(uploadAs(ada, 'other', `${ada}/x.webp`)).rejects.toThrow(/row-level security/)
    await expect(
      db.as('anon', null, (q) =>
        q.query("insert into storage.objects (bucket_id, name) values ('post-photos', $1)", [
          `${ada}/x.webp`,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("don't let people list, replace or delete someone else's files", async () => {
    await db.client.query(
      "insert into storage.objects (bucket_id, name, owner_id) values ('post-photos', $1, $2), ('post-photos', $3, $4)",
      [`${ada}/p/a.webp`, ada, `${ben}/p/b.webp`, ben],
    )
    const res = await db.as('authenticated', ben, async (q) => [
      (await q.query("select name from storage.objects where bucket_id = 'post-photos'")).rows,
      (
        await q.query("update storage.objects set metadata = '{}' where name = $1", [
          `${ada}/p/a.webp`,
        ])
      ).rowCount,
      (await q.query('delete from storage.objects where name = $1', [`${ada}/p/a.webp`])).rowCount,
      (await q.query('delete from storage.objects where name = $1', [`${ben}/p/b.webp`])).rowCount,
    ])
    expect(res).toEqual([[{ name: `${ben}/p/b.webp` }], 0, 0, 1])
  })
})

describe('photo files', () => {
  it("can't be renamed into someone else's folder", async () => {
    await db.client.query(
      "insert into storage.objects (bucket_id, name, owner_id) values ('avatars', $1, $2)",
      [`${ada}/old.webp`, ada],
    )
    await expect(
      db.as('authenticated', ada, (q) =>
        q.query('update storage.objects set name = $1 where name = $2', [
          `${ben}/stolen.webp`,
          `${ada}/old.webp`,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it("can't be listed or deleted by signed-out visitors", async () => {
    const res = await db.as('anon', null, async (q) => [
      (await q.query('select count(*)::int as n from storage.objects')).rows[0].n,
      (await q.query('delete from storage.objects')).rowCount,
    ])
    expect(res).toEqual([0, 0])
  })
})

describe('post photos', () => {
  it('can be added to your own post and seen by anyone, in order', async () => {
    const rows = await db.as('authenticated', ada, async (q) => {
      await insertPhoto(q, photoRow(ada, adaPost, 1, 'b'))
      await insertPhoto(q, photoRow(ada, adaPost, 0, 'a'))
      await q.query('set local role anon')
      return (
        await q.query(
          'select position, thumb_path from public.post_photos where post_id = $1 order by position',
          [adaPost],
        )
      ).rows
    })
    expect(rows).toEqual([
      { position: 0, thumb_path: `${ada}/${adaPost}/a-thumb.webp` },
      { position: 1, thumb_path: `${ada}/${adaPost}/b-thumb.webp` },
    ])
  })

  it("can't be added to someone else's post", async () => {
    await expect(
      db.as('authenticated', ben, (q) => insertPhoto(q, photoRow(ben, adaPost))),
    ).rejects.toThrow(/foreign key/)
    await expect(
      db.as('authenticated', ben, (q) => insertPhoto(q, photoRow(ada, adaPost), ada)),
    ).rejects.toThrow(/row-level security/)
  })

  it('must point at files in the owner’s folder for that post', async () => {
    const otherPost = await addPost(ada)
    const bad = [
      { ...photoRow(ada, adaPost), full: `${ben}/${adaPost}/p-full.webp` },
      { ...photoRow(ada, adaPost), thumb: `${ada}/${otherPost}/p-thumb.webp` },
      { ...photoRow(ada, adaPost), full: `${ada}/${adaPost}/../${ben}/x.webp` },
      { ...photoRow(ada, adaPost), full: `${ada}/${adaPost}/` },
    ]
    for (const r of bad) {
      await expect(db.as('authenticated', ada, (q) => insertPhoto(q, r))).rejects.toThrow(
        /post_photos_paths_in_own_folder/,
      )
    }
  })

  it('allow at most 10, one per position', async () => {
    await expect(
      db.as('authenticated', ada, (q) => insertPhoto(q, photoRow(ada, adaPost, 10))),
    ).rejects.toThrow(/post_photos_position_range/)
    await expect(
      db.as('authenticated', ada, async (q) => {
        await insertPhoto(q, photoRow(ada, adaPost, 0, 'a'))
        await insertPhoto(q, photoRow(ada, adaPost, 0, 'b'))
      }),
    ).rejects.toThrow(/post_photos_post_position_key/)
  })

  it('can be reordered by swapping, but not moved or repointed', async () => {
    const rows = await db.as('authenticated', ada, async (q) => {
      await insertPhoto(q, photoRow(ada, adaPost, 0, 'a'))
      await insertPhoto(q, photoRow(ada, adaPost, 1, 'b'))
      await q.query('update public.post_photos set position = 1 - position where post_id = $1', [
        adaPost,
      ])
      return (
        await q.query(
          'select position, full_path from public.post_photos where post_id = $1 order by position',
          [adaPost],
        )
      ).rows.map((r) => [r.position, r.full_path.split('/').pop()])
    })
    expect(rows).toEqual([
      [0, 'b-full.webp'],
      [1, 'a-full.webp'],
    ])
    for (const sql of [
      "update public.post_photos set full_path = 'x' where owner_id = $1",
      'update public.post_photos set post_id = gen_random_uuid() where owner_id = $1',
    ]) {
      await expect(db.as('authenticated', ada, (q) => q.query(sql, [ada]))).rejects.toThrow(
        /permission denied/,
      )
    }
  })

  it("can't be reordered by someone else or written when signed out", async () => {
    const { rows } = await insertPhoto(db.client, photoRow(ada, adaPost, 5, 'z'), ada)
    const id = rows[0].id
    try {
      const byBen = await db.as('authenticated', ben, (q) =>
        q.query('update public.post_photos set position = 6 where id = $1', [id]),
      )
      expect(byBen.rowCount).toBe(0)
      for (const sql of [
        'update public.post_photos set position = 6 where id = $1',
        'delete from public.post_photos where id = $1',
      ]) {
        await expect(db.as('anon', null, (q) => q.query(sql, [id]))).rejects.toThrow(
          /permission denied/,
        )
      }
      await expect(
        db.as('anon', null, (q) => insertPhoto(q, photoRow(ada, adaPost, 7), ada)),
      ).rejects.toThrow(/permission denied/)
    } finally {
      await db.client.query('delete from public.post_photos where id = $1', [id])
    }
  })

  it('can only be removed by the owner, and go with the post', async () => {
    const res = await db.as('authenticated', ada, async (q) => {
      const { rows } = await insertPhoto(q, photoRow(ada, adaPost))
      await q.query('set local role authenticated')
      await q.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: ben, role: 'authenticated' }),
      ])
      const byBen = (await q.query('delete from public.post_photos where id = $1', [rows[0].id]))
        .rowCount
      await q.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: ada, role: 'authenticated' }),
      ])
      await q.query('delete from public.posts where id = $1', [adaPost])
      const left = (
        await q.query('select count(*)::int as n from public.post_photos where post_id = $1', [
          adaPost,
        ])
      ).rows[0].n
      return [byBen, left]
    })
    expect(res).toEqual([0, 0])
  })
})
