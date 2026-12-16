import { execFileSync } from 'node:child_process'
import { defineConfig, devices } from '@playwright/test'

// Its own port, so a running `npm run dev` isn't reused; allowed in supabase/config.jsonc redirects.
const PORT = 5180
const BASE_URL = `http://127.0.0.1:${PORT}`

// The runner reads the local stack once; its workers inherit these.
if (!process.env.E2E_SUPABASE_URL) {
  try {
    const status = execFileSync('npx', ['supabase', 'status', '-o', 'env'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const found = new Map(
      [...status.matchAll(/^([A-Z0-9_]+)="?(.*?)"?$/gm)].map((match) => [match[1], match[2]]),
    )
    const names = {
      E2E_SUPABASE_URL: 'API_URL',
      E2E_SUPABASE_PUBLISHABLE_KEY: 'PUBLISHABLE_KEY',
      E2E_SUPABASE_SECRET_KEY: 'SECRET_KEY',
      E2E_MAILPIT_URL: 'MAILPIT_URL',
    }
    for (const [name, from] of Object.entries(names)) {
      const value = found.get(from)
      if (value) process.env[name] ??= value
    }
  } catch {
    // tests/e2e/global-setup.ts says what's missing.
  }
}

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: process.env.E2E_SUPABASE_URL ?? '',
      VITE_SUPABASE_PUBLISHABLE_KEY: process.env.E2E_SUPABASE_PUBLISHABLE_KEY ?? '',
      SUPABASE_URL: process.env.E2E_SUPABASE_URL ?? '',
      SUPABASE_SECRET_KEY: process.env.E2E_SUPABASE_SECRET_KEY ?? '',
    },
  },
})
