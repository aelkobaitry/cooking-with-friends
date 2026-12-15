import { useCallback, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import { useData, useLoad } from '../lib/data-context'
import type { DataBackend, PostDetail } from '../lib/data'
import { formatDay, rankDishes } from '../lib/rankings'
import { Avatar, FollowButton, Loading, NoData, Retry, ScoreBadge } from './ProfilePages'

/** One post, at /p/:postId. Anyone can see it. */
export function PostPage() {
  const { postId = '' } = useParams()
  const data = useData()
  const load = useCallback(() => (data ? data.post(postId) : Promise.resolve(null)), [data, postId])
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title="Dish">
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="Dish">
        <Retry message="Couldn’t load this dish." retry={loaded.retry} />
      </Screen>
    )
  }
  if (!loaded.value) {
    return (
      <Screen title="Dish not found">
        <p className="muted">
          This dish isn’t here. It may have been deleted. <Link to="/">Go to your feed</Link>
        </p>
      </Screen>
    )
  }
  return <PostView key={loaded.value.id} post={loaded.value} data={data} />
}

function PostView({ post, data }: { post: PostDetail; data: DataBackend }) {
  const { user } = useAuth()
  const { author, dish } = post
  const isMine = user?.id === author.id

  return (
    <article className="screen post">
      <title>{`${dish.name} · Cooking with Friends`}</title>
      <header className="post-header">
        <BackLink post={post} />
        <Link className="post-author" to={`/u/${author.username}`}>
          <Avatar profile={author} data={data} size={32} />
          <span className="post-author-name">{author.displayName}</span>
        </Link>
        {!isMine && <FollowButton profile={author} data={data} onChange={() => {}} />}
      </header>

      <Photos post={post} data={data} />

      <div className="post-body">
        <div className="post-heading">
          <div className="post-heading-text">
            <h1 className="post-title">{dish.name}</h1>
            <p className="post-meta">
              {dish.categoryName} · Cooked {formatDay(post.createdAt)}
              {post.versions > 1 && ` · Version ${post.version} of ${post.versions}`}
            </p>
          </div>
          {post.score !== null && (
            <div className="post-score">
              <ScoreBadge score={post.score} />
              <ScoreNote post={post} data={data} />
            </div>
          )}
          {post.score === null && isMine && (
            <Link className="button button-quiet post-rank-link" to={`/p/${post.id}/rank`}>
              Rank it
            </Link>
          )}
        </div>

        {post.notes && <p className="post-notes">{post.notes}</p>}

        {post.ingredients.length > 0 && (
          <section className="post-section" aria-labelledby="post-ingredients">
            <h2 className="post-section-title" id="post-ingredients">
              Ingredients
            </h2>
            <ul
              className="ingredients"
              // Safari drops list semantics once the bullets are styled away.
              // oxlint-disable-next-line jsx-a11y/no-redundant-roles
              role="list"
            >
              {post.ingredients.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        {post.steps.length > 0 && (
          <section className="post-section" aria-labelledby="post-steps">
            <h2 className="post-section-title" id="post-steps">
              Steps
            </h2>
            <ol
              className="steps"
              // Keeps the numbering for screen readers: the visible numbers are hidden.
              // oxlint-disable-next-line jsx-a11y/no-redundant-roles
              role="list"
            >
              {post.steps.map((line, i) => (
                <li key={i}>
                  <span className="step-number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </article>
  )
}

/** Back where you came from, or to the cook's profile when the post was opened directly. */
function BackLink({ post }: { post: PostDetail }) {
  const location = useLocation()
  // In the browser, react-router keeps its place in the history as idx. At 0 there's
  // no page of this app behind this one (it was opened directly, or replaced the
  // first page). Without it (as in tests), the first page has the key "default".
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  const canGoBack = typeof idx === 'number' ? idx > 0 : location.key !== 'default'
  const navigate = useNavigate()
  const icon = (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M15 5l-7 7 7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
  if (canGoBack) {
    return (
      <button className="icon-button" type="button" aria-label="Back" onClick={() => navigate(-1)}>
        {icon}
      </button>
    )
  }
  return (
    <Link
      className="icon-button"
      to={`/u/${post.author.username}`}
      aria-label={`Back to ${post.author.displayName}’s profile`}
    >
      {icon}
    </Link>
  )
}

/**
 * The photos, side by side, swiped or scrolled one at a time. The dots below
 * show which one is in view.
 */
function Photos({ post, data }: { post: PostDetail; data: DataBackend }) {
  const [shown, setShown] = useState(0)
  const count = post.photos.length
  if (count === 0) return null
  return (
    <div className="post-photos">
      <ul
        className="post-photo-strip"
        aria-label="Photos"
        // Focusable so the strip can be scrolled with the arrow keys.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={count > 1 ? 0 : undefined}
        onScroll={(event) => {
          const strip = event.currentTarget
          if (strip.clientWidth > 0) setShown(Math.round(strip.scrollLeft / strip.clientWidth))
        }}
      >
        {post.photos.map((photo, i) => (
          <li key={photo.fullPath} className="post-photo">
            <img
              src={data.photoUrl(photo.fullPath)}
              alt={count > 1 ? `${post.dish.name} (${i + 1} of ${count})` : post.dish.name}
              width={photo.width ?? undefined}
              height={photo.height ?? undefined}
              loading={i === 0 ? 'eager' : 'lazy'}
            />
          </li>
        ))}
      </ul>
      {count > 1 && (
        <div className="photo-dots" aria-hidden="true">
          {post.photos.map((photo, i) => (
            <span key={photo.fullPath} className={i === shown ? 'dot dot-on' : 'dot'} />
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The line under the score: where the dish ranks in its category, like the
 * design's "#2 in mains", when this is the dish's best version. A score set by
 * hand says so.
 */
function ScoreNote({ post, data }: { post: PostDetail; data: DataBackend }) {
  const isBest = post.score !== null && post.score === post.dishScore
  const load = useCallback(() => data.dishesOf(post.author.id), [data, post.author.id])
  const loaded = useLoad(isBest ? load : null)

  let rank: number | null = null
  if (isBest && loaded.status === 'done') {
    const index = rankDishes(loaded.value, post.dish.category).ranked.findIndex(
      (dish) => dish.id === post.dish.id,
    )
    if (index >= 0) rank = index + 1
  }
  if (rank !== null) {
    return (
      <span className="post-rank">
        #{rank} in {post.dish.categoryName.toLowerCase()}
      </span>
    )
  }
  if (post.manual) return <span className="post-rank">Set by hand</span>
  return null
}
