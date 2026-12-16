import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import {
  fakeData,
  fakeDish,
  fakeHistory,
  fakePost,
  fakeProfile,
  fakeVersion,
  MY_ID,
} from '../test/fake-data'
import userEvent from '@testing-library/user-event'

afterEach(() => {
  vi.restoreAllMocks()
})

const OTHER_ID = '00000000-0000-0000-0000-000000000002'
const jess = fakeProfile({ id: OTHER_ID, username: 'jess', displayName: 'Jess Rivera' })

const shakshuka = fakePost({
  id: 'p-new',
  dish: { id: 'shak', name: 'Shakshuka', category: 'mains', categoryName: 'Mains' },
  variationId: 'v-new',
  photos: [{ fullPath: 'me/p/a.webp', thumbPath: 'me/p/a-t.webp', width: 1600, height: 1200 }],
})

const myDishes = [
  fakeDish({ id: 'rib', name: 'Short rib ragù', score: 9.4, variationId: 'v-rib' }),
  fakeDish({ id: 'risotto', name: 'Mushroom risotto', score: 8.1, variationId: 'v-ris' }),
  fakeDish({ id: 'tacos', name: 'Fish tacos', score: 6, variationId: 'v-taco' }),
  fakeDish({
    id: 'pie',
    name: 'Apple pie',
    category: 'desserts',
    score: 9.9,
    variationId: 'v-pie',
  }),
  fakeDish({ id: 'stew', name: 'Stew', score: null }),
]

function setup(
  path = '/rank',
  { strict = false, ...options }: Parameters<typeof fakeData>[0] & { strict?: boolean } = {},
) {
  const { data, state } = fakeData({
    profiles: [fakeProfile(), jess],
    postDetails: [shakshuka],
    dishes: { [MY_ID]: [...myDishes] },
    ...options,
  })
  // The ranking puts Shakshuka at 8.8, second in mains.
  data.rerank.mockImplementation(async (category) => {
    state.reranked.push(category)
    state.dishes[MY_ID] = [
      ...myDishes,
      fakeDish({ id: 'shak', name: 'Shakshuka', score: 8.8, variationId: 'v-new' }),
    ]
    state.postDetails = [{ ...shakshuka, score: 8.8, dishScore: 8.8 }]
    return { error: null }
  })
  const auth = fakeAuth(fakeSession())
  const result = renderApp(path === '/rank' ? '/p/p-new/rank' : path, auth.backend, data, {
    strict,
  })
  return { ...result, data, state, user: userEvent.setup() }
}

function pick(name: string) {
  return screen.getByRole('button', { name: new RegExp(`^${name}`) })
}

describe('ranking a new dish', () => {
  it('asks which was better, saves the answers and shows where it landed', async () => {
    const { data, state, user } = setup()

    expect(
      await screen.findByRole('heading', { name: 'Which was better?', level: 1 }),
    ).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Rank Shakshuka · Cooking with Friends'))
    expect(screen.getByText('Ranking in Mains')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the dish' })).toHaveAttribute(
      'href',
      '/p/p-new',
    )
    // Three ranked mains: the middle one first, then at most one more question.
    expect(screen.getByText('Comparison 1 of 2')).toBeInTheDocument()
    expect(screen.getByText('Mains only')).toBeInTheDocument()
    expect(pick('Shakshuka')).toHaveTextContent('New')
    expect(pick('Mushroom risotto')).toHaveTextContent('Your #2 · 8.1')
    expect(within(pick('Shakshuka')).getByRole('presentation')).toHaveAttribute(
      'src',
      'https://cdn.test/photos/me/p/a-t.webp',
    )
    // Desserts and unranked dishes are never asked about.
    expect(screen.queryByText('Apple pie')).not.toBeInTheDocument()

    await user.click(pick('Shakshuka'))
    expect(screen.getByText('Comparison 2 of 2')).toBeInTheDocument()
    expect(screen.getByText('Comparison 2 of 2: Shakshuka or Short rib ragù')).toHaveAttribute(
      'aria-live',
      'polite',
    )
    expect(pick('Short rib ragù')).toHaveTextContent('Your #1 · 9.4')
    await user.click(pick('Short rib ragù'))

    expect(
      await screen.findByRole('heading', { name: '#2 in your mains', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '#2 in your mains' })).toHaveFocus()
    expect(screen.getByText('It’s just below Short rib ragù.')).toBeInTheDocument()
    expect(screen.getByText('8.8')).toBeInTheDocument()
    expect(screen.getByText('From your rankings')).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith(
      'v-new',
      [
        { otherVariationId: 'v-ris', newWasBetter: true },
        { otherVariationId: 'v-rib', newWasBetter: false },
      ],
      [],
    )
    expect(state.reranked).toEqual(['mains'])
    expect(screen.getByRole('link', { name: 'See your dish' })).toHaveAttribute('href', '/p/p-new')
  })

  it('moves on to another dish when it’s too close to call', async () => {
    const { data, user } = setup()
    await screen.findByRole('heading', { name: 'Which was better?' })

    await user.click(screen.getByRole('button', { name: 'Too close to call' }))
    expect(screen.getByText('Comparison 2 of 3')).toBeInTheDocument()
    expect(pick('Fish tacos')).toBeInTheDocument()
    await user.click(pick('Shakshuka'))
    expect(pick('Short rib ragù')).toBeInTheDocument()
    await user.click(pick('Shakshuka'))

    await screen.findByRole('heading', { name: '#2 in your mains' })
    expect(data.saveComparisons).toHaveBeenCalledWith(
      'v-new',
      [
        { otherVariationId: 'v-taco', newWasBetter: true },
        { otherVariationId: 'v-rib', newWasBetter: true },
      ],
      [],
    )
  })

  it('starts over on Redo comparisons', async () => {
    const { data, user } = setup()
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Shakshuka'))
    await screen.findByRole('heading', { name: '#2 in your mains' })

    await user.click(screen.getByRole('button', { name: 'Redo comparisons' }))
    expect(screen.getByText('Comparison 1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Which was better?' })).toHaveFocus()
    // Asked with the scores as they are now, after the first ranking.
    expect(pick('Mushroom risotto')).toHaveTextContent('Your #3 · 8.1')
    await user.click(pick('Mushroom risotto'))
    await user.click(pick('Shakshuka'))
    await screen.findByRole('heading', { name: '#2 in your mains' })
    // The first round's answers are replaced: rib, not asked again, is taken back.
    expect(data.saveComparisons).toHaveBeenLastCalledWith(
      'v-new',
      [
        { otherVariationId: 'v-ris', newWasBetter: false },
        { otherVariationId: 'v-taco', newWasBetter: true },
      ],
      ['v-ris', 'v-rib'],
    )
  })

  it('keeps the earlier answers when a redo is all too close to call', async () => {
    const { data, user } = setup()
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Shakshuka'))
    await screen.findByRole('heading', { name: '#2 in your mains' })

    // The redo's answers are all "too close", so the first round's answers stay.
    await user.click(screen.getByRole('button', { name: 'Redo comparisons' }))
    // "Too close" asks about another dish, until there's none left.
    let tooClose = screen.queryByRole('button', { name: 'Too close to call' })
    for (let asked = 0; asked < 10 && tooClose; asked++) {
      await user.click(tooClose)
      tooClose = screen.queryByRole('button', { name: 'Too close to call' })
    }
    expect(tooClose).toBeNull()
    await waitFor(() => expect(data.saveComparisons).toHaveBeenCalledTimes(2))
    expect(data.saveComparisons).toHaveBeenLastCalledWith('v-new', [], [])
    await screen.findByRole('button', { name: 'Redo comparisons' })

    // A later redo with answers still replaces the first round's.
    await user.click(screen.getByRole('button', { name: 'Redo comparisons' }))
    await user.click(pick('Mushroom risotto'))
    await user.click(pick('Shakshuka'))
    await waitFor(() => expect(data.saveComparisons).toHaveBeenCalledTimes(3))
    expect(data.saveComparisons).toHaveBeenLastCalledWith('v-new', expect.any(Array), [
      'v-ris',
      'v-rib',
    ])
  })

  it('goes straight to the result when there’s nothing to compare with', async () => {
    const { data, state } = setup('/rank', { dishes: {} })
    // Alone in its category, it scores 5.0.
    data.rerank.mockImplementation(async () => {
      state.dishes[MY_ID] = [fakeDish({ id: 'shak', score: 5, variationId: 'v-new' })]
      state.postDetails = [{ ...shakshuka, score: 5, dishScore: 5 }]
      return { error: null }
    })
    expect(
      await screen.findByRole('heading', { name: '#1 in your mains', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByText('It’s the first dish in your mains.')).toBeInTheDocument()
    expect(screen.queryByText('Which was better?')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Redo comparisons' })).not.toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith('v-new', [], [])
  })

  it('says when the dish has no place yet', async () => {
    const { data } = setup('/rank', { dishes: {} })
    data.rerank.mockResolvedValue({ error: null })
    expect(
      await screen.findByRole('heading', { name: 'Not ranked yet', level: 1 }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('It gets a place once you’ve picked between it and another of your dishes.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('From your rankings')).not.toBeInTheDocument()
  })

  it('asks about a dish with no place yet when none of your others here has one', async () => {
    const unranked = [
      fakeDish({
        id: 'stew',
        name: 'Stew',
        score: null,
        variationId: 'v-stew',
        lastCookedAt: '2026-11-01',
      }),
      fakeDish({
        id: 'soup',
        name: 'Pho',
        score: null,
        variationId: 'v-pho',
        lastCookedAt: '2026-12-01',
      }),
      fakeDish({ id: 'shak', name: 'Shakshuka', score: null, variationId: 'v-new' }),
    ]
    const { data, state, user } = setup('/rank', { dishes: { [MY_ID]: unranked } })
    // One answer places both: 6.7 and 3.3.
    data.rerank.mockImplementation(async () => {
      state.dishes[MY_ID] = [
        unranked[0],
        fakeDish({ id: 'soup', name: 'Pho', score: 3.3, variationId: 'v-pho' }),
        fakeDish({ id: 'shak', name: 'Shakshuka', score: 6.7, variationId: 'v-new' }),
      ]
      state.postDetails = [{ ...shakshuka, score: 6.7, dishScore: 6.7 }]
      return { error: null }
    })

    expect(await screen.findByText('Comparison 1 of 1')).toBeInTheDocument()
    // The one cooked most recently.
    expect(pick('Pho')).toHaveTextContent('Yours · no place yet')
    expect(screen.queryByText('Stew')).not.toBeInTheDocument()
    await user.click(pick('Shakshuka'))

    expect(
      await screen.findByRole('heading', { name: '#1 in your mains', level: 1 }),
    ).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith(
      'v-new',
      [{ otherVariationId: 'v-pho', newWasBetter: true }],
      [],
    )
    expect(screen.getByRole('button', { name: 'Redo comparisons' })).toBeInTheDocument()
  })

  it('offers to try again when the ranking can’t be updated, keeping the answers', async () => {
    const { data, user } = setup()
    const rerank = data.rerank.getMockImplementation()!
    data.rerank.mockResolvedValueOnce({ error: 'Couldn’t update your rankings. Try again.' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Shakshuka'))

    expect(await screen.findByText('Couldn’t update your rankings.')).toBeInTheDocument()
    data.rerank.mockImplementation(rerank)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: '#2 in your mains' })).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledTimes(2)
    // The first try saved the answers, so the retry replaces those same ones.
    expect(data.saveComparisons).toHaveBeenLastCalledWith(
      'v-new',
      [
        { otherVariationId: 'v-ris', newWasBetter: true },
        { otherVariationId: 'v-rib', newWasBetter: true },
      ],
      ['v-ris', 'v-rib'],
    )
  })

  it('lets you set the score yourself from the result', async () => {
    const { data, state, user } = setup()
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Short rib ragù'))
    await screen.findByRole('heading', { name: '#2 in your mains' })
    expect(
      screen.getByText(
        'Your comparisons set this score. Change it and your number wins over the ranking.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save score' })).not.toBeInTheDocument()
    // From here the ranking keeps the score you set.
    data.rerank.mockImplementation(async (category) => {
      state.reranked.push(category)
      return { error: null }
    })

    await user.click(screen.getByRole('button', { name: 'Raise score' }))
    await user.click(screen.getByRole('button', { name: 'Raise score' }))
    expect(screen.getByText('9.0')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save score' }))

    expect(await screen.findByText('Set by you')).toBeInTheDocument()
    expect(data.setManualScore).toHaveBeenCalledWith('v-new', 9)
    expect(state.reranked).toEqual(['mains', 'mains'])
    expect(screen.getByRole('group', { name: 'Score' })).toHaveFocus()
    expect(screen.getByText('Score saved: 9.0.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save score' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Use my rankings' }))
    expect(await screen.findByText('From your rankings')).toBeInTheDocument()
    expect(data.setManualScore).toHaveBeenLastCalledWith('v-new', null)
    expect(state.reranked).toEqual(['mains', 'mains', 'mains'])

    // Saving with Enter leaves you in the box you typed in.
    const box = screen.getByRole('textbox', { name: 'Type a score' })
    await user.clear(box)
    await user.type(box, '6{Enter}')
    expect(await screen.findByText('Set by you')).toBeInTheDocument()
    expect(data.setManualScore).toHaveBeenLastCalledWith('v-new', 6)
    expect(box).toHaveFocus()
  })

  it('offers to try again when your score can’t be saved', async () => {
    const { data, user } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Short rib ragù'))
    await screen.findByRole('heading', { name: '#2 in your mains' })
    data.setManualScore.mockResolvedValueOnce({ error: 'Couldn’t save your score. Try again.' })

    await user.click(screen.getByRole('button', { name: 'Lower score' }))
    await user.click(screen.getByRole('button', { name: 'Save score' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your score.')
    expect(data.rerank).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(data.setManualScore).toHaveBeenCalledTimes(2)
    expect(data.setManualScore).toHaveBeenLastCalledWith('v-new', 8.7)
    expect(data.rerank).toHaveBeenCalledTimes(2)
  })

  it('holds back Redo comparisons while your score is saving', async () => {
    const { data, user } = setup()
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Short rib ragù'))
    await screen.findByRole('heading', { name: '#2 in your mains' })
    let finish = () => {}
    data.setManualScore.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ error: null }))),
    )
    await user.click(screen.getByRole('button', { name: 'Raise score' }))
    await user.click(screen.getByRole('button', { name: 'Save score' }))
    const redo = screen.getByRole('button', { name: 'Redo comparisons' })
    await waitFor(() => expect(redo).toHaveAttribute('aria-disabled', 'true'))
    await user.click(redo)
    expect(screen.queryByText('Which was better?')).not.toBeInTheDocument()

    finish()
    await waitFor(() => expect(redo).not.toHaveAttribute('aria-disabled'))
    await user.click(redo)
    expect(await screen.findByText('Which was better?')).toBeInTheDocument()
  })

  it('is only for the cook', async () => {
    const { data } = setup('/p/p-jess/rank', {
      postDetails: [fakePost({ id: 'p-jess', author: jess })],
    })
    expect(await screen.findByText(/Only the cook can rank this dish\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the dish' })).toHaveAttribute(
      'href',
      '/p/p-jess',
    )
    expect(data.saveComparisons).not.toHaveBeenCalled()
  })

  it('says when the dish isn’t there', async () => {
    setup('/p/missing/rank')
    expect(await screen.findByRole('heading', { name: 'Dish not found' })).toBeInTheDocument()
  })
  it('saves once, even when effects run twice', async () => {
    const { data } = setup('/rank', { strict: true, dishes: {} })
    await waitFor(() => expect(data.rerank).toHaveBeenCalled())
    await screen.findByRole('link', { name: 'See your dish' })
    expect(data.saveComparisons).toHaveBeenCalledTimes(1)
    expect(data.rerank).toHaveBeenCalledTimes(1)
  })

  it('has no place for the dish when every answer is too close to call', async () => {
    const { data, user } = setup()
    data.rerank.mockResolvedValue({ error: null })
    await screen.findByRole('heading', { name: 'Which was better?' })
    for (let i = 0; i < 3; i++) {
      await user.click(screen.getByRole('button', { name: 'Too close to call' }))
    }
    expect(await screen.findByRole('heading', { name: 'Not ranked yet' })).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith('v-new', [], [])
  })

  it('offers to try again when the answers can’t be saved', async () => {
    const { data, user } = setup()
    data.saveComparisons.mockResolvedValueOnce({ error: 'Couldn’t save your answers. Try again.' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.click(pick('Shakshuka'))
    await user.click(pick('Shakshuka'))
    expect(await screen.findByText('Couldn’t update your rankings.')).toBeInTheDocument()
    expect(screen.getByText('Couldn’t update your rankings.').closest('.rank-focus')).toHaveFocus()
    expect(data.rerank).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: '#2 in your mains' })).toBeInTheDocument()
  })

  it('ignores the second tap of a double tap', async () => {
    const { user } = setup()
    await screen.findByRole('heading', { name: 'Which was better?' })
    await user.dblClick(pick('Shakshuka'))
    expect(screen.getByText('Comparison 2 of 2')).toBeInTheDocument()
  })
  it('says so when the dish is deleted while it’s being ranked', async () => {
    const { data, state } = setup('/rank', { dishes: {} })
    data.rerank.mockImplementation(async () => {
      state.postDetails = []
      return { error: null }
    })
    expect(await screen.findByText(/This dish isn’t here any more\./)).toBeInTheDocument()
  })
})

describe('ranking a new version of a dish', () => {
  const shakDish = { id: 'shak', name: 'Shakshuka', category: 'mains', categoryName: 'Mains' }

  /** Version `count` of Shakshuka (the post being ranked), after versions scored `scores`. */
  function versionSetup(
    scores: (number | null)[],
    { others = [] as ReturnType<typeof fakeDish>[] } = {},
  ) {
    const count = scores.length + 1
    const older = scores.map((score, i) =>
      fakeVersion({ version: i + 1, variationId: `v-${i + 1}`, score }),
    )
    const best = older.reduce<(typeof older)[number] | null>(
      (top, v) => (v.score !== null && (!top || v.score >= top.score!) ? v : top),
      null,
    )
    const post = fakePost({
      ...shakshuka,
      version: count,
      versions: count,
      previous: { version: count - 1, score: scores.at(-1) ?? null },
      dishScore: best?.score ?? null,
      bestVariationId: best?.variationId ?? null,
    })
    const history = fakeHistory({
      dish: shakDish,
      versions: [
        ...older,
        fakeVersion({ version: count, variationId: 'v-new', postId: 'p-new', score: null }),
      ],
    })
    const dish = fakeDish({
      id: 'shak',
      name: 'Shakshuka',
      score: best?.score ?? null,
      variationId: best?.variationId ?? older.at(-1)!.variationId,
      versions: count,
    })
    const result = setup('/rank', {
      postDetails: [post],
      histories: [history],
      dishes: {
        [MY_ID]: [dish, ...others, fakeDish({ id: 'pie', category: 'desserts', score: 9 })],
      },
    })
    /** What the ranking does: new scores for every version (the new one last). */
    const ranks = (after: (number | null)[]) => {
      result.data.rerank.mockImplementation(async (category) => {
        result.state.reranked.push(category)
        const versions = history.versions.map((v, i) => ({ ...v, score: after[i] }))
        result.state.histories = [{ ...history, versions }]
        const top = versions.reduce<(typeof versions)[number] | null>(
          (t, v) => (v.score !== null && (!t || v.score >= t.score!) ? v : t),
          null,
        )
        result.state.dishes[MY_ID] = [
          { ...dish, score: top?.score ?? null, variationId: top?.variationId ?? null },
          ...others,
        ]
        result.state.postDetails = [
          {
            ...post,
            score: after.at(-1) ?? null,
            dishScore: top?.score ?? null,
            bestVariationId: top?.variationId ?? null,
          },
        ]
        return { error: null }
      })
    }
    return { ...result, ranks }
  }

  const pickNew = () => screen.getByRole('button', { name: /^Shakshuka, New/ })
  const pickVersion = (n: number) =>
    screen.getByRole('button', { name: new RegExp(`^Shakshuka, version ${n}`) })

  it('compares a new version of your only dish here with the version before', async () => {
    const { data, state, user, ranks } = versionSetup([5])
    // Version 1 held the 5.0 a lone dish gets; once compared, the answer places both.
    ranks([3.3, 6.7])

    expect(await screen.findByText('Comparison 1 of 1')).toBeInTheDocument()
    expect(pickNew()).toHaveTextContent('New · version 2')
    expect(pickVersion(1)).toHaveTextContent('Your #1 · 5.0')
    expect(
      screen.getByText('Each answer moves your new version up or down your mains list.', {
        exact: false,
      }),
    ).toBeInTheDocument()
    await user.click(pickNew())

    expect(
      await screen.findByRole('heading', { name: '#1 in your mains', level: 1 }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('It’s your best version yet, ahead of version 1 at 3.3.'),
    ).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith(
      'v-new',
      [{ otherVariationId: 'v-1', newWasBetter: true }],
      [],
    )
    expect(state.reranked).toEqual(['mains'])
    expect(data.dishVersions).toHaveBeenCalledWith('shak')
  })

  it('says when a new version scored below your best one', async () => {
    const { user, ranks } = versionSetup([5])
    ranks([6.7, 3.3])
    await screen.findByText('Comparison 1 of 1')
    await user.click(pickVersion(1))

    const heading = await screen.findByRole('heading', {
      name: 'Version 2 scored 3.3',
      level: 1,
    })
    expect(heading).toHaveFocus()
    expect(
      screen.getByText('Your best is still version 1 at 6.7, #1 in your mains.'),
    ).toBeInTheDocument()
    // The score card is this version's.
    expect(screen.getByText('3.3')).toBeInTheDocument()
  })

  it('asks about the dish’s other versions first, then your other dishes', async () => {
    const others = [
      fakeDish({ id: 'rib', name: 'Short rib ragù', score: 9.4, variationId: 'v-rib' }),
      fakeDish({ id: 'risotto', name: 'Mushroom risotto', score: 8.1, variationId: 'v-ris' }),
      fakeDish({ id: 'tacos', name: 'Fish tacos', score: 6, variationId: 'v-taco' }),
    ]
    const { data, user, ranks } = versionSetup([7.6, 8.4], { others })
    ranks([7.6, 8.4, 8.2])

    // Versions 1 and 2 first, then a dish between the two it landed between.
    expect(await screen.findByText('Comparison 1 of 3')).toBeInTheDocument()
    expect(pickVersion(1)).toHaveTextContent('Scored 7.6')
    await user.click(pickNew())
    expect(screen.getByText('Comparison 2 of 3')).toBeInTheDocument()
    expect(
      screen.getByText('Comparison 2 of 3: Shakshuka or Shakshuka, version 2'),
    ).toHaveAttribute('aria-live', 'polite')
    // The best version stands for the dish in your list.
    expect(pickVersion(2)).toHaveTextContent('Your #2 · 8.4')
    await user.click(pickVersion(2))
    expect(screen.getByText('Comparison 3 of 3')).toBeInTheDocument()
    await user.click(pick('Shakshuka'))

    expect(
      await screen.findByRole('heading', { name: 'Version 3 scored 8.2', level: 1 }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Your best is still version 2 at 8.4, #2 in your mains.'),
    ).toBeInTheDocument()
    expect(data.saveComparisons).toHaveBeenCalledWith(
      'v-new',
      [
        { otherVariationId: 'v-1', newWasBetter: true },
        { otherVariationId: 'v-2', newWasBetter: false },
        { otherVariationId: 'v-ris', newWasBetter: true },
      ],
      [],
    )
  })

  it('asks about the newest other version when nothing here has a place yet', async () => {
    const { data, user, ranks } = versionSetup([null, null])
    ranks([null, 3.3, 6.7])
    expect(await screen.findByText('Comparison 1 of 1')).toBeInTheDocument()
    expect(pickVersion(2)).toHaveTextContent('Yours · no place yet')
    expect(screen.queryByRole('button', { name: /^Shakshuka, version 1/ })).not.toBeInTheDocument()
    await user.click(pickNew())
    await screen.findByRole('heading', { name: '#1 in your mains', level: 1 })
    expect(data.saveComparisons).toHaveBeenCalledWith(
      'v-new',
      [{ otherVariationId: 'v-2', newWasBetter: true }],
      [],
    )
  })

  it('says what places a version of your only dish here when it was too close to call', async () => {
    const { user, ranks } = versionSetup([5])
    ranks([5, null])
    await screen.findByText('Comparison 1 of 1')
    await user.click(screen.getByRole('button', { name: 'Too close to call' }))
    expect(
      await screen.findByRole('heading', { name: 'Not ranked yet', level: 1 }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'It gets a place once you’ve picked between it and another version of Shakshuka.',
      ),
    ).toBeInTheDocument()
  })

  it('asks with the new scores on Redo comparisons', async () => {
    const { data, user, ranks } = versionSetup([5])
    ranks([3.3, 6.7])
    await screen.findByText('Comparison 1 of 1')
    await user.click(pickNew())
    await screen.findByRole('heading', { name: '#1 in your mains' })
    await user.click(screen.getByRole('button', { name: 'Redo comparisons' }))
    expect(pickVersion(1)).toHaveTextContent('Scored 3.3')
    await user.click(pickVersion(1))
    await waitFor(() => expect(data.saveComparisons).toHaveBeenCalledTimes(2))
    expect(data.saveComparisons).toHaveBeenLastCalledWith(
      'v-new',
      [{ otherVariationId: 'v-1', newWasBetter: false }],
      ['v-1'],
    )
  })
})
