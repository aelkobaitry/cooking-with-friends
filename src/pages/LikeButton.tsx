import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { HeartIcon } from '../components/Icons'
import { useAuth } from '../lib/auth'
import type { DataBackend, FeedPost } from '../lib/data'

function likes(count: number) {
  return count === 1 ? '1 like' : `${count} likes`
}

export function LikeButton({
  post,
  data,
}: {
  post: Pick<FeedPost, 'id' | 'likeCount' | 'likedByMe'>
  data: DataBackend
}) {
  const { status } = useAuth()
  const { pathname, search } = useLocation()
  const [shown, setShown] = useState({ liked: post.likedByMe, count: post.likeCount })
  const [busy, setBusy] = useState(false)
  // Only a like made here pops, not one that was already there when the page loaded.
  const [popped, setPopped] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Two quick taps can both land before busy shows.
  const pending = useRef(false)

  const content = (
    <>
      <span className="like-heart">
        <HeartIcon filled={shown.liked} />
      </span>
      {shown.count}
    </>
  )

  if (status !== 'signed-in' && status !== 'loading') {
    return (
      <Link
        className="like-button"
        to="/sign-in"
        state={{ from: pathname + search }}
        aria-label={`Sign in to like, ${likes(shown.count)}`}
      >
        {content}
      </Link>
    )
  }

  async function toggle() {
    if (pending.current || status !== 'signed-in') return
    pending.current = true
    const before = shown
    setBusy(true)
    // Clear first so screen readers announce the same message again.
    flushSync(() => setError(null))
    setShown({ liked: !before.liked, count: Math.max(0, before.count + (before.liked ? -1 : 1)) })
    setPopped(!before.liked)
    const result = before.liked ? await data.unlike(post.id) : await data.like(post.id)
    pending.current = false
    setBusy(false)
    if (result.error) {
      setShown(before)
      setError(result.error)
    }
  }

  return (
    <>
      <button
        className={popped && shown.liked ? 'like-button like-popped' : 'like-button'}
        type="button"
        aria-pressed={shown.liked}
        aria-label={`Like, ${likes(shown.count)}`}
        aria-disabled={busy || status === 'loading' || undefined}
        onClick={() => void toggle()}
      >
        {content}
      </button>
      {error && (
        <p className="form-error like-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
