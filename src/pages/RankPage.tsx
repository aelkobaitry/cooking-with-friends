import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, useParams } from 'react-router'
import { SparklesDoodle, WhiskDoodle } from '../components/Doodles'
import { EmptyState } from '../components/EmptyState'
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
import type { DataBackend, DishVersion, PostDetail } from '../lib/data'
import { rankDishes, type RankedDish } from '../lib/rankings'
import { bestVersion } from '../lib/versions'
import { Loading, NoData, Retry } from './ProfilePages'
import { FocusOnShow, PickButton } from './ComparePick'
import { ScoreEditor } from './ScoreEditor'

interface Loaded {
  post: PostDetail
  dishes: RankedDish[]
  /** Oldest first; empty when the dish has only one version. */
  versions: DishVersion[]
}

async function loadPostAndDishes(data: DataBackend, postId: string): Promise<Loaded | null> {
  const post = await data.post(postId)
  if (!post) return null
  const [dishes, history] = await Promise.all([
    data.dishesOf(post.author.id),
    post.versions > 1 ? data.dishVersions(post.dish.id) : null,
  ])
  return { post, dishes, versions: history?.versions ?? [] }
}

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
        <EmptyState>
          <p className="muted">
            This dish isn’t here. It may have been deleted. <Link to="/">Go to your feed</Link>
          </p>
        </EmptyState>
      </Screen>
    )
  }
  const { post, dishes, versions } = loaded.value
  if (post.author.id !== user?.id) {
    return (
      <Screen title="Rank it">
        <EmptyState doodle="whisk">
          <p className="muted">
            Only the cook can rank this dish. <Link to={`/p/${post.id}`}>Back to the dish</Link>
          </p>
        </EmptyState>
      </Screen>
    )
  }
  return <Ranker key={post.id} post={post} dishes={dishes} versions={versions} data={data} />
}

function opponentsFor(post: PostDetail, dishes: RankedDish[], versions: DishVersion[]): Opponent[] {
  const { ranked, unranked } = rankDishes(dishes, post.dish.category)
  // A dish is ranked by its best version, so this is the dish's place, not this version's.
  const place = ranked.findIndex((dish) => dish.id === post.dish.id)
  const versionOf = (version: DishVersion): Opponent => ({
    dishId: post.dish.id,
    variationId: version.variationId,
    name: `${post.dish.name}, version ${version.version}`,
    score: version.score,
    rank:
      version.score !== null && place >= 0 && ranked[place].variationId === version.variationId
        ? place + 1
        : null,
    thumbPath: version.thumbPath,
    version: version.version,
  })
  const otherVersions = versions.filter((version) => version.variationId !== post.variationId)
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
  const scoredVersions = otherVersions.filter((version) => version.score !== null).map(versionOf)
  if (scored.length + scoredVersions.length > 0) return [...scored, ...scoredVersions]
  // Nothing gets a place until it's compared, and one answer places both sides, so ask
  // about the dish's newest other version, or else the most recently cooked dish.
  const newestVersion = otherVersions.at(-1)
  if (newestVersion) return [versionOf(newestVersion)]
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
  | { status: 'done'; post: PostDetail; dishes: RankedDish[]; versions: DishVersion[] }

function Ranker({
  post,
  dishes,
  versions,
  data,
}: {
  post: PostDetail
  dishes: RankedDish[]
  versions: DishVersion[]
  data: DataBackend
}) {
  const [opponents, setOpponents] = useState(() => opponentsFor(post, dishes, versions))
  const [saving, setSaving] = useState<Saving>({ status: 'asking' })
  const [scoreSaving, setScoreSaving] = useState(false)
  // Bumped by a redo for a fresh round; nothing is saved until a round finishes.
  const [round, setRound] = useState(0)
  const busy = useRef(false)
  // The last saved round's opponents, so a redo replaces those answers instead of adding.
  const savedRound = useRef<string[]>([])

  // Called from the last answer (an event), never from render, so a round is saved once.
  const finish = useCallback(
    async (answers: Answer[]) => {
      if (busy.current) return
      busy.current = true
      setSaving({ status: 'saving' })
      try {
        // A redo with only "too close to call" keeps the earlier answers, since the score
        // they gave stays too.
        const replacing = answers.length === 0 ? [] : savedRound.current
        const saved = await data.saveComparisons(post.variationId, answers, replacing)
        if (saved.error) throw new Error(saved.error)
        if (answers.length > 0) savedRound.current = answers.map((a) => a.otherVariationId)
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

  // No opponents means no questions, so save at once. StrictMode runs this twice; the ref
  // (and busy) keep it to one save.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || opponents.length > 0) return
    started.current = true
    void finish([])
  }, [finish, opponents.length])

  const redo = (dishesNow: RankedDish[], versionsNow: DishVersion[]) => {
    // Scores moved when this dish was placed, so ask with the new ones.
    setOpponents(opponentsFor(post, dishesNow, versionsNow))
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
        <EmptyState>
          <p className="muted">
            This dish isn’t here any more. It may have been deleted.{' '}
            <Link to="/profile">Go to your profile</Link>
          </p>
        </EmptyState>
      </FocusOnShow>
    )
  } else if (saving.status === 'done') {
    body = (
      <Result
        post={saving.post}
        dishes={saving.dishes}
        versions={saving.versions}
        data={data}
        onRedo={opponents.length > 0 ? () => redo(saving.dishes, saving.versions) : null}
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
        <output className="muted rank-saving">
          <WhiskDoodle className="loading-doodle" size={44} />
          Updating your rankings…
        </output>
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
  /** On a redo the pressed button is gone, so focus moves to the question. */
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
  const isVersion = post.versions > 1
  const thing = isVersion ? 'version' : 'dish'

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
          meta={
            !isVersion
              ? 'New'
              : post.version === post.versions
                ? `New · version ${post.version}`
                : `Version ${post.version}`
          }
          isNew={!isVersion || post.version === post.versions}
          thumbPath={cover}
          data={data}
          onPick={choose('new')}
        />
        <PickButton
          name={opponent.name}
          meta={
            opponent.score === null
              ? 'Yours · no place yet'
              : opponent.rank !== null
                ? `Your #${opponent.rank} · ${opponent.score.toFixed(1)}`
                : `Scored ${opponent.score.toFixed(1)}`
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
        Each answer moves your new {thing} up or down your {category} list. Tap a dish to pick it.
      </p>
    </div>
  )
}

function Result({
  post,
  dishes,
  versions,
  data,
  onRedo,
  onScoreSaved,
  onScoreSavingChange,
  redoHeld,
}: {
  post: PostDetail
  dishes: RankedDish[]
  /** Oldest first; empty when the dish has only one version. */
  versions: DishVersion[]
  data: DataBackend
  onRedo: (() => void) | null
  onScoreSaved: () => Promise<void>
  onScoreSavingChange: (saving: boolean) => void
  /** A redo now would be undone when the score save in progress finishes. */
  redoHeld: boolean
}) {
  const category = post.dish.categoryName.toLowerCase()
  const { ranked } = rankDishes(dishes, post.dish.category)
  const index = ranked.findIndex((dish) => dish.id === post.dish.id)
  const placed = post.score !== null && index >= 0
  // When this isn't the best version, the dish's place is the best one's, so compare with it.
  const best =
    post.bestVariationId !== null && post.bestVariationId !== post.variationId
      ? (versions.find((version) => version.variationId === post.bestVariationId) ?? null)
      : null
  const runnerUp =
    post.bestVariationId === post.variationId
      ? bestVersion(
          versions.filter(
            (version) => version.variationId !== post.variationId && version.score !== null,
          ),
        )
      : null
  const cover = post.photos[0]?.thumbPath ?? null

  // The questions are gone, so move focus to the result.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  // A version of your only dish here is ranked against its other versions alone.
  const onlyDish =
    post.versions > 1 &&
    dishes.every((dish) => dish.category !== post.dish.category || dish.id === post.dish.id)

  let title: string
  let line: string
  if (post.score !== null && best !== null && best.score !== null) {
    title = `Version ${post.version} scored ${post.score.toFixed(1)}`
    line =
      `Your best is still version ${best.version} at ${best.score.toFixed(1)}` +
      (index >= 0 ? `, #${index + 1} in your ${category}.` : '.')
  } else {
    title = placed ? `#${index + 1} in your ${category}` : 'Not ranked yet'
    if (!placed && onlyDish) {
      line = `It gets a place once you’ve picked between it and another version of ${post.dish.name}.`
    } else if (!placed) {
      line = 'It gets a place once you’ve picked between it and another of your dishes.'
    } else if (ranked.length === 1 && runnerUp !== null && runnerUp.score !== null) {
      line = `It’s your best version yet, ahead of version ${runnerUp.version} at ${runnerUp.score.toFixed(1)}.`
    } else if (ranked.length === 1) {
      line = `It’s the first dish in your ${category}.`
    } else if (index === 0) {
      line = `It’s now at the top of your ${category}.`
    } else {
      line = `It’s just below ${ranked[index - 1].name}.`
    }
  }

  return (
    <div className="rank-body rank-done">
      <div className="rank-result">
        <div className="rank-result-art">
          <SparklesDoodle className="rank-result-sparkle rank-result-sparkle-left" size={40} />
          <span className="rank-result-photo">
            {cover ? (
              <img src={data.photoUrl(cover)} alt="" />
            ) : (
              <span className="rank-pick-initial" aria-hidden="true">
                {post.dish.name.trim().charAt(0).toUpperCase()}
              </span>
            )}
          </span>
          <SparklesDoodle className="rank-result-sparkle rank-result-sparkle-right" size={34} />
        </div>
        <h1 className="rank-result-title" ref={heading} tabIndex={-1}>
          {title}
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
