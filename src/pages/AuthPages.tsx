import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { flushSync } from 'react-dom'
import { Field } from '../components/Field'
import { emailLinkFailed, safeRedirect, useAuth } from '../lib/auth'
import {
  checkSignUp,
  USERNAME_RULE,
  type SignUpErrors,
  type SignUpField,
} from '../lib/sign-up-rules'

function AuthScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="app auth">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="app-header">
        <Link to="/" className="app-name">
          Cooking with Friends
        </Link>
      </header>
      <main id="content" className="auth-main" tabIndex={-1}>
        <title>{`${title} · Cooking with Friends`}</title>
        <h1 className="screen-title">{title}</h1>
        {children}
      </main>
    </div>
  )
}

function Loading() {
  return <output className="loading">Loading…</output>
}

function Unavailable() {
  return (
    <output className="notice">
      Sign-in isn’t set up yet. The Supabase settings are missing (see the README).
    </output>
  )
}

type SignInMode = 'password' | 'link'

export function SignInPage() {
  const auth = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const state = location.state as { from?: unknown; linkError?: unknown } | null
  // Sign-in links come back here with where to go next in the query.
  const from = safeRedirect(state?.from ?? new URLSearchParams(location.search).get('next'))
  const signInLinkFailed = emailLinkFailed(location)
  const [mode, setMode] = useState<SignInMode>(signInLinkFailed ? 'link' : 'password')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [linkEmail, setLinkEmail] = useState('')
  const [linkEmailProblem, setLinkEmailProblem] = useState<string>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (sentTo) document.getElementById('content')?.focus()
  }, [sentTo])

  // onSubmit doesn't navigate: a successful sign-in changes status and this redirects.
  if (auth.status === 'signed-in') return <Navigate to={from} replace />
  if (auth.status === 'loading') {
    return (
      <AuthScreen title="Sign in">
        <Loading />
      </AuthScreen>
    )
  }

  function focusField(name: string) {
    const input = form.current?.elements.namedItem(name)
    if (input instanceof HTMLInputElement) input.focus()
  }

  function switchTo(next: SignInMode) {
    if (busy) return
    flushSync(() => {
      setMode(next)
      setError(null)
      setLinkEmailProblem(undefined)
      if (next === 'link' && identifier.includes('@')) setLinkEmail(identifier.trim())
    })
    focusField(next === 'link' ? 'email' : 'identifier')
  }

  async function signIn(event: FormEvent) {
    event.preventDefault()
    if (!auth.backend || busy) return
    if (!identifier.trim() || !password) {
      // Clear first so screen readers announce the same message again.
      flushSync(() => setError(null))
      setError('Enter your email or username, and your password.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await auth.backend.signIn(identifier.trim(), password)
    setBusy(false)
    if (result.error) setError(result.error)
  }

  async function sendLink(event: FormEvent) {
    event.preventDefault()
    if (!auth.backend || busy) return
    setError(null)
    const email = linkEmail.trim()
    if (!email.includes('@')) {
      // flushSync so the error is on the field before it takes focus.
      flushSync(() => setLinkEmailProblem('Enter your email address to get a sign-in link.'))
      focusField('email')
      return
    }
    setLinkEmailProblem(undefined)
    setBusy(true)
    const result = await auth.backend.sendSignInLink(email, from)
    setBusy(false)
    if (result.error) {
      setError(result.error)
      return
    }
    setSentTo(email)
    if (signInLinkFailed) navigate('/sign-in', { replace: true, state: { from } })
  }

  if (sentTo) {
    return (
      <AuthScreen title="Check your email">
        <p>
          If there’s an account for <strong>{sentTo}</strong>, a sign-in link is on its way. Open it
          on this device.
        </p>
        <p className="muted">
          If it doesn’t arrive in a few minutes, try again later or sign in with your password.
        </p>
        <p className="auth-switch">
          <button
            className="link-button"
            type="button"
            onClick={() => {
              flushSync(() => {
                setSentTo(null)
                setMode('password')
              })
              focusField('identifier')
            }}
          >
            Sign in with a password instead
          </button>
        </p>
      </AuthScreen>
    )
  }

  return (
    <AuthScreen title="Sign in">
      {auth.status === 'unavailable' && <Unavailable />}
      {signInLinkFailed ? (
        <output className="notice">
          That sign-in link didn’t work. It may have expired or already been used. Ask for a new
          one.
        </output>
      ) : (
        state?.linkError === true && (
          <output className="notice">
            That email link didn’t work. It may have expired or already been used. Try signing in.
          </output>
        )
      )}
      <form ref={form} className="form" onSubmit={mode === 'link' ? sendLink : signIn} noValidate>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {mode === 'password' ? (
          <>
            <Field
              label="Email or username"
              name="identifier"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />
            <Field
              label="Password"
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              className="button"
              type="submit"
              disabled={!auth.backend}
              aria-disabled={busy || undefined}
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </>
        ) : (
          <>
            <Field
              label="Email"
              hint="We’ll email you a link that signs you in."
              type="email"
              name="email"
              autoComplete="email"
              value={linkEmail}
              error={linkEmailProblem}
              onChange={(e) => setLinkEmail(e.target.value)}
            />
            <button
              className="button"
              type="submit"
              disabled={!auth.backend}
              aria-disabled={busy || undefined}
            >
              {busy ? 'Sending…' : 'Send link'}
            </button>
          </>
        )}
      </form>
      <p className="auth-switch">
        <button
          className="link-button"
          type="button"
          aria-disabled={busy || undefined}
          onClick={() => switchTo(mode === 'link' ? 'password' : 'link')}
        >
          {mode === 'link' ? 'Sign in with a password instead' : 'Email me a sign-in link instead'}
        </button>
      </p>
      <p className="auth-switch">
        New here? <Link to="/sign-up">Create an account</Link>
      </p>
    </AuthScreen>
  )
}

// Order matters: the first field with an error gets focus.
const FIELD_NAMES: [SignUpField, string][] = [
  ['displayName', 'name'],
  ['username', 'username'],
  ['email', 'email'],
  ['password', 'password'],
]

export function SignUpPage() {
  const auth = useAuth()
  const [values, setValues] = useState<Record<SignUpField, string>>({
    displayName: '',
    username: '',
    email: '',
    password: '',
  })
  const [errors, setErrors] = useState<SignUpErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)

  // The check-email screen replaces the form at the same URL, so focus is lost with the button.
  useEffect(() => {
    if (sentTo) document.getElementById('content')?.focus()
  }, [sentTo])

  if (auth.status === 'signed-in') return <Navigate to="/" replace />
  if (auth.status === 'loading') {
    return (
      <AuthScreen title="Create an account">
        <Loading />
      </AuthScreen>
    )
  }

  if (sentTo) {
    return (
      <AuthScreen title="Check your email">
        <p>
          We sent a link to <strong>{sentTo}</strong>. Open it to finish signing up, then sign in.
        </p>
        <p className="muted">
          If you already have an account with this email, no new link comes. Sign in instead.
        </p>
        <p className="auth-switch">
          <Link to="/sign-in">Go to sign in</Link>
        </p>
      </AuthScreen>
    )
  }

  function set(field: SignUpField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  function showErrors(next: SignUpErrors) {
    // flushSync so the error is on the field before it takes focus.
    flushSync(() => setErrors(next))
    const first = FIELD_NAMES.find(([field]) => next[field])
    if (!first) return
    const input = form.current?.elements.namedItem(first[1])
    if (input instanceof HTMLInputElement) input.focus()
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!auth.backend || busy) return
    setFormError(null)
    const found = checkSignUp(values)
    if (Object.keys(found).length > 0) {
      showErrors(found)
      return
    }
    setErrors({})
    setBusy(true)
    const backend = auth.backend
    if (await backend.isUsernameTaken(values.username)) {
      setBusy(false)
      showErrors({ username: 'That username is taken. Try another.' })
      return
    }
    const email = values.email.trim()
    const result = await backend.signUp({
      email,
      password: values.password,
      username: values.username,
      displayName: values.displayName.trim(),
    })
    setBusy(false)
    if (result.error !== null) setFormError(result.error)
    else if (result.needsConfirmation) setSentTo(email)
    // Otherwise they're signed in, and the status change redirects them.
  }

  return (
    <AuthScreen title="Create an account">
      {auth.status === 'unavailable' && <Unavailable />}
      <form ref={form} className="form" onSubmit={onSubmit} noValidate>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}
        <Field
          label="Name"
          hint="Shown on your dishes and profile."
          name="name"
          autoComplete="name"
          maxLength={60}
          value={values.displayName}
          error={errors.displayName}
          onChange={(e) => set('displayName', e.target.value)}
        />
        <Field
          label="Username"
          hint={`For your profile link. ${USERNAME_RULE}`}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          value={values.username}
          error={errors.username}
          onChange={(e) => set('username', e.target.value.toLowerCase().trim())}
        />
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={values.email}
          error={errors.email}
          onChange={(e) => set('email', e.target.value)}
        />
        <Field
          label="Password"
          hint="At least 8 characters, with letters and numbers."
          type="password"
          name="password"
          autoComplete="new-password"
          value={values.password}
          error={errors.password}
          onChange={(e) => set('password', e.target.value)}
        />
        <button
          className="button"
          type="submit"
          disabled={!auth.backend}
          aria-disabled={busy || undefined}
        >
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
      </form>
      <p className="auth-switch">
        Already have an account? <Link to="/sign-in">Sign in</Link>
      </p>
    </AuthScreen>
  )
}
