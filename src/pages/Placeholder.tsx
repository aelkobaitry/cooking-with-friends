import { Link } from 'react-router'
import { Screen } from '../components/Screen'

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
