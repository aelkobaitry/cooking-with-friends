import { describe, expect, it } from 'vitest'
import { timeAgo } from './time'

describe('timeAgo', () => {
  const now = new Date(2026, 11, 15, 12, 0)
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()

  it('counts minutes, then hours', () => {
    expect(timeAgo(ago(0), now)).toBe('Just now')
    expect(timeAgo(ago(5), now)).toBe('5m')
    expect(timeAgo(ago(59), now)).toBe('59m')
    expect(timeAgo(ago(60), now)).toBe('1h')
    expect(timeAgo(ago(23 * 60 + 59), now)).toBe('23h')
  })

  it('says Yesterday, then gives the day', () => {
    expect(timeAgo(new Date(2026, 11, 14, 9, 0).toISOString(), now)).toBe('Yesterday')
    expect(timeAgo(new Date(2026, 11, 13, 9, 0).toISOString(), now)).toBe('Dec 13')
    expect(timeAgo(new Date(2025, 10, 2, 9, 0).toISOString(), now)).toBe('Nov 2, 2025')
  })

  it('treats a time a little in the future as just now', () => {
    expect(timeAgo(ago(-2), now)).toBe('Just now')
  })
})
