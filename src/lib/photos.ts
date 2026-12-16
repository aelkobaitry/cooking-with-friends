// Limits must match the storage buckets in supabase/migrations/*_photo_storage.sql.

export const POST_PHOTOS_BUCKET = 'post-photos'
export const AVATARS_BUCKET = 'avatars'

export const MAX_PHOTOS_PER_POST = 10
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const MAX_POST_PHOTO_BYTES = 10 * 1024 * 1024
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024
// Above the bucket limits on purpose: originals are resized before upload.
export const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024

export const PHOTO_SIZES = { full: 1600, thumb: 600, avatar: 400 } as const

export type PhotoExtension = 'webp' | 'jpg'

// Its message is shown to the person as is.
export class PhotoError extends Error {}

// Use a new photo id per upload: public files are cached, so a reused name shows an old picture.
export function postPhotoPaths(
  userId: string,
  postId: string,
  photoId: string,
  ext: PhotoExtension,
) {
  const folder = `${userId}/${postId}`
  return { full: `${folder}/${photoId}-full.${ext}`, thumb: `${folder}/${photoId}-thumb.${ext}` }
}

// Use a new file id each time, for the same caching reason as postPhotoPaths.
export function avatarPath(userId: string, fileId: string, ext: PhotoExtension) {
  return `${userId}/${fileId}.${ext}`
}

export function fitWithin(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// Whether the browser can read the format (HEIC opens only in Safari) is found out when decoding.
export function photoProblem(file: { type: string; size: number }): string | null {
  // Some browsers report an empty type for HEIC files; let the decoder decide.
  if (file.type && !file.type.startsWith('image/')) return 'That file isn’t a photo.'
  if (file.size > MAX_ORIGINAL_BYTES) return 'That photo is too large (over 40 MB).'
  return null
}

export interface ResizedPhoto {
  blob: Blob
  width: number
  height: number
  ext: PhotoExtension
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement

async function decode(source: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(source, { imageOrientation: 'from-image' })
  } catch (error) {
    // Older browsers reject the option itself; they apply EXIF rotation anyway.
    if (error instanceof TypeError) {
      try {
        return await createImageBitmap(source)
      } catch {
        // fall through to the friendly message
      }
    }
    throw new PhotoError(
      'This browser can’t open that photo. Try a JPEG or PNG (on iPhone, HEIC photos work in Safari).',
    )
  }
}

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function draw(image: CanvasImageSource, width: number, height: number, background?: string) {
  const canvas = makeCanvas(width, height)
  const context = canvas.getContext('2d') as
    OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null
  if (!context) throw new PhotoError('This browser can’t resize photos.')
  if (background) {
    context.fillStyle = background
    context.fillRect(0, 0, width, height)
  }
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, height)
  return canvas
}

async function encode(canvas: AnyCanvas, type: string, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality })
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new PhotoError('Couldn’t save that photo.'))),
      type,
      quality,
    ),
  )
}

export async function resize(
  image: CanvasImageSource & { width: number; height: number },
  maxSide: number,
  quality = 0.82,
): Promise<ResizedPhoto> {
  const { width, height } = fitWithin(image.width, image.height, maxSide)
  const webp = await encode(draw(image, width, height), 'image/webp', quality)
  if (webp.type === 'image/webp') return { blob: webp, width, height, ext: 'webp' }
  // Safari can't write WebP and quietly returns a far larger PNG, so use JPEG,
  // on white because JPEG has no transparency.
  const jpeg = await encode(draw(image, width, height, '#ffffff'), 'image/jpeg', quality)
  return { blob: jpeg, width, height, ext: 'jpg' }
}

function checkSize(photo: ResizedPhoto, limit: number) {
  if (photo.blob.size > limit) throw new PhotoError('That photo is still too large after resizing.')
  return photo
}

// The thumb is made from the full version so the possibly huge original is decoded only once.
export async function makePostPhotoVersions(file: Blob) {
  const original = await decode(file)
  let fullBitmap: ImageBitmap | undefined
  try {
    const full = checkSize(await resize(original, PHOTO_SIZES.full), MAX_POST_PHOTO_BYTES)
    original.close()
    fullBitmap = await decode(full.blob)
    const thumb = checkSize(await resize(fullBitmap, PHOTO_SIZES.thumb), MAX_POST_PHOTO_BYTES)
    // postPhotoPaths gives both versions one extension.
    if (thumb.ext !== full.ext) throw new PhotoError('Couldn’t save that photo.')
    return { full, thumb }
  } finally {
    original.close()
    fullBitmap?.close()
  }
}

export async function makeAvatar(file: Blob) {
  const original = await decode(file)
  try {
    return checkSize(await resize(original, PHOTO_SIZES.avatar), MAX_AVATAR_BYTES)
  } finally {
    original.close()
  }
}
