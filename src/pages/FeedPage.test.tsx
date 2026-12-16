import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PostDetail } from '../lib/data'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakePost, fakeProfile, MY_ID } from '../test/fake-data'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const jess = fakeProfile({
  id: '00000000-0000-0000-0000-000000000002',
  username: 'jess',
})
const theo = fakeProfile({
  id: '00000000-0000-0000-0000-000000000003',
  username: 'theo',
})

function post(n: number, overrides: Partial<PostDetail> = {}) {
  return fakePost({
    id: `p${n}`,
    author: jess,
    createdAt: `2026-12-${String(n).padStart(2, '0')}T12:00:00Z`,
    dish: { id: `d${n}`, name: `Dish ${n}`, category: 'mains', categoryName: 'Mains' },
    photos: [
      {
        fullPath: `j/p${n}/a.webp`,
        thumbPath: `j/p${n}/a-t.webp`,
        width: 1600,
        height: 1200,
      },
    ],
    ...overrides,
  })
}

function setup(path: string, options: Parameters<typeof fakeData>[0] = {}) {
  const { data, state } = fakeData({
    profiles: [fakeProfile(), jess, theo],
    follows: [[MY_ID, jess.id]],
    ...options,
  })
  const result = renderApp(path, fakeAuth(fakeSession()).backend, data)
  return { ...result, data, state }
}

describe('the feed', () => {
  it('shows posts by people you follow, newest first', async () => {
    setup('/', {
      postDetails: [
        post(1, { notes: 'Too salty.', score: 6.5 }),
        post(3, { score: 8.9, version: 3, versions: 3 }),
        post(2, { author: theo }),
      ],
    })

    const first = await screen.findByRole('article', { name: 'Dish 3' })
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-labelledby'))).toEqual([
      'feed-post-p3',
      'feed-post-p1',
    ])
    expect(within(first).getByRole('link', { name: 'Dish 3' })).toHaveAttribute('href', '/p/p3')
    expect(within(first).getByRole('link', { name: /jess/ })).toHaveAttribute('href', '/u/jess')
    expect(within(first).getByText(/Cooked a new version/)).toBeInTheDocument()
    expect(within(first).getByText('Version 3 of 3')).toBeInTheDocument()
    expect(within(first).getByText('8.9')).toHaveTextContent('Score 8.9')
    expect(within(first).getByText('Mains')).toBeInTheDocument()
    const photo = first.querySelector('img:not(.avatar)')
    expect(photo).toHaveAttribute('src', 'https://cdn.test/photos/j/p3/a-t.webp')
    expect(photo).toHaveAttribute('alt', '')

    const second = screen.getByRole('article', { name: 'Dish 1' })
    expect(within(second).getByText(/Made something new/)).toBeInTheDocument()
    expect(within(second).getByText('Too salty.')).toBeInTheDocument()
    expect(screen.getByText('You’re all caught up.')).toBeInTheDocument()
    expect(document.title).toBe('Feed · Cooking with Friends')
  })

  it('links to each post’s comments with how many there are', async () => {
    const user = userEvent.setup()
    const { router } = setup('/', {
      postDetails: [post(1), post(2, { commentCount: 1 }), post(3, { commentCount: 12 })],
    })
    const card = await screen.findByRole('article', { name: 'Dish 3' })
    const link = within(card).getByRole('link', { name: '12 comments' })
    expect(link).toHaveAttribute('href', '/p/p3#comments')
    expect(link).toHaveTextContent('12')
    expect(
      within(screen.getByRole('article', { name: 'Dish 2' })).getByRole('link', {
        name: '1 comment',
      }),
    ).toHaveAttribute('href', '/p/p2#comments')
    expect(
      within(screen.getByRole('article', { name: 'Dish 1' })).getByRole('link', {
        name: '0 comments',
      }),
    ).toHaveTextContent('0')

    await user.click(link)
    expect(router.state.location.pathname).toBe('/p/p3')
    expect(router.state.location.hash).toBe('#comments')
  })

  it('shows each post’s likes and whether you like it', async () => {
    setup('/', {
      postDetails: [
        post(1),
        post(2, { likeCount: 1 }),
        post(3, { likeCount: 24, likedByMe: true }),
      ],
    })
    const card = await screen.findByRole('article', { name: 'Dish 3' })
    const liked = within(card).getByRole('button', { name: 'Like, 24 likes' })
    expect(liked).toHaveAttribute('aria-pressed', 'true')
    expect(liked).toHaveTextContent('24')
    expect(
      within(screen.getByRole('article', { name: 'Dish 2' })).getByRole('button', {
        name: 'Like, 1 like',
      }),
    ).toHaveAttribute('aria-pressed', 'false')
    expect(
      within(screen.getByRole('article', { name: 'Dish 1' })).getByRole('button', {
        name: 'Like, 0 likes',
      }),
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('likes and unlikes a post without leaving the feed', async () => {
    const user = userEvent.setup()
    const { data, state, router } = setup('/', { postDetails: [post(1, { likeCount: 2 })] })
    const card = await screen.findByRole('article', { name: 'Dish 1' })
    await user.click(within(card).getByRole('button', { name: 'Like, 2 likes' }))
    const button = within(card).getByRole('button', { name: 'Like, 3 likes' })
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(data.like).toHaveBeenCalledWith('p1')
    await waitFor(() => expect(state.liked.has('p1')).toBe(true))
    expect(router.state.location.pathname).toBe('/')

    await user.click(button)
    expect(within(card).getByRole('button', { name: 'Like, 2 likes' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(data.unlike).toHaveBeenCalledWith('p1')
    await waitFor(() => expect(state.liked.has('p1')).toBe(false))
  })

  it('ignores more presses while a like is saving', async () => {
    const user = userEvent.setup()
    const { data } = setup('/', { postDetails: [post(1)] })
    let finish!: (value: { error: null }) => void
    data.like.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const card = await screen.findByRole('article', { name: 'Dish 1' })
    await user.click(within(card).getByRole('button', { name: 'Like, 0 likes' }))
    const button = within(card).getByRole('button', { name: 'Like, 1 like' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await user.click(button)
    expect(data.like).toHaveBeenCalledTimes(1)
    expect(data.unlike).not.toHaveBeenCalled()
    finish({ error: null })
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'))
    expect(button).toHaveAttribute('aria-pressed', 'true')
  })

  it('puts a like back and says so when it can’t be saved', async () => {
    const user = userEvent.setup()
    const { data } = setup('/', { postDetails: [post(1, { likeCount: 4, likedByMe: true })] })
    data.unlike.mockResolvedValueOnce({ error: 'Couldn’t unlike this dish. Try again.' })
    const card = await screen.findByRole('article', { name: 'Dish 1' })
    await user.click(within(card).getByRole('button', { name: 'Like, 4 likes' }))
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      'Couldn’t unlike this dish. Try again.',
    )
    expect(within(card).getByRole('button', { name: 'Like, 4 likes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await user.click(within(card).getByRole('button', { name: 'Like, 4 likes' }))
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Like, 3 likes' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('says how long ago each post was made', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T14:00:00Z'))
    setup('/', { postDetails: [post(3)] })
    const card = await screen.findByRole('article', { name: 'Dish 3' })
    expect(within(card).getByText('2h')).toHaveAttribute('datetime', '2026-12-03T12:00:00Z')
  })

  it('loads more as you ask for them', async () => {
    const user = userEvent.setup()
    const { data } = setup('/', {
      feedPageSize: 2,
      postDetails: [post(1), post(2), post(3), post(4), post(5)],
    })
    await screen.findByRole('article', { name: 'Dish 5' })
    expect(screen.getAllByRole('article')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Show more' }))
    await screen.findByRole('article', { name: 'Dish 3' })
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    await screen.findByRole('article', { name: 'Dish 1' })
    expect(screen.getAllByRole('article')).toHaveLength(5)
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    expect(data.feed).toHaveBeenLastCalledWith({
      category: null,
      after: { createdAt: '2026-12-02T12:00:00Z', id: 'p2' },
    })
  })

  it('offers to try again when more can’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const { data } = setup('/', { feedPageSize: 1, postDetails: [post(1), post(2)] })
    await screen.findByRole('article', { name: 'Dish 2' })
    data.feed.mockRejectedValueOnce(new Error('offline'))
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load more dishes.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('article', { name: 'Dish 1' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps to one category', async () => {
    const user = userEvent.setup()
    const { data } = setup('/', {
      postDetails: [
        post(1),
        post(2, {
          dish: { id: 'd2', name: 'Brownies', category: 'desserts', categoryName: 'Desserts' },
        }),
      ],
    })
    await screen.findByRole('article', { name: 'Dish 1' })
    const filter = screen.getByRole('navigation', { name: 'Show dishes' })
    expect(within(filter).getByRole('link', { name: 'All' })).toHaveAttribute(
      'aria-current',
      'page',
    )

    await user.click(await within(filter).findByRole('link', { name: 'Desserts' }))
    expect(await screen.findByRole('article', { name: 'Brownies' })).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('article', { name: 'Dish 1' })).not.toBeInTheDocument(),
    )
    expect(within(filter).getByRole('link', { name: 'Desserts' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(data.feed).toHaveBeenLastCalledWith({ category: 'desserts', after: null })
  })

  it('explains an empty feed', async () => {
    setup('/', { follows: [] })
    expect(await screen.findByText(/When people you follow post a dish/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Post a dish' })).toHaveAttribute('href', '/add')
  })

  it('explains an empty category', async () => {
    setup('/?category=drinks', { postDetails: [post(1)] })
    expect(
      await screen.findByText('Nothing in this category from the people you follow yet.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Show all dishes' })).toHaveAttribute('href', '/')
  })

  it('offers to try again when the feed can’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    const { data } = fakeData({
      profiles: [fakeProfile(), jess],
      follows: [[MY_ID, jess.id]],
      postDetails: [post(1)],
    })
    data.feed.mockRejectedValueOnce(new Error('offline'))
    renderApp('/', fakeAuth(fakeSession()).backend, data)
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your feed.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('article', { name: 'Dish 1' })).toBeInTheDocument()
  })
})
