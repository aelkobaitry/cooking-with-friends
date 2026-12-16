import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'
import { checkSignUp } from '../lib/sign-up-rules'

async function fillSignUp(
  user: ReturnType<typeof userEvent.setup>,
  values: { username?: string; email?: string; password?: string } = {},
) {
  const { username = 'ada', email = 'ada@example.com', password = 'bakes4ever' } = values
  if (username) await user.type(screen.getByLabelText('Username'), username)
  if (email) await user.type(screen.getByLabelText('Email'), email)
  if (password) await user.type(screen.getByLabelText('Password'), password)
}

describe('signing in', () => {
  it('sends someone signed out to sign in, then back where they were going', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/add', backend)
    await screen.findByRole('heading', { name: 'Sign in', level: 1 })
    await user.type(screen.getByLabelText('Email or username'), ' ada@example.com ')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'New dish', level: 1 })).toBeInTheDocument()
    expect(backend.signIn).toHaveBeenCalledWith('ada@example.com', 'bakes4ever')
  })

  it('shows why signing in failed, and stays on the form', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.signIn.mockResolvedValueOnce({ error: "That email and password don't match." })
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That email and password don't match.",
    )
    expect(screen.getByRole('heading', { name: 'Sign in', level: 1 })).toBeInTheDocument()
  })

  it('asks for both fields before trying', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-in', backend)
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter your email or username, and your password.',
    )
    expect(backend.signIn).not.toHaveBeenCalled()
  })

  it('keeps someone signed in after a reload', async () => {
    const { backend } = fakeAuth(fakeSession())
    renderApp('/profile', backend)
    expect(await screen.findByRole('heading', { name: 'Your profile' })).toBeInTheDocument()
    expect(backend.signIn).not.toHaveBeenCalled()
  })

  it('shows a loading message, not the sign-in form, while reading the saved session', async () => {
    const { backend } = fakeAuth(fakeSession())
    let finish: () => void = () => {}
    backend.getSession.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(fakeSession())
      }),
    )
    renderApp('/', backend)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    finish()
    expect(await screen.findByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it('sends someone already signed in from the sign-in screen to the feed', async () => {
    renderApp('/sign-in', fakeAuth(fakeSession()).backend)
    expect(await screen.findByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it('never redirects to another site after signing in', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    const { router } = renderApp('/sign-in', backend)
    await router.navigate('/sign-in', { state: { from: '//evil.example/' } })
    await user.type(await screen.findByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Feed', level: 1 })
    expect(router.state.location.pathname).toBe('/')
  })

  it('explains an email link that failed, and drops it from where to go next', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    const { router } = renderApp('/#error=access_denied&error_code=otp_expired', backend)
    expect(await screen.findByText(/That email link didn’t work/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Feed', level: 1 })
    expect(router.state.location.hash).toBe('')
  })

  it('drops a failed link from the query string too', async () => {
    const user = userEvent.setup()
    const { router } = renderApp(
      '/add?error=access_denied&error_code=otp_expired&tab=x',
      fakeAuth().backend,
    )
    expect(await screen.findByText(/That email link didn’t work/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'New dish', level: 1 })
    expect(router.state.location.search).toBe('?tab=x')
  })

  it.each([
    ['/#access_token=x&type=signup', '/', true],
    ['/add#comments', '/add#comments', false],
    ['/add?q=a%20b&flag', '/add?q=a%20b&flag', false],
  ])('after %s, goes back to %s (link notice: %s)', async (start, back, notice) => {
    const user = userEvent.setup()
    const { router } = renderApp(start, fakeAuth().backend)
    await screen.findByRole('heading', { name: 'Sign in', level: 1 })
    expect(screen.queryByText(/That email link didn’t work/) !== null).toBe(notice)
    await user.type(screen.getByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/sign-in'))
    const { pathname, search, hash } = router.state.location
    expect(pathname + search + hash).toBe(back)
  })

  it('announces the empty-form message again on each try', async () => {
    const user = userEvent.setup()
    renderApp('/sign-in', fakeAuth().backend)
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    const first = screen.getByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('alert')).not.toBe(first)
  })

  it('signs in only once while busy, and keeps the button focusable', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    let finish: () => void = () => {}
    backend.signIn.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ error: 'Something went wrong. Try again.' })
      }),
    )
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const busy = screen.getByRole('button', { name: 'Signing in…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(busy).toHaveFocus()
    await user.click(busy)
    await user.keyboard('{Enter}')
    finish()
    await screen.findByRole('alert')
    expect(backend.signIn).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Sign in' })).not.toHaveAttribute('aria-disabled')
  })

  it('shows a loading message, not the form, while reading the saved session', async () => {
    const { backend } = fakeAuth()
    backend.getSession.mockReturnValueOnce(new Promise(() => {}))
    renderApp('/sign-in', backend)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByLabelText('Email or username')).not.toBeInTheDocument()
  })

  it('lets profiles and dishes be seen without signing in', async () => {
    renderApp('/u/ada', fakeAuth().backend)
    expect(await screen.findByRole('heading', { name: 'ada' })).toBeInTheDocument()
  })

  it('links to creating an account', async () => {
    renderApp('/sign-in', fakeAuth().backend)
    expect(await screen.findByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/sign-up',
    )
  })
})

describe('signing in with a username or an emailed link', () => {
  it('signs in with a username instead of an email', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/add', backend)
    await user.type(await screen.findByLabelText('Email or username'), ' ada ')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'New dish', level: 1 })).toBeInTheDocument()
    expect(backend.signIn).toHaveBeenCalledWith('ada', 'bakes4ever')
  })

  it('shows why a username sign-in failed', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.signIn.mockResolvedValueOnce({ error: "That username and password don't match." })
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That username and password don't match.",
    )
  })

  it('switches to an emailed link, keeping a typed email, and back to a password', async () => {
    const user = userEvent.setup()
    renderApp('/sign-in', fakeAuth().backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link instead' }))
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
    expect(screen.getByLabelText('Email')).toHaveFocus()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sign in with a password instead' }))
    expect(screen.getByLabelText('Email or username')).toHaveFocus()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
  })

  it('leaves a typed username out of the link form', async () => {
    const user = userEvent.setup()
    renderApp('/sign-in', fakeAuth().backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada')
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link instead' }))
    expect(screen.getByLabelText('Email')).toHaveValue('')
  })

  it('asks for an email, not a username, before sending a link', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-in', backend)
    await user.click(await screen.findByRole('button', { name: 'Email me a sign-in link instead' }))
    await user.type(screen.getByLabelText('Email'), 'ada')
    await user.click(screen.getByRole('button', { name: 'Send link' }))
    const email = screen.getByLabelText('Email')
    expect(email).toHaveAccessibleDescription(/Enter your email address to get a sign-in link./)
    expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(email).toHaveFocus()
    expect(backend.sendSignInLink).not.toHaveBeenCalled()
  })

  it('sends a link that comes back to where they were going, and says to check email', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/add', backend)
    await user.click(await screen.findByRole('button', { name: 'Email me a sign-in link instead' }))
    await user.type(screen.getByLabelText('Email'), ' ada@example.com ')
    await user.click(screen.getByRole('button', { name: 'Send link' }))
    expect(
      await screen.findByRole('heading', { name: 'Check your email', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent(
      'If there’s an account for ada@example.com, a sign-in link is on its way. Open it on this device.',
    )
    expect(
      screen.getByText(
        'If it doesn’t arrive in a few minutes, try again later or sign in with your password.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
    expect(backend.sendSignInLink).toHaveBeenCalledWith('ada@example.com', '/add')
    await user.click(screen.getByRole('button', { name: 'Sign in with a password instead' }))
    expect(screen.getByLabelText('Email or username')).toHaveFocus()
  })

  it.each([
    'Too many tries. Wait a minute and try again.',
    'Couldn’t reach the server. Check your connection and try again.',
  ])('shows why a link couldn’t be sent (%s), and stays on the form', async (message) => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.sendSignInLink.mockResolvedValueOnce({ error: message })
    renderApp('/sign-in', backend)
    await user.click(await screen.findByRole('button', { name: 'Email me a sign-in link instead' }))
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: 'Send link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Send link' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
  })

  it('sends only one link while busy', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    let finish: () => void = () => {}
    backend.sendSignInLink.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ error: null })
      }),
    )
    renderApp('/sign-in', backend)
    await user.click(await screen.findByRole('button', { name: 'Email me a sign-in link instead' }))
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: 'Send link' }))
    const busy = screen.getByRole('button', { name: 'Sending…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    await user.click(busy)
    await user.click(screen.getByRole('button', { name: 'Sign in with a password instead' }))
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    finish()
    await screen.findByRole('heading', { name: 'Check your email', level: 1 })
    expect(backend.sendSignInLink).toHaveBeenCalledOnce()
  })

  it('doesn’t switch to a link while signing in with a password', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    let finish: () => void = () => {}
    backend.signIn.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ error: 'Something went wrong. Try again.' })
      }),
    )
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const switchButton = screen.getByRole('button', { name: 'Email me a sign-in link instead' })
    expect(switchButton).toHaveAttribute('aria-disabled', 'true')
    await user.click(switchButton)
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
    finish()
    await screen.findByRole('alert')
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(backend.sendSignInLink).not.toHaveBeenCalled()
  })

  it('goes where a returning sign-in link says, but only inside the app', async () => {
    renderApp('/sign-in?next=%2Fadd', fakeAuth(fakeSession()).backend)
    expect(await screen.findByRole('heading', { name: 'New dish', level: 1 })).toBeInTheDocument()
  })

  it('ignores a returning link that points at another site', async () => {
    const { router } = renderApp(
      '/sign-in?next=%2F%2Fevil.example',
      fakeAuth(fakeSession()).backend,
    )
    await screen.findByRole('heading', { name: 'Feed', level: 1 })
    expect(router.state.location.pathname).toBe('/')
  })

  it('explains a sign-in link that didn’t work, and offers a new one', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    const { router } = renderApp(
      '/sign-in?next=%2Fadd#error=access_denied&error_code=otp_expired',
      backend,
    )
    expect(
      await screen.findByText(
        'That sign-in link didn’t work. It may have expired or already been used. Ask for a new one.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/That email link didn’t work/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: 'Send link' }))
    await screen.findByRole('heading', { name: 'Check your email', level: 1 })
    expect(backend.sendSignInLink).toHaveBeenCalledWith('ada@example.com', '/add')
    expect(router.state.location.hash).toBe('')
    expect(router.state.location.search).toBe('')
    await user.click(screen.getByRole('button', { name: 'Sign in with a password instead' }))
    expect(screen.queryByText(/That sign-in link didn’t work/)).not.toBeInTheDocument()
  })

  it('treats link tokens that left them signed out as a failed link', async () => {
    renderApp('/sign-in#access_token=x&type=magiclink', fakeAuth().backend)
    expect(await screen.findByText(/That sign-in link didn’t work/)).toBeInTheDocument()
  })
})

describe('signing out', () => {
  it('signs out from the profile and goes to the sign-in screen', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth(fakeSession())
    const { router } = renderApp('/profile', backend)
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in', level: 1 })).toBeInTheDocument()
    expect(backend.signOut).toHaveBeenCalledOnce()
    expect(router.state.location.state).toBeNull()
  })

  it('says so when signing out fails', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth(fakeSession())
    backend.signOut.mockResolvedValueOnce({ error: 'Something went wrong. Try again.' })
    renderApp('/profile', backend)
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong.')
    expect(screen.getByRole('heading', { name: 'Your profile' })).toBeInTheDocument()
  })
})

describe('signing up', () => {
  it('sends the username with the sign-up, without asking for a name, then asks to check email', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-up', backend)
    await screen.findByRole('heading', { name: 'Create an account', level: 1 })
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
    await fillSignUp(user, { username: 'Ada_L' })
    expect(screen.getByLabelText('Username')).toHaveValue('ada_l')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(
      await screen.findByRole('heading', { name: 'Check your email', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    expect(backend.isUsernameTaken).toHaveBeenCalledWith('ada_l')
    expect(backend.signUp).toHaveBeenCalledWith({
      email: 'ada@example.com',
      password: 'bakes4ever',
      username: 'ada_l',
    })
  })

  it('goes straight to the feed when no email confirmation is needed', async () => {
    const user = userEvent.setup()
    const { backend, setSession } = fakeAuth()
    backend.signUp.mockImplementationOnce(async ({ email }) => {
      setSession(fakeSession(email))
      return { error: null, needsConfirmation: false }
    })
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it('points out each field to fix, and focuses the first one', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user, { username: 'a', email: 'not-an-email', password: 'short' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(/Use 3 to 30/)
    expect(screen.getByLabelText('Username')).toHaveFocus()
    expect(screen.getByLabelText('Username')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/name@example.com/)
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/at least 8 characters/)
    expect(backend.signUp).not.toHaveBeenCalled()
  })

  it('has the error on a field by the time it gets focus, so screen readers read it', async () => {
    const user = userEvent.setup()
    renderApp('/sign-up', fakeAuth().backend)
    const username = await screen.findByLabelText('Username')
    await fillSignUp(user, { username: 'a' })
    await user.click(screen.getByLabelText('Email'))
    const seen: (string | null)[] = []
    username.addEventListener('focus', () => {
      seen.push(username.getAttribute('aria-invalid'), username.getAttribute('aria-describedby'))
    })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(username).toHaveFocus()
    expect(seen[0]).toBe('true')
    expect(seen[1]).toMatch(/-error/)
  })

  it('moves focus to the check-email screen', async () => {
    const user = userEvent.setup()
    renderApp('/sign-up', fakeAuth().backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email', level: 1 })
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it('says when the username is taken, without signing up', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.isUsernameTaken.mockResolvedValueOnce(true)
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(/is taken/),
    )
    expect(screen.getByLabelText('Username')).toHaveFocus()
    expect(backend.signUp).not.toHaveBeenCalled()
  })

  it('shows why signing up failed', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.signUp.mockResolvedValueOnce({ error: 'Too many tries. Wait a minute and try again.' })
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries.')
  })
})

describe('checking a username as it’s typed', () => {
  it('says a free username is available once it’s typed, checking only the latest', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-up', backend)
    const username = await screen.findByLabelText('Username')
    await user.type(username, 'Adam')
    expect(screen.getByText('Checking…')).toHaveAttribute('aria-live', 'polite')
    expect(await screen.findByText('adam is available')).toHaveAttribute('aria-live', 'polite')
    expect(backend.isUsernameTaken.mock.calls).toEqual([['adam']])
    expect(username).toHaveFocus()
  })

  it('doesn’t check a username that breaks the rules', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-up', backend)
    await user.type(await screen.findByLabelText('Username'), 'ab')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(backend.isUsernameTaken).not.toHaveBeenCalled()
    expect(screen.queryByText('Checking…')).not.toBeInTheDocument()
  })

  it('says a taken username on the field, and won’t sign up until it’s changed', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.isUsernameTaken.mockImplementation(async (name) => name === 'ada')
    renderApp('/sign-up', backend)
    const username = await screen.findByLabelText('Username')
    await user.type(username, 'ada')
    await waitFor(() => expect(username).toHaveAccessibleDescription(/is taken/))
    expect(username).toHaveAttribute('aria-invalid', 'true')
    await fillSignUp(user, { username: '' })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(username).toHaveFocus()
    expect(backend.signUp).not.toHaveBeenCalled()

    await user.type(username, 'm')
    expect(await screen.findByText('adam is available')).toBeInTheDocument()
    expect(username).not.toHaveAccessibleDescription(/is taken/)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email', level: 1 })
    expect(backend.signUp).toHaveBeenCalledWith(expect.objectContaining({ username: 'adam' }))
    expect(backend.isUsernameTaken).toHaveBeenLastCalledWith('adam')
  })

  it('ignores an answer about a username that has since changed', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    let answerAda: (taken: boolean) => void = () => {}
    backend.isUsernameTaken.mockImplementation((name) =>
      name === 'ada' ? new Promise((resolve) => (answerAda = resolve)) : Promise.resolve(false),
    )
    renderApp('/sign-up', backend)
    const username = await screen.findByLabelText('Username')
    await user.type(username, 'ada')
    await waitFor(() => expect(backend.isUsernameTaken).toHaveBeenCalledWith('ada'))
    await user.type(username, 'm')
    answerAda(true)
    expect(await screen.findByText('adam is available')).toBeInTheDocument()
    expect(username).not.toHaveAccessibleDescription(/is taken/)
  })

  it('says when it couldn’t check, and leaves the decision to the check on submit', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.isUsernameTaken.mockResolvedValueOnce(null).mockResolvedValueOnce(true)
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    expect(
      await screen.findByText('Couldn’t check that username right now. You can still continue.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(/is taken/),
    )
    expect(backend.isUsernameTaken).toHaveBeenCalledTimes(2)
    expect(backend.signUp).not.toHaveBeenCalled()
  })

  it('signs up when neither check could run, since the database keeps usernames unique', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.isUsernameTaken.mockResolvedValue(null)
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    await screen.findByText('Couldn’t check that username right now. You can still continue.')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email', level: 1 })
    expect(backend.signUp).toHaveBeenCalled()
  })
})

describe('after signing up', () => {
  async function signUp(backend: ReturnType<typeof fakeAuth>['backend']) {
    const user = userEvent.setup()
    renderApp('/sign-up', backend)
    await screen.findByLabelText('Username')
    await fillSignUp(user)
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email', level: 1 })
    return user
  }

  it('says when someone took the username just before them', async () => {
    const { backend } = fakeAuth()
    backend.signUp.mockResolvedValueOnce({
      error: null,
      needsConfirmation: true,
      renamedTo: 'user_abc',
    })
    await signUp(backend)
    expect(screen.getByText(/Someone took/)).toHaveTextContent(
      'Someone took ada just before you, so your username is user_abc for now.',
    )
  })

  it('sends the email again, once a minute, with a countdown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const { backend } = fakeAuth()
      const user = await signUp(backend)
      expect(screen.queryByText(/Someone took/)).not.toBeInTheDocument()
      const resend = screen.getByRole('button', { name: 'Send again in 60s' })
      expect(resend).toHaveAttribute('aria-disabled', 'true')
      await user.click(resend)
      expect(backend.resendConfirmation).not.toHaveBeenCalled()

      vi.setSystemTime(Date.now() + 18_000)
      await screen.findByRole('button', { name: 'Send again in 42s' }, { timeout: 2000 })
      vi.setSystemTime(Date.now() + 42_000)
      await screen.findByRole('button', { name: 'Send the email again' }, { timeout: 2000 })
      expect(resend).not.toHaveAttribute('aria-disabled')
      await user.click(resend)
      expect(backend.resendConfirmation).toHaveBeenCalledWith('ada@example.com')
      expect(await screen.findByRole('status')).toHaveTextContent('Sent again. Check your inbox.')
      expect(resend).toHaveAccessibleName('Send again in 60s')
      expect(resend).toHaveFocus()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says why sending again failed, and lets them try again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const { backend } = fakeAuth()
      backend.resendConfirmation.mockResolvedValueOnce({
        error: 'Couldn’t reach the server. Check your connection and try again.',
        rateLimited: false,
      })
      const user = await signUp(backend)
      vi.setSystemTime(Date.now() + 60_000)
      const resend = await screen.findByRole(
        'button',
        { name: 'Send the email again' },
        { timeout: 2000 },
      )
      await user.click(resend)
      expect(await screen.findByRole('status')).toHaveTextContent('Couldn’t reach the server.')
      expect(resend).toHaveAccessibleName('Send the email again')
      await user.click(resend)
      expect(await screen.findByRole('status')).toHaveTextContent('Sent again.')
      expect(backend.resendConfirmation).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits another minute when Supabase says it sent one too recently', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const { backend } = fakeAuth()
      backend.resendConfirmation.mockResolvedValueOnce({
        error: 'Too many tries. Wait a minute and try again.',
        rateLimited: true,
      })
      const user = await signUp(backend)
      vi.setSystemTime(Date.now() + 60_000)
      const resend = await screen.findByRole(
        'button',
        { name: 'Send the email again' },
        { timeout: 2000 },
      )
      await user.click(resend)
      expect(await screen.findByRole('status')).toHaveTextContent('Too many tries.')
      expect(resend).toHaveAccessibleName('Send again in 60s')
      expect(resend).toHaveAttribute('aria-disabled', 'true')
      await user.click(resend)
      expect(backend.resendConfirmation).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('checkSignUp', () => {
  const good = {
    username: 'ada_l',
    email: 'ada@example.com',
    password: 'bakes4ever',
  }

  it('accepts a good form', () => {
    expect(checkSignUp(good)).toEqual({})
  })

  it.each([
    ['username', 'ab'],
    ['username', '___'],
    ['username', 'Ada'],
    ['username', 'a'.repeat(31)],
    ['email', 'ada@example'],
    ['password', 'abcdefgh'],
    ['password', '12345678'],
    ['password', 'abc123'],
  ] as const)('rejects %s %j', (field, value) => {
    expect(checkSignUp({ ...good, [field]: value })).toHaveProperty(field)
  })
})
