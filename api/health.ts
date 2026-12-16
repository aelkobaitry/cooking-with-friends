export function GET(): Response {
  return Response.json({ ok: true, service: 'cooking-with-friends' })
}
