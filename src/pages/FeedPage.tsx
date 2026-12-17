import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { PotDoodle } from '../components/Doodles'
import { CommentIcon } from '../components/Icons'
import { Screen } from '../components/Screen'
import { useData, useLoad } from '../lib/data-context'
import type { DataBackend, FeedPage as FeedPageData, FeedPost } from '../lib/data'
import { timeAgo } from '../lib/time'
import { LikeButton } from './LikeButton'
import { Avatar, Loading, NoData, Retry, ScoreBadge } from './ProfilePages'

export function FeedPage() {
  const data = useData()
  const [params] = useSearchParams()
  const category = params.get('category') || null

  return (
    <Screen title="Feed" hideTitle>
      {data ? (
        <>
          <CategoryFilter category={category} data={data} />
          {/* Keyed by category so pages from another category never mix in. */}
          <FeedList key={category ?? ''} category={category} data={data} />
        </>
      ) : (
        <NoData />
      )}
    </Screen>
  )
}

function CategoryFilter({ category, data }: { category: string | null; data: DataBackend }) {
  const load = useCallback(() => data.categories(), [data])
  const loaded = useLoad(load)
  // The filter is optional, so while categories load or if they fail, show just "All".
  const categories = loaded.status === 'done' ? loaded.value : []
  const options = [{ slug: null, name: 'All' }, ...categories]
  return (
    <nav className="feed-filter" aria-label="Show dishes">
      <ul className="filter-chips">
        {options.map((option) => (
          <li key={option.slug ?? ''}>
            <Link
              className="filter-chip"
              to={option.slug ? `/?category=${encodeURIComponent(option.slug)}` : '/'}
              aria-current={option.slug === category ? 'page' : undefined}
              // Switching the filter isn't a new page to go back through.
              replace
            >
              {option.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function FeedList({ category, data }: { category: string | null; data: DataBackend }) {
  const load = useCallback(() => data.feed({ category, after: null }), [data, category])
  const first = useLoad(load)
  const [more, setMore] = useState<FeedPageData[]>([])
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)
  const busy = useRef(false)
  const sentinel = useRef<HTMLDivElement>(null)

  const next =
    more.length > 0 ? more[more.length - 1].next : first.status === 'done' ? first.value.next : null

  const loadMore = useCallback(async () => {
    if (!next || busy.current) return
    busy.current = true
    setLoadingMore(true)
    setMoreFailed(false)
    try {
      const page = await data.feed({ category, after: next })
      setMore((pages) => [...pages, page])
    } catch (error) {
      console.error(error)
      setMoreFailed(true)
    } finally {
      busy.current = false
      setLoadingMore(false)
    }
  }, [data, category, next])

  // The Show more button below covers keyboards and browsers without IntersectionObserver.
  useEffect(() => {
    const target = sentinel.current
    if (!target || !next || moreFailed || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore()
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [next, moreFailed, loadMore])

  if (first.status === 'loading') return <Loading />
  if (first.status === 'error') {
    return <Retry message="Couldn’t load your feed." retry={first.retry} />
  }

  // Paging shouldn't repeat a post even if one is written mid-scroll; dedupe anyway.
  const seen = new Set<string>()
  const posts = [first.value, ...more]
    .flatMap((page) => page.posts)
    .filter((post) => !seen.has(post.id) && seen.add(post.id))

  if (posts.length === 0) {
    return (
      <div className="feed-empty">
        <PotDoodle className="empty-doodle" size={96} />
        <p className="muted">
          {category
            ? 'Nothing in this category from the people you follow yet.'
            : 'Nothing here yet. When people you follow post a dish, it shows up here.'}
        </p>
        {category ? (
          <Link className="button button-quiet" to="/" replace>
            Show all dishes
          </Link>
        ) : (
          <Link className="button" to="/add">
            Post a dish
          </Link>
        )}
      </div>
    )
  }

  return (
    <>
      <ul className="feed-list">
        {posts.map((post) => (
          <li key={post.id}>
            <FeedCard post={post} data={data} />
          </li>
        ))}
      </ul>
      <div ref={sentinel} className="feed-more">
        {moreFailed && (
          <p className="form-error" role="alert">
            Couldn’t load more dishes.
          </p>
        )}
        {next ? (
          <button
            className="button button-quiet"
            type="button"
            onClick={() => void loadMore()}
            aria-disabled={loadingMore || undefined}
          >
            {loadingMore ? 'Loading…' : moreFailed ? 'Try again' : 'Show more'}
          </button>
        ) : (
          <p className="muted feed-end">You’re all caught up.</p>
        )}
      </div>
    </>
  )
}

function FeedCard({ post, data }: { post: FeedPost; data: DataBackend }) {
  const { author, dish } = post
  const cover = post.photos[0]
  const titleId = `feed-post-${post.id}`
  return (
    <article className="feed-card" aria-labelledby={titleId}>
      <Link className="feed-author" to={`/u/${author.username}`}>
        <Avatar profile={author} data={data} size={36} />
        <span className="feed-author-text">
          <span className="feed-author-name">{author.username}</span>{' '}
          <span className="feed-when">
            {post.version > 1 ? 'Cooked a new version' : 'Made something new'} ·{' '}
            <time dateTime={post.createdAt}>{timeAgo(post.createdAt)}</time>
          </span>
        </span>
      </Link>
      {cover && (
        <div className="feed-photo">
          <img
            src={data.photoUrl(cover.thumbPath)}
            srcSet={`${data.photoUrl(cover.thumbPath)} 600w, ${data.photoUrl(cover.fullPath)} 1600w`}
            sizes="(max-width: 480px) calc(100vw - 32px), 448px"
            alt=""
            loading="lazy"
          />
          {post.versions > 1 && (
            <span className="feed-version">
              Version {post.version} of {post.versions}
            </span>
          )}
        </div>
      )}
      <div className="feed-main">
        <div className="feed-text">
          <h2 className="feed-title" id={titleId}>
            {/* The link covers the whole card (see .feed-post-link::after). */}
            <Link className="feed-post-link" to={`/p/${post.id}`}>
              {dish.name}
            </Link>
          </h2>
          {post.notes && <p className="feed-notes">{post.notes}</p>}
        </div>
        {post.score !== null && <ScoreBadge score={post.score} />}
      </div>
      <div className="feed-foot">
        <span className="category-chip">{dish.categoryName}</span>
        <LikeButton post={post} data={data} />
        <Link
          className="feed-comments"
          to={`/p/${post.id}#comments`}
          aria-label={post.commentCount === 1 ? '1 comment' : `${post.commentCount} comments`}
        >
          <CommentIcon />
          {post.commentCount}
        </Link>
      </div>
    </article>
  )
}
