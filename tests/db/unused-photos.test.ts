import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let db: TestDatabase
let ada: string
let adaPost: string

beforeAll(async () => {
  db = await createTestDatabase()
  ada = await db.createUser('ada@example.com', { username: 'ada' })
  const dish = await db.client.query(
    "insert into public.dishes (owner_id, category, name) values ($1, 'mains', 'Pizza') returning id",
    [ada],
  )
  const variation = await db.client.query(
    'insert into public.variations (dish_id, owner_id) values ($1, $2) returning id',
    [dish.rows[0].id, ada],
  )
  const post = await db.client.query(
    'insert into public.posts (variation_id, author_id) values ($1, $2) returning id',
    [variation.rows[0].id, ada],
  )
  adaPost = post.rows[0].id
  await db.client.query("insert into storage.buckets (id, name) values ('other', 'other')")
})

afterAll(async () => {
  await db?.drop()
})

beforeEach(async () => {
  await db.client.query('delete from public.post_photos')
  await db.client.query('update public.profiles set avatar_path = null')
  await db.client.query('delete from storage.objects')
})

async function addFile(bucket: string, name: string, age = '2 days') {
  await db.client.query(
    `insert into storage.objects (bucket_id, name, created_at) values ($1, $2, now() - $3::interval)`,
    [bucket, name, age],
  )
}

async function unused(sql = 'select * from public.unused_photo_files()', params: unknown[] = []) {
  const { rows } = await db.as('service_role', null, (q) => q.query(sql, params))
  return rows.map((r) => `${r.bucket_id}:${r.name}`)
}

describe('unused_photo_files', () => {
  it('lists files no post or profile uses, once they are older than the cutoff', async () => {
    const dir = `${ada}/${adaPost}`
    await addFile('post-photos', `${dir}/used-full.webp`)
    await addFile('post-photos', `${dir}/used-thumb.webp`)
    await addFile('post-photos', `${dir}/gone-full.webp`)
    await addFile('post-photos', `${dir}/gone-thumb.webp`)
    await addFile('post-photos', `${dir}/uploading-full.webp`, '2 hours')
    await addFile('post-photos', `${dir}/just-now-full.webp`, '10 minutes')
    await addFile('avatars', `${ada}/me.webp`)
    await addFile('avatars', `${ada}/old.webp`)
    await addFile('other', `${ada}/gone-full.webp`)
    await db.client.query(
      'insert into public.post_photos (post_id, owner_id, position, full_path, thumb_path) values ($1, $2, 0, $3, $4)',
      [adaPost, ada, `${dir}/used-full.webp`, `${dir}/used-thumb.webp`],
    )
    await db.client.query('update public.profiles set avatar_path = $1 where id = $2', [
      `${ada}/me.webp`,
      ada,
    ])

    expect(await unused()).toEqual([
      `avatars:${ada}/old.webp`,
      `post-photos:${dir}/gone-full.webp`,
      `post-photos:${dir}/gone-thumb.webp`,
    ])
    const sooner = await unused('select * from public.unused_photo_files(older_than => $1)', ['0'])
    expect(sooner).toContain(`post-photos:${dir}/uploading-full.webp`)
    expect(sooner).not.toContain(`post-photos:${dir}/just-now-full.webp`)
  })

  it('matches a file only against its own bucket', async () => {
    await addFile('post-photos', `${ada}/me.webp`)
    await db.client.query('update public.profiles set avatar_path = $1 where id = $2', [
      `${ada}/me.webp`,
      ada,
    ])
    expect(await unused()).toEqual([`post-photos:${ada}/me.webp`])
  })

  it('returns at most max_rows files', async () => {
    for (let i = 0; i < 5; i++) await addFile('avatars', `${ada}/${i}.webp`)
    expect(await unused('select * from public.unused_photo_files(max_rows => 2)')).toHaveLength(2)
    expect(await unused()).toHaveLength(5)
  })

  it('can only be run by the server', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(
        db.as(role, role === 'anon' ? null : ada, (q) =>
          q.query('select * from public.unused_photo_files()'),
        ),
      ).rejects.toThrow(/permission denied/)
    }
  })
})
