import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { flushSync } from 'react-dom'
import { PotDoodle, SparklesDoodle, SpoonDoodle, WhiskDoodle } from '../components/Doodles'
import { Field } from '../components/Field'
import { emailLinkFailed, safeRedirect, useAuth } from '../lib/auth'
import type { AuthBackend } from '../lib/auth-backend'
import {
  checkSignUp,
  PASSWORD_HINT,
  passwordProblem,
  USERNAME_RULE,
  type SignUpErrors,
  type SignUpField,
} from '../lib/sign-up-rules'
import { USERNAME_TAKEN, useUsernameCheck, usernameStatusText } from '../lib/username-check'

function AuthScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="app auth">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="app-header">
        <Link to="/" className="app-name">
          <PotDoodle className="app-mark" size={34} />
          Cooking with Friends
        </Link>
      </header>
      <main id="content" className="auth-main" tabIndex={-1}>
        <title>{`${title} · Cooking with Friends`}</title>
        <div className="auth-doodles" aria-hidden="true">
          <WhiskDoodle className="auth-doodle auth-doodle-whisk" size={64} />
          <SparklesDoodle className="auth-doodle auth-doodle-sparkles" size={44} />
          <SpoonDoodle className="auth-doodle auth-doodle-spoon" size={56} />
        </div>
        <h1 className="screen-title auth-title">{title}</h1>
        <div className="auth-card">{children}</div>
      </main>
    </div>
  )
}

function Loading() {
  return (
    <output className="loading">
      <WhiskDoodle className="loading-doodle" size={44} />
      Loading…
    </output>
  )
}

function Unavailable() {
  return (
    <output className="notice">
      Sign-in isn’t set up yet. The Supabase settings are missing (see the README).
    </output>
  )
}

type SignInMode = 'password' | 'link' | 'reset'

export function SignInPage() {
  const auth = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const state = location.state as { from?: unknown; linkError?: unknown; reset?: unknown } | null
  // Sign-in links come back here with where to go next in the query.
  const from = safeRedirect(state?.from ?? new URLSearchParams(location.search).get('next'))
  const signInLinkFailed = emailLinkFailed(location)
  const [mode, setMode] = useState<SignInMode>(
    state?.reset === true ? 'reset' : signInLinkFailed ? 'link' : 'password',
  )
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [emailProblem, setEmailProblem] = useState<string>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ to: string; mode: SignInMode } | null>(null)
  const form = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (sent) document.getElementById('content')?.focus()
  }, [sent])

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
      setEmailProblem(undefined)
      if (next !== 'password' && identifier.includes('@')) setEmail(identifier.trim())
    })
    focusField(next === 'password' ? 'identifier' : 'email')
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

  async function sendEmail(event: FormEvent) {
    event.preventDefault()
    if (!auth.backend || busy) return
    setError(null)
    const to = email.trim()
    if (!to.includes('@')) {
      const kind = mode === 'reset' ? 'reset' : 'sign-in'
      // flushSync so the error is on the field before it takes focus.
      flushSync(() => setEmailProblem(`Enter your email address to get a ${kind} link.`))
      focusField('email')
      return
    }
    setEmailProblem(undefined)
    setBusy(true)
    const result =
      mode === 'reset'
        ? await auth.backend.resetPassword(to)
        : await auth.backend.sendSignInLink(to, from)
    setBusy(false)
    if (result.error) {
      setError(result.error)
      return
    }
    setSent({ to, mode })
    if (signInLinkFailed) navigate('/sign-in', { replace: true, state: { from } })
  }

  if (sent) {
    const reset = sent.mode === 'reset'
    return (
      <AuthScreen title="Check your email">
        {reset ? (
          <p>
            If there’s an account for <strong>{sent.to}</strong>, a reset link is on its way.
          </p>
        ) : (
          <p>
            If there’s an account for <strong>{sent.to}</strong>, a sign-in link is on its way. Open
            it on this device.
          </p>
        )}
        <p className="muted">
          {reset
            ? 'If it doesn’t arrive in a few minutes, check your spam folder or try again later.'
            : 'If it doesn’t arrive in a few minutes, try again later or sign in with your password.'}
        </p>
        <p className="auth-switch">
          <button
            className="link-button"
            type="button"
            onClick={() => {
              flushSync(() => {
                setSent(null)
                setMode('password')
              })
              focusField('identifier')
            }}
          >
            {reset ? 'Back to sign in' : 'Sign in with a password instead'}
          </button>
        </p>
      </AuthScreen>
    )
  }

  const title = mode === 'reset' ? 'Reset your password' : 'Sign in'

  return (
    <AuthScreen title={title}>
      {auth.status === 'unavailable' && <Unavailable />}
      {mode === 'reset' ? null : signInLinkFailed ? (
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
      <form
        ref={form}
        className="form"
        onSubmit={mode === 'password' ? signIn : sendEmail}
        noValidate
      >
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
              className="link-button forgot-password"
              type="button"
              aria-disabled={busy || undefined}
              onClick={() => switchTo('reset')}
            >
              Forgot password?
            </button>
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
              hint={
                mode === 'reset'
                  ? 'We’ll email you a link to choose a new password.'
                  : 'We’ll email you a link that signs you in.'
              }
              type="email"
              name="email"
              autoComplete="email"
              value={email}
              error={emailProblem}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button
              className="button"
              type="submit"
              disabled={!auth.backend}
              aria-disabled={busy || undefined}
            >
              {busy ? 'Sending…' : mode === 'reset' ? 'Send reset link' : 'Send link'}
            </button>
          </>
        )}
      </form>
      <p className="auth-switch">
        <button
          className="link-button"
          type="button"
          aria-disabled={busy || undefined}
          onClick={() => switchTo(mode === 'password' ? 'link' : 'password')}
        >
          {mode === 'password'
            ? 'Email me a sign-in link instead'
            : mode === 'reset'
              ? 'Back to sign in'
              : 'Sign in with a password instead'}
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
  ['username', 'username'],
  ['email', 'email'],
  ['password', 'password'],
]

// Supabase sends at most one confirmation email a minute to each address.
const RESEND_WAIT_MS = 60_000

function SignUpEmailSent({
  backend,
  email,
  wanted,
  renamedTo,
}: {
  backend: AuthBackend
  email: string
  wanted: string
  renamedTo?: string
}) {
  const [now, setNow] = useState(() => Date.now())
  const [readyAt, setReadyAt] = useState(() => Date.now() + RESEND_WAIT_MS)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const waiting = now < readyAt
  const secondsLeft = Math.ceil((readyAt - now) / 1000)

  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waiting])

  async function resend() {
    if (busy || waiting) return
    setBusy(true)
    setMessage(null)
    const result = await backend.resendConfirmation(email)
    setBusy(false)
    if (result.error === null || result.rateLimited) {
      const at = Date.now()
      setNow(at)
      setReadyAt(at + RESEND_WAIT_MS)
    }
    if (result.error !== null) {
      setMessage({ text: result.error, error: true })
      return
    }
    setMessage({ text: 'Sent again. Check your inbox.', error: false })
  }

  return (
    <AuthScreen title="Check your email">
      <p>
        We sent a link to <strong>{email}</strong>. Open it to finish signing up, then sign in.
      </p>
      {renamedTo && (
        <p className="notice">
          Someone took <strong>{wanted}</strong> just before you, so your username is{' '}
          <strong>{renamedTo}</strong> for now. You can change it on your profile once you’re signed
          in.
        </p>
      )}
      <p className="muted">
        If you already have an account with this email, no new link comes. Sign in instead.
      </p>
      <p className="auth-switch">
        <button
          className="button button-quiet"
          type="button"
          aria-disabled={busy || waiting || undefined}
          onClick={resend}
        >
          {waiting ? `Send again in ${secondsLeft}s` : busy ? 'Sending…' : 'Send the email again'}
        </button>
      </p>
      <p className={message?.error ? 'form-error' : 'muted'}>
        <output>{message?.text}</output>
      </p>
      <p className="auth-switch">
        <Link to="/sign-in">Go to sign in</Link>
      </p>
    </AuthScreen>
  )
}

export function SignUpPage() {
  const auth = useAuth()
  const [values, setValues] = useState<Record<SignUpField, string>>({
    username: '',
    email: '',
    password: '',
  })
  const [errors, setErrors] = useState<SignUpErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ email: string; wanted: string; renamedTo?: string } | null>(
    null,
  )
  const form = useRef<HTMLFormElement>(null)
  const backend = auth.backend
  const isTaken = useCallback(
    (username: string) => backend?.isUsernameTaken(username) ?? Promise.resolve(null),
    [backend],
  )
  const usernameCheck = useUsernameCheck(values.username, backend ? isTaken : null)

  // The check-email screen replaces the form at the same URL, so focus is lost with the button.
  useEffect(() => {
    if (sent) document.getElementById('content')?.focus()
  }, [sent])

  if (auth.status === 'signed-in') return <Navigate to="/" replace />
  if (auth.status === 'loading') {
    return (
      <AuthScreen title="Create an account">
        <Loading />
      </AuthScreen>
    )
  }

  if (sent && backend) {
    return (
      <SignUpEmailSent
        backend={backend}
        email={sent.email}
        wanted={sent.wanted}
        renamedTo={sent.renamedTo}
      />
    )
  }

  function set(field: SignUpField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    if (field === 'username') setErrors((current) => ({ ...current, username: undefined }))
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
    if (!backend || busy) return
    setFormError(null)
    const found = checkSignUp(values)
    if (usernameCheck.status === 'taken') found.username ??= USERNAME_TAKEN
    if (Object.keys(found).length > 0) {
      showErrors(found)
      return
    }
    setErrors({})
    setBusy(true)
    const username = values.username
    const taken = await backend.isUsernameTaken(username)
    usernameCheck.record(username, taken)
    if (taken === true) {
      setBusy(false)
      showErrors({ username: USERNAME_TAKEN })
      return
    }
    const email = values.email.trim()
    const result = await backend.signUp({ email, password: values.password, username })
    setBusy(false)
    if (result.error !== null) setFormError(result.error)
    else if (result.needsConfirmation) {
      setSent({ email, wanted: username, renamedTo: result.renamedTo })
    }
    // Otherwise they're signed in, and the status change redirects them.
  }

  const usernameError =
    errors.username ?? (usernameCheck.status === 'taken' ? USERNAME_TAKEN : undefined)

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
          label="Username"
          hint={`Shown on your profile and dishes. ${USERNAME_RULE}`}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          value={values.username}
          error={usernameError}
          status={usernameStatusText(usernameCheck.status, values.username)}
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
          hint={PASSWORD_HINT}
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
          disabled={!backend}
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

type PasswordField = 'password' | 'confirm'

export function ResetPasswordPage() {
  const auth = useAuth()
  const [values, setValues] = useState<Record<PasswordField, string>>({
    password: '',
    confirm: '',
  })
  const [errors, setErrors] = useState<Partial<Record<PasswordField, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [expired, setExpired] = useState(false)
  const [done, setDone] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (done || expired) document.getElementById('content')?.focus()
  }, [done, expired])

  if (auth.status === 'loading') {
    return (
      <AuthScreen title="Choose a new password">
        <Loading />
      </AuthScreen>
    )
  }

  if (done) {
    return (
      <AuthScreen title="Password changed">
        <p>Your new password is saved, and you’re signed in.</p>
        <p className="auth-switch">
          <Link className="button" to="/" replace>
            Continue to your feed
          </Link>
        </p>
      </AuthScreen>
    )
  }

  if (auth.status === 'unavailable') {
    return (
      <AuthScreen title="Choose a new password">
        <Unavailable />
      </AuthScreen>
    )
  }

  if (expired || auth.status === 'signed-out') {
    return (
      <AuthScreen title="Reset link expired">
        <p>This reset link has expired. Ask for a new one.</p>
        <p className="auth-switch">
          <Link className="button" to="/sign-in" state={{ reset: true }}>
            Ask for a new reset link
          </Link>
        </p>
        <p className="auth-switch">
          <Link to="/sign-in">Back to sign in</Link>
        </p>
      </AuthScreen>
    )
  }

  function set(field: PasswordField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!auth.backend || busy) return
    setFormError(null)
    const found: Partial<Record<PasswordField, string>> = {}
    const problem = passwordProblem(values.password)
    if (problem) found.password = problem
    else if (values.confirm !== values.password) {
      found.confirm = 'These passwords don’t match. Type the same password in both fields.'
    }
    // flushSync so the error is on the field before it takes focus.
    flushSync(() => setErrors(found))
    const first = found.password ? 'password' : found.confirm ? 'confirm' : null
    if (first) {
      const input = form.current?.elements.namedItem(first)
      if (input instanceof HTMLInputElement) input.focus()
      return
    }
    setBusy(true)
    const result = await auth.backend.updatePassword(values.password)
    setBusy(false)
    if (result.error === null) setDone(true)
    else if (result.expired) setExpired(true)
    else setFormError(result.error)
  }

  return (
    <AuthScreen title="Choose a new password">
      {auth.user?.email && (
        <p>
          You’re changing the password for <strong>{auth.user.email}</strong>.
        </p>
      )}
      <form ref={form} className="form" onSubmit={onSubmit} noValidate>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}
        {auth.user?.email && (
          <input
            className="visually-hidden"
            type="email"
            name="username"
            autoComplete="username"
            value={auth.user.email}
            readOnly
            tabIndex={-1}
            aria-hidden="true"
          />
        )}
        <Field
          label="New password"
          hint={PASSWORD_HINT}
          type="password"
          name="password"
          autoComplete="new-password"
          value={values.password}
          error={errors.password}
          onChange={(e) => set('password', e.target.value)}
        />
        <Field
          label="Confirm new password"
          type="password"
          name="confirm"
          autoComplete="new-password"
          value={values.confirm}
          error={errors.confirm}
          onChange={(e) => set('confirm', e.target.value)}
        />
        <button
          className="button"
          type="submit"
          disabled={!auth.backend}
          aria-disabled={busy || undefined}
        >
          {busy ? 'Saving…' : 'Save new password'}
        </button>
      </form>
    </AuthScreen>
  )
}
