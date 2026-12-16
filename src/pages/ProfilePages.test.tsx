import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeDish, fakeProfile, MY_ID } from '../test/fake-data'

const makeAvatar = vi.hoisted(() =>
  vi.fn<(file: Blob) => Promise<{ blob: Blob; width: number; height: number; ext: 'webp' }>>(),
)
vi.mock('../lib/photos', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/photos')>()),
  makeAvatar,
}))

// jsdom has no object URLs; a subclass adds stand-ins without touching the real URL.
const createObjectURL = vi.fn<(file: Blob) => string>(() => 'blob:preview')
const revokeObjectURL = vi.fn<(url: string) => void>()
class TestURL extends URL {
  static createObjectURL = createObjectURL
  static revokeObjectURL = revokeObjectURL
}

beforeEach(() => {
  makeAvatar.mockReset()
  createObjectURL.mockClear()
  revokeObjectURL.mockClear()
  vi.stubGlobal('URL', TestURL)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const OTHER_ID = '00000000-0000-0000-0000-000000000002'
const jess = fakeProfile({
  id: OTHER_ID,
  username: 'jess',
  bio: 'Pasta every Sunday',
})

function setup(
  path: string,
  { signedIn = true, ...options }: Parameters<typeof fakeData>[0] & { signedIn?: boolean } = {},
) {
  const { data, state } = fakeData({ profiles: [fakeProfile(), jess], ...options })
  const auth = fakeAuth(signedIn ? fakeSession() : null)
  const result = renderApp(path, auth.backend, data)
  return { ...result, data, state, auth }
}

describe("someone's profile", () => {
  it('shows their name, bio, counts and ranked mains, without editing', async () => {
    setup('/u/jess', {
      signedIn: false,
      dishes: {
        [OTHER_ID]: [
          fakeDish({
            name: 'Weeknight fried rice',
            score: 7,
            postId: 'post-1',
            thumbPath: 'jess/t.webp',
          }),
          fakeDish({ name: 'Short rib ragù', score: 9.4, versions: 3 }),
          fakeDish({ name: 'Lemon bars', category: 'desserts', score: 7.2 }),
        ],
      },
    })
    expect(await screen.findByRole('heading', { name: 'jess', level: 1 })).toBeInTheDocument()
    expect(screen.queryByText('@jess')).not.toBeInTheDocument()
    expect(screen.getByText('Pasta every Sunday')).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('jess · Cooking with Friends'))
    expect(await screen.findByText('followers')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Rankings', level: 2 })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit profile' })).not.toBeInTheDocument()

    expect(screen.getByRole('tab', { name: 'Mains' })).toHaveAttribute('aria-selected', 'true')
    const rows = within(screen.getByRole('tabpanel')).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      'Number 1Short rib ragù3 versionsScore 9.4',
      'Number 2Weeknight fried riceScore 7.0',
    ])
    const link = within(rows[1]).getByRole('link')
    expect(link).toHaveAttribute('href', '/p/post-1')
    expect(rows[1].querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.test/photos/jess/t.webp',
    )
  })

  it('switches category with the tabs and the arrow keys, and keeps it in the address', async () => {
    const user = userEvent.setup()
    const { router } = setup('/u/jess', {
      dishes: {
        [OTHER_ID]: [
          fakeDish({ name: 'Ragù' }),
          fakeDish({ name: 'Blondies', category: 'desserts', score: 9 }),
        ],
      },
    })
    await user.click(await screen.findByRole('tab', { name: 'Desserts' }))
    expect(screen.getByRole('tab', { name: 'Desserts' })).toHaveAttribute('aria-selected', 'true')
    expect(within(screen.getByRole('tabpanel')).getByText('Blondies')).toBeInTheDocument()
    expect(router.state.location.search).toBe('?cat=desserts')

    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Drinks' })).toHaveFocus()
    expect(screen.getByRole('tab', { name: 'Drinks' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('No drinks yet.')).toBeInTheDocument()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Mains' })).toHaveFocus()
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Drinks' })).toHaveAttribute('aria-selected', 'true')
  })

  it('opens on the first category that has dishes', async () => {
    setup('/u/jess', {
      dishes: { [OTHER_ID]: [fakeDish({ name: 'Cold brew', category: 'drinks', score: 6.8 })] },
    })
    expect(await screen.findByRole('tab', { name: 'Drinks' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('lists dishes with no score yet after the ranked ones', async () => {
    setup('/u/jess', {
      dishes: {
        [OTHER_ID]: [fakeDish({ name: 'Ragù' }), fakeDish({ name: 'Toast', score: null })],
      },
    })
    const heading = await screen.findByRole('heading', { name: 'Not ranked yet', level: 3 })
    expect(heading.nextElementSibling).toHaveTextContent('ToastNo score yet')
  })

  it('says when no one has that username', async () => {
    setup('/u/nobody')
    expect(
      await screen.findByRole('heading', { name: 'Profile not found', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByText(/No one here goes by nobody/)).toBeInTheDocument()
  })

  it('offers to try again when loading fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = setup('/u/jess')
    // Rankings load only after the profile, so this mock, set after render, still catches their first call.
    data.dishesOf.mockRejectedValueOnce(new Error('offline'))
    expect(await screen.findByText('Couldn’t load the rankings.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('tablist')).toBeInTheDocument()
  })

  it('shows a profile picture when they have one', async () => {
    const { container } = setup('/u/jess', {
      profiles: [fakeProfile(), { ...jess, avatarPath: `${OTHER_ID}/a.webp` }],
    })
    await screen.findByRole('heading', { name: 'jess' })
    expect(container.querySelector('img.avatar')).toHaveAttribute(
      'src',
      `https://cdn.test/avatars/${OTHER_ID}/a.webp`,
    )
  })

  it('shows the first letter of the username when they have no picture', async () => {
    const { container } = setup('/u/_jess', {
      profiles: [fakeProfile(), { ...jess, username: '_jess' }],
    })
    await screen.findByRole('heading', { name: '_jess' })
    expect(container.querySelector('.profile-head .avatar-initials')).toHaveTextContent(/^J$/)
  })

  it('says profiles can’t load when Supabase isn’t set up', async () => {
    renderApp('/u/jess', fakeAuth().backend, null)
    expect(await screen.findByText(/Nothing can load yet/)).toBeInTheDocument()
  })
})

describe('following someone', () => {
  it('follows and unfollows, updating the follower count', async () => {
    const user = userEvent.setup()
    const { data, state } = setup('/u/jess')
    const follow = await screen.findByRole('button', { name: 'Follow' })
    expect(await screen.findByRole('link', { name: '0 followers' })).toHaveAttribute(
      'href',
      '/u/jess/followers',
    )
    await user.click(follow)
    expect(data.follow).toHaveBeenCalledWith(MY_ID, OTHER_ID)
    expect(state.follows).toEqual([[MY_ID, OTHER_ID]])
    expect(await screen.findByText('You’re following jess.')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: '1 follower' })).toBeInTheDocument()
    const unfollow = screen.getByRole('button', { name: 'Unfollow' })
    expect(unfollow).toHaveFocus()
    await user.click(unfollow)
    expect(data.unfollow).toHaveBeenCalledWith(MY_ID, OTHER_ID)
    expect(await screen.findByText('You unfollowed jess.')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: '0 followers' })).toBeInTheDocument()
  })

  it('shows Unfollow when you already follow them', async () => {
    setup('/u/jess', { follows: [[MY_ID, OTHER_ID]] })
    expect(await screen.findByRole('button', { name: 'Unfollow' })).toBeInTheDocument()
  })

  it('says so when following fails, and stays as it was', async () => {
    const user = userEvent.setup()
    const { data } = setup('/u/jess')
    data.follow.mockResolvedValueOnce({ error: 'Couldn’t follow them. Try again.' })
    await user.click(await screen.findByRole('button', { name: 'Follow' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t follow them. Try again.')
    expect(screen.getByRole('button', { name: 'Follow' })).toBeInTheDocument()
  })

  it('offers a retry when it can’t tell whether you follow them', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = setup('/u/jess')
    data.isFollowing.mockRejectedValueOnce(new Error('down'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t check whether you follow jess.',
    )
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Follow' })).toBeInTheDocument()
  })

  it('asks people who aren’t signed in to sign in, then brings them back', async () => {
    const user = userEvent.setup()
    setup('/u/jess', { signedIn: false })
    await user.click(await screen.findByRole('link', { name: 'Sign in to follow' }))
    expect(await screen.findByRole('heading', { name: /sign in/i, level: 1 })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'password1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'jess', level: 1 })).toBeInTheDocument()
  })

  it('has no follow button on your own profile', async () => {
    setup('/u/ada')
    expect(await screen.findByRole('link', { name: 'Edit profile' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument()
  })
})

describe('your own profile', () => {
  it('shows My rankings, Edit profile, an add link for an empty category, and Sign out', async () => {
    setup('/profile')
    expect(await screen.findByRole('heading', { name: 'ada', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit profile' })).toHaveAttribute(
      'href',
      '/profile/edit',
    )
    expect(
      await screen.findByRole('heading', { name: 'My rankings', level: 2 }),
    ).toBeInTheDocument()
    expect(screen.getByText('No mains yet.')).toBeInTheDocument()
    expect(
      within(screen.getByRole('tabpanel')).getByRole('link', { name: 'Add a dish' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('offers to rank your dishes with no score yet, and marks scores you set', async () => {
    setup('/profile', {
      dishes: {
        [MY_ID]: [
          fakeDish({ name: 'Ragù', score: 8, manual: true, postId: 'p-ragu' }),
          fakeDish({ name: 'Toast', score: null, postId: 'p-toast' }),
          fakeDish({ name: 'Draft', score: null, postId: null }),
        ],
      },
    })
    const panel = await screen.findByRole('tabpanel')
    expect(await within(panel).findByText('Score set by you')).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: 'Rank it: Toast' })).toHaveAttribute(
      'href',
      '/p/p-toast/rank',
    )
    expect(within(panel).getByRole('link', { name: /^Toast/ })).toHaveAttribute(
      'href',
      '/p/p-toast',
    )
    expect(within(panel).queryByRole('link', { name: 'Rank it: Draft' })).not.toBeInTheDocument()
    expect(within(panel).getByText('No score yet')).toBeInTheDocument()
    expect(within(panel).queryByRole('link', { name: 'Rank it: Ragù' })).not.toBeInTheDocument()
  })

  it('doesn’t offer to rank someone else’s dishes', async () => {
    setup('/u/jess', {
      dishes: { [OTHER_ID]: [fakeDish({ name: 'Toast', score: null, postId: 'p-toast' })] },
    })
    await screen.findByRole('heading', { name: 'Not ranked yet', level: 3 })
    expect(screen.queryByRole('link', { name: 'Rank it: Toast' })).not.toBeInTheDocument()
  })

  it('treats your own public profile as yours', async () => {
    setup('/u/ada')
    expect(await screen.findByRole('link', { name: 'Edit profile' })).toBeInTheDocument()
  })

  it('offers to set up a profile when the sign-up made none', async () => {
    setup('/profile', { profiles: [jess] })
    expect(await screen.findByRole('link', { name: 'Set up your profile' })).toHaveAttribute(
      'href',
      '/profile/edit',
    )
  })
})

describe('editing your profile', () => {
  it('saves the username and bio, then shows the profile', async () => {
    const user = userEvent.setup()
    const { data } = setup('/profile/edit')
    expect(await screen.findByLabelText('Username')).toHaveValue('ada')
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText('Username'))
    await user.type(screen.getByLabelText('Username'), 'Ada_L')
    await user.clear(screen.getByLabelText('Bio'))
    await user.type(screen.getByLabelText('Bio'), 'Bakes on Sundays ')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('heading', { name: 'ada_l', level: 1 })).toBeInTheDocument()
    expect(data.saveProfile).toHaveBeenCalledWith(MY_ID, {
      username: 'ada_l',
      bio: 'Bakes on Sundays',
    })
    expect(data.saveAvatar).not.toHaveBeenCalled()
  })

  it('says when the username is taken, on the field', async () => {
    const user = userEvent.setup()
    const { data } = setup('/profile/edit')
    const username = await screen.findByLabelText('Username')
    await user.clear(username)
    await user.type(username, 'jess')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(username).toHaveAccessibleDescription(/is taken/))
    expect(username).toHaveFocus()
    expect(data.saveProfile).not.toHaveBeenCalled()
  })

  it('checks a new username as it’s typed, but not their own', async () => {
    const user = userEvent.setup()
    const { data } = setup('/profile/edit')
    const username = await screen.findByLabelText('Username')
    await user.clear(username)
    await user.type(username, 'jess')
    await waitFor(() => expect(username).toHaveAccessibleDescription(/is taken/))
    expect(data.isUsernameTaken).toHaveBeenCalledWith('jess', MY_ID)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(username).toHaveFocus()
    expect(data.saveProfile).not.toHaveBeenCalled()

    await user.clear(username)
    await user.type(username, 'jessie')
    expect(await screen.findByText('jessie is available')).toBeInTheDocument()
    await user.clear(username)
    await user.type(username, 'ada')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(data.isUsernameTaken).not.toHaveBeenCalledWith('ada', MY_ID)
    expect(screen.queryByText(/ada is available|Checking/)).not.toBeInTheDocument()
    expect(username).not.toHaveAccessibleDescription(/is taken/)
  })

  it('checks the fields before saving', async () => {
    const user = userEvent.setup()
    const { data } = setup('/profile/edit')
    const username = await screen.findByLabelText('Username')
    await user.clear(username)
    await user.clear(screen.getByLabelText('Bio'))
    await user.paste('x'.repeat(281))
    expect(screen.getByLabelText('Bio')).toHaveAccessibleDescription(/1 character too many/)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(username).toHaveFocus()
    expect(username).toHaveAccessibleDescription(/Use 3 to 30/)
    expect(screen.getByLabelText('Bio')).toHaveAccessibleDescription(/280 characters or fewer/)
    expect(data.saveProfile).not.toHaveBeenCalled()
  })

  it('uploads a new picture after saving the details, replacing the old one', async () => {
    const user = userEvent.setup()
    const resized = { blob: new Blob(['x']), width: 400, height: 400, ext: 'webp' as const }
    makeAvatar.mockResolvedValueOnce(resized)
    const { data } = setup('/profile/edit', {
      profiles: [fakeProfile({ avatarPath: `${MY_ID}/old.webp` }), jess],
    })
    const file = new File(['photo'], 'me.jpg', { type: 'image/jpeg' })
    await user.upload(await screen.findByLabelText('Profile picture'), file)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('heading', { name: 'ada', level: 1 })
    expect(makeAvatar).toHaveBeenCalledWith(file)
    expect(data.saveAvatar).toHaveBeenCalledWith(MY_ID, resized, `${MY_ID}/old.webp`)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })

  it('saves nothing when the picture can’t be opened', async () => {
    const user = userEvent.setup()
    makeAvatar.mockRejectedValueOnce(new Error('decode failed'))
    const { data } = setup('/profile/edit')
    const input = await screen.findByLabelText('Profile picture')
    await user.upload(input, new File(['photo'], 'me.heic', { type: 'image/heic' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(input).toHaveFocus())
    expect(input).toHaveAccessibleDescription(/Couldn’t open that picture/)
    expect(data.saveProfile).not.toHaveBeenCalled()
    expect(data.saveAvatar).not.toHaveBeenCalled()

    await user.upload(input, [])
    expect(input).not.toHaveAccessibleDescription(/Couldn’t open that picture/)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('heading', { name: 'ada', level: 1 })
    expect(data.saveProfile).toHaveBeenCalled()
    expect(data.saveAvatar).not.toHaveBeenCalled()
  })

  it('refuses a file that isn’t a photo', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const { data } = setup('/profile/edit')
    const input = await screen.findByLabelText('Profile picture')
    await user.upload(input, new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' }))
    expect(input).toHaveAccessibleDescription(/isn’t a photo/)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(input).toHaveFocus()
    expect(data.saveProfile).not.toHaveBeenCalled()
  })

  it('keeps the details when the picture fails, and says so', async () => {
    const user = userEvent.setup()
    makeAvatar.mockResolvedValueOnce({ blob: new Blob(['x']), width: 1, height: 1, ext: 'webp' })
    const { data } = setup('/profile/edit')
    data.saveAvatar.mockResolvedValueOnce({ error: 'Couldn’t upload that picture. Try again.' })
    await user.upload(
      await screen.findByLabelText('Profile picture'),
      new File(['photo'], 'me.jpg', { type: 'image/jpeg' }),
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your details are saved, but the picture isn’t.',
    )
  })

  it('lets someone with no profile create one', async () => {
    const user = userEvent.setup()
    const { data } = setup('/profile/edit', { profiles: [jess] })
    expect(
      await screen.findByRole('heading', { name: 'Set up your profile', level: 1 }),
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText('Username'), 'ada')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('heading', { name: 'ada', level: 1 })).toBeInTheDocument()
    expect(data.saveProfile).toHaveBeenCalledWith(MY_ID, {
      username: 'ada',
      bio: '',
    })
  })
})
