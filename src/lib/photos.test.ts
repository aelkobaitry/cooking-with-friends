import { describe, expect, it } from 'vitest'
import { avatarPath, fitWithin, photoProblem, postPhotoPaths } from './photos'

describe('fitWithin', () => {
  it('scales the longest side down to the limit and keeps the shape', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(3000, 4000, 600)).toEqual({ width: 450, height: 600 })
  })

  it('leaves images that already fit alone', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 })
  })

  it('never returns a zero size', () => {
    expect(fitWithin(10000, 1, 600)).toEqual({ width: 600, height: 1 })
  })
})

describe('paths', () => {
  it("keep post photos in the owner's folder for that post", () => {
    expect(postPhotoPaths('u1', 'p1', 'ph1')).toEqual({
      full: 'u1/p1/ph1-full.webp',
      thumb: 'u1/p1/ph1-thumb.webp',
    })
  })

  it("keep avatars in the owner's folder", () => {
    expect(avatarPath('u1', 'a1')).toBe('u1/a1.webp')
  })
})

describe('photoProblem', () => {
  it('accepts photos, including large originals', () => {
    expect(photoProblem({ type: 'image/heic', size: 20 * 1024 * 1024 })).toBeNull()
  })

  it('rejects files that are not photos or are huge', () => {
    expect(photoProblem({ type: 'application/pdf', size: 1000 })).toMatch(/isn’t a photo/)
    expect(photoProblem({ type: 'image/jpeg', size: 41 * 1024 * 1024 })).toMatch(/too large/)
  })
})
