/**
 * Photo rules shared by the upload screens. The limits match the storage
 * buckets in supabase/migrations/*_photo_storage.sql, so a file that passes
 * here won't be refused by Supabase Storage.
 */

export const POST_PHOTOS_BUCKET = 'post-photos'
export const AVATARS_BUCKET = 'avatars'

export const MAX_PHOTOS_PER_POST = 10
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
/** Largest file the post-photos bucket takes (10 MB). */
export const MAX_POST_PHOTO_BYTES = 10 * 1024 * 1024
/** Largest file the avatars bucket takes (2 MB). */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024

/** Longest side, in pixels, of each saved version. */
export const PHOTO_SIZES = { full: 1600, thumb: 600, avatar: 400 } as const

/** Where a post photo's two versions are stored in the post-photos bucket. */
export function postPhotoPaths(userId: string, postId: string, photoId: string) {
  const folder = `${userId}/${postId}`
  return { full: `${folder}/${photoId}-full.webp`, thumb: `${folder}/${photoId}-thumb.webp` }
}

/** Where a profile picture is stored in the avatars bucket. */
export function avatarPath(userId: string, fileId: string) {
  return `${userId}/${fileId}.webp`
}

/**
 * The size an image should be scaled to so its longest side is at most
 * `maxSide`, keeping its shape. Images that already fit keep their size.
 */
export function fitWithin(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** Why a picked file can't be used, or null if it's fine to resize and upload. */
export function photoProblem(file: { type: string; size: number }): string | null {
  // Phones often hand over HEIC; the browser converts what it can decode, so
  // only reject files that aren't images at all. The resized upload is WebP.
  if (!file.type.startsWith('image/')) return 'That file isn’t a photo.'
  // Before resizing, allow large originals; the resized versions are small.
  if (file.size > 40 * 1024 * 1024) return 'That photo is too large (over 40 MB).'
  return null
}

/**
 * Resizes an image in the browser and returns it as WebP, with its new size.
 * Used to make the full and thumb versions before upload.
 */
export async function resizeImage(
  source: Blob,
  maxSide: number,
  quality = 0.85,
): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide)
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser can’t resize photos.')
    context.drawImage(bitmap, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    return { blob, width, height }
  } finally {
    bitmap.close()
  }
}
