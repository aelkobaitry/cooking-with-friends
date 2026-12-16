/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // Vercel's Supabase integration names the browser-safe values NEXT_PUBLIC_*.
  // Everything with these prefixes is bundled: never give a secret key either name.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // These need Postgres and run with `npm run test:db`.
    exclude: ['**/node_modules/**', 'tests/db/**'],
  },
})
