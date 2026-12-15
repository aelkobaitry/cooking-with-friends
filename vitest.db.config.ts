import { defineConfig } from 'vitest/config'

// Database tests: need a Postgres server (DATABASE_URL, default postgres://postgres:postgres@localhost:5432/postgres).
export default defineConfig({
  test: {
    include: ['tests/db/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
})
