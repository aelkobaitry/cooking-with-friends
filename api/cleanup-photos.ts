import { handlePhotoCleanup } from '../server/photo-cleanup-handler.js'
import { supabasePhotoCleanupStore } from '../server/photo-cleanup-store.js'

export async function GET(request: Request): Promise<Response> {
  try {
    return await handlePhotoCleanup(request, () => supabasePhotoCleanupStore())
  } catch {
    console.error('photo cleanup failed unexpectedly')
    return Response.json(
      { error: 'cleanup_failed' },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    )
  }
}
