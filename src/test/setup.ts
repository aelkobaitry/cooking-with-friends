import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// jsdom has no scrollTo or scrollIntoView, which the router and the post page call.
// The API tests run in Node, with no window.
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', { value: vi.fn<() => void>(), writable: true })
  Element.prototype.scrollIntoView = vi.fn<() => void>()
}

afterEach(() => {
  cleanup()
})
