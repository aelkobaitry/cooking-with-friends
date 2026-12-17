import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { BackLink } from '../components/BackLink'
import { EmptyState } from '../components/EmptyState'
import { VersionsIcon } from '../components/Icons'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import { useData, useLoad } from '../lib/data-context'
import type { DataBackend, PostDetail } from '../lib/data'
import { formatDay, rankDishes } from '../lib/rankings'
import { comparedWithPrevious } from '../lib/versions'
import { Avatar, FollowButton, Loading, NoData, Retry, ScoreBadge } from './ProfilePages'
import { Comments } from './Comments'
import { LikeButton } from './LikeButton'
import { ScoreEditor } from './ScoreEditor'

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
        <EmptyState>
          <p className="muted">
            This dish isn’t here. It may have been deleted. <Link to="/">Go to your feed</Link>
          </p>
        </EmptyState>
      </Screen>
    )
  }
  return <PostView key={loaded.value.id} post={loaded.value} data={data} />
}

function PostView({ post: loaded, data }: { post: PostDetail; data: DataBackend }) {
  const { user } = useAuth()
  // A local copy so setting the score can reload the post in place.
  const [post, setPost] = useState(loaded)
  const [editing, setEditing] = useState(false)
  const [savingScore, setSavingScore] = useState(false)
  // The card closes after a save, so this tells screen readers what changed.
  const [announce, setAnnounce] = useState('')
  const toggle = useRef<HTMLButtonElement>(null)
  // After a save the card closes, so focus goes back to the button that opened it.
  const refocus = useRef(false)
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false
      toggle.current?.focus()
    }
  }, [editing])
  const { hash } = useLocation()
  // The router scrolls to a #fragment on arrival, but the post loads after that.
  useEffect(() => {
    if (hash === '#comments') document.getElementById('comments')?.scrollIntoView()
  }, [hash])
  const { author, dish } = post
  const isMine = user?.id === author.id

  const scoreSaved = async (message: string) => {
    const fresh = await data.post(post.id)
    if (!fresh) throw new Error('The dish is gone.')
    refocus.current = true
    setPost(fresh)
    setEditing(false)
    setAnnounce(message)
  }

  return (
    <article className="screen post">
      <title>{`${dish.name} · Cooking with Friends`}</title>
      <header className="post-header">
        <BackLink
          fallback={{
            to: `/u/${author.username}`,
            label: `Back to ${author.username}’s profile`,
          }}
        />
        <Link className="post-author" to={`/u/${author.username}`}>
          <Avatar profile={author} data={data} size={32} />
          <span className="post-author-name">{author.username}</span>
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
            </p>
          </div>
          {post.score !== null && (
            <div className="post-score">
              <ScoreBadge score={post.score} />
              <ScoreNote key={`${post.score}:${post.manual}`} post={post} data={data} />
            </div>
          )}
          {post.score === null && isMine && (
            <Link className="button button-quiet post-rank-link" to={`/p/${post.id}/rank`}>
              Rank it
            </Link>
          )}
        </div>

        {isMine && (
          <button
            className="button button-quiet post-score-toggle"
            type="button"
            ref={toggle}
            aria-expanded={editing}
            aria-disabled={savingScore || undefined}
            onClick={() => {
              // Closing mid-save would hide whether it worked.
              if (savingScore) return
              setAnnounce('')
              setEditing((open) => !open)
            }}
          >
            {editing ? 'Close' : post.score === null ? 'Set a score' : 'Change score'}
          </button>
        )}
        {isMine && editing && (
          <div className="post-score-editor">
            <ScoreEditor
              post={post}
              data={data}
              onSaved={scoreSaved}
              onSavingChange={setSavingScore}
            />
          </div>
        )}
        {isMine && (
          <p className="visually-hidden" aria-live="polite">
            {announce}
          </p>
        )}

        {post.notes && <p className="post-notes">{post.notes}</p>}

        <div className="post-actions">
          <LikeButton post={post} data={data} />
        </div>

        {post.versions > 1 && <VersionsCard post={post} />}
        {isMine && (
          <Link className="button button-quiet" to={`/d/${dish.id}/new`}>
            Cook a new version
          </Link>
        )}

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

        <Comments post={post} data={data} />
      </div>
    </article>
  )
}

function VersionsCard({ post }: { post: PostDetail }) {
  // bestVariationId breaks ties toward the newer version, as the versions page does.
  const isBest = post.bestVariationId === post.variationId
  return (
    <Link className="versions-card" to={`/d/${post.dish.id}`}>
      <span className="versions-card-icon">
        <VersionsIcon />
      </span>
      <span className="versions-card-text">
        <span className="versions-card-title">
          Version {post.version} of {post.versions}
          {isBest && ' · Best so far'}
        </span>
        <span className="versions-card-line">
          {comparedWithPrevious(post.score, post.previous)}
        </span>
      </span>
      <span className="versions-card-more">All versions</span>
    </Link>
  )
}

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

function ScoreNote({ post, data }: { post: PostDetail; data: DataBackend }) {
  const isBest = post.score !== null && post.bestVariationId === post.variationId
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
