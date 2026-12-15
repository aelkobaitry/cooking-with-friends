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

async function adminQuery(sql: string) {
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  try {
    await admin.query(sql)
  } finally {
    await admin.end()
  }
}

/**
 * A throwaway database with the Supabase stand-ins and every migration applied.
 * Migrations run as `supabase_migrator`, a non-superuser like Supabase's own
 * `postgres` role. Call `drop()` when done.
 */
export async function createTestDatabase() {
  const name = `cwf_test_${randomBytes(6).toString('hex')}`
  await adminQuery(`create database ${name}`)

  const url = new URL(ADMIN_URL)
  url.pathname = `/${name}`
  const client = new pg.Client({ connectionString: url.toString() })

  const drop = async () => {
    await client.end().catch(() => {})
    await adminQuery(`drop database if exists ${name} with (force)`)
  }

  try {
    await client.connect()
    await client.query(readFileSync(join(ROOT, 'scripts', 'db', 'supabase-stubs.sql'), 'utf8'))
    for (const file of migrationFiles()) {
      await client.query('set role supabase_migrator')
      try {
        await client.query(readFileSync(file, 'utf8'))
      } catch (err) {
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err })
      } finally {
        await client.query('reset role')
      }
    }
  } catch (err) {
    await drop()
    throw err
  }

  let insideAs = false
  const assertOutsideAs = (what: string) => {
    if (insideAs)
      throw new Error(`${what} can't be called inside as(): it would run as the test role`)
  }

  return {
    /** Superuser connection, for setup and checks that should ignore permissions. */
    client,
    /** Run `fn` inside a transaction as the given role and user, then roll it back. */
    async as<T>(role: Role, userId: string | null, fn: (q: pg.Client) => Promise<T>): Promise<T> {
      assertOutsideAs('as()')
      try {
        insideAs = true
        await client.query('begin')
        const claims = JSON.stringify(userId ? { sub: userId, role } : { role })
        await client.query(`select set_config('request.jwt.claims', $1, true)`, [claims])
        await client.query(`set local role ${role}`)
        return await fn(client)
      } finally {
        await client.query('rollback').catch(() => {})
        insideAs = false
      }
    },
    /**
     * Sign a user up: insert into auth.users as supabase_auth_admin, the way
     * Supabase Auth does, so sign-up triggers run with the same rights.
     */
    async createUser(email: string, meta: Record<string, unknown> = {}): Promise<string> {
      assertOutsideAs('createUser()')
      await client.query('set role supabase_auth_admin')
      try {
        const { rows } = await client.query<{ id: string }>(
          'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
          [email, meta],
        )
        return rows[0].id
      } finally {
        await client.query('reset role')
      }
    },
    drop,
  }
}

export type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>
