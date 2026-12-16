/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { vercelApi } from './scripts/vite-api.ts'

export default defineConfig({
  plugins: [react(), vercelApi()],
  // Vercel's Supabase integration names the browser-safe values NEXT_PUBLIC_*.
  // Everything with these prefixes is bundled: never give a secret key either name.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // These need Postgres (`npm run test:db`) or a browser and Supabase (`npm run test:e2e`).
    exclude: ['**/node_modules/**', 'tests/db/**', 'tests/e2e/**'],
  },
})
