import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { Screen } from '../components/Screen'
import { PEOPLE_SEARCH_LIMIT, usernameQuery, type DataBackend, type Profile } from '../lib/data'
import { useData } from '../lib/data-context'
import { PersonRow } from './FollowPages'
import { NoData, Retry } from './ProfilePages'

export const SEARCH_DELAY_MS = 300

type Outcome = { query: string; attempt: number } & ({ people: Profile[] } | { failed: true })

export function PeoplePage() {
  const data = useData()
  return <Screen title="Find people">{data ? <PeopleSearch data={data} /> : <NoData />}</Screen>
}

function PeopleSearch({ data }: { data: DataBackend }) {
  const [params, setParams] = useSearchParams()
  const typed = params.get('q') ?? ''
  const query = usernameQuery(typed)
  const [text, setText] = useState(typed)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const [attempt, setAttempt] = useState(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [lastShown, setLastShown] = useState<Profile[]>([])

  useEffect(() => () => clearTimeout(timer.current), [])

  useEffect(() => {
    if (!query) return
    let active = true
    data.searchProfiles(query).then(
      (people) => {
        if (!active) return
        setOutcome({ query, attempt, people })
        setLastShown(people)
      },
      (error: unknown) => {
        console.error(error)
        if (active) setOutcome({ query, attempt, failed: true })
      },
    )
    return () => {
      active = false
    }
  }, [data, query, attempt])

  function showResultsFor(value: string) {
    clearTimeout(timer.current)
    if (!usernameQuery(value)) setLastShown([])
    // Each keystroke isn't a page to go back through.
    setParams(value.trim() ? { q: value } : {}, { replace: true })
  }

  function change(value: string) {
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => showResultsFor(value), SEARCH_DELAY_MS)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    showResultsFor(text)
  }

  const current = query && outcome?.query === query && outcome.attempt === attempt ? outcome : null
  const error = !!current && 'failed' in current
  const found = current && 'people' in current ? current.people : null
  const searching = !!query && !current
  const people = (found ?? (searching ? lastShown : [])).slice(0, PEOPLE_SEARCH_LIMIT)

  let status = ''
  if (searching) status = 'Searching…'
  else if (found?.length === 0) status = 'No one goes by that yet.'
  else if (found && found.length > PEOPLE_SEARCH_LIMIT) {
    status = `Showing the first ${PEOPLE_SEARCH_LIMIT}. Type more to narrow it down.`
  } else if (found)
    status = found.length === 1 ? '1 person found.' : `${found.length} people found.`

  return (
    <>
      <search className="people-search">
        <form onSubmit={submit}>
          <Field
            label="Username"
            type="search"
            name="q"
            value={text}
            onChange={(event) => change(event.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            status={status}
          />
        </form>
      </search>
      {!query && (
        <EmptyState doodle="sparkles">
          <p className="muted people-search-prompt">
            Search for friends by their username, then follow them from their profile.
          </p>
        </EmptyState>
      )}
      {error && (
        <Retry message="Couldn’t search right now." retry={() => setAttempt((n) => n + 1)} />
      )}
      {people.length > 0 && (
        <ul className="people-list" aria-label="People" aria-busy={searching || undefined}>
          {people.map((person) => (
            <PersonRow key={person.id} person={person} data={data} />
          ))}
        </ul>
      )}
    </>
  )
}
