import { useId, useRef, useState } from 'react'
import { isManualScore, type DataBackend, type PostDetail } from '../lib/data'
import { ScoreBadge } from './ProfilePages'

/** Where a new score starts when the dish has none yet. */
const START = 5

/** To one decimal, the way scores are shown and saved. */
function tenths(score: number) {
  return Math.round(score * 10) / 10
}

type Status = { state: 'idle' } | { state: 'saving' } | { state: 'error'; retry: () => void }

/**
 * The score card for your own dish: the score, where it came from, and − / +
 * to set your own. A score you set shows in place of the one from your
 * rankings; "Use my rankings" goes back to that one.
 */
export function ScoreEditor({
  post,
  data,
  onSaved,
}: {
  post: PostDetail
  data: DataBackend
  /** Reloads the post once the score is saved and your rankings are updated. */
  onSaved: () => Promise<void>
}) {
  const shown = post.score === null ? null : tenths(post.score)
  const [draft, setDraft] = useState(shown ?? START)
  const [status, setStatus] = useState<Status>({ state: 'idle' })
  const [announce, setAnnounce] = useState('')
  // A reload brings a new score: start from it.
  const [seen, setSeen] = useState({ score: post.score, manual: post.manual })
  if (seen.score !== post.score || seen.manual !== post.manual) {
    setSeen({ score: post.score, manual: post.manual })
    setDraft(shown ?? START)
  }
  const card = useRef<HTMLFieldSetElement>(null)
  const label = useId()
  const busy = status.state === 'saving'

  const save = async (score: number | null, done: string) => {
    setStatus({ state: 'saving' })
    setAnnounce('')
    const retry = () => void save(score, done)
    try {
      const saved = await data.setManualScore(post.variationId, score)
      if (saved.error) throw new Error(saved.error)
      // The others in the category move around a score set by hand.
      const ranked = await data.rerank(post.dish.category)
      if (ranked.error) throw new Error(ranked.error)
      await onSaved()
      setStatus({ state: 'idle' })
      setAnnounce(done)
      // The button pressed is gone now, so keep focus on the card.
      card.current?.focus()
    } catch (error) {
      console.error(error)
      setStatus({ state: 'error', retry })
    }
  }

  const step = (by: number) => {
    const next = tenths(Math.min(10, Math.max(0, draft + by)))
    if (isManualScore(next)) setDraft(next)
  }

  let source: string
  let note: string
  if (shown === null) {
    source = 'No score yet'
    note = 'Pick a score from 0 to 10, or rank it against your other dishes.'
  } else if (post.manual) {
    source = 'Set by you'
    note = 'You set this score, so your rankings won’t change it.'
  } else {
    source = 'From your rankings'
    note = 'Your comparisons set this score. Change it and your number wins over the ranking.'
  }
  const changed = draft !== shown

  return (
    <fieldset className="rank-score card" aria-labelledby={label} ref={card} tabIndex={-1}>
      <div className="rank-score-row">
        <div>
          <div className="rank-score-label" id={label}>
            Score
          </div>
          <div className="rank-score-source">{source}</div>
        </div>
        <div className="score-stepper">
          <button
            className="icon-button score-step"
            type="button"
            aria-label="Lower score"
            disabled={busy || draft <= 0}
            onClick={() => step(-0.1)}
          >
            −
          </button>
          <span aria-live="polite" aria-atomic="true">
            <ScoreBadge score={draft} />
          </span>
          <button
            className="icon-button score-step"
            type="button"
            aria-label="Raise score"
            disabled={busy || draft >= 10}
            onClick={() => step(0.1)}
          >
            +
          </button>
        </div>
      </div>
      <p className="rank-score-note">{note}</p>
      {status.state === 'error' && (
        <div className="score-error">
          <p className="notice-text" role="alert">
            Couldn’t save your score.
          </p>
          <button className="button button-quiet" type="button" onClick={status.retry}>
            Try again
          </button>
        </div>
      )}
      {(changed || post.manual) && (
        <div className="score-actions">
          {changed && (
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => void save(draft, `Score saved: ${draft.toFixed(1)}.`)}
            >
              {busy ? 'Saving…' : 'Save score'}
            </button>
          )}
          {post.manual && (
            <button
              className="button button-quiet"
              type="button"
              disabled={busy}
              onClick={() => void save(null, 'Your score comes from your rankings again.')}
            >
              Use my rankings
            </button>
          )}
        </div>
      )}
      <p className="visually-hidden" aria-live="polite">
        {announce}
      </p>
    </fieldset>
  )
}
