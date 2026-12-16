import { createHash, timingSafeEqual } from 'node:crypto'

export function cronReply(
  body: object,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } })
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

function authorized(header: string | null, secret: string): boolean {
  const token = /^Bearer (.+)$/.exec(header ?? '')?.[1]
  return token !== undefined && timingSafeEqual(digest(token), digest(secret))
}

// Vercel Cron sends CRON_SECRET as a bearer token.
export function refuseCronRequest(
  request: Request,
  env: NodeJS.ProcessEnv,
  job: string,
): Response | null {
  if (request.method !== 'GET') {
    return cronReply({ error: 'method_not_allowed' }, 405, { allow: 'GET' })
  }
  const secret = env.CRON_SECRET
  if (!secret) {
    console.error(`${job} refused to run: CRON_SECRET is not set`)
    return cronReply({ error: 'not_configured' }, 500)
  }
  if (!authorized(request.headers.get('authorization'), secret)) {
    return cronReply({ error: 'unauthorized' }, 401)
  }
  return null
}
