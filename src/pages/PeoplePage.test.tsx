import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Profile } from '../lib/data'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeProfile } from '../test/fake-data'
import { SEARCH_DELAY_MS } from './PeoplePage'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const person = (n: number, username: string, avatarPath: string | null = null) =>
  fakeProfile({
    id: `00000000-0000-0000-0000-00000000000${n}`,
    username,
    bio: null,
    avatarPath,
  })

const people = [
  fakeProfile(),
  person(2, 'mojess'),
  person(3, 'jessie_k', '00000000-0000-0000-0000-000000000003/j.webp'),
  person(4, 'jess'),
  person(5, 'ben'),
]

function setup(
  path: string,
  {
    signedIn = true,
    before = () => {},
  }: { signedIn?: boolean; before?: (data: ReturnType<typeof fakeData>['data']) => void } = {},
) {
  const { data, state } = fakeData({ profiles: people })
  before(data)
  const app = renderApp(path, fakeAuth(signedIn ? fakeSession() : null).backend, data)
  return { ...app, data, state }
}

const box = () => screen.getByRole('searchbox', { name: 'Username' })
const names = () =>
  within(screen.getByRole('list', { name: 'People' }))
    .getAllByRole('link')
    .map((link) => link.querySelector('.person-name')?.textContent)

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('finding people', () => {
  it('opens from the search button on the feed', async () => {
    const user = userEvent.setup()
    setup('/')
    await user.click(await screen.findByRole('link', { name: 'Find people' }))
    expect(await screen.findByRole('heading', { name: 'Find people', level: 1 })).toBeVisible()
    expect(box()).toHaveAttribute('type', 'search')
    expect(box().closest('search')).not.toBeNull()
    expect(document.title).toBe('Find people · Cooking with Friends')
  })

  it('shows the search button only on the feed', async () => {
    setup('/profile')
    expect(await screen.findByRole('heading', { name: 'ada', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Find people' })).not.toBeInTheDocument()
  })

  it('lists usernames that start with the search first, then those containing it, linking to each profile', async () => {
    const user = userEvent.setup()
    setup('/people', { signedIn: false })
    expect(
      screen.getByText(/Search for friends by their username/, { selector: 'p' }),
    ).toBeInTheDocument()
    await user.type(box(), '  @JESS ')
    await waitFor(() => expect(names()).toEqual(['jess', 'jessie_k', 'mojess']))
    const list = screen.getByRole('list', { name: 'People' })
    const rows = within(list).getAllByRole('link')
    expect(rows[0]).toHaveAttribute('href', '/u/jess')
    expect(rows[0]).toHaveTextContent(/^Jjess$/)
    expect(rows[1]).toHaveAttribute('href', '/u/jessie_k')
    expect(rows[1].querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/avatars/00000000-0000-0000-0000-000000000003/j.webp',
    )
    expect(screen.getByText('3 people found.')).toBeInTheDocument()
    expect(screen.queryByText(/Search for friends/)).not.toBeInTheDocument()
  })

  it('opens a profile from the results, where you can follow them', async () => {
    const user = userEvent.setup()
    const { state } = setup('/people?q=ben')
    await user.click(await screen.findByRole('link', { name: 'ben' }))
    await user.click(await screen.findByRole('button', { name: 'Follow' }))
    await waitFor(() => expect(state.follows).toContainEqual([people[0].id, people[4].id]))
  })

  it('keeps the search in the address, so going back or reloading shows it again', async () => {
    const user = userEvent.setup()
    const { router } = setup('/people')
    await user.type(box(), 'jes')
    await waitFor(() => expect(router.state.location.search).toBe('?q=jes'))
    expect(router.state.historyAction).toBe('REPLACE')

    await act(() => router.navigate('/u/jess'))
    await act(() => router.navigate(-1))
    expect(await screen.findByRole('searchbox', { name: 'Username' })).toHaveValue('jes')
    await waitFor(() => expect(names()).toEqual(['jess', 'jessie_k', 'mojess']))

    await user.clear(box())
    await waitFor(() => expect(router.state.location.search).toBe(''))
    // The router updates before React renders the change.
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'People' })).not.toBeInTheDocument(),
    )
    expect(screen.getByText(/Search for friends by their username/)).toBeInTheDocument()
  })

  it('waits for a pause in typing before searching', async () => {
    // user-event waits on timers of its own, so this types with change events.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { data, router } = setup('/people')
    fireEvent.change(box(), { target: { value: 'je' } })
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1))
    expect(data.searchProfiles).not.toHaveBeenCalled()
    expect(router.state.location.search).toBe('')
    fireEvent.change(box(), { target: { value: 'jes' } })
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1))
    expect(data.searchProfiles).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(router.state.location.search).toBe('?q=jes')
    expect(data.searchProfiles).toHaveBeenCalledTimes(1)
    expect(data.searchProfiles).toHaveBeenCalledWith('jes')
  })

  it('searches straight away on Enter', async () => {
    const user = userEvent.setup()
    const { data } = setup('/people')
    await user.type(box(), 'ben{Enter}')
    expect(data.searchProfiles).toHaveBeenCalledWith('ben')
    expect(await screen.findByRole('link', { name: 'ben' })).toHaveAttribute('href', '/u/ben')
  })

  it('drops the search it was waiting on when you leave the page', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { data, router } = setup('/people')
    fireEvent.change(box(), { target: { value: 'jess' } })
    await act(() => router.navigate('/u/ben'))
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS * 2))
    expect(router.state.location.pathname).toBe('/u/ben')
    expect(router.state.location.search).toBe('')
    expect(data.searchProfiles).not.toHaveBeenCalled()
  })

  it('says it’s searching, and shows only the newest search’s results', async () => {
    const user = userEvent.setup()
    const { data } = setup('/people')
    const slow = deferred<Profile[]>()
    data.searchProfiles.mockImplementationOnce(() => slow.promise)
    await user.type(box(), 'j')
    await waitFor(() => expect(data.searchProfiles).toHaveBeenCalledWith('j'))
    expect(screen.getByText('Searching…')).toBeInTheDocument()

    await user.type(box(), 'essi')
    await waitFor(() => expect(names()).toEqual(['jessie_k']))
    await act(async () => slow.resolve([people[4]]))
    expect(names()).toEqual(['jessie_k'])
    expect(screen.getByText('1 person found.')).toBeInTheDocument()
  })

  it('keeps the last results on screen while the next search runs', async () => {
    const user = userEvent.setup()
    const { data } = setup('/people?q=jess')
    await waitFor(() => expect(names()).toEqual(['jess', 'jessie_k', 'mojess']))
    data.searchProfiles.mockImplementationOnce(() => new Promise(() => {}))
    await user.type(box(), 'i')
    await waitFor(() => expect(screen.getByText('Searching…')).toBeInTheDocument())
    expect(screen.getByRole('list', { name: 'People' })).toHaveAttribute('aria-busy', 'true')
    expect(names()).toEqual(['jess', 'jessie_k', 'mojess'])
  })

  it('says when no one has that username', async () => {
    setup('/people?q=zed')
    expect(await screen.findByText('No one goes by that yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'People' })).not.toBeInTheDocument()
  })

  it('says when there are more people than it shows', async () => {
    const cooks = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        fakeProfile({ id: crypto.randomUUID(), username: `cook_${String(i).padStart(2, '0')}` }),
      )
    const more = renderApp(
      '/people?q=cook',
      fakeAuth(fakeSession()).backend,
      fakeData({ profiles: cooks(21) }).data,
    )
    expect(
      await screen.findByText('Showing the first 20. Type more to narrow it down.'),
    ).toBeInTheDocument()
    expect(names()).toHaveLength(20)
    expect(names()).not.toContain('cook_20')
    more.unmount()

    renderApp(
      '/people?q=cook',
      fakeAuth(fakeSession()).backend,
      fakeData({ profiles: cooks(20) }).data,
    )
    expect(await screen.findByText('20 people found.')).toBeInTheDocument()
    expect(names()).toHaveLength(20)
    expect(screen.queryByText(/Showing the first/)).not.toBeInTheDocument()
  })

  it('searches for nothing when only spaces or an @ are typed', async () => {
    const { data } = setup('/people?q=%40')
    expect(box()).toHaveValue('@')
    expect(screen.getByText(/Search for friends by their username/)).toBeInTheDocument()
    expect(data.searchProfiles).not.toHaveBeenCalled()
  })

  it('offers a retry when the search fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setup('/people?q=ben', {
      before: (data) => data.searchProfiles.mockRejectedValueOnce(new Error('down')),
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t search right now.')
    expect(screen.queryByText('Searching…')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'ben' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clears the failure once the same search works later', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = setup('/people?q=ben', {
      before: (backend) => backend.searchProfiles.mockRejectedValueOnce(new Error('down')),
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t search right now.')
    await user.type(box(), 'x')
    await waitFor(() => expect(data.searchProfiles).toHaveBeenCalledWith('benx'))
    await user.type(box(), '{Backspace}')
    await waitFor(() => expect(data.searchProfiles).toHaveBeenCalledTimes(3))
    expect(await screen.findByRole('link', { name: 'ben' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('1 person found.')).toBeInTheDocument()
  })

  it('keeps the results when Enter is pressed on the same search', async () => {
    const user = userEvent.setup()
    const { data } = setup('/people?q=ben')
    expect(await screen.findByText('1 person found.')).toBeInTheDocument()
    await user.type(box(), '{Enter}')
    expect(screen.queryByText('Searching…')).not.toBeInTheDocument()
    expect(screen.getByText('1 person found.')).toBeInTheDocument()
    expect(names()).toEqual(['ben'])
    expect(data.searchProfiles).toHaveBeenCalledTimes(1)
  })
})
