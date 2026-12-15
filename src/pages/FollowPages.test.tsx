import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { fakeData, fakeProfile, MY_ID } from '../test/fake-data'

afterEach(() => {
  vi.restoreAllMocks()
})

const JESS = '00000000-0000-0000-0000-000000000002'
const BEN = '00000000-0000-0000-0000-000000000003'
const people = [
  fakeProfile(),
  fakeProfile({ id: JESS, username: 'jess', displayName: 'Jess Rivera', bio: null }),
  fakeProfile({
    id: BEN,
    username: 'ben',
    displayName: 'Ben Okafor',
    bio: null,
    avatarPath: `${BEN}/b.webp`,
  }),
]

function setup(path: string, follows: [string, string][] = [], signedIn = true) {
  const { data, state } = fakeData({ profiles: people, follows })
  renderApp(path, fakeAuth(signedIn ? fakeSession() : null).backend, data)
  return { data, state }
}

describe('followers and following lists', () => {
  it('lists the people who follow someone, newest first, linking to each profile', async () => {
    setup(
      '/u/jess/followers',
      [
        [MY_ID, JESS],
        [BEN, JESS],
      ],
      false,
    )
    expect(
      await screen.findByRole('heading', { name: 'People who follow Jess Rivera', level: 1 }),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(document.title).toBe('People who follow Jess Rivera · Cooking with Friends'),
    )
    const rows = within(screen.getByRole('list')).getAllByRole('link')
    expect(rows.map((row) => row.textContent)).toEqual(['Ben Okafor @ben', 'ALAda Lovelace @ada'])
    expect(rows[0]).toHaveAttribute('href', '/u/ben')
    expect(rows[0].querySelector('img')).toHaveAttribute(
      'src',
      `https://cdn.test/avatars/${BEN}/b.webp`,
    )
    expect(screen.getByRole('link', { name: 'Back to Jess Rivera’s profile' })).toHaveAttribute(
      'href',
      '/u/jess',
    )
  })

  it('lists the people someone follows', async () => {
    setup('/u/jess/following', [[JESS, BEN]])
    expect(
      await screen.findByRole('heading', { name: 'People Jess Rivera follows', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ben Okafor @ben' })).toBeInTheDocument()
  })

  it('speaks to you about your own lists', async () => {
    setup('/u/ada/following')
    expect(
      await screen.findByRole('heading', { name: 'People you follow', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByText('You don’t follow anyone yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your profile' })).toHaveAttribute(
      'href',
      '/profile',
    )
  })

  it('says when no one follows someone yet', async () => {
    setup('/u/jess/followers')
    expect(await screen.findByText('No one follows Jess Rivera yet.')).toBeInTheDocument()
  })

  it('opens from the counts on a profile', async () => {
    const user = userEvent.setup()
    setup('/u/jess', [[BEN, JESS]])
    await user.click(await screen.findByRole('link', { name: '1 follower' }))
    expect(
      await screen.findByRole('heading', { name: 'People who follow Jess Rivera', level: 1 }),
    ).toBeInTheDocument()
  })

  it('says when the profile doesn’t exist', async () => {
    setup('/u/nobody/followers')
    expect(
      await screen.findByRole('heading', { name: 'Profile not found', level: 1 }),
    ).toBeInTheDocument()
  })

  it('offers a retry when the list fails to load', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data } = setup('/u/jess/followers')
    data.followersOf.mockRejectedValueOnce(new Error('down'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this list.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No one follows Jess Rivera yet.')).toBeInTheDocument()
  })
})
