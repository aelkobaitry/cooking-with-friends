import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeDish, fakeHistory, fakeProfile, fakeVersion, MY_ID } from '../test/fake-data'

afterEach(() => {
  vi.restoreAllMocks()
})

const OTHER_ID = '00000000-0000-0000-0000-000000000002'
const theo = fakeProfile({ id: OTHER_ID, username: 'theo', displayName: 'Theo Park' })

const chili = fakeHistory({
  dish: { id: 'chili', name: 'Chili', category: 'mains', categoryName: 'Mains' },
  owner: theo,
  versions: [
    fakeVersion({
      version: 1,
      cookedAt: '2026-10-30T19:00:00Z',
      score: 6.8,
      ingredients: ['1 lb ground beef', 'Kidney beans', 'Onion'],
    }),
    fakeVersion({
      version: 2,
      label: 'Dark beer, no beans',
      cookedAt: '2026-11-22T19:00:00Z',
      score: 7.9,
      ingredients: ['1 lb ground beef', 'Onion', 'Dark beer'],
    }),
    fakeVersion({
      version: 3,
      label: 'Extra chipotle and short rib',
      cookedAt: '2026-12-13T19:00:00Z',
      score: 8.9,
      ingredients: ['Onion', 'Dark beer', '2 lb short rib', 'Extra chipotle'],
    }),
  ],
})

function setup(
  path: string,
  { signedIn = true, ...options }: Parameters<typeof fakeData>[0] & { signedIn?: boolean } = {},
) {
  const { data, state } = fakeData({ profiles: [fakeProfile(), theo], ...options })
  const auth = fakeAuth(signedIn ? fakeSession() : null)
  const result = renderApp(path, auth.backend, data)
  return { ...result, data, state }
}

function items(name: string | RegExp = /^Versions, /) {
  return within(screen.getByRole('list', { name })).getAllByRole('article')
}

describe('a dish’s versions', () => {
  it('shows every version to anyone, ranked, with its date, score and changes', async () => {
    setup('/d/chili', { signedIn: false, histories: [chili] })
    expect(await screen.findByRole('heading', { name: 'Chili versions', level: 1 })).toBeVisible()
    await waitFor(() => expect(document.title).toBe('Chili versions · Cooking with Friends'))
    expect(screen.getByText('Mains · 3 versions, ranked against each other')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Theo Park' })).toHaveAttribute('href', '/u/theo')

    const [newest, middle, oldest] = items('Versions, best first')
    expect(newest).toHaveAccessibleName('Version 3')
    expect(within(newest).getByRole('link', { name: 'Version 3' })).toHaveAttribute(
      'href',
      '/p/post-3',
    )
    expect(newest).toHaveTextContent('Dec 13 · Latest · Best so far')
    expect(within(newest).getByText('8.9')).toHaveTextContent('Score 8.9')
    expect(newest).toHaveTextContent('What changed: Extra chipotle and short rib')
    const changes = within(newest).getByRole('list', { name: 'Changes since version 2' })
    expect(
      within(changes)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['+ Added: 2 lb short rib', '+ Added: Extra chipotle', '− Removed: 1 lb ground beef'])
    // Decorative, beside the version's name.
    expect(newest.querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/photos/u/post-3/a-thumb.webp',
    )

    expect(middle).toHaveTextContent('Nov 22')
    expect(middle).not.toHaveTextContent('Best so far')
    expect(within(middle).getByRole('list', { name: 'Changes since version 1' })).toHaveTextContent(
      '+ Added: Dark beer− Removed: Kidney beans',
    )

    expect(oldest).toHaveTextContent('Oct 30 · The original')
    expect(within(oldest).queryByRole('list')).not.toBeInTheDocument()
    // Each version's place among them, beside it.
    expect(newest.parentElement).toHaveTextContent(/^#1/)
    // The place is read out with the version, as the marker beside it is hidden.
    expect(newest).toHaveTextContent(/^Number 1\. /)
    expect(middle.parentElement).toHaveTextContent(/^#2/)
    expect(oldest.parentElement).toHaveTextContent(/^#3/)

    // The best version and how far it came.
    const best = screen.getByText('Best version').closest('div')!
    expect(best).toHaveTextContent('Version 3')
    expect(screen.getByText('Since version 1').closest('div')).toHaveTextContent('+2.1 points')

    // Only the cook adds and compares versions.
    expect(screen.queryByRole('link', { name: 'Cook a new version' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Compare two versions' })).not.toBeInTheDocument()
    // Opened directly: back goes to the newest version's post.
    expect(screen.getByRole('link', { name: 'Back to the dish' })).toHaveAttribute(
      'href',
      '/p/post-3',
    )
  })

  it('ranks scored versions best first, then the unranked ones newest first', async () => {
    const mixed = fakeHistory({
      owner: theo,
      versions: [
        fakeVersion({ version: 1, score: 8 }),
        fakeVersion({ version: 2, score: 9 }),
        fakeVersion({ version: 3 }),
        fakeVersion({ version: 4, score: 7 }),
        fakeVersion({ version: 5 }),
      ],
    })
    setup('/d/dish-1', { histories: [mixed] })
    const shown = await waitFor(() => items('Versions, best first'))
    expect(shown.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Version 2',
      'Version 1',
      'Version 4',
      'Version 5',
      'Version 3',
    ])
    expect(
      shown.map((item) => item.parentElement!.querySelector('.versions-marker')!.textContent),
    ).toEqual(['#1', '#2', '#3', '', ''])
    expect(shown[0]).toHaveTextContent('Best so far')
    expect(shown[3]).toHaveTextContent('Latest')
    expect(screen.getByText('Mains · 5 versions, ranked against each other')).toBeInTheDocument()
  })

  it('lets the cook compare two versions', async () => {
    const user = userEvent.setup()
    const { router } = setup('/d/chili', { histories: [{ ...chili, owner: fakeProfile() }] })
    await user.click(await screen.findByRole('link', { name: 'Compare two versions' }))
    expect(router.state.location.pathname).toBe('/d/chili/compare')
  })

  it('says which versions aren’t ranked yet, and keeps long change lists short', async () => {
    const many = fakeHistory({
      owner: theo,
      versions: [
        fakeVersion({ version: 1, ingredients: ['a'] }),
        fakeVersion({ version: 2, ingredients: ['b', 'c', 'd', 'e', 'f'], label: null }),
      ],
    })
    setup('/d/dish-1', { histories: [many] })
    const [newest] = await waitFor(() => items('Versions, newest first'))
    expect(newest).toHaveTextContent('Not ranked yet')
    expect(screen.queryByRole('link', { name: /Rank it/ })).not.toBeInTheDocument()
    const chips = within(newest).getAllByRole('listitem')
    expect(chips.map((li) => li.textContent)).toEqual([
      '+ Added: b',
      '+ Added: c',
      '+ Added: d',
      '+ Added: e',
      '2 more',
    ])
    expect(newest).not.toHaveTextContent('What changed')
    // Nothing scored yet: no best version to show.
    expect(screen.queryByText('Best version')).not.toBeInTheDocument()
  })

  it('lets the cook add a version and rank an unranked one', async () => {
    const user = userEvent.setup()
    const mine = fakeHistory({
      versions: [fakeVersion({ version: 1, score: 7 }), fakeVersion({ version: 2 })],
    })
    const { router, data } = setup('/d/dish-1', {
      histories: [mine],
      dishes: { [MY_ID]: [fakeDish({ id: 'dish-1' }), fakeDish({ id: 'ragu' })] },
    })
    expect(await screen.findByRole('link', { name: 'Rank it: Chili, version 2' })).toHaveAttribute(
      'href',
      '/p/post-2/rank',
    )
    // Another version to rank it against: no need to count dishes.
    expect(data.dishCount).not.toHaveBeenCalled()
    // Only one version is scored: no best version or change to show yet, and
    // no order but newest first.
    expect(screen.getByText('Mains · 2 versions, newest first')).toBeInTheDocument()
    expect(screen.queryByText('Best version')).not.toBeInTheDocument()
    expect(screen.queryByText('Since version 1')).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Cook a new version' }))
    expect(router.state.location.pathname).toBe('/d/dish-1/new')
  })

  it('offers to rank a new version of your only dish here against the other versions', async () => {
    const mine = fakeHistory({
      versions: [fakeVersion({ version: 1, score: 5 }), fakeVersion({ version: 2 })],
    })
    const { data } = setup('/d/dish-1', {
      histories: [mine],
      dishes: {
        [MY_ID]: [fakeDish({ id: 'dish-1' }), fakeDish({ id: 'pie', category: 'desserts' })],
      },
    })
    expect(await screen.findByRole('link', { name: 'Rank it: Chili, version 2' })).toHaveAttribute(
      'href',
      '/p/post-2/rank',
    )
    expect(data.dishCount).not.toHaveBeenCalled()
  })

  it('doesn’t offer to rank the one version of your only dish here', async () => {
    const mine = fakeHistory({ versions: [fakeVersion({ version: 1 })] })
    const { data } = setup('/d/dish-1', {
      histories: [mine],
      dishes: {
        [MY_ID]: [fakeDish({ id: 'dish-1' }), fakeDish({ id: 'pie', category: 'desserts' })],
      },
    })
    let count: (value: number) => void = () => {}
    data.dishCount.mockImplementation(() => new Promise((resolve) => (count = resolve)))
    const [only] = await waitFor(items)
    // Nothing shows in its place while the count loads, so it doesn't flicker.
    await waitFor(() => expect(data.dishCount).toHaveBeenCalledWith(MY_ID, 'mains'))
    expect(only).not.toHaveTextContent('Not ranked yet')
    expect(screen.queryByRole('link', { name: /Rank it/ })).not.toBeInTheDocument()
    await act(async () => count(1))
    expect(only).toHaveTextContent('Not ranked yet')
    expect(screen.queryByRole('link', { name: /Rank it/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Cook a new version' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Compare two versions' })).not.toBeInTheDocument()
  })

  it('offers to rank the one version of a dish once there’s another dish here', async () => {
    const mine = fakeHistory({ versions: [fakeVersion({ version: 1 })] })
    setup('/d/dish-1', {
      histories: [mine],
      dishes: { [MY_ID]: [fakeDish({ id: 'dish-1' }), fakeDish({ id: 'ragu' })] },
    })
    expect(await screen.findByRole('link', { name: 'Rank it: Chili, version 1' })).toBeVisible()
  })

  it('still offers to rank when your dishes can’t be counted', async () => {
    const mine = fakeHistory({ versions: [fakeVersion({ version: 1 })] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = fakeData({ profiles: [fakeProfile()], histories: [mine] })
    data.dishCount.mockRejectedValue(new Error('offline'))
    renderApp('/d/dish-1', fakeAuth(fakeSession()).backend, data)
    expect(await screen.findByRole('link', { name: 'Rank it: Chili, version 1' })).toBeVisible()
  })

  it('doesn’t count dishes for someone else’s dish', async () => {
    const { data } = setup('/d/chili', { histories: [chili] })
    await waitFor(items)
    expect(data.dishCount).not.toHaveBeenCalled()
  })

  it('shows a dish with one version without comparing anything', async () => {
    setup('/d/dish-1', { histories: [fakeHistory({ owner: theo })] })
    const [only] = await waitFor(items)
    expect(screen.getByText('Mains · 1 version')).toBeInTheDocument()
    expect(only).toHaveTextContent('Dec 13')
    expect(only).not.toHaveTextContent('The original')
    expect(only).not.toHaveTextContent('Latest')
  })

  it('shows a version without a post as plain text', async () => {
    const bare = fakeHistory({
      owner: theo,
      versions: [fakeVersion({ version: 1, postId: null, thumbPath: null })],
    })
    setup('/d/dish-1', { histories: [bare] })
    const [only] = await waitFor(items)
    expect(within(only).queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Theo Park’s profile' })).toHaveAttribute(
      'href',
      '/u/theo',
    )
  })

  it('goes back within the app when you came from another page', async () => {
    const user = userEvent.setup()
    const { router } = setup('/u/theo', { histories: [chili] })
    await screen.findByRole('heading', { name: 'Theo Park', level: 1 })
    await router.navigate('/d/chili')
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    expect(router.state.location.pathname).toBe('/u/theo')
  })

  it('says when there is no such dish', async () => {
    setup('/d/missing')
    expect(await screen.findByRole('heading', { name: 'Dish not found', level: 1 })).toBeVisible()
  })

  it('offers to try again when the versions can’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const { data } = fakeData({ profiles: [theo], histories: [chili] })
    data.dishVersions.mockRejectedValueOnce(new Error('offline'))
    renderApp('/d/chili', fakeAuth(fakeSession()).backend, data)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t load this dish’s versions.',
    )
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Chili versions', level: 1 })).toBeVisible()
  })
})
