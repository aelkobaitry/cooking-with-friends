import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { WhiskDoodle } from '../components/Doodles'
import { EmptyState } from '../components/EmptyState'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import type { DataBackend, DishHistory, DishVersion } from '../lib/data'
import { useData, useLoad } from '../lib/data-context'
import {
  comparableVersions,
  defaultPair,
  pairProblem,
  pairRule,
  pickableVersions,
  type PairRule,
} from '../lib/versions'
import { FocusOnShow, PickButton } from './ComparePick'
import { Loading, NoData, Retry } from './ProfilePages'
import { leaveComparedNote, type CompareOpened } from './VersionsPage'

export function CompareVersionsPage() {
  const { dishId = '' } = useParams()
  const data = useData()
  const { user } = useAuth()
  const userId = user?.id ?? null
  // dishesOf too: pairProblem needs to know whether anything in the category has a score.
  const load = useCallback(async () => {
    if (!data || !userId) return null
    const [history, dishes] = await Promise.all([data.dishVersions(dishId), data.dishesOf(userId)])
    return history ? { history, dishes } : null
  }, [data, dishId, userId])
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title="Compare versions">
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="Compare versions">
        <Retry message="Couldn’t load this dish’s versions." retry={loaded.retry} />
      </Screen>
    )
  }
  if (!loaded.value) {
    return (
      <Screen title="Dish not found">
        <EmptyState>
          <p className="muted">
            This dish isn’t here. It may have been deleted.{' '}
            <Link to="/" replace>
              Go to your feed
            </Link>
          </p>
        </EmptyState>
      </Screen>
    )
  }
  const { history, dishes } = loaded.value
  const back = <VersionsLink dishId={history.dish.id}>See the versions</VersionsLink>
  if (history.owner.id !== user?.id) {
    return (
      <Screen title="Compare versions">
        <EmptyState doodle="whisk">
          <p className="muted">Only the cook can compare these versions. {back}</p>
        </EmptyState>
      </Screen>
    )
  }
  const rule = pairRule(
    history.versions,
    dishes.some(
      (other) =>
        other.id !== history.dish.id &&
        other.category === history.dish.category &&
        other.score !== null,
    ),
  )
  const pair = defaultPair(history.versions, rule)
  if (!pair) return <CantCompare history={history} rule={rule} back={back} />
  return <Comparer key={history.dish.id} history={history} start={pair} rule={rule} data={data} />
}

function CantCompare({
  history,
  rule,
  back,
}: {
  history: DishHistory
  rule: PairRule
  back: ReactNode
}) {
  const { dish, versions } = history
  const unranked = comparableVersions(versions).filter((v) => v.score === null)
  const next = unranked.at(-1)
  let text: ReactNode = (
    <>
      You need two versions with a post{rule === 'both-scored' ? ' and a score' : ''} to compare
      them. {back}
    </>
  )
  if (rule !== 'any' && next) {
    const rank = <Link to={`/p/${next.postId}/rank`}>Rank version {next.version}</Link>
    text = versions.every((v) => v.score === null) ? (
      <>
        Rank this dish against your other {dish.categoryName.toLowerCase()} first, then you can
        compare its versions. {rank} · {back}
      </>
    ) : (
      <>
        Rank version {next.version} first so it has a score, then you can compare it. {rank} ·{' '}
        {back}
      </>
    )
  }
  return (
    <Screen title="Compare versions">
      <EmptyState doodle="whisk">
        <p className="muted">{text}</p>
      </EmptyState>
    </Screen>
  )
}

// Step back when opened from the versions page, so history doesn't get a second copy of it.
function useLeave(dishId: string) {
  const navigate = useNavigate()
  const fromVersions = (useLocation().state as CompareOpened | null)?.fromVersions === true
  return () => void (fromVersions ? navigate(-1) : navigate(`/d/${dishId}`, { replace: true }))
}

function VersionsLink({
  dishId,
  disabled = false,
  children,
  ...rest
}: {
  dishId: string
  disabled?: boolean
  children: ReactNode
  className?: string
  'aria-label'?: string
  title?: string
}) {
  const leave = useLeave(dishId)
  return (
    <Link
      {...rest}
      to={`/d/${dishId}`}
      replace
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        // Let modified and middle clicks open a new tab as a normal link would.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return
        event.preventDefault()
        if (!disabled) leave()
      }}
    >
      {children}
    </Link>
  )
}

type Pick = 'first' | 'second'

type Step =
  | { step: 'pick'; returned: boolean }
  | { step: 'ask' }
  | { step: 'saving' }
  | { step: 'error'; choice: Pick }

function Comparer({
  history,
  start,
  rule,
  data,
}: {
  history: DishHistory
  start: [DishVersion, DishVersion]
  rule: PairRule
  data: DataBackend
}) {
  const { dish, versions } = history
  const leave = useLeave(dish.id)
  const pickable = pickableVersions(versions, rule)
  const [firstId, setFirstId] = useState(start[0].variationId)
  const [secondId, setSecondId] = useState(start[1].variationId)
  const [step, setStep] = useState<Step>({ step: 'pick', returned: false })
  const busy = useRef(false)
  const first = pickable.find((v) => v.variationId === firstId) ?? start[0]
  const second = pickable.find((v) => v.variationId === secondId) ?? start[1]
  // Browser Back while saving unmounts this: the answer is saved, but there's nothing to go
  // back from and no note to leave.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const goBack = (compared: string) => {
    if (!mounted.current) return
    leaveComparedNote(dish.id, compared)
    leave()
  }

  // Called from the press, not an effect, so an answer can't be saved twice.
  const save = async (choice: Pick) => {
    if (busy.current) return
    busy.current = true
    setStep({ step: 'saving' })
    try {
      const [winner, loser] = choice === 'first' ? [first, second] : [second, first]
      const saved = await data.saveComparisons(first.variationId, [
        { otherVariationId: second.variationId, newWasBetter: choice === 'first' },
      ])
      if (saved.error) throw new Error(saved.error)
      const ranked = await data.rerank(dish.category)
      if (ranked.error) throw new Error(ranked.error)
      goBack(`Version ${winner.version} beat version ${loser.version}. Your scores are updated.`)
    } catch (error) {
      console.error(error)
      setStep({ step: 'error', choice })
    } finally {
      busy.current = false
    }
  }

  let body
  if (step.step === 'pick') {
    body = (
      <PairPicker
        pickable={pickable}
        rule={rule}
        first={first}
        second={second}
        onFirst={setFirstId}
        onSecond={setSecondId}
        onCompare={() => setStep({ step: 'ask' })}
        focusHeading={step.returned}
      />
    )
  } else if (step.step === 'ask') {
    body = (
      <Question
        first={first}
        second={second}
        count={versions.length}
        category={dish.categoryName.toLowerCase()}
        data={data}
        onPick={(choice) => {
          if (choice === 'tie') goBack('Too close to call, so nothing changed.')
          else void save(choice)
        }}
        onRepick={() => setStep({ step: 'pick', returned: true })}
      />
    )
  } else if (step.step === 'error') {
    const { choice } = step
    body = (
      <FocusOnShow>
        <Retry message="Couldn’t save your answer." retry={() => void save(choice)} />
      </FocusOnShow>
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
      <title>{`Compare ${dish.name} versions · Cooking with Friends`}</title>
      <header className="rank-header">
        <VersionsLink
          dishId={dish.id}
          className="icon-button"
          aria-label="Back to the versions"
          title="Back to the versions"
          disabled={step.step === 'saving'}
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
        </VersionsLink>
        <span className="rank-context">
          {dish.name} · {dish.categoryName}
        </span>
      </header>
      {body}
    </section>
  )
}

function scoreText(version: DishVersion) {
  return version.score === null ? 'no score yet' : version.score.toFixed(1)
}

function PairPicker({
  pickable,
  rule,
  first,
  second,
  onFirst,
  onSecond,
  onCompare,
  focusHeading,
}: {
  pickable: DishVersion[]
  rule: PairRule
  first: DishVersion
  second: DishVersion
  onFirst: (variationId: string) => void
  onSecond: (variationId: string) => void
  onCompare: () => void
  /** Coming back from the question removed the pressed button, so focus the heading. */
  focusHeading: boolean
}) {
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focusHeading) heading.current?.focus()
  }, [focusHeading])
  const problem = pairProblem(first, second, rule)
  // Newest first, since that's what people look for.
  const options = [...pickable].reverse().map((version) => (
    <option key={version.variationId} value={version.variationId}>
      Version {version.version} · {scoreText(version)}
    </option>
  ))

  return (
    <div className="rank-body">
      <h1 className="rank-question" ref={heading} tabIndex={-1}>
        Compare two versions
      </h1>
      <p className="rank-footnote compare-intro">
        See two versions side by side and pick the better one. Your answer re-ranks them.
      </p>
      <div className="compare-fields card">
        <div className="field">
          <label htmlFor={`${id}-first`}>First version</label>
          <select
            id={`${id}-first`}
            className="input"
            value={first.variationId}
            onChange={(event) => onFirst(event.target.value)}
          >
            {options}
          </select>
        </div>
        <span className="compare-and" aria-hidden="true">
          and
        </span>
        <div className="field">
          <label htmlFor={`${id}-second`}>Second version</label>
          <select
            id={`${id}-second`}
            className="input"
            value={second.variationId}
            onChange={(event) => onSecond(event.target.value)}
          >
            {options}
          </select>
        </div>
      </div>
      <p id={`${id}-problem`} className="field-error" aria-live="polite">
        {problem}
      </p>
      <button
        className="button"
        type="button"
        aria-disabled={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onClick={() => {
          if (!problem) onCompare()
        }}
      >
        Compare
      </button>
    </div>
  )
}

function Question({
  first,
  second,
  count,
  category,
  data,
  onPick,
  onRepick,
}: {
  first: DishVersion
  second: DishVersion
  count: number
  category: string
  data: DataBackend
  onPick: (choice: Pick | 'tie') => void
  onRepick: () => void
}) {
  // The Compare button is gone, so move focus to the question.
  const question = useRef<HTMLHeadingElement>(null)
  useEffect(() => question.current?.focus(), [])
  const answered = useRef(false)

  const choose = (choice: Pick | 'tie') => (event: MouseEvent) => {
    // The second tap of a quick double tap would answer twice.
    if (event.detail > 1 || answered.current) return
    answered.current = true
    onPick(choice)
  }
  const meta = (version: DishVersion) =>
    [
      version.version === count && 'Latest',
      version.score === null ? 'No place yet' : `Scored ${version.score.toFixed(1)}`,
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <div className="rank-body">
      <h1 className="rank-question" ref={question} tabIndex={-1}>
        Which was better?
      </h1>
      <div className="rank-picks">
        {[first, second].map((version, i) => (
          <PickButton
            key={version.variationId}
            name={`Version ${version.version}`}
            meta={meta(version)}
            thumbPath={version.thumbPath}
            data={data}
            onPick={choose(i === 0 ? 'first' : 'second')}
          />
        ))}
      </div>
      <button className="button button-quiet rank-tie" type="button" onClick={choose('tie')}>
        Too close to call
      </button>
      <p className="rank-footnote">
        Your answer moves these versions up or down your {category} list. Tap a version to pick it.
      </p>
      <button className="button button-quiet compare-repick" type="button" onClick={onRepick}>
        Pick other versions
      </button>
    </div>
  )
}
