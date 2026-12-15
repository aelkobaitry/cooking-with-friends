import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { flushSync } from 'react-dom'
import { safeRedirect, useAuth } from '../lib/auth'
import {
  checkSignUp,
  USERNAME_RULE,
  type SignUpErrors,
  type SignUpField,
} from '../lib/sign-up-rules'

/** The frame for the sign-in screens: the app name on top, no tab bar. */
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

function Field({
  label,
  hint,
  error,
  ...input
}: {
  label: string
  hint?: string
  error?: string
} & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ') || undefined
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      {error && (
        <p className="field-error" id={errorId}>
          {error}
        </p>
      )}
      {hint && (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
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

export function SignInPage() {
  const auth = useAuth()
  const location = useLocation()
  const state = location.state as { from?: unknown; linkError?: unknown } | null
  const from = safeRedirect(state?.from)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Signing in changes the status, which lands here and moves on.
  if (auth.status === 'signed-in') return <Navigate to={from} replace />
  if (auth.status === 'loading') {
    return (
      <AuthScreen title="Sign in">
        <Loading />
      </AuthScreen>
    )
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!auth.backend || busy) return
    if (!email.trim() || !password) {
      // Clear first, so the same message is announced again.
      flushSync(() => setError(null))
      setError('Enter your email and password.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await auth.backend.signIn(email.trim(), password)
    setBusy(false)
    if (result.error) setError(result.error)
  }

  return (
    <AuthScreen title="Sign in">
      {auth.status === 'unavailable' && <Unavailable />}
      {state?.linkError === true && (
        <output className="notice">
          That email link didn’t work. It may have expired. Sign in, or sign up again to get a new
          link.
        </output>
      )}
      <form className="form" onSubmit={onSubmit} noValidate>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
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
      </form>
      <p className="auth-switch">
        New here? <Link to="/sign-up">Create an account</Link>
      </p>
    </AuthScreen>
  )
}

/** Each field's input name, in the order they appear. */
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

  // The check-email screen replaces the form on the same address, so move focus
  // to it ourselves; otherwise focus is lost with the removed button.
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
    // Update the fields first, so the error is on the field when it gets focus.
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
    // Otherwise they are signed in, and the status change moves them on.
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
