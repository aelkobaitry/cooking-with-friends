import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeDish, fakePost, fakeProfile, MY_ID } from '../test/fake-data'

afterEach(() => {
  vi.restoreAllMocks()
})

const OTHER_ID = '00000000-0000-0000-0000-000000000002'
const jess = fakeProfile({ id: OTHER_ID, username: 'jess', displayName: 'Jess Rivera' })

const chili = fakePost({
  id: 'p1',
  author: jess,
  createdAt: '2026-12-13T19:00:00Z',
  dish: { id: 'chili', name: 'Chili, take three', category: 'mains', categoryName: 'Mains' },
  notes: 'Extra chipotle this time.\nEven better the next day.',
  photos: [
    { fullPath: 'j/p1/a.webp', thumbPath: 'j/p1/a-t.webp', width: 1600, height: 1200 },
    { fullPath: 'j/p1/b.webp', thumbPath: 'j/p1/b-t.webp', width: 1600, height: 1200 },
  ],
  ingredients: ['2 lb short rib', '4 chipotles in adobo'],
  steps: ['Sear the short rib.', 'Simmer for 3 hours.'],
})

function setup(
  path: string,
  { signedIn = true, ...options }: Parameters<typeof fakeData>[0] & { signedIn?: boolean } = {},
) {
  const { data, state } = fakeData({ profiles: [fakeProfile(), jess], ...options })
  const auth = fakeAuth(signedIn ? fakeSession() : null)
  const result = renderApp(path, auth.backend, data)
  return { ...result, data, state }
}

describe('the post page', () => {
  it('shows the dish, its photos, notes and recipe to anyone', async () => {
    setup('/p/p1', { signedIn: false, postDetails: [chili] })

    expect(
      await screen.findByRole('heading', { name: 'Chili, take three', level: 1 }),
    ).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Chili, take three · Cooking with Friends'))
    expect(screen.getByText('Mains · Cooked Dec 13')).toBeInTheDocument()

    const photos = within(screen.getByRole('list', { name: 'Photos' })).getAllByRole('img')
    expect(photos.map((img) => img.getAttribute('alt'))).toEqual([
      'Chili, take three (1 of 2)',
      'Chili, take three (2 of 2)',
    ])
    expect(photos[0]).toHaveAttribute('src', 'https://cdn.test/photos/j/p1/a.webp')

    expect(screen.getByText(/Extra chipotle this time\./)).toBeInTheDocument()
    const ingredients = screen.getByRole('region', { name: 'Ingredients' })
    expect(
      within(ingredients)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['2 lb short rib', '4 chipotles in adobo'])
    const steps = screen.getByRole('region', { name: 'Steps' })
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['1Sear the short rib.', '2Simmer for 3 hours.'])

    expect(screen.getByRole('link', { name: 'Jess Rivera' })).toHaveAttribute('href', '/u/jess')
    expect(screen.getByRole('link', { name: 'Sign in to follow' })).toBeInTheDocument()
    // Opened directly, so back goes to the cook's profile.
    expect(screen.getByRole('link', { name: 'Back to Jess Rivera’s profile' })).toHaveAttribute(
      'href',
      '/u/jess',
    )
    expect(screen.queryByText(/Version/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Score/)).not.toBeInTheDocument()
  })

  it('lets you follow the cook', async () => {
    const user = userEvent.setup()
    const { state } = setup('/p/p1', { postDetails: [chili] })
    await user.click(await screen.findByRole('button', { name: 'Follow' }))
    expect(state.follows).toEqual([[MY_ID, OTHER_ID]])
    expect(await screen.findByRole('button', { name: 'Unfollow' })).toBeInTheDocument()
  })

  it('shows no follow button on your own post', async () => {
    setup('/p/p1', { postDetails: [{ ...chili, author: fakeProfile() }] })
    await screen.findByRole('heading', { name: 'Chili, take three', level: 1 })
    expect(screen.queryByRole('button', { name: /follow/i })).not.toBeInTheDocument()
  })

  it('shows the score and where the dish ranks in its category', async () => {
    const { data } = setup('/p/p1', {
      postDetails: [{ ...chili, score: 8.9, dishScore: 8.9, bestVariationId: chili.variationId }],
      dishes: {
        [OTHER_ID]: [
          fakeDish({ id: 'ragu', name: 'Ragù', score: 9.2 }),
          fakeDish({ id: 'chili', name: 'Chili, take three', score: 8.9 }),
          fakeDish({ id: 'cake', name: 'Cake', category: 'desserts', score: 9.9 }),
        ],
      },
    })
    expect(await screen.findByText('#2 in mains')).toBeInTheDocument()
    expect(screen.getByText('8.9')).toHaveTextContent('Score 8.9')
    expect(data.dishesOf).toHaveBeenCalledWith(OTHER_ID)
  })

  it('leaves out the rank for a version that isn’t the dish’s best', async () => {
    const { data } = setup('/p/p1', {
      postDetails: [{ ...chili, score: 7.9, dishScore: 8.9, version: 2, versions: 3 }],
    })
    expect(await screen.findByText('Version 2 of 3')).toBeInTheDocument()
    expect(screen.getByText('Mains · Cooked Dec 13')).toBeInTheDocument()
    expect(screen.getByText('7.9')).toBeInTheDocument()
    expect(screen.queryByText(/#\d/)).not.toBeInTheDocument()
    expect(data.dishesOf).not.toHaveBeenCalled()
  })

  it('shows which version this is and how its score moved, linking to all versions', async () => {
    setup('/p/p1', {
      postDetails: [
        {
          ...chili,
          version: 3,
          versions: 3,
          score: 8.9,
          dishScore: 8.9,
          bestVariationId: chili.variationId,
          previous: { version: 2, score: 7.9 },
        },
      ],
    })
    const card = await screen.findByRole('link', { name: /Version 3 of 3 · Best so far/ })
    expect(card).toHaveAttribute('href', '/d/chili')
    expect(card).toHaveTextContent('Up from 7.9 on version 2')
    expect(card).toHaveTextContent('All versions')
    // Someone else's dish: no new version for you to add.
    expect(screen.queryByRole('link', { name: 'Cook a new version' })).not.toBeInTheDocument()
  })

  it('marks only the newer of two versions with the same score as best', async () => {
    const { data } = setup('/p/p1', {
      postDetails: [
        {
          ...chili,
          version: 2,
          versions: 3,
          score: 8.9,
          dishScore: 8.9,
          bestVariationId: 'variation-3',
          previous: { version: 1, score: 7.9 },
        },
      ],
    })
    const card = await screen.findByRole('link', { name: /Version 2 of 3/ })
    expect(card).not.toHaveTextContent('Best so far')
    // Only the best version says where the dish ranks.
    expect(screen.queryByText(/#\d+ in mains/)).not.toBeInTheDocument()
    expect(data.dishesOf).not.toHaveBeenCalled()
  })

  it('says when a later version isn’t ranked yet', async () => {
    setup('/p/p1', {
      postDetails: [
        { ...chili, version: 2, versions: 2, dishScore: 8, previous: { version: 1, score: 8 } },
      ],
    })
    const card = await screen.findByRole('link', { name: /Version 2 of 2/ })
    expect(card).not.toHaveTextContent('Best so far')
    expect(card).toHaveTextContent('Not ranked yet')
  })

  it('lets you cook a new version of your own dish', async () => {
    const user = userEvent.setup()
    const { router } = setup('/p/p2', {
      postDetails: [fakePost({ id: 'p2', dish: { ...chili.dish, id: 'mine' } })],
    })
    const link = await screen.findByRole('link', { name: 'Cook a new version' })
    expect(link).toHaveAttribute('href', '/d/mine/new')
    // One version so far: nothing to see in the history yet.
    expect(screen.queryByRole('link', { name: /All versions/ })).not.toBeInTheDocument()
    await user.click(link)
    expect(router.state.location.pathname).toBe('/d/mine/new')
  })

  it('says when the score was set by hand', async () => {
    setup('/p/p1', { postDetails: [{ ...chili, score: 6, dishScore: 6, manual: true }] })
    expect(await screen.findByText('Set by hand')).toBeInTheDocument()
    expect(screen.getByText('6.0')).toBeInTheDocument()
  })

  it('goes back within the app when you came from another page', async () => {
    const user = userEvent.setup()
    const { router } = setup('/u/jess', { postDetails: [chili] })
    await screen.findByRole('heading', { name: 'Jess Rivera', level: 1 })
    await router.navigate('/p/p1')
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    expect(router.state.location.pathname).toBe('/u/jess')
  })

  it('says when there is no such post', async () => {
    setup('/p/missing')
    expect(await screen.findByRole('heading', { name: 'Dish not found', level: 1 })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Go to your feed' })).toHaveAttribute('href', '/')
  })

  it('offers to try again when the post can’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const { data } = fakeData({ profiles: [fakeProfile(), jess], postDetails: [chili] })
    data.post.mockRejectedValueOnce(new Error('offline'))
    renderApp('/p/p1', fakeAuth(fakeSession()).backend, data)
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this dish.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('heading', { name: 'Chili, take three', level: 1 }),
    ).toBeInTheDocument()
  })
  it('offers to rank your own dish until it has a score', async () => {
    const mine = fakePost({ id: 'p2', dish: { ...chili.dish, id: 'mine' } })
    setup('/p/p2', { postDetails: [mine] })
    expect(await screen.findByRole('link', { name: 'Rank it' })).toHaveAttribute(
      'href',
      '/p/p2/rank',
    )
  })

  it('doesn’t offer to rank someone else’s dish', async () => {
    setup('/p/p1', { postDetails: [chili] })
    await screen.findByRole('heading', { name: 'Chili, take three', level: 1 })
    expect(screen.queryByRole('link', { name: 'Rank it' })).not.toBeInTheDocument()
  })

  it('doesn’t offer to rank your dish once it has a score', async () => {
    setup('/p/p3', { postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })] })
    await screen.findByText('7.2')
    expect(screen.queryByRole('link', { name: 'Rank it' })).not.toBeInTheDocument()
  })

  describe('setting your own score', () => {
    it('changes the score on your own dish', async () => {
      const user = userEvent.setup()
      const mine = fakePost({
        id: 'p3',
        score: 7.2,
        dishScore: 7.2,
        bestVariationId: 'variation-1',
      })
      const { data, state } = setup('/p/p3', { postDetails: [mine] })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true')
      const card = screen.getByRole('group', { name: 'Score' })
      expect(within(card).getByText('From your rankings')).toBeInTheDocument()

      await user.click(within(card).getByRole('button', { name: 'Lower score' }))
      await user.click(within(card).getByRole('button', { name: 'Lower score' }))
      expect(within(card).getByText('7.0')).toBeInTheDocument()
      expect(within(card).getByText('Score 7.0')).toHaveAttribute('aria-live', 'polite')
      await user.click(within(card).getByRole('button', { name: 'Save score' }))

      // Focus moves in an effect that can run a moment after the button appears.
      const toggle = await screen.findByRole('button', { name: 'Change score' })
      await waitFor(() => expect(toggle).toHaveFocus())
      expect(screen.queryByRole('group', { name: 'Score' })).not.toBeInTheDocument()
      expect(screen.getByText('7.0')).toBeInTheDocument()
      expect(data.setManualScore).toHaveBeenCalledWith('variation-1', 7)
      expect(state.reranked).toEqual(['mains'])
      expect(screen.getByText('Score saved: 7.0.')).toHaveAttribute('aria-live', 'polite')
    })

    it('takes a typed score', async () => {
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const card = screen.getByRole('group', { name: 'Score' })
      const box = within(card).getByRole('textbox', { name: 'Type a score' })
      expect(box).toHaveValue('7.2')

      await user.clear(box)
      await user.type(box, '8.4')
      expect(within(card).getByText('8.4')).toBeInTheDocument()
      expect(within(card).getByRole('slider', { name: 'Set score' })).toHaveValue('8.4')
      await user.click(within(card).getByRole('button', { name: 'Save score' }))
      await screen.findByRole('button', { name: 'Change score' })
      expect(data.setManualScore).toHaveBeenCalledWith(expect.any(String), 8.4)
    })

    it('won’t save a typed score outside 0 to 10', async () => {
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const box = screen.getByRole('textbox', { name: 'Type a score' })
      await user.clear(box)
      await user.type(box, '8')
      await user.type(box, '5')
      expect(box).toHaveAttribute('aria-invalid', 'true')
      expect(box).toHaveAccessibleDescription(
        'Type a number from 0 to 10, with at most one decimal.',
      )
      const save = screen.getByRole('button', { name: 'Save score' })
      expect(save).toHaveAttribute('aria-disabled', 'true')
      await user.click(save)
      expect(data.setManualScore).not.toHaveBeenCalled()

      expect(box).toHaveValue('85')

      await user.clear(box)
      await user.type(box, '6')
      await user.tab()
      expect(box).toHaveValue('6.0')
      expect(box).not.toHaveAttribute('aria-invalid')
    })

    it('takes a decimal comma and saves on Enter', async () => {
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const box = screen.getByRole('textbox', { name: 'Type a score' })
      await user.clear(box)
      await user.type(box, '7,5{Enter}')
      await screen.findByRole('button', { name: 'Change score' })
      expect(data.setManualScore).toHaveBeenCalledWith(expect.any(String), 7.5)
    })

    it('saves nothing on Enter with a mistake or an unchanged score', async () => {
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const box = screen.getByRole('textbox', { name: 'Type a score' })
      await user.type(box, '{Enter}')
      await user.clear(box)
      expect(box).not.toHaveAttribute('aria-invalid')
      expect(screen.queryByText(/Type a number from 0 to 10/)).not.toBeInTheDocument()
      await user.tab()
      expect(box).toHaveValue('7.2')
      await user.clear(box)
      await user.type(box, '85{Enter}')
      expect(box).toHaveAttribute('aria-invalid', 'true')
      expect(data.setManualScore).not.toHaveBeenCalled()
    })

    it('clears a typed mistake when the slider moves', async () => {
      const user = userEvent.setup()
      setup('/p/p3', { postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })] })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const box = screen.getByRole('textbox', { name: 'Type a score' })
      await user.clear(box)
      await user.type(box, '1e1')
      expect(box).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByText(/Type a number from 0 to 10/)).toHaveAttribute('aria-live', 'polite')
      fireEvent.change(screen.getByRole('slider', { name: 'Set score' }), {
        target: { value: '4.1' },
      })
      expect(box).toHaveValue('4.1')
      expect(box).not.toHaveAttribute('aria-invalid')
      expect(screen.queryByText(/Type a number from 0 to 10/)).not.toBeInTheDocument()
    })

    it('locks the slider and the box while a save runs', async () => {
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      let finish = () => {}
      data.rerank.mockImplementationOnce(
        () => new Promise((resolve) => (finish = () => resolve({ error: null }))),
      )
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      await user.click(screen.getByRole('button', { name: 'Raise score' }))
      await user.click(screen.getByRole('button', { name: 'Save score' }))
      await screen.findByRole('button', { name: 'Saving…' })
      const slider = screen.getByRole('slider', { name: 'Set score' })
      const box = screen.getByRole('textbox', { name: 'Type a score' })
      expect(slider).toHaveAttribute('aria-disabled', 'true')
      expect(box).toHaveAttribute('readonly')
      fireEvent.change(slider, { target: { value: '2.0' } })
      expect(slider).toHaveValue('7.3')
      finish()
      await screen.findByRole('button', { name: 'Change score' })
    })

    it('starts a new save after a failed one when the score changes', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      data.setManualScore.mockResolvedValueOnce({ error: 'Couldn’t save your score.' })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      await user.click(screen.getByRole('button', { name: 'Raise score' }))
      await user.click(screen.getByRole('button', { name: 'Save score' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your score.')
      const box = screen.getByRole('textbox', { name: 'Type a score' })
      await user.clear(box)
      await user.type(box, '6')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('moves the score with the slider', async () => {
      const user = userEvent.setup()
      setup('/p/p3', { postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })] })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const card = screen.getByRole('group', { name: 'Score' })
      const slider = within(card).getByRole('slider', { name: 'Set score' })
      expect(slider).toHaveAttribute('aria-valuetext', '7.2')
      fireEvent.change(slider, { target: { value: '3.5' } })
      expect(within(card).getByText('3.5')).toBeInTheDocument()
      expect(within(card).getByRole('textbox', { name: 'Type a score' })).toHaveValue('3.5')
      expect(slider).toHaveAttribute('aria-valuetext', '3.5')
    })

    it('saves once and stays open while a save is running', async () => {
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      let finish = () => {}
      data.rerank.mockImplementationOnce(
        () => new Promise((resolve) => (finish = () => resolve({ error: null }))),
      )
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      await user.click(screen.getByRole('button', { name: 'Raise score' }))
      await user.click(screen.getByRole('button', { name: 'Save score' }))
      const saving = await screen.findByRole('button', { name: 'Saving…' })
      expect(saving).toHaveAttribute('aria-disabled', 'true')
      await user.click(saving)
      const close = screen.getByRole('button', { name: 'Close' })
      expect(close).toHaveAttribute('aria-disabled', 'true')
      await user.click(close)
      expect(screen.getByRole('group', { name: 'Score' })).toBeInTheDocument()

      finish()
      // Focus moves in an effect that can run a moment after the button appears.
      const toggle = await screen.findByRole('button', { name: 'Change score' })
      await waitFor(() => expect(toggle).toHaveFocus())
      expect(toggle).not.toHaveAttribute('aria-disabled')
      expect(data.setManualScore).toHaveBeenCalledTimes(1)
    })

    it('says when the score was saved but your rankings didn’t update', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      const { data } = setup('/p/p3', {
        postDetails: [fakePost({ id: 'p3', score: 7.2, dishScore: 7.2 })],
      })
      data.rerank.mockResolvedValueOnce({ error: 'Couldn’t update your rankings. Try again.' })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      await user.click(screen.getByRole('button', { name: 'Raise score' }))
      await user.click(screen.getByRole('button', { name: 'Save score' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Your score is saved, but this page didn’t update.',
      )
      expect(screen.queryByRole('button', { name: 'Save score' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Raise score' })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
      // Closing now would hide that the page is behind.
      expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-disabled', 'true')

      await user.click(screen.getByRole('button', { name: 'Try again' }))
      // Focus moves in an effect that can run a moment after the button appears.
      const toggle = await screen.findByRole('button', { name: 'Change score' })
      await waitFor(() => expect(toggle).toHaveFocus())
      // The score was saved the first time; only the rankings ran again.
      expect(data.setManualScore).toHaveBeenCalledTimes(1)
      expect(data.rerank).toHaveBeenCalledTimes(2)
    })

    it('shows where a score you set puts the dish', async () => {
      const user = userEvent.setup()
      const mine = fakePost({
        id: 'p3',
        score: 7.2,
        dishScore: 7.2,
        bestVariationId: 'variation-1',
      })
      const { data, state } = setup('/p/p3', {
        postDetails: [mine],
        dishes: { [MY_ID]: [fakeDish({ id: 'dish-1', score: 7.2 }), fakeDish({ score: 8 })] },
      })
      expect(await screen.findByText('#2 in mains')).toBeInTheDocument()
      data.rerank.mockImplementation(async (category) => {
        state.reranked.push(category)
        state.dishes[MY_ID] = [fakeDish({ id: 'dish-1', score: 9 }), fakeDish({ score: 8 })]
        return { error: null }
      })
      await user.click(screen.getByRole('button', { name: 'Change score' }))
      for (let i = 0; i < 18; i++) {
        await user.click(screen.getByRole('button', { name: 'Raise score' }))
      }
      await user.click(screen.getByRole('button', { name: 'Save score' }))
      expect(await screen.findByText('#1 in mains')).toBeInTheDocument()
      expect(screen.getByText('9.0')).toBeInTheDocument()
    })

    it('starts at 5.0 when your dish has no score yet', async () => {
      const user = userEvent.setup()
      const mine = fakePost({ id: 'p2', dish: { ...chili.dish, id: 'mine' } })
      const { data } = setup('/p/p2', { postDetails: [mine] })
      await user.click(await screen.findByRole('button', { name: 'Set a score' }))
      const card = screen.getByRole('group', { name: 'Score' })
      expect(within(card).getByText('No score yet')).toBeInTheDocument()
      expect(within(card).getByText('5.0')).toBeInTheDocument()
      await user.click(within(card).getByRole('button', { name: 'Save score' }))
      expect(await screen.findByText('Set by hand')).toBeInTheDocument()
      expect(data.setManualScore).toHaveBeenCalledWith('variation-1', 5)
    })

    it('stops at 10', async () => {
      const user = userEvent.setup()
      setup('/p/p3', { postDetails: [fakePost({ id: 'p3', score: 9.9, dishScore: 9.9 })] })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const raise = screen.getByRole('button', { name: 'Raise score' })
      await user.click(raise)
      await user.click(raise)
      expect(raise).toHaveAttribute('aria-disabled', 'true')
      // Still focused, so the keyboard doesn't lose its place.
      expect(raise).toHaveFocus()
      expect(screen.getByRole('group', { name: 'Score' })).toHaveTextContent('10.0')
    })

    it('stops at 0', async () => {
      const user = userEvent.setup()
      setup('/p/p3', { postDetails: [fakePost({ id: 'p3', score: 0.1, dishScore: 0.1 })] })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      const lower = screen.getByRole('button', { name: 'Lower score' })
      await user.click(lower)
      await user.click(lower)
      expect(lower).toHaveAttribute('aria-disabled', 'true')
      expect(lower).toHaveFocus()
      expect(screen.getByRole('group', { name: 'Score' })).toHaveTextContent('0.0')
    })

    it('goes back to the score from your rankings', async () => {
      const user = userEvent.setup()
      const mine = fakePost({ id: 'p3', score: 6, dishScore: 6, manual: true })
      const { data } = setup('/p/p3', { postDetails: [mine] })
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      expect(screen.getByText('Set by you')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Save score' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Use my rankings' }))
      await waitFor(() => expect(data.setManualScore).toHaveBeenCalledWith('variation-1', null))
      expect(data.rerank).toHaveBeenCalledWith('mains')
      await user.click(await screen.findByRole('button', { name: 'Change score' }))
      expect(screen.getByText('From your rankings')).toBeInTheDocument()
    })

    it('isn’t offered on someone else’s dish', async () => {
      setup('/p/p1', { postDetails: [{ ...chili, score: 7, dishScore: 7 }] })
      await screen.findByText('7.0')
      expect(screen.queryByRole('button', { name: 'Change score' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Set a score' })).not.toBeInTheDocument()
    })
  })
})
