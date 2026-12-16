import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DishHistory } from '../lib/data'
import type { RankedDish } from '../lib/rankings'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeDish, fakeHistory, fakeProfile, fakeVersion } from '../test/fake-data'

afterEach(() => {
  vi.restoreAllMocks()
})

const OTHER_ID = '00000000-0000-0000-0000-000000000002'
const theo = fakeProfile({ id: OTHER_ID, username: 'theo', displayName: 'Theo Park' })

/** Ada's chili: version 1 at 6.8, version 2 at 7.9 (the best), version 3 not ranked yet. */
const chili = fakeHistory({
  dish: { id: 'chili', name: 'Chili', category: 'mains', categoryName: 'Mains' },
  versions: [
    fakeVersion({ version: 1, score: 6.8 }),
    fakeVersion({ version: 2, score: 7.9 }),
    fakeVersion({ version: 3, score: null }),
  ],
})

function setup(
  path = '/d/chili/compare',
  histories: DishHistory[] = [chili],
  { strict = false, dishes = {} as Record<string, RankedDish[]> } = {},
) {
  const { data, state } = fakeData({ profiles: [fakeProfile(), theo], histories, dishes })
  const result = renderApp(path, fakeAuth(fakeSession()).backend, data, { strict })
  return { ...result, data, state, user: userEvent.setup() }
}

/** What the ranking does after the answer: new scores, version 1 first. */
function ranks(state: ReturnType<typeof setup>['state'], scores: (number | null)[]) {
  state.histories = state.histories.map((h) => ({
    ...h,
    versions: h.versions.map((v, i) => ({ ...v, score: scores[i] })),
  }))
}

/** Browser Back, waiting until the page on screen has changed too. */
async function leftTo(router: ReturnType<typeof setup>['router'], path: string) {
  await router.navigate(-1)
  await waitFor(() => expect(router.state.location.pathname).toBe(path))
  await waitFor(() =>
    expect(screen.queryByRole('heading', { name: 'Chili versions' })).not.toBeInTheDocument(),
  )
}

function pick(name: string) {
  return screen.getByRole('button', { name: new RegExp(`^${name}`) })
}

describe('comparing two versions of a dish', () => {
  it('starts from the versions page with the latest against the best', async () => {
    const { data, state, user, router } = setup('/d/chili')
    data.rerank.mockImplementation(async (category) => {
      state.reranked.push(category)
      ranks(state, [3.3, 5, 6.7])
      return { error: null }
    })
    await user.click(await screen.findByRole('link', { name: 'Compare two versions' }))
    expect(router.state.location.pathname).toBe('/d/chili/compare')

    expect(
      await screen.findByRole('heading', { name: 'Compare two versions', level: 1 }),
    ).toBeVisible()
    await waitFor(() =>
      expect(document.title).toBe('Compare Chili versions · Cooking with Friends'),
    )
    expect(screen.getByRole('link', { name: 'Back to the versions' })).toHaveAttribute(
      'href',
      '/d/chili',
    )
    const first = screen.getByRole('combobox', { name: 'First version' })
    const second = screen.getByRole('combobox', { name: 'Second version' })
    expect(first).toHaveDisplayValue('Version 3 · no score yet')
    expect(second).toHaveDisplayValue('Version 2 · 7.9')
    // Newest first.
    expect(
      within(first)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Version 3 · no score yet', 'Version 2 · 7.9', 'Version 1 · 6.8'])

    await user.click(screen.getByRole('button', { name: 'Compare' }))
    const question = screen.getByRole('heading', { name: 'Which was better?', level: 1 })
    expect(question).toHaveFocus()
    expect(pick('Version 3')).toHaveTextContent('Latest · No place yet')
    expect(pick('Version 2')).toHaveTextContent('Scored 7.9')
    expect(within(pick('Version 2')).getByRole('presentation')).toHaveAttribute(
      'src',
      'https://cdn.test/photos/u/post-2/a-thumb.webp',
    )
    await user.click(pick('Version 3'))

    // Back on the history, re-ranked, saying what happened.
    const note = await screen.findByText('Version 3 beat version 2. Your scores are updated.')
    expect(note.tagName).toBe('OUTPUT')
    // The router can run ahead of the screen (it updates in a transition).
    await waitFor(() => expect(note).toHaveFocus())
    await waitFor(() => expect(router.state.location.pathname).toBe('/d/chili'))
    expect(data.saveComparisons).toHaveBeenCalledWith('variation-3', [
      { otherVariationId: 'variation-2', newWasBetter: true },
    ])
    expect(state.reranked).toEqual(['mains'])
    const list = await screen.findByRole('list', { name: 'Versions, best first' })
    expect(within(list).getAllByRole('article')[0]).toHaveAccessibleName('Version 3')
  })

  it('goes back to the same versions page, so Back then leaves it', async () => {
    const { user, router } = setup('/u/ada')
    await router.navigate('/d/chili')
    await user.click(await screen.findByRole('link', { name: 'Compare two versions' }))
    await user.click(await screen.findByRole('button', { name: 'Compare' }))
    await user.click(pick('Version 3'))
    expect(
      await screen.findByText('Version 3 beat version 2. Your scores are updated.'),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/d/chili')
    await leftTo(router, '/u/ada')
    // Coming forward again doesn't show the note a second time.
    await router.navigate(1)
    await waitFor(() => expect(router.state.location.pathname).toBe('/d/chili'))
    expect(await screen.findByRole('heading', { name: 'Chili versions' })).toBeVisible()
    expect(screen.queryByText(/beat version/)).not.toBeInTheDocument()
  })

  it('goes back to the versions page from the header too', async () => {
    const { user, router } = setup('/u/ada')
    await router.navigate('/d/chili')
    await user.click(await screen.findByRole('link', { name: 'Compare two versions' }))
    await user.click(await screen.findByRole('link', { name: 'Back to the versions' }))
    expect(await screen.findByRole('heading', { name: 'Chili versions' })).toBeVisible()
    await leftTo(router, '/u/ada')
  })

  it('stays where you went if you go back while the answer saves', async () => {
    const { data, state, user, router } = setup('/u/ada')
    let finish = () => {}
    data.rerank.mockImplementation(
      (category) =>
        new Promise((resolve) => {
          finish = () => {
            state.reranked.push(category)
            resolve({ error: null })
          }
        }),
    )
    await router.navigate('/d/chili')
    await user.click(await screen.findByRole('link', { name: 'Compare two versions' }))
    await user.click(await screen.findByRole('button', { name: 'Compare' }))
    await user.click(pick('Version 3'))
    expect(await screen.findByText('Updating your rankings…')).toBeInTheDocument()
    // The header link waits for the answer.
    const header = screen.getByRole('link', { name: 'Back to the versions' })
    expect(header).toHaveAttribute('aria-disabled', 'true')
    await user.click(header)
    expect(router.state.location.pathname).toBe('/d/chili/compare')
    // Browser Back instead: the answer still saves, and nothing moves you on.
    await router.navigate(-1)
    expect(await screen.findByRole('heading', { name: 'Chili versions' })).toBeVisible()
    finish()
    await waitFor(() => expect(state.reranked).toEqual(['mains']))
    expect(router.state.location.pathname).toBe('/d/chili')
    expect(screen.queryByText(/beat version/)).not.toBeInTheDocument()
  })

  it('steps back from a pair it can’t compare', async () => {
    const two = fakeHistory({
      ...chili,
      versions: [fakeVersion({ version: 1, score: 6.8 }), fakeVersion({ version: 2 })],
    })
    const { user, router } = setup('/u/ada', [two], {
      dishes: { [fakeProfile().id]: [fakeDish({ category: 'mains', score: 7.5 })] },
    })
    await router.navigate('/d/chili')
    await user.click(await screen.findByRole('link', { name: 'Compare two versions' }))
    await user.click(await screen.findByRole('link', { name: 'See the versions' }))
    expect(await screen.findByRole('heading', { name: 'Chili versions' })).toBeVisible()
    await leftTo(router, '/u/ada')
  })

  it('records the second version winning', async () => {
    const { data, user } = setup()
    await user.click(await screen.findByRole('button', { name: 'Compare' }))
    await user.click(pick('Version 2'))
    expect(
      await screen.findByText('Version 2 beat version 3. Your scores are updated.'),
    ).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith('variation-3', [
      { otherVariationId: 'variation-2', newWasBetter: false },
    ])
  })

  it('lets you pick other versions', async () => {
    const { data, user } = setup()
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'First version' }),
      'variation-1',
    )
    await user.click(screen.getByRole('button', { name: 'Compare' }))
    expect(pick('Version 1')).toHaveTextContent('Scored 6.8')
    // Back to the picker, which keeps the choice.
    await user.click(screen.getByRole('button', { name: 'Pick other versions' }))
    expect(screen.getByRole('heading', { name: 'Compare two versions' })).toHaveFocus()
    expect(screen.getByRole('combobox', { name: 'First version' })).toHaveDisplayValue(
      'Version 1 · 6.8',
    )
    await user.click(screen.getByRole('button', { name: 'Compare' }))
    await user.click(pick('Version 1'))
    await screen.findByText('Version 1 beat version 2. Your scores are updated.')
    expect(data.saveComparisons).toHaveBeenCalledWith('variation-1', [
      { otherVariationId: 'variation-2', newWasBetter: true },
    ])
  })

  it('needs two different versions, one of them with a score', async () => {
    const twoUnranked = fakeHistory({
      ...chili,
      versions: [...chili.versions, fakeVersion({ version: 4, score: null })],
    })
    const { data, user } = setup('/d/chili/compare', [twoUnranked])
    const first = await screen.findByRole('combobox', { name: 'First version' })
    const second = screen.getByRole('combobox', { name: 'Second version' })
    const compare = screen.getByRole('button', { name: 'Compare' })
    expect(compare).not.toHaveAttribute('aria-disabled')

    await user.selectOptions(second, 'variation-4')
    expect(compare).toHaveAttribute('aria-disabled', 'true')
    expect(compare).toHaveAccessibleDescription('Pick two different versions.')
    await user.click(compare)
    expect(screen.queryByText('Which was better?')).not.toBeInTheDocument()

    await user.selectOptions(first, 'variation-3')
    expect(compare).toHaveAccessibleDescription(
      'Pick at least one version that has a score, so these stay in order with the rest of your list.',
    )
    expect(screen.getByText(/^Pick at least one version/)).toHaveAttribute('aria-live', 'polite')
    await user.click(compare)
    expect(screen.queryByText('Which was better?')).not.toBeInTheDocument()

    await user.selectOptions(second, 'variation-1')
    expect(compare).not.toHaveAttribute('aria-disabled')
    expect(data.saveComparisons).not.toHaveBeenCalled()
  })

  it('asks to rank an unranked dish first when the list already has scores', async () => {
    const fresh = fakeHistory({
      versions: [fakeVersion({ version: 1 }), fakeVersion({ version: 2 })],
    })
    const ragu = fakeDish({ category: 'mains', score: 7.5 })
    const { data } = setup('/d/dish-1/compare', [fresh], {
      dishes: { [fakeProfile().id]: [ragu] },
    })
    expect(await screen.findByText(/^Rank this dish against your other mains first/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Rank version 2' })).toHaveAttribute(
      'href',
      '/p/post-2/rank',
    )
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(data.saveComparisons).not.toHaveBeenCalled()
  })

  it('counts a version with no post when deciding a pair needs a score', async () => {
    // Version 1 holds the dish's score but has no post, so it can't be picked.
    const history = fakeHistory({
      versions: [
        fakeVersion({ version: 1, score: 5, postId: null, thumbPath: null }),
        fakeVersion({ version: 2 }),
        fakeVersion({ version: 3 }),
      ],
    })
    setup('/d/dish-1/compare', [history])
    expect(
      await screen.findByText(/^Rank version 3 first so it has a score, then you can compare it/),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Rank version 3' })).toHaveAttribute(
      'href',
      '/p/post-3/rank',
    )
  })

  it('compares only scored versions once another dish here has a score', async () => {
    const ragu = fakeDish({ category: 'mains', score: 7.5 })
    const { user } = setup('/d/chili/compare', [chili], {
      dishes: { [fakeProfile().id]: [ragu] },
    })
    const first = await screen.findByRole('combobox', { name: 'First version' })
    // Version 3 has no score, so one answer would place it among your other mains.
    expect(first).toHaveDisplayValue('Version 2 · 7.9')
    expect(screen.getByRole('combobox', { name: 'Second version' })).toHaveDisplayValue(
      'Version 1 · 6.8',
    )
    expect(
      within(first)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Version 2 · 7.9', 'Version 1 · 6.8'])
    await user.click(screen.getByRole('button', { name: 'Compare' }))
    expect(pick('Version 2')).toBeInTheDocument()
  })

  it('asks to rank a version first when another dish here has a score', async () => {
    const two = fakeHistory({
      ...chili,
      versions: [fakeVersion({ version: 1, score: 6.8 }), fakeVersion({ version: 2 })],
    })
    setup('/d/chili/compare', [two], {
      dishes: { [fakeProfile().id]: [fakeDish({ category: 'mains', score: 7.5 })] },
    })
    expect(await screen.findByText(/^Rank version 2 first so it has a score/)).toBeVisible()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('compares two unranked versions while none has a score', async () => {
    const fresh = fakeHistory({
      versions: [fakeVersion({ version: 1 }), fakeVersion({ version: 2 })],
    })
    const { user } = setup('/d/dish-1/compare', [fresh])
    expect(await screen.findByRole('combobox', { name: 'Second version' })).toHaveDisplayValue(
      'Version 1 · no score yet',
    )
    await user.click(screen.getByRole('button', { name: 'Compare' }))
    expect(pick('Version 2')).toBeInTheDocument()
  })

  it('changes nothing when it’s too close to call', async () => {
    const { data, user, router } = setup()
    await user.click(await screen.findByRole('button', { name: 'Compare' }))
    await user.click(screen.getByRole('button', { name: 'Too close to call' }))
    expect(await screen.findByText('Too close to call, so nothing changed.')).toHaveFocus()
    expect(router.state.location.pathname).toBe('/d/chili')
    expect(data.saveComparisons).not.toHaveBeenCalled()
    expect(data.rerank).not.toHaveBeenCalled()
  })

  it('offers to try again when the answer can’t be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data, user } = setup()
    data.rerank.mockResolvedValueOnce({ error: 'Couldn’t update your rankings. Try again.' })
    await user.click(await screen.findByRole('button', { name: 'Compare' }))
    await user.click(pick('Version 3'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your answer.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByText('Version 3 beat version 2. Your scores are updated.'),
    ).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledTimes(2)
    expect(data.rerank).toHaveBeenCalledTimes(2)
  })

  it('saves once, even on a double tap', async () => {
    const { data, user } = setup('/d/chili/compare', [chili], { strict: true })
    await user.click(await screen.findByRole('button', { name: 'Compare' }))
    await user.dblClick(pick('Version 3'))
    await screen.findByText('Version 3 beat version 2. Your scores are updated.')
    expect(data.saveComparisons).toHaveBeenCalledTimes(1)
  })

  it('is only for the cook', async () => {
    setup('/d/chili/compare', [{ ...chili, owner: theo }])
    expect(
      await screen.findByText('Only the cook can compare these versions.', { exact: false }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See the versions' })).toHaveAttribute(
      'href',
      '/d/chili',
    )
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('needs two versions with a post', async () => {
    const one = fakeHistory({
      versions: [fakeVersion({ version: 1, score: 5 }), fakeVersion({ version: 2, postId: null })],
    })
    setup('/d/dish-1/compare', [one])
    expect(
      await screen.findByText('You need two versions with a post to compare them.', {
        exact: false,
      }),
    ).toBeInTheDocument()
  })

  it('says when there is no such dish', async () => {
    setup('/d/missing/compare', [])
    expect(await screen.findByRole('heading', { name: 'Dish not found', level: 1 })).toBeVisible()
  })
})
