import { Link, useParams } from 'react-router'
import type { ReactNode } from 'react'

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
  return (
    <Screen title="Your profile">
      <p className="muted">Your dishes and rankings will show here.</p>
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
