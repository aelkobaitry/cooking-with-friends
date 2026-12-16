import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResizedPhoto } from '../lib/photos'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeHistory, fakeProfile, fakeVersion, MY_ID } from '../test/fake-data'

const makePostPhotoVersions = vi.hoisted(() =>
  vi.fn<(file: Blob) => Promise<{ full: ResizedPhoto; thumb: ResizedPhoto }>>(),
)
vi.mock('../lib/photos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/photos')>()),
  makePostPhotoVersions,
}))

// jsdom has no object URLs, so the previews get stand-ins. A subclass keeps the
// real URL untouched.
let urls = 0
const createObjectURL = vi.fn<(file: Blob) => string>(() => `blob:preview-${++urls}`)
const revokeObjectURL = vi.fn<(url: string) => void>()
class TestURL extends URL {
  static createObjectURL = createObjectURL
  static revokeObjectURL = revokeObjectURL
}

const versions = (width: number) => ({
  full: { blob: new Blob(['full']), width, height: width, ext: 'webp' as const },
  thumb: { blob: new Blob(['thumb']), width: 600, height: 600, ext: 'webp' as const },
})

beforeEach(() => {
  makePostPhotoVersions.mockReset()
  makePostPhotoVersions.mockImplementation(async () => versions(1600))
  urls = 0
  createObjectURL.mockClear()
  revokeObjectURL.mockClear()
  vi.stubGlobal('URL', TestURL)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const photo = (name = 'eggs.jpg') => new File(['photo'], name, { type: 'image/jpeg' })

function setup() {
  const { data, state } = fakeData()
  const result = renderApp('/add', fakeAuth(fakeSession()).backend, data)
  return { ...result, data, state, user: userEvent.setup() }
}

async function fillIn(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(await screen.findByLabelText('Add photo'), [photo(), photo('pan.jpg')])
  await user.type(screen.getByLabelText('Dish name'), '  Shakshuka ')
  await user.click(screen.getByRole('radio', { name: 'Mains' }))
  await user.type(screen.getByLabelText('Ingredients'), '6 eggs{Enter}{Enter}1 onion')
  await user.type(
    screen.getByLabelText('Steps'),
    '1. Soften the onion.{Enter}2. Crack in the eggs.',
  )
  await user.type(screen.getByLabelText('Notes'), 'Needed more salt')
}

describe('adding a dish', () => {
  it('posts the photos, name, category, recipe and notes, then ranks the dish', async () => {
    const { data, state, user } = setup()
    expect(await screen.findByRole('heading', { name: 'New dish', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('New dish · Cooking with Friends'))
    await fillIn(user)
    expect(screen.getByRole('img', { name: '1 of 2' })).toHaveAttribute('src', 'blob:preview-1')
    await user.click(screen.getByRole('button', { name: 'Post dish' }))
    await waitFor(() => expect(data.createDishPost).toHaveBeenCalled())
    expect(makePostPhotoVersions).toHaveBeenCalledTimes(2)
    expect(state.posts).toEqual([
      {
        userId: MY_ID,
        postId: 'post-1',
        post: {
          name: 'Shakshuka',
          category: 'mains',
          ingredients: ['6 eggs', '1 onion'],
          steps: ['Soften the onion.', 'Crack in the eggs.'],
          notes: 'Needed more salt',
          photos: [versions(1600), versions(1600)],
        },
      },
    ])
    // With no other dishes there's nothing to compare it with: straight to the ranking.
    expect(
      await screen.findByRole('heading', { name: 'Not ranked yet', level: 1 }),
    ).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith('variation-post-1', [], [])
    expect(state.reranked).toEqual(['mains'])
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-2')
  })

  it('checks every field before posting and focuses the first problem', async () => {
    const { data, user } = setup()
    await user.click(await screen.findByRole('button', { name: 'Post dish' }))
    const add = screen.getByLabelText('Add photo')
    expect(add).toHaveFocus()
    expect(add).toHaveAccessibleDescription(/Add at least one photo/)
    expect(screen.getByLabelText('Dish name')).toHaveAccessibleDescription('Enter the dish’s name.')
    expect(screen.getByRole('radio', { name: 'Mains' })).toHaveAccessibleDescription(
      'Pick a category.',
    )
    expect(screen.getByLabelText('Ingredients')).toHaveAccessibleDescription(
      /Add at least one ingredient/,
    )
    expect(screen.getByLabelText('Steps')).toHaveAccessibleDescription(/Add at least one step/)
    expect(data.createDishPost).not.toHaveBeenCalled()

    await user.upload(add, photo())
    await user.click(screen.getByRole('button', { name: 'Post dish' }))
    expect(screen.getByLabelText('Dish name')).toHaveFocus()
  })

  it('focuses the category when that is the first problem', async () => {
    const { user } = setup()
    await user.upload(await screen.findByLabelText('Add photo'), photo())
    await user.type(screen.getByLabelText('Dish name'), 'Shakshuka')
    await user.click(screen.getByRole('button', { name: 'Post dish' }))
    expect(screen.getByRole('radio', { name: 'Mains' })).toHaveFocus()
  })

  it('removes a photo and frees its preview', async () => {
    const { user } = setup()
    await user.upload(await screen.findByLabelText('Add photo'), [photo(), photo('pan.jpg')])
    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }))
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1')
    const list = screen.getByRole('list', { name: 'Photos' })
    expect(
      within(list)
        .getAllByRole('img')
        .map((img) => img.getAttribute('src')),
    ).toEqual(['blob:preview-2'])
    expect(screen.getByLabelText('Add photo')).toHaveFocus()
  })

  it('refuses files that aren’t photos and stops at 10 photos', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const { data } = fakeData()
    renderApp('/add', fakeAuth(fakeSession()).backend, data)
    const add = await screen.findByLabelText('Add photo')
    await user.upload(add, new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' }))
    expect(add).toHaveAccessibleDescription(/isn’t a photo/)
    await user.upload(
      add,
      Array.from({ length: 12 }, (_, n) => photo(`p${n}.jpg`)),
    )
    expect(screen.getAllByRole('button', { name: /Remove photo/ })).toHaveLength(10)
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('You can add up to 10 photos.')).toBeInTheDocument()

    // Removing one at the limit keeps focus in the picker, which works again.
    await user.click(screen.getByRole('button', { name: 'Remove photo 10' }))
    expect(add).toHaveFocus()
    expect(add).not.toHaveAttribute('aria-disabled')
  })

  it('says which photo couldn’t be opened, and saves nothing', async () => {
    const { data, user } = setup()
    makePostPhotoVersions
      .mockImplementationOnce(async () => versions(1600))
      .mockImplementationOnce(async () => {
        throw new Error('decode failed')
      })
    await fillIn(user)
    await user.click(screen.getByRole('button', { name: 'Post dish' }))
    const add = screen.getByLabelText('Add photo')
    await waitFor(() => expect(add).toHaveFocus())
    expect(add).toHaveAccessibleDescription(/Photo 2 couldn’t be opened/)
    expect(data.createDishPost).not.toHaveBeenCalled()
  })

  it('shows the error when posting fails, and keeps what was typed', async () => {
    const { data, user } = setup()
    data.createDishPost.mockResolvedValueOnce({ error: 'Couldn’t save your dish. Try again.' })
    await fillIn(user)
    await user.click(screen.getByRole('button', { name: 'Post dish' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t save your dish. Try again.',
    )
    expect(screen.getByLabelText('Dish name')).toHaveValue('  Shakshuka ')
    expect(screen.getByRole('button', { name: 'Post dish' })).not.toHaveAttribute('aria-disabled')
  })

  it('offers a retry when the categories don’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = fakeData()
    data.categories.mockRejectedValueOnce(new Error('down'))
    renderApp('/add', fakeAuth(fakeSession()).backend, data)
    const user = userEvent.setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the categories.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('radio', { name: 'Mains' })).toBeInTheDocument()
  })
})

describe('adding a new version of a dish', () => {
  const chili = fakeHistory({
    dish: { id: 'chili', name: 'Chili', category: 'mains', categoryName: 'Mains' },
    versions: [
      fakeVersion({
        version: 1,
        cookedAt: '2026-11-02T19:00:00Z',
        score: 7.6,
        ingredients: ['1 lb ground beef', 'Kidney beans'],
        steps: ['Brown the beef.', 'Simmer.'],
      }),
    ],
  })

  function setupVersion(histories = [chili]) {
    const { data, state } = fakeData({ histories })
    const result = renderApp('/d/chili/new', fakeAuth(fakeSession()).backend, data)
    return { ...result, data, state, user: userEvent.setup() }
  }

  it('starts from the latest recipe, posts what changed, then ranks the new version', async () => {
    const { data, state, user } = setupVersion()
    expect(await screen.findByRole('heading', { name: 'New version', level: 1 })).toBeVisible()
    // The dish is fixed: no name or category to pick.
    expect(screen.queryByLabelText('Dish name')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.getByText('Version 2 of Chili')).toBeInTheDocument()
    expect(screen.getByText('Mains · Version 1 scored 7.6 on Nov 2')).toBeInTheDocument()
    const ingredients = screen.getByLabelText('Ingredients')
    expect(ingredients).toHaveValue('1 lb ground beef\nKidney beans')
    expect(ingredients).toHaveAccessibleDescription('Filled in from version 1. One per line.')
    expect(screen.getByLabelText('Steps')).toHaveValue('Brown the beef.\nSimmer.')
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/d/chili')

    await user.upload(screen.getByLabelText('Add photo'), photo())
    await user.type(screen.getByLabelText('What did you change?'), '  Short rib, no beans ')
    await user.clear(ingredients)
    await user.type(ingredients, '2 lb short rib')
    await user.type(screen.getByLabelText('Notes'), 'Much better')
    await user.click(screen.getByRole('button', { name: 'Post version' }))

    await waitFor(() => expect(data.createVersionPost).toHaveBeenCalled())
    expect(data.createDishPost).not.toHaveBeenCalled()
    expect(state.versionPosts).toEqual([
      {
        userId: MY_ID,
        postId: 'post-1',
        post: {
          dishId: 'chili',
          label: 'Short rib, no beans',
          ingredients: ['2 lb short rib'],
          steps: ['Brown the beef.', 'Simmer.'],
          notes: 'Much better',
          photos: [versions(1600)],
        },
      },
    ])
    // On to ranking, as for a new dish, starting with the version before.
    expect(
      await screen.findByRole('heading', { name: 'Which was better?', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByText('Comparison 1 of 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Chili, version 1/ })).toHaveTextContent(
      'Scored 7.6',
    )
    await user.click(screen.getByRole('button', { name: /^Chili\s*New · version 2/ }))
    await waitFor(() =>
      expect(data.saveComparisons).toHaveBeenCalledWith(
        'variation-post-1',
        [{ otherVariationId: 'variation-1', newWasBetter: true }],
        [],
      ),
    )
  })

  it('needs a note on what changed, and focuses it', async () => {
    const { data, user } = setupVersion()
    await user.upload(await screen.findByLabelText('Add photo'), photo())
    await user.click(screen.getByRole('button', { name: 'Post version' }))
    const label = screen.getByLabelText('What did you change?')
    expect(label).toHaveFocus()
    expect(label).toHaveAccessibleDescription(/Say what you changed/)
    await user.type(label, 'x'.repeat(81))
    expect(label).toHaveAccessibleDescription(/1 character too many/)
    await user.click(screen.getByRole('button', { name: 'Post version' }))
    expect(label).toHaveAccessibleDescription(/Keep it to 80 characters or fewer/)
    expect(data.createVersionPost).not.toHaveBeenCalled()
  })

  it('starts with an empty recipe when no version has one', async () => {
    setupVersion([fakeHistory({ dish: chili.dish, versions: [fakeVersion({ score: null })] })])
    expect(await screen.findByLabelText('Ingredients')).toHaveValue('')
    expect(screen.getByLabelText('Ingredients')).toHaveAccessibleDescription(
      'One per line, like “6 eggs”.',
    )
    expect(screen.getByText('Mains · Version 1 cooked Dec 13, not ranked yet')).toBeInTheDocument()
  })

  it('shows the error when posting fails, and keeps what was typed', async () => {
    const { data, user } = setupVersion()
    data.createVersionPost.mockResolvedValueOnce({
      error: 'This dish isn’t yours, or it has been deleted.',
    })
    await user.upload(await screen.findByLabelText('Add photo'), photo())
    await user.type(screen.getByLabelText('What did you change?'), 'More cumin')
    await user.click(screen.getByRole('button', { name: 'Post version' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This dish isn’t yours, or it has been deleted.',
    )
    expect(screen.getByLabelText('What did you change?')).toHaveValue('More cumin')
  })

  it('is only for the cook', async () => {
    const theirs = fakeHistory({
      dish: chili.dish,
      owner: fakeProfile({ id: '00000000-0000-0000-0000-000000000002', username: 'jess' }),
    })
    setupVersion([theirs])
    expect(
      await screen.findByText(/Only the cook can add a version of this dish\./),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See its versions' })).toHaveAttribute(
      'href',
      '/d/chili',
    )
    expect(screen.queryByRole('button', { name: 'Post version' })).not.toBeInTheDocument()
  })

  it('says when there is no such dish', async () => {
    setupVersion([])
    expect(await screen.findByRole('heading', { name: 'Dish not found', level: 1 })).toBeVisible()
  })

  it('offers a retry when the dish doesn’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = fakeData({ histories: [chili] })
    data.dishVersions.mockRejectedValueOnce(new Error('down'))
    renderApp('/d/chili/new', fakeAuth(fakeSession()).backend, data)
    const user = userEvent.setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this dish.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('What did you change?')).toBeInTheDocument()
  })
})
