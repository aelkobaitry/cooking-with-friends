import { Link } from 'react-router'
import { EmptyState } from '../components/EmptyState'
import { Screen } from '../components/Screen'

export function NotFoundPage() {
  return (
    <Screen title="Page not found">
      <EmptyState doodle="whisk">
        <p className="muted">
          That page doesn't exist. <Link to="/">Go to your feed</Link>
        </p>
      </EmptyState>
    </Screen>
  )
}
