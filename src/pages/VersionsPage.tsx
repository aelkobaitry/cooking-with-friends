import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { BackLink } from '../components/BackLink'
import { EmptyState } from '../components/EmptyState'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import type { DataBackend, DishHistory, DishVersion } from '../lib/data'
import { useData, useLoad } from '../lib/data-context'
import { formatDay } from '../lib/rankings'
import {
  bestVersion,
  canCompareVersions,
  formatPoints,
  ingredientChanges,
  pointsSinceFirst,
  rankVersions,
} from '../lib/versions'
import { Avatar, Loading, NoData, Retry, ScoreBadge } from './ProfilePages'

const CHANGES_SHOWN = 4

export interface CompareOpened {
  fromVersions: boolean
}

// Kept outside history state so going back or reloading never shows a note again.
const comparedNotes = new Map<string, string>()

export function leaveComparedNote(dishId: string, text: string) {
  comparedNotes.set(dishId, text)
}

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
        <EmptyState>
          <p className="muted">
            This dish isn’t here. It may have been deleted. <Link to="/">Go to your feed</Link>
          </p>
        </EmptyState>
      </Screen>
    )
  }
  return <VersionsView history={loaded.value} data={data} />
}

function useComparedNote(dishId: string): string | null {
  const [note] = useState(() => comparedNotes.get(dishId) ?? null)
  useEffect(() => {
    comparedNotes.delete(dishId)
  }, [dishId])
  return note
}

function VersionsView({ history, data }: { history: DishHistory; data: DataBackend }) {
  const { user } = useAuth()
  const { dish, owner, versions } = history
  const isMine = user?.id === owner.id
  const count = versions.length
  // One version and no other dish in the category leaves nothing to rank against, so
  // "Rank it" waits for the count; if the count can't be read, it shows anyway.
  const countDishes = useCallback(
    () => data.dishCount(owner.id, dish.category),
    [data, owner.id, dish.category],
  )
  const counted = useLoad(isMine && count === 1 ? countDishes : null)
  const canRank: RankSlot = !isMine
    ? 'no'
    : count > 1 || counted.status === 'error' || (counted.status === 'done' && counted.value > 1)
      ? 'yes'
      : counted.status === 'loading'
        ? 'wait'
        : 'no'
  const best = bestVersion(versions)
  const scored = versions.filter((version) => version.score !== null).length
  // Until two versions have a score there's no ranking to show, so newest first.
  const byRank = scored > 1
  const shown = byRank ? rankVersions(versions) : [...versions].reverse()
  const note = useComparedNote(dish.id)
  const since = pointsSinceFirst(versions)
  const latest = versions.at(-1)
  const back = latest?.postId
    ? { to: `/p/${latest.postId}`, label: 'Back to the dish' }
    : { to: `/u/${owner.username}`, label: `Back to ${owner.username}’s profile` }

  return (
    <section className="screen versions">
      <title>{`${dish.name} versions · Cooking with Friends`}</title>
      <header className="post-header">
        <BackLink fallback={back} />
        <Link className="post-author" to={`/u/${owner.username}`}>
          <Avatar profile={owner} data={data} size={32} />
          <span className="post-author-name">{owner.username}</span>
        </Link>
      </header>

      <div className="versions-head">
        <h1 className="versions-title">{dish.name} versions</h1>
        <p className="versions-sub">
          {dish.categoryName} · {count} {count === 1 ? 'version' : 'versions'}
          {count > 1 && (byRank ? ', ranked against each other' : ', newest first')}
        </p>
      </div>

      {note && <ComparedNote key={note} text={note} />}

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
        <EmptyState doodle="spoon">
          <p className="muted">No versions of this dish yet.</p>
        </EmptyState>
      ) : (
        <ol
          className="versions-list"
          aria-label={byRank ? 'Versions, best first' : 'Versions, newest first'}
        >
          {shown.map((version, i) => (
            <VersionItem
              key={version.variationId}
              version={version}
              previous={versions[versions.indexOf(version) - 1] ?? null}
              count={count}
              place={byRank && version.score !== null ? i + 1 : null}
              isBest={count > 1 && version === best}
              dishName={dish.name}
              canRank={canRank}
              data={data}
            />
          ))}
        </ol>
      )}

      {isMine && (
        <div className="versions-actions">
          {canCompareVersions(versions) && (
            <Link
              className="button button-quiet"
              to={`/d/${dish.id}/compare`}
              state={{ fromVersions: true } satisfies CompareOpened}
            >
              Compare two versions
            </Link>
          )}
          <Link className="button" to={`/d/${dish.id}/new`}>
            Cook a new version
          </Link>
        </div>
      )}
    </section>
  )
}

// Takes focus because the button that led here is gone.
function ComparedNote({ text }: { text: string }) {
  const note = useRef<HTMLOutputElement>(null)
  useEffect(() => note.current?.focus(), [])
  return (
    <output className="versions-note rank-focus" ref={note} tabIndex={-1}>
      {text}
    </output>
  )
}

type RankSlot = 'yes' | 'no' | 'wait'

function VersionItem({
  version,
  previous,
  count,
  place,
  isBest,
  dishName,
  canRank,
  data,
}: {
  version: DishVersion
  previous: DishVersion | null
  count: number
  place: number | null
  isBest: boolean
  dishName: string
  canRank: RankSlot
  data: DataBackend
}) {
  const meta = [
    formatDay(version.cookedAt),
    count > 1 && version.version === count && 'Latest',
    count > 1 && version.version === 1 && 'The original',
    isBest && 'Best so far',
  ].filter(Boolean)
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
  const rankable = version.score === null && version.postId !== null

  return (
    <li className="versions-item">
      <span
        className={isBest ? 'versions-marker versions-marker-best' : 'versions-marker'}
        aria-hidden="true"
      >
        {place !== null && `#${place}`}
      </span>
      <article
        className={isBest ? 'versions-card-item versions-best' : 'versions-card-item'}
        aria-label={name}
      >
        {place !== null && <span className="visually-hidden">Number {place}. </span>}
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
          ) : rankable && canRank === 'wait' ? null : rankable && canRank === 'yes' ? (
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
          <ul className="change-chips" aria-label={`Changes since version ${previous?.version}`}>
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
