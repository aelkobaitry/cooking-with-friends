import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Field } from '../components/Field'
import { Screen } from '../components/Screen'
import { PEOPLE_SEARCH_LIMIT, usernameQuery, type DataBackend, type Profile } from '../lib/data'
import { useData } from '../lib/data-context'
import { PersonRow } from './FollowPages'
import { NoData, Retry } from './ProfilePages'

export const SEARCH_DELAY_MS = 300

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

  const [found, setFound] = useState<{ query: string; people: Profile[] } | null>(null)
  const [failed, setFailed] = useState<{ query: string; attempt: number } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => () => clearTimeout(timer.current), [])

  useEffect(() => {
    if (!query) return
    let active = true
    data.searchProfiles(query).then(
      (people) => {
        if (active) setFound({ query, people })
      },
      (error: unknown) => {
        console.error(error)
        if (active) setFailed({ query, attempt })
      },
    )
    return () => {
      active = false
    }
  }, [data, query, attempt])

  function showResultsFor(value: string) {
    clearTimeout(timer.current)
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

  const error = !!query && failed?.query === query && failed.attempt === attempt
  const done = !!query && !error && found?.query === query
  const searching = !!query && !error && !done
  // While a new search runs, the last results stay put instead of flashing away.
  const people = query && !error ? (found?.people ?? []) : []

  let status = ''
  if (searching) status = 'Searching…'
  else if (done && people.length === 0) status = 'No one goes by that yet.'
  else if (done && people.length >= PEOPLE_SEARCH_LIMIT) {
    status = `Showing the first ${people.length}. Type more to narrow it down.`
  } else if (done)
    status = people.length === 1 ? '1 person found.' : `${people.length} people found.`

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
        <p className="muted people-search-prompt">
          Search for friends by their username, then follow them from their profile.
        </p>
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
