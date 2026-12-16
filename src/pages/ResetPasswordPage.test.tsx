import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { fakeAuth, fakeSession, renderApp } from '../test/fake-auth'

describe('asking for a password reset link', () => {
  it('opens from the sign-in form with a typed email, sends the link, and says to check email', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), ' ada@example.com ')
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    expect(screen.getByRole('heading', { name: 'Reset your password', level: 1 })).toBeVisible()
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
    expect(screen.getByLabelText('Email')).toHaveFocus()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(
      await screen.findByRole('heading', { name: 'Check your email', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent(
      'If there’s an account for ada@example.com, a reset link is on its way.',
    )
    expect(
      screen.getByText(
        'If it doesn’t arrive in a few minutes, check your spam folder or try again later.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
    expect(backend.resetPassword).toHaveBeenCalledWith('ada@example.com')
    expect(backend.sendSignInLink).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(screen.getByRole('heading', { name: 'Sign in', level: 1 })).toBeInTheDocument()
    expect(screen.getByLabelText('Email or username')).toHaveFocus()
  })

  it('leaves a typed username out, and asks for an email before sending', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada')
    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    const email = screen.getByLabelText('Email')
    expect(email).toHaveValue('')
    await user.type(email, 'ada')
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(email).toHaveAccessibleDescription(/Enter your email address to get a reset link./)
    expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(email).toHaveFocus()
    expect(backend.resetPassword).not.toHaveBeenCalled()
  })

  it.each([
    'Too many tries. Wait a minute and try again.',
    'Couldn’t reach the server. Check your connection and try again.',
  ])('shows why a reset link couldn’t be sent (%s), and stays on the form', async (message) => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.resetPassword.mockResolvedValueOnce({ error: message })
    renderApp('/sign-in', backend)
    await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
    await user.type(screen.getByLabelText('Email'), 'ada@example.com')
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
  })

  it('goes back to signing in with a password', async () => {
    const user = userEvent.setup()
    renderApp('/sign-in', fakeAuth().backend)
    await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(screen.getByRole('heading', { name: 'Sign in', level: 1 })).toBeInTheDocument()
    expect(screen.getByLabelText('Email or username')).toHaveFocus()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
  })

  it('doesn’t open while signing in', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth()
    backend.signIn.mockReturnValueOnce(new Promise(() => {}))
    renderApp('/sign-in', backend)
    await user.type(await screen.findByLabelText('Email or username'), 'ada@example.com')
    await user.type(screen.getByLabelText('Password'), 'bakes4ever')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const forgot = screen.getByRole('button', { name: 'Forgot password?' })
    expect(forgot).toHaveAttribute('aria-disabled', 'true')
    await user.click(forgot)
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
  })
})

async function fillNewPassword(
  user: ReturnType<typeof userEvent.setup>,
  password: string,
  confirm = password,
) {
  await user.type(await screen.findByLabelText('New password'), password)
  if (confirm) await user.type(screen.getByLabelText('Confirm new password'), confirm)
}

describe('choosing a new password', () => {
  it('saves the new password from a reset link, then continues to the feed signed in', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth(fakeSession())
    renderApp('/reset-password', backend)
    expect(
      await screen.findByRole('heading', { name: 'Choose a new password', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent(
      'You’re changing the password for ada@example.com.',
    )
    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password')
    expect(screen.getByLabelText('Confirm new password')).toHaveAttribute(
      'autocomplete',
      'new-password',
    )
    await fillNewPassword(user, 'bakes5ever')
    await user.click(screen.getByRole('button', { name: 'Save new password' }))
    expect(
      await screen.findByRole('heading', { name: 'Password changed', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
    expect(backend.updatePassword).toHaveBeenCalledWith('bakes5ever')
    await user.click(screen.getByRole('link', { name: 'Continue to your feed' }))
    expect(await screen.findByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it('tells password managers which account to update, without showing it twice', async () => {
    renderApp('/reset-password', fakeAuth(fakeSession()).backend)
    await screen.findByLabelText('New password')
    const username = screen.getByDisplayValue('ada@example.com')
    expect(username).toHaveAttribute('autocomplete', 'username')
    expect(username).toHaveAttribute('readonly')
    expect(username).toHaveAttribute('tabindex', '-1')
    expect(username).toHaveAttribute('aria-hidden', 'true')
    expect(username.closest('form')).toBe(screen.getByLabelText('New password').closest('form'))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('says when the two passwords don’t match', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth(fakeSession())
    renderApp('/reset-password', backend)
    await fillNewPassword(user, 'bakes5ever', 'bakes6ever')
    await user.click(screen.getByRole('button', { name: 'Save new password' }))
    const confirm = screen.getByLabelText('Confirm new password')
    expect(confirm).toHaveAccessibleDescription(/These passwords don’t match/)
    expect(confirm).toHaveAttribute('aria-invalid', 'true')
    expect(confirm).toHaveFocus()
    expect(backend.updatePassword).not.toHaveBeenCalled()
  })

  it('checks the password rule first', async () => {
    const user = userEvent.setup()
    const { backend } = fakeAuth(fakeSession())
    renderApp('/reset-password', backend)
    await fillNewPassword(user, 'short', '')
    await user.click(screen.getByRole('button', { name: 'Save new password' }))
    const password = screen.getByLabelText('New password')
    expect(password).toHaveAccessibleDescription(/Use at least 8 characters/)
    expect(password).toHaveFocus()
    expect(screen.getByLabelText('Confirm new password')).not.toHaveAttribute('aria-invalid')
    expect(backend.updatePassword).not.toHaveBeenCalled()
  })

  it.each([
    'That’s already your password. Choose a different one.',
    'Choose a stronger password: at least 8 characters, with letters and numbers.',
    'Couldn’t reach the server. Check your connection and try again.',
    'Sign out, then use Forgot password? to get a reset link.',
  ])('shows why the password wasn’t saved (%s), and stays on the form', async (message) => {
    const user = userEvent.setup()
    const { backend } = fakeAuth(fakeSession())
    backend.updatePassword.mockResolvedValueOnce({ error: message, expired: false })
    renderApp('/reset-password', backend)
    await fillNewPassword(user, 'bakes5ever')
    await user.click(screen.getByRole('button', { name: 'Save new password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByLabelText('New password')).toHaveValue('bakes5ever')
  })

  it('says when the reset link expired before saving, and offers a new one', async () => {
    const user = userEvent.setup()
    const { backend, setSession } = fakeAuth(fakeSession())
    backend.updatePassword.mockImplementationOnce(async () => {
      setSession(null)
      return { error: 'This reset link has expired. Ask for a new one.', expired: true }
    })
    renderApp('/reset-password', backend)
    await fillNewPassword(user, 'bakes5ever')
    await user.click(screen.getByRole('button', { name: 'Save new password' }))
    expect(
      await screen.findByRole('heading', { name: 'Reset link expired', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent(
      'This reset link has expired. Ask for a new one.',
    )
    expect(screen.getByRole('main')).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Ask for a new reset link' }))
    expect(
      await screen.findByRole('heading', { name: 'Reset your password', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeInTheDocument()
  })

  it.each(['/reset-password', '/reset-password#error=access_denied&error_code=otp_expired'])(
    'explains an expired link at %s instead of sending to sign in',
    async (path) => {
      const { router } = renderApp(path, fakeAuth().backend)
      expect(
        await screen.findByRole('heading', { name: 'Reset link expired', level: 1 }),
      ).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/reset-password')
      expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute(
        'href',
        '/sign-in',
      )
    },
  )

  it('goes to choosing a new password when a reset link lands somewhere else', async () => {
    const { backend, recover } = fakeAuth(fakeSession())
    const { router } = renderApp('/', backend)
    await screen.findByRole('heading', { name: 'Feed', level: 1 })
    act(() => recover())
    expect(
      await screen.findByRole('heading', { name: 'Choose a new password', level: 1 }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/reset-password')
  })

  it('shows a loading message while reading the saved session', async () => {
    const { backend } = fakeAuth()
    backend.getSession.mockReturnValueOnce(new Promise(() => {}))
    renderApp('/reset-password', backend)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByText(/expired/)).not.toBeInTheDocument()
  })
})
