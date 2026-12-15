import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// jsdom has no scrolling; the router's scroll restoration calls this.
// (The API tests run in Node, with no window.)
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', { value: vi.fn<() => void>(), writable: true })
}

afterEach(() => {
  cleanup()
})
