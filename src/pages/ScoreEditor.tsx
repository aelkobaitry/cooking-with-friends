import { useEffect, useId, useRef, useState } from 'react'
import { isManualScore, type DataBackend, type PostDetail } from '../lib/data'
import { ScoreBadge } from './ProfilePages'

/** Where a new score starts when the dish has none yet. */
const START = 5

/** To one decimal, the way scores are shown and saved. */
function tenths(score: number) {
  return Math.round(score * 10) / 10
}

/** Phone keypads in many regions offer only a decimal comma. */
function parseTyped(text: string) {
  const trimmed = text.trim().replace(',', '.')
  return /^(\d{1,2}(\.\d?)?|\.\d)$/.test(trimmed) ? Number(trimmed) : NaN
}

/** What a save does: set your own score, or go back to the one from your rankings. */
type Action = { kind: 'set'; score: number } | { kind: 'clear' }

type Status =
  | { state: 'idle' }
  | { state: 'saving'; action: Action }
  /** Nothing was saved. */
  | { state: 'failed'; action: Action }
  /** The score was saved; your rankings or this page didn't update. */
  | { state: 'saved-only'; action: Action }

/**
 * The score card for your own dish: the score, where it came from, and − / +
 * to set your own. A score you set shows in place of the one from your
 * rankings; "Use my rankings" goes back to that one.
 */
export function ScoreEditor({
  post,
  data,
  onSaved,
  onSavingChange,
}: {
  post: PostDetail
  data: DataBackend
  /**
   * Reloads the post once the score is saved and your rankings are updated.
   * Gets the line that says what changed, for a page that closes this card.
   */
  onSaved: (message: string) => Promise<void>
  /** Lets the page hold back what a save in progress (or half done) would undo. */
  onSavingChange?: (saving: boolean) => void
}) {
  const shown = post.score === null ? null : tenths(post.score)
  const [draft, setDraft] = useState(shown ?? START)
  const [typed, setTyped] = useState((shown ?? START).toFixed(1))
  // The badge reads out the score only while you're changing it.
  const [stepAnnounce, setStepAnnounce] = useState('')
  const [status, setStatus] = useState<Status>({ state: 'idle' })
  const [announce, setAnnounce] = useState('')
  // A reload brings a new score: start from it.
  const [seen, setSeen] = useState({ score: post.score, manual: post.manual })
  if (seen.score !== post.score || seen.manual !== post.manual) {
    setSeen({ score: post.score, manual: post.manual })
    setDraft(shown ?? START)
    setTyped((shown ?? START).toFixed(1))
    setStepAnnounce('')
  }
  const card = useRef<HTMLFieldSetElement>(null)
  const label = useId()
  const typedHint = useId()
  const busy = status.state === 'saving'
  // Two quick presses both see busy as false, so the ref keeps it to one save.
  const inFlight = useRef(false)

  // A page can close this card while a save runs; then the save's answer has nowhere to go.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const report = useRef(onSavingChange)
  useEffect(() => {
    report.current = onSavingChange
  })
  // A save that's only half done holds the page too: closing would hide it.
  const pending = busy || status.state === 'saved-only'
  useEffect(() => report.current?.(pending), [pending])
  useEffect(() => () => report.current?.(false), [])

  const save = async (action: Action, from: 'start' | 'rerank') => {
    if (inFlight.current) return
    inFlight.current = true
    setStatus({ state: 'saving', action })
    setAnnounce('')
    let saved = from === 'rerank'
    try {
      if (!saved) {
        const result = await data.setManualScore(
          post.variationId,
          action.kind === 'set' ? action.score : null,
        )
        if (result.error) throw new Error(result.error)
        saved = true
      }
      // The others in the category move around a score set by hand.
      const ranked = await data.rerank(post.dish.category)
      if (ranked.error) throw new Error(ranked.error)
      const message =
        action.kind === 'set'
          ? `Score saved: ${action.score.toFixed(1)}.`
          : 'Your score comes from your rankings again.'
      await onSaved(message)
      if (!mounted.current) return
      setStatus({ state: 'idle' })
      setAnnounce(message)
      // The Save button is gone now; the slider and box stay, so focus on them can too.
      const active = document.activeElement
      const onGoneButton = card.current?.contains(active) && !(active instanceof HTMLInputElement)
      if (active === document.body || onGoneButton) card.current?.focus()
    } catch (error) {
      console.error(error)
      if (!mounted.current) return
      setStatus({ state: saved ? 'saved-only' : 'failed', action })
      // The button pressed may be gone (Try again hides while it runs).
      if (!card.current?.contains(document.activeElement)) card.current?.focus()
    } finally {
      inFlight.current = false
    }
  }

  const choose = (score: number, readOut: boolean) => {
    if (busy || status.state === 'saved-only') return
    const next = tenths(Math.min(10, Math.max(0, score)))
    if (next === draft || !isManualScore(next)) return
    setDraft(next)
    setTyped(next.toFixed(1))
    setStepAnnounce(readOut ? `Score ${next.toFixed(1)}` : '')
    // A changed number is a new save, not a retry of the one that failed.
    if (status.state === 'failed') setStatus({ state: 'idle' })
  }
  const step = (by: number) => choose(draft + by, true)

  const typedValid = isManualScore(parseTyped(typed))
  const showHint = typed.trim() !== '' && !typedValid
  const type = (text: string) => {
    if (busy || status.state === 'saved-only') return
    setTyped(text)
    const score = parseTyped(text)
    if (!isManualScore(score) || tenths(score) === draft) return
    setDraft(tenths(score))
    setStepAnnounce('')
    if (status.state === 'failed') setStatus({ state: 'idle' })
  }

  let source: string
  let note: string
  if (shown === null) {
    source = 'No score yet'
    note = 'Pick a score from 0 to 10.'
  } else if (post.manual) {
    source = 'Set by you'
    note = 'You set this score, so your rankings won’t change it.'
  } else {
    source = 'From your rankings'
    note = 'Your comparisons set this score. Change it and your number wins over the ranking.'
  }
  const changed = draft !== shown
  const locked = busy || status.state === 'saved-only'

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
          {/* aria-disabled, not disabled: a disabled button drops keyboard focus. */}
          <button
            className="icon-button score-step"
            type="button"
            aria-label="Lower score"
            aria-disabled={locked || draft <= 0 || undefined}
            onClick={() => step(-0.1)}
          >
            −
          </button>
          <ScoreBadge score={draft} />
          <button
            className="icon-button score-step"
            type="button"
            aria-label="Raise score"
            aria-disabled={locked || draft >= 10 || undefined}
            onClick={() => step(0.1)}
          >
            +
          </button>
        </div>
      </div>
      <div>
        <div className="score-quick">
          <input
            className="score-slider"
            type="range"
            min={0}
            max={10}
            step={0.1}
            value={draft}
            aria-label="Set score"
            aria-valuetext={draft.toFixed(1)}
            aria-disabled={locked || undefined}
            onChange={(event) => choose(Number(event.target.value), false)}
          />
          <input
            className="score-typed"
            type="text"
            inputMode="decimal"
            value={typed}
            aria-label="Type a score"
            aria-invalid={showHint || undefined}
            aria-describedby={showHint ? typedHint : undefined}
            readOnly={locked}
            onChange={(event) => type(event.target.value)}
            onBlur={() => {
              if (typedValid || typed.trim() === '') setTyped(draft.toFixed(1))
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && typedValid && changed && !locked)
                void save({ kind: 'set', score: draft }, 'start')
            }}
          />
        </div>
        <p className="score-typed-hint" id={typedHint} aria-live="polite">
          {showHint ? 'Type a number from 0 to 10, with at most one decimal.' : ''}
        </p>
      </div>
      <p className="rank-score-note">{note}</p>
      {(status.state === 'failed' || status.state === 'saved-only') && (
        <div className="score-error">
          <p className="notice-text" role="alert">
            {status.state === 'failed'
              ? 'Couldn’t save your score.'
              : 'Your score is saved, but this page didn’t update.'}
          </p>
          <button
            className="button button-quiet"
            type="button"
            onClick={() =>
              void save(status.action, status.state === 'saved-only' ? 'rerank' : 'start')
            }
          >
            Try again
          </button>
        </div>
      )}
      {(changed || post.manual) && status.state !== 'saved-only' && (
        <div className="score-actions">
          {changed && (
            <button
              className="button"
              type="button"
              aria-disabled={busy || !typedValid || undefined}
              aria-describedby={showHint ? typedHint : undefined}
              onClick={() => {
                if (typedValid) void save({ kind: 'set', score: draft }, 'start')
              }}
            >
              {status.state === 'saving' && status.action.kind === 'set' ? 'Saving…' : 'Save score'}
            </button>
          )}
          {post.manual && (
            <button
              className="button button-quiet"
              type="button"
              aria-disabled={busy || undefined}
              onClick={() => void save({ kind: 'clear' }, 'start')}
            >
              {status.state === 'saving' && status.action.kind === 'clear'
                ? 'Saving…'
                : 'Use my rankings'}
            </button>
          )}
        </div>
      )}
      <p className="visually-hidden" aria-live="polite">
        {stepAnnounce}
      </p>
      <p className="visually-hidden" aria-live="polite">
        {announce}
      </p>
    </fieldset>
  )
}
