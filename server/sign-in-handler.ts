export interface SessionTokens {
  access_token: string
  refresh_token: string
}

export type SignInFailure =
  'invalid_credentials' | 'email_not_confirmed' | 'over_request_rate_limit'

export interface SignInStore {
  emailForUsername(username: string): Promise<string | null>
  signIn(email: string, password: string): Promise<SessionTokens | SignInFailure>
}

// .invalid is a reserved top-level domain, so no account can have this address.
export const NO_ACCOUNT_EMAIL = 'no-account@sign-in.invalid'

const STATUS: Record<SignInFailure | 'bad_request' | 'json_required', number> = {
  bad_request: 400,
  json_required: 415,
  invalid_credentials: 401,
  email_not_confirmed: 403,
  over_request_rate_limit: 429,
}

function reply(body: object, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } })
}

function fail(code: keyof typeof STATUS): Response {
  return reply({ error: code }, STATUS[code])
}

export async function handleSignIn(request: Request, store: SignInStore): Promise<Response> {
  if (request.method !== 'POST') {
    return reply({ error: 'method_not_allowed' }, 405, { allow: 'POST' })
  }
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    return fail('json_required')
  }

  let body: { username?: unknown; password?: unknown } | null
  try {
    body = (await request.json()) as typeof body
  } catch {
    return fail('bad_request')
  }
  const username = body?.username
  const password = body?.password
  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    !username.trim() ||
    username.length > 64 ||
    !password ||
    password.length > 1024
  ) {
    return fail('bad_request')
  }

  // Unknown usernames answer exactly like wrong passwords, so they can't be told apart.
  const handle = username.trim().toLowerCase()
  const email = /^[a-z0-9_]{1,30}$/.test(handle) ? await store.emailForUsername(handle) : null
  if (!email) {
    // Still ask Supabase, so an unknown username takes as long and meets the same rate limit.
    const result = await store.signIn(NO_ACCOUNT_EMAIL, password)
    return fail(result === 'over_request_rate_limit' ? result : 'invalid_credentials')
  }

  const result = await store.signIn(email, password)
  if (typeof result === 'string') return fail(result)
  return reply({ access_token: result.access_token, refresh_token: result.refresh_token })
}
