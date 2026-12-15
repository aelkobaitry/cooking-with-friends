import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useAuth } from '../lib/auth'

/** A screen that later tasks fill in. Keeps routes and the title in place meanwhile. */
function Screen({
  title,
  hideTitle = false,
  children,
}: {
  title: string
  /** Keep the heading for screen readers only, where the design shows none. */
  hideTitle?: boolean
  children: ReactNode
}) {
  return (
    <section className="screen">
      <title>{`${title} · Cooking with Friends`}</title>
      <h1 className={hideTitle ? 'visually-hidden' : 'screen-title'}>{title}</h1>
      {children}
    </section>
  )
}

export function FeedPage() {
  return (
    <Screen title="Feed" hideTitle>
      <p className="muted">Dishes from people you follow will show here, newest first.</p>
    </Screen>
  )
}

export function AddPage() {
  return (
    <Screen title="Add a dish">
      <p className="muted">Photos, a recipe and a score for something you cooked.</p>
    </Screen>
  )
}

export function MyProfilePage() {
  const { backend, user } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function signOut() {
    if (!backend || busy) return
    setBusy(true)
    setError(null)
    const result = await backend.signOut()
    setBusy(false)
    if (result.error) setError(result.error)
    else navigate('/sign-in', { replace: true })
  }

  return (
    <Screen title="Your profile">
      <p className="muted">Your dishes and rankings will show here.</p>
      {user?.email && <p className="muted">Signed in as {user.email}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="button button-quiet"
        type="button"
        onClick={signOut}
        aria-disabled={busy || undefined}
      >
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    </Screen>
  )
}

export function ProfilePage() {
  const { username } = useParams()
  return (
    <Screen title={`@${username}`}>
      <p className="muted">Their dishes and rankings will show here.</p>
    </Screen>
  )
}

export function PostPage() {
  return (
    <Screen title="Dish">
      <p className="muted">Photos, the recipe, the score and comments will show here.</p>
    </Screen>
  )
}

export function NotFoundPage() {
  return (
    <Screen title="Page not found">
      <p className="muted">
        That page doesn't exist. <Link to="/">Go to your feed</Link>
      </p>
    </Screen>
  )
}
