import { Link } from 'react-router'
import { Screen } from '../components/Screen'

export function NotFoundPage() {
  return (
    <Screen title="Page not found">
      <p className="muted">
        That page doesn't exist. <Link to="/">Go to your feed</Link>
      </p>
    </Screen>
  )
}
