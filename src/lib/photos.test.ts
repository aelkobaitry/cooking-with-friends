import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  avatarPath,
  fitWithin,
  makeAvatar,
  makePostPhotoVersions,
  PhotoError,
  photoProblem,
  postPhotoPaths,
} from './photos'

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
    expect(postPhotoPaths('u1', 'p1', 'ph1', 'webp')).toEqual({
      full: 'u1/p1/ph1-full.webp',
      thumb: 'u1/p1/ph1-thumb.webp',
    })
  })

  it("keep avatars in the owner's folder", () => {
    expect(avatarPath('u1', 'a1', 'jpg')).toBe('u1/a1.jpg')
  })
})

describe('photoProblem', () => {
  it('lets photos through, including large originals and files with no type', () => {
    expect(photoProblem({ type: 'image/jpeg', size: 20 * 1024 * 1024 })).toBeNull()
    expect(photoProblem({ type: '', size: 1000 })).toBeNull()
  })

  it('rejects files that are not photos or are huge', () => {
    expect(photoProblem({ type: 'application/pdf', size: 1000 })).toMatch(/isn’t a photo/)
    expect(photoProblem({ type: 'image/jpeg', size: 41 * 1024 * 1024 })).toMatch(/too large/)
  })
})

/**
 * A stand-in for the browser's image APIs. `writes` is the type the canvas
 * really produces when asked for WebP (Safari produces PNG).
 */
function fakeBrowser({ writes = 'image/webp', decodes = true, size = 1000 } = {}) {
  const drawn: { width: number; height: number; background?: string }[] = []
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn<(source: Blob) => Promise<{ width: number; height: number; close: () => void }>>(
      async (source) => {
        if (!decodes) throw new DOMException('The source image could not be decoded.')
        const dims = (source as unknown as { dims?: [number, number] }).dims ?? [4000, 3000]
        return { width: dims[0], height: dims[1], close: () => {} }
      },
    ),
  )
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      width: number
      height: number
      constructor(width: number, height: number) {
        this.width = width
        this.height = height
      }
      getContext() {
        const record: { width: number; height: number; background?: string } = {
          width: this.width,
          height: this.height,
        }
        drawn.push(record)
        return {
          set fillStyle(value: string) {
            record.background = value
          },
          fillRect: () => {},
          drawImage: () => {},
        }
      }
      async convertToBlob({ type }: { type: string }) {
        const blob = new Blob([new Uint8Array(size)], {
          type: type === 'image/webp' ? writes : type,
        })
        return Object.assign(blob, { dims: [this.width, this.height] })
      }
    },
  )
  return drawn
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('makePostPhotoVersions', () => {
  it('makes a 1600px and a 600px WebP version', async () => {
    fakeBrowser()
    const { full, thumb } = await makePostPhotoVersions(new Blob(['x'], { type: 'image/jpeg' }))
    expect([full.width, full.height, full.ext, full.blob.type]).toEqual([
      1600,
      1200,
      'webp',
      'image/webp',
    ])
    expect([thumb.width, thumb.height, thumb.ext]).toEqual([600, 450, 'webp'])
  })

  it('falls back to JPEG on a white background where the browser can’t write WebP', async () => {
    const drawn = fakeBrowser({ writes: 'image/png' })
    const { full, thumb } = await makePostPhotoVersions(new Blob(['x'], { type: 'image/jpeg' }))
    expect([full.ext, full.blob.type, thumb.ext]).toEqual(['jpg', 'image/jpeg', 'jpg'])
    expect(drawn.some((d) => d.background === '#ffffff')).toBe(true)
  })

  it('explains when the browser can’t open the photo', async () => {
    fakeBrowser({ decodes: false })
    await expect(makePostPhotoVersions(new Blob(['x']))).rejects.toThrow(PhotoError)
    await expect(makePostPhotoVersions(new Blob(['x']))).rejects.toThrow(/JPEG or PNG/)
  })
})

describe('makeAvatar', () => {
  it('makes a 400px picture', async () => {
    fakeBrowser()
    const avatar = await makeAvatar(new Blob(['x']))
    expect([avatar.width, avatar.height]).toEqual([400, 300])
  })

  it('refuses a result over the 2 MB avatar limit', async () => {
    fakeBrowser({ size: 3 * 1024 * 1024 })
    await expect(makeAvatar(new Blob(['x']))).rejects.toThrow(/too large/)
  })
})
