import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHECK_DELAY_MS, useUsernameCheck } from './username-check'

afterEach(() => {
  vi.useRealTimers()
})

describe('useUsernameCheck', () => {
  it('makes no check when unmounted before the pause ends', async () => {
    vi.useFakeTimers()
    const isTaken = vi.fn<(username: string) => Promise<boolean | null>>(async () => false)
    const { result, unmount } = renderHook(() => useUsernameCheck('ada_l', isTaken))
    expect(result.current.status).toBe('checking')
    await vi.advanceTimersByTimeAsync(CHECK_DELAY_MS / 2)
    unmount()
    await vi.advanceTimersByTimeAsync(CHECK_DELAY_MS * 2)
    expect(isTaken).not.toHaveBeenCalled()

    renderHook(() => useUsernameCheck('ada_l', isTaken))
    await vi.advanceTimersByTimeAsync(CHECK_DELAY_MS)
    expect(isTaken).toHaveBeenCalledWith('ada_l')
  })
})
