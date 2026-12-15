import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'

const ROOT = join(import.meta.dirname, '..', '..')
const ADMIN_URL = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres'

export type Role = 'anon' | 'authenticated' | 'service_role'

/** Every migration file in supabase/migrations, oldest first. */
export function migrationFiles(): string[] {
  const dir = join(ROOT, 'supabase', 'migrations')
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => join(dir, f))
}

/**
 * A throwaway database with the Supabase stand-ins and every migration applied.
 * Call `drop()` when done.
 */
export async function createTestDatabase() {
  const name = `cwf_test_${randomBytes(6).toString('hex')}`
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  await admin.query(`create database ${name}`)
  await admin.end()

  const url = new URL(ADMIN_URL)
  url.pathname = `/${name}`
  const client = new pg.Client({ connectionString: url.toString() })
  await client.connect()

  await client.query(readFileSync(join(ROOT, 'scripts', 'db', 'supabase-stubs.sql'), 'utf8'))
  for (const file of migrationFiles()) {
    try {
      await client.query(readFileSync(file, 'utf8'))
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err })
    }
  }

  return {
    client,
    /** Run `fn` inside a transaction as the given role and user, then roll it back. */
    async as<T>(role: Role, userId: string | null, fn: (q: pg.Client) => Promise<T>): Promise<T> {
      await client.query('begin')
      try {
        const claims = JSON.stringify(userId ? { sub: userId, role } : { role })
        await client.query(`select set_config('request.jwt.claims', $1, true)`, [claims])
        await client.query(`set local role ${role}`)
        return await fn(client)
      } finally {
        await client.query('rollback')
      }
    },
    /** Create a user in auth.users (as a superuser) and return its id. */
    async createUser(email: string, meta: Record<string, unknown> = {}): Promise<string> {
      const { rows } = await client.query<{ id: string }>(
        'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
        [email, meta],
      )
      return rows[0].id
    },
    async drop() {
      await client.end()
      const a = new pg.Client({ connectionString: ADMIN_URL })
      await a.connect()
      await a.query(`drop database if exists ${name} with (force)`)
      await a.end()
    },
  }
}

export type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>
