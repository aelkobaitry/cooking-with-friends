/**
 * GET /api/health
 *
 * A tiny serverless function that confirms the API side of a deploy is up.
 * Vercel runs every file in `api/` as its own function.
 */
export function GET(): Response {
  return Response.json({ ok: true, service: 'cooking-with-friends' })
}
