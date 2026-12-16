import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import {
  answer,
  nextOpponent,
  questionsLeft,
  startComparing,
  type Answer,
  type Choice,
  type Opponent,
} from '../lib/compare'
import { useData, useLoad } from '../lib/data-context'
import type { DataBackend, PostDetail } from '../lib/data'
import { rankDishes, type RankedDish } from '../lib/rankings'
import { Loading, NoData, Retry } from './ProfilePages'
import { ScoreEditor } from './ScoreEditor'

interface Loaded {
  post: PostDetail
  dishes: RankedDish[]
}

async function loadPostAndDishes(data: DataBackend, postId: string): Promise<Loaded | null> {
  const post = await data.post(postId)
  if (!post) return null
  return { post, dishes: await data.dishesOf(post.author.id) }
}

/**
 * Ranking a dish you posted, at /p/:postId/rank: "which was better?" against
 * your other dishes in the same category, then where it landed.
 */
export function RankPage() {
  const { postId = '' } = useParams()
  const data = useData()
  const { user } = useAuth()
  const load = useCallback(
    () => (data ? loadPostAndDishes(data, postId) : Promise.resolve(null)),
    [data, postId],
  )
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title="Rank it">
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="Rank it">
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
  const { post, dishes } = loaded.value
  if (post.author.id !== user?.id) {
    return (
      <Screen title="Rank it">
        <p className="muted">
          Only the cook can rank this dish. <Link to={`/p/${post.id}`}>Back to the dish</Link>
        </p>
      </Screen>
    )
  }
  return <Ranker key={post.id} post={post} dishes={dishes} data={data} />
}

/**
 * Your other ranked dishes in the post's category, best first, numbered as on
 * your profile. If none has a place yet, the unplaced one cooked most recently.
 */
function opponentsFor(post: PostDetail, dishes: RankedDish[]): Opponent[] {
  const { ranked, unranked } = rankDishes(dishes, post.dish.category)
  const scored = ranked.flatMap((dish, i) =>
    dish.id !== post.dish.id && dish.variationId !== null
      ? [
          {
            dishId: dish.id,
            variationId: dish.variationId,
            name: dish.name,
            score: dish.score,
            rank: i + 1,
            thumbPath: dish.thumbPath,
          },
        ]
      : [],
  )
  if (scored.length > 0) return scored
  // None of your other dishes here has a place yet: a dish only gets one once
  // it has been compared. One answer against the one cooked most recently
  // places both, so ask that one.
  const latest = unranked
    .filter((dish) => dish.id !== post.dish.id && dish.variationId !== null)
    .sort((a, b) => (b.lastCookedAt ?? '').localeCompare(a.lastCookedAt ?? ''))[0]
  return latest?.variationId
    ? [
        {
          dishId: latest.id,
          variationId: latest.variationId,
          name: latest.name,
          score: null,
          rank: null,
          thumbPath: latest.thumbPath,
        },
      ]
    : []
}

type Saving =
  | { status: 'asking' }
  | { status: 'saving' }
  | { status: 'error'; answers: Answer[] }
  | { status: 'gone' }
  | { status: 'done'; post: PostDetail; dishes: RankedDish[] }

function Ranker({
  post,
  dishes,
  data,
}: {
  post: PostDetail
  dishes: RankedDish[]
  data: DataBackend
}) {
  const [opponents, setOpponents] = useState(() => opponentsFor(post, dishes))
  const [saving, setSaving] = useState<Saving>({ status: 'asking' })
  const [scoreSaving, setScoreSaving] = useState(false)
  // A redo starts a fresh round; nothing is saved until it's finished.
  const [round, setRound] = useState(0)
  const busy = useRef(false)
  // The dishes answered about in this visit's last saved round. A redo replaces them.
  const savedRound = useRef<string[]>([])

  // Runs once per finished round, from the last answer (an event), never
  // from rendering, so nothing is saved twice.
  const finish = useCallback(
    async (answers: Answer[]) => {
      if (busy.current) return
      busy.current = true
      setSaving({ status: 'saving' })
      try {
        const saved = await data.saveComparisons(post.variationId, answers, savedRound.current)
        if (saved.error) throw new Error(saved.error)
        savedRound.current = answers.map((a) => a.otherVariationId)
        const ranked = await data.rerank(post.dish.category)
        if (ranked.error) throw new Error(ranked.error)
        const fresh = await loadPostAndDishes(data, post.id)
        setSaving(fresh ? { status: 'done', ...fresh } : { status: 'gone' })
      } catch (error) {
        console.error(error)
        setSaving({ status: 'error', answers })
      } finally {
        busy.current = false
      }
    },
    [data, post],
  )

  // With nothing to compare against there are no questions: save straight away.
  // StrictMode runs this twice; the ref (and busy) keep it to one save.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || opponents.length > 0) return
    started.current = true
    void finish([])
  }, [finish, opponents.length])

  const redo = (dishesNow: RankedDish[]) => {
    // Scores moved when this dish was placed, so ask with the new ones.
    setOpponents(opponentsFor(post, dishesNow))
    setRound((n) => n + 1)
    setSaving({ status: 'asking' })
  }

  let body
  if (saving.status === 'asking' && opponents.length > 0) {
    body = (
      <Questions
        key={round}
        post={post}
        opponents={opponents}
        data={data}
        onFinish={(answers) => void finish(answers)}
        focusQuestion={round > 0}
      />
    )
  } else if (saving.status === 'error') {
    body = (
      <FocusOnShow>
        <Retry message="Couldn’t update your rankings." retry={() => void finish(saving.answers)} />
      </FocusOnShow>
    )
  } else if (saving.status === 'gone') {
    body = (
      <FocusOnShow>
        <p className="muted">
          This dish isn’t here any more. It may have been deleted.{' '}
          <Link to="/profile">Go to your profile</Link>
        </p>
      </FocusOnShow>
    )
  } else if (saving.status === 'done') {
    body = (
      <Result
        post={saving.post}
        dishes={saving.dishes}
        data={data}
        onRedo={opponents.length > 0 ? () => redo(saving.dishes) : null}
        onScoreSaved={async () => {
          const fresh = await loadPostAndDishes(data, post.id)
          // Only the result moves on; anything else on screen is newer than this save.
          setSaving((now) =>
            now.status !== 'done' ? now : fresh ? { status: 'done', ...fresh } : { status: 'gone' },
          )
        }}
        onScoreSavingChange={setScoreSaving}
        redoHeld={scoreSaving}
      />
    )
  } else {
    body = (
      <FocusOnShow>
        <output className="muted rank-saving">Updating your rankings…</output>
      </FocusOnShow>
    )
  }

  return (
    <section className="screen rank">
      <title>{`Rank ${post.dish.name} · Cooking with Friends`}</title>
      <header className="rank-header">
        <Link
          className="icon-button"
          to={`/p/${post.id}`}
          replace
          aria-label="Back to the dish"
          title="Back to the dish"
        >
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
        </Link>
        <span className="rank-context">Ranking in {post.dish.categoryName}</span>
      </header>
      {body}
    </section>
  )
}

/** A block that takes focus when it appears, after the button that led to it is gone. */
function FocusOnShow({ children }: { children: ReactNode }) {
  const block = useRef<HTMLDivElement>(null)
  useEffect(() => block.current?.focus(), [])
  return (
    <div className="rank-body rank-focus" ref={block} tabIndex={-1}>
      {children}
    </div>
  )
}

function Questions({
  post,
  opponents,
  data,
  onFinish,
  focusQuestion,
}: {
  post: PostDetail
  opponents: Opponent[]
  data: DataBackend
  onFinish: (answers: Answer[]) => void
  /** On a redo the button pressed is gone, so focus moves to the question. */
  focusQuestion: boolean
}) {
  const [state, setState] = useState(() => startComparing(opponents))
  const question = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focusQuestion) question.current?.focus()
  }, [focusQuestion])
  const opponent = nextOpponent(state)
  if (!opponent) return null

  const choose = (choice: Choice) => (event: MouseEvent) => {
    // The second tap of a quick double tap would answer the next question too.
    if (event.detail > 1) return
    const next = answer(state, choice)
    if (nextOpponent(next)) setState(next)
    else onFinish(next.answers)
  }
  const step = state.asked + 1
  const total = state.asked + questionsLeft(state)
  const category = post.dish.categoryName.toLowerCase()
  const cover = post.photos[0]?.thumbPath ?? null

  return (
    <div className="rank-body">
      <div className="rank-progress">
        <div className="rank-progress-text">
          <span>
            Comparison {step} of {total}
          </span>
          <span>{post.dish.categoryName} only</span>
        </div>
        <div className="rank-bar" aria-hidden="true">
          <div className="rank-bar-fill" style={{ width: `${(step / total) * 100}%` }} />
        </div>
      </div>
      {/* Focus stays on the button just pressed while the pair changes, so say what changed. */}
      <p className="visually-hidden" aria-live="polite">
        {state.asked > 0 && `Comparison ${step} of ${total}: ${post.dish.name} or ${opponent.name}`}
      </p>
      <h1 className="rank-question" ref={question} tabIndex={-1}>
        Which was better?
      </h1>
      <div className="rank-picks">
        <PickButton
          name={post.dish.name}
          meta="New"
          isNew
          thumbPath={cover}
          data={data}
          onPick={choose('new')}
        />
        <PickButton
          name={opponent.name}
          meta={
            opponent.rank === null || opponent.score === null
              ? 'Yours · no place yet'
              : `Your #${opponent.rank} · ${opponent.score.toFixed(1)}`
          }
          thumbPath={opponent.thumbPath}
          data={data}
          onPick={choose('other')}
        />
      </div>
      <button className="button button-quiet rank-tie" type="button" onClick={choose('tie')}>
        Too close to call
      </button>
      <p className="rank-footnote">
        Each answer moves your new dish up or down your {category} list. Tap a dish to pick it.
      </p>
    </div>
  )
}

function PickButton({
  name,
  meta,
  isNew = false,
  thumbPath,
  data,
  onPick,
}: {
  name: string
  meta: string
  isNew?: boolean
  thumbPath: string | null
  data: DataBackend
  onPick: (event: MouseEvent) => void
}) {
  return (
    <button className="rank-pick" type="button" onClick={onPick}>
      <span className="rank-pick-photo">
        {thumbPath ? (
          <img src={data.photoUrl(thumbPath)} alt="" />
        ) : (
          <span className="rank-pick-initial" aria-hidden="true">
            {name.trim().charAt(0).toUpperCase()}
          </span>
        )}
      </span>
      <span className="rank-pick-name">{name}</span>
      <span className={isNew ? 'rank-pick-meta rank-pick-new' : 'rank-pick-meta'}>{meta}</span>
    </button>
  )
}

function Result({
  post,
  dishes,
  data,
  onRedo,
  onScoreSaved,
  onScoreSavingChange,
  redoHeld,
}: {
  post: PostDetail
  dishes: RankedDish[]
  data: DataBackend
  onRedo: (() => void) | null
  /** Reloads the dish and your list after you set the score yourself. */
  onScoreSaved: () => Promise<void>
  onScoreSavingChange: (saving: boolean) => void
  /** A score is being saved: a redo now would be undone when it finishes. */
  redoHeld: boolean
}) {
  const category = post.dish.categoryName.toLowerCase()
  const { ranked } = rankDishes(dishes, post.dish.category)
  // TODO(T-27): this describes the dish. A new version that scored below the
  // dish's best version needs its own wording.
  const index = ranked.findIndex((dish) => dish.id === post.dish.id)
  const placed = post.score !== null && index >= 0
  const cover = post.photos[0]?.thumbPath ?? null

  // The questions are gone, so move focus to the result for keyboard and screen reader users.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  // A new version of your only dish here has nothing to be compared with yet:
  // comparing versions of one dish comes later (T-27).
  const onlyDish =
    post.versions > 1 &&
    dishes.every((dish) => dish.category !== post.dish.category || dish.id === post.dish.id)

  let line: string
  if (!placed && onlyDish) {
    line = `This is your only dish in ${category}, so there’s nothing to compare it with yet. You’ll be able to compare versions soon.`
  } else if (!placed) {
    line = 'It gets a place once you’ve picked between it and another of your dishes.'
  } else if (ranked.length === 1) {
    line = `It’s the first dish in your ${category}.`
  } else if (index === 0) {
    line = `It’s now at the top of your ${category}.`
  } else {
    line = `It’s just below ${ranked[index - 1].name}.`
  }

  return (
    <div className="rank-body rank-done">
      <div className="rank-result">
        <span className="rank-result-photo">
          {cover ? (
            <img src={data.photoUrl(cover)} alt="" />
          ) : (
            <span className="rank-pick-initial" aria-hidden="true">
              {post.dish.name.trim().charAt(0).toUpperCase()}
            </span>
          )}
        </span>
        <h1 className="rank-result-title" ref={heading} tabIndex={-1}>
          {placed ? `#${index + 1} in your ${category}` : 'Not ranked yet'}
        </h1>
        <p className="rank-result-line">{line}</p>
      </div>
      <ScoreEditor
        post={post}
        data={data}
        onSaved={onScoreSaved}
        onSavingChange={onScoreSavingChange}
      />
      <div className="rank-actions">
        <Link className="button" to={`/p/${post.id}`} replace>
          See your dish
        </Link>
        {onRedo && (
          <button
            className="button button-quiet"
            type="button"
            aria-disabled={redoHeld || undefined}
            onClick={() => {
              if (!redoHeld) onRedo()
            }}
          >
            Redo comparisons
          </button>
        )}
      </div>
    </div>
  )
}
