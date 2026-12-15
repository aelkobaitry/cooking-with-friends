/**
 * Photo rules and resizing shared by the upload screens. The limits match the
 * storage buckets in supabase/migrations/*_photo_storage.sql. Pick a file, run
 * it through makePostPhotoVersions or makeAvatar, and upload what comes back:
 * those results always fit the bucket limits.
 */

export const POST_PHOTOS_BUCKET = 'post-photos'
export const AVATARS_BUCKET = 'avatars'

export const MAX_PHOTOS_PER_POST = 10
/** Types the buckets accept. Resized photos are always WebP or JPEG. */
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
/** Largest file the post-photos bucket takes (10 MB). */
export const MAX_POST_PHOTO_BYTES = 10 * 1024 * 1024
/** Largest file the avatars bucket takes (2 MB). */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024
/** Largest original we try to open; the resized versions are far smaller. */
export const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024

/** Longest side, in pixels, of each saved version. */
export const PHOTO_SIZES = { full: 1600, thumb: 600, avatar: 400 } as const

export type PhotoExtension = 'webp' | 'jpg'

/** A problem the person can act on, with a message ready to show them. */
export class PhotoError extends Error {}

/**
 * Where a post photo's two versions are stored in the post-photos bucket.
 * Use a new photo id for every upload: public files are cached, so reusing a
 * name could show an old picture.
 */
export function postPhotoPaths(
  userId: string,
  postId: string,
  photoId: string,
  ext: PhotoExtension,
) {
  const folder = `${userId}/${postId}`
  return { full: `${folder}/${photoId}-full.${ext}`, thumb: `${folder}/${photoId}-thumb.${ext}` }
}

/** Where a profile picture is stored in the avatars bucket. Use a new file id each time. */
export function avatarPath(userId: string, fileId: string, ext: PhotoExtension) {
  return `${userId}/${fileId}.${ext}`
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

/**
 * A quick check before trying to open a picked file. Returns a message to show,
 * or null to go ahead. Whether the browser can actually read the format (HEIC
 * works in Safari only) is found out when resizing.
 */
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

/**
 * Scales an image so its longest side is at most `maxSide` and encodes it as
 * WebP. Browsers that can't write WebP (Safari) quietly hand back PNG, which
 * is far larger, so those get JPEG on a white background instead.
 */
export async function resize(
  image: CanvasImageSource & { width: number; height: number },
  maxSide: number,
  quality = 0.82,
): Promise<ResizedPhoto> {
  const { width, height } = fitWithin(image.width, image.height, maxSide)
  const webp = await encode(draw(image, width, height), 'image/webp', quality)
  if (webp.type === 'image/webp') return { blob: webp, width, height, ext: 'webp' }
  const jpeg = await encode(draw(image, width, height, '#ffffff'), 'image/jpeg', quality)
  return { blob: jpeg, width, height, ext: 'jpg' }
}

function checkSize(photo: ResizedPhoto, limit: number) {
  if (photo.blob.size > limit) throw new PhotoError('That photo is still too large after resizing.')
  return photo
}

/**
 * The two versions saved for a post photo: `full` for the post page and
 * `thumb` for the feed. The thumbnail is made from the full version, so the
 * (possibly huge) original is decoded only once.
 */
export async function makePostPhotoVersions(file: Blob) {
  const original = await decode(file)
  let fullBitmap: ImageBitmap | undefined
  try {
    const full = checkSize(await resize(original, PHOTO_SIZES.full), MAX_POST_PHOTO_BYTES)
    original.close()
    fullBitmap = await decode(full.blob)
    const thumb = checkSize(await resize(fullBitmap, PHOTO_SIZES.thumb), MAX_POST_PHOTO_BYTES)
    // Both versions share one extension so their paths match.
    if (thumb.ext !== full.ext) throw new PhotoError('Couldn’t save that photo.')
    return { full, thumb }
  } finally {
    original.close()
    fullBitmap?.close()
  }
}

/** A square-ish profile picture, at most 400px on its longest side. */
export async function makeAvatar(file: Blob) {
  const original = await decode(file)
  try {
    return checkSize(await resize(original, PHOTO_SIZES.avatar), MAX_AVATAR_BYTES)
  } finally {
    original.close()
  }
}
