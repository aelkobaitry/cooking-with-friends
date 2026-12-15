/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Vercel's Supabase integration names the browser-safe values NEXT_PUBLIC_*,
  // so expose those as well as VITE_*. Only public values use these prefixes:
  // never give a secret key either name.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Database tests need Postgres and run with `npm run test:db`.
    exclude: ['**/node_modules/**', 'tests/db/**'],
  },
})
