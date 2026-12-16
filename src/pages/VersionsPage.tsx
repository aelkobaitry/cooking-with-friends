import { useCallback } from 'react'
import { Link, useParams } from 'react-router'
import { BackLink } from '../components/BackLink'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import type { DataBackend, DishHistory, DishVersion } from '../lib/data'
import { useData, useLoad } from '../lib/data-context'
import { formatDay } from '../lib/rankings'
import { bestVersion, formatPoints, ingredientChanges, pointsSinceFirst } from '../lib/versions'
import { Avatar, Loading, NoData, Retry, ScoreBadge } from './ProfilePages'

/** How many ingredient changes a version shows before "N more". */
const CHANGES_SHOWN = 4

/** A dish's version history, at /d/:dishId. Anyone can see it. */
export function VersionsPage() {
  const { dishId = '' } = useParams()
  const data = useData()
  const load = useCallback(
    () => (data ? data.dishVersions(dishId) : Promise.resolve(null)),
    [data, dishId],
  )
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title="Versions">
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="Versions">
        <Retry message="Couldn’t load this dish’s versions." retry={loaded.retry} />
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
  return <VersionsView history={loaded.value} data={data} />
}

function VersionsView({ history, data }: { history: DishHistory; data: DataBackend }) {
  const { user } = useAuth()
  const { dish, owner, versions } = history
  const isMine = user?.id === owner.id
  // Your only dish in its category has nothing to be ranked against yet, so
  // "Rank it" waits until the count says there's another dish there. If the
  // count can't be read, it shows as usual.
  const countDishes = useCallback(
    () => data.dishCount(owner.id, dish.category),
    [data, owner.id, dish.category],
  )
  const counted = useLoad(isMine ? countDishes : null)
  const canRank =
    isMine && (counted.status === 'error' || (counted.status === 'done' && counted.value > 1))
  const count = versions.length
  const best = bestVersion(versions)
  const scored = versions.filter((version) => version.score !== null).length
  const since = pointsSinceFirst(versions)
  const latest = versions.at(-1)
  const back = latest?.postId
    ? { to: `/p/${latest.postId}`, label: 'Back to the dish' }
    : { to: `/u/${owner.username}`, label: `Back to ${owner.displayName}’s profile` }

  return (
    <section className="screen versions">
      <title>{`${dish.name} versions · Cooking with Friends`}</title>
      <header className="post-header">
        <BackLink fallback={back} />
        <Link className="post-author" to={`/u/${owner.username}`}>
          <Avatar profile={owner} data={data} size={32} />
          <span className="post-author-name">{owner.displayName}</span>
        </Link>
      </header>

      <div className="versions-head">
        <h1 className="versions-title">{dish.name} versions</h1>
        <p className="versions-sub">
          {dish.categoryName} · {count} {count === 1 ? 'version' : 'versions'}
          {count > 1 && ', newest first'}
        </p>
      </div>

      {best && scored > 1 && (
        <dl className="versions-stats">
          <div className="versions-stat">
            <dt>Best version</dt>
            <dd>Version {best.version}</dd>
          </div>
          {since !== null && (
            <div className="versions-stat">
              <dt>Since version 1</dt>
              <dd className={since < 0 ? 'points-down' : since > 0 ? 'points-up' : undefined}>
                {formatPoints(since)}
              </dd>
            </div>
          )}
        </dl>
      )}

      {count === 0 ? (
        <p className="muted">No versions of this dish yet.</p>
      ) : (
        <ol className="versions-list" aria-label="Versions, newest first">
          {versions
            .map((version, i) => (
              <VersionItem
                key={version.variationId}
                version={version}
                previous={versions[i - 1] ?? null}
                count={count}
                isBest={count > 1 && version === best}
                dishName={dish.name}
                canRank={canRank}
                data={data}
              />
            ))
            .reverse()}
        </ol>
      )}

      {isMine && (
        <div className="versions-actions">
          <Link className="button" to={`/d/${dish.id}/new`}>
            Cook a new version
          </Link>
        </div>
      )}
    </section>
  )
}

function VersionItem({
  version,
  previous,
  count,
  isBest,
  dishName,
  canRank,
  data,
}: {
  version: DishVersion
  previous: DishVersion | null
  count: number
  isBest: boolean
  dishName: string
  /** Offer "Rank it" for an unranked version (yours, with another dish in the category to rank against). */
  canRank: boolean
  data: DataBackend
}) {
  const meta = [
    formatDay(version.cookedAt),
    count > 1 && version.version === count && 'Latest',
    count > 1 && version.version === 1 && 'The original',
    isBest && 'Best so far',
  ].filter(Boolean)
  // Ingredient lines added and removed since the version before, when both have a recipe.
  const changes =
    previous && previous.ingredients.length > 0 && version.ingredients.length > 0
      ? ingredientChanges(previous.ingredients, version.ingredients)
      : null
  const chips = changes
    ? [
        ...changes.added.map((line) => ({ line, added: true })),
        ...changes.removed.map((line) => ({ line, added: false })),
      ]
    : []
  const more = chips.length - CHANGES_SHOWN
  const name = `Version ${version.version}`
  const unranked = canRank && version.score === null && version.postId

  return (
    <li className="versions-item">
      <span
        className={isBest ? 'versions-marker versions-marker-best' : 'versions-marker'}
        aria-hidden="true"
      />
      <article
        className={isBest ? 'versions-card-item versions-best' : 'versions-card-item'}
        aria-label={name}
      >
        <div className="versions-row">
          {version.thumbPath ? (
            <img
              className="rank-thumb versions-thumb"
              src={data.photoUrl(version.thumbPath)}
              alt=""
              loading="lazy"
            />
          ) : (
            <span className="rank-thumb versions-thumb rank-thumb-empty" aria-hidden="true" />
          )}
          <span className="rank-text">
            <span className="rank-name">
              {version.postId ? (
                // The link covers the whole card (see .versions-link::after).
                <Link className="versions-link" to={`/p/${version.postId}`}>
                  {name}
                </Link>
              ) : (
                name
              )}
            </span>
            <span className="rank-meta">{meta.join(' · ')}</span>
          </span>
          {version.score !== null ? (
            <ScoreBadge score={version.score} />
          ) : unranked ? (
            <Link
              className="button button-quiet versions-rank-link"
              to={`/p/${version.postId}/rank`}
              aria-label={`Rank it: ${dishName}, version ${version.version}`}
            >
              Rank it
            </Link>
          ) : (
            <span className="rank-meta versions-unranked">Not ranked yet</span>
          )}
        </div>
        {version.label && (
          <p className="versions-label">
            <span className="visually-hidden">What changed: </span>
            {version.label}
          </p>
        )}
        {chips.length > 0 && (
          <ul className="change-chips" aria-label="Ingredient changes">
            {chips.slice(0, CHANGES_SHOWN).map((chip, i) => (
              <li
                key={i}
                className={chip.added ? 'change-chip change-added' : 'change-chip change-removed'}
              >
                <span aria-hidden="true">{chip.added ? '+ ' : '− '}</span>
                <span className="visually-hidden">{chip.added ? 'Added: ' : 'Removed: '}</span>
                {chip.line}
              </li>
            ))}
            {more > 0 && <li className="change-chip change-more">{more} more</li>}
          </ul>
        )}
      </article>
    </li>
  )
}
