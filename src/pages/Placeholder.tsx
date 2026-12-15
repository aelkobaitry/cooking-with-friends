import { Link } from 'react-router'
import { Screen } from '../components/Screen'

export function FeedPage() {
  return (
    <Screen title="Feed" hideTitle>
      <p className="muted">Dishes from people you follow will show here, newest first.</p>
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
