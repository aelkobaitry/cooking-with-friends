import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import App from './App'
import { fakeAuth, fakeSession, renderApp } from './test/fake-auth'

// As if there were no .env, even on a machine that has one.
vi.mock('./lib/supabase', () => ({
  isSupabaseConfigured: false,
  getSupabase: () => {
    throw new Error('Supabase is not configured in tests.')
  },
}))

/** The app at `path`, signed in. */
function renderSignedIn(path: string) {
  return renderApp(path, fakeAuth(fakeSession()).backend)
}

describe('App', () => {
  it('asks to sign in, and says sign-in is not set up, without Supabase settings', async () => {
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Sign in', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Sign-in isn’t set up yet')
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled()
  })

  it('shows the app name and the feed when signed in', async () => {
    renderSignedIn('/')
    expect(await screen.findByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Cooking with Friends' })).toHaveAttribute('href', '/')
  })

  it('has a tab bar with Feed, Add a dish and Profile', async () => {
    renderSignedIn('/')
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Feed' }))
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Add a dish' }))
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Profile' }))
  })

  it('marks the current tab, and only that one', async () => {
    renderSignedIn('/profile')
    await screen.findByRole('heading', { name: 'Your profile' })
    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Feed' })).not.toHaveAttribute('aria-current')
  })

  it("doesn't mark Feed as current on other screens", async () => {
    renderSignedIn('/u/ada')
    await screen.findByRole('heading', { name: '@ada' })
    expect(screen.getByRole('link', { name: 'Feed' })).not.toHaveAttribute('aria-current')
  })

  it('moves between screens with the tab bar, and focuses each new screen', async () => {
    const user = userEvent.setup()
    renderSignedIn('/')
    await screen.findByRole('heading', { name: 'Feed', level: 1 })
    expect(screen.getByRole('main')).not.toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Add a dish' }))
    expect(screen.getByRole('heading', { name: 'Add a dish', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Feed' }))
    expect(screen.getByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it("doesn't move focus when only the query string changes", async () => {
    const { router } = renderSignedIn('/')
    await screen.findByRole('heading', { name: 'Feed', level: 1 })
    screen.getByRole('link', { name: 'Feed' }).focus()
    await router.navigate('/?sort=new')
    expect(screen.getByRole('link', { name: 'Feed' })).toHaveFocus()
  })

  it.each([
    ['/add', 'Add a dish'],
    ['/profile', 'Your profile'],
    ['/u/ada', '@ada'],
    ['/p/123', 'Dish'],
    ['/nowhere', 'Page not found'],
  ])('shows the right screen and page title at %s', async (path, title) => {
    renderSignedIn(path)
    expect(await screen.findByRole('heading', { name: title, level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe(`${title} · Cooking with Friends`))
  })

  it('offers a way home from a missing page', async () => {
    renderSignedIn('/nowhere')
    expect(await screen.findByRole('link', { name: 'Go to your feed' })).toHaveAttribute(
      'href',
      '/',
    )
  })

  it('has a skip link to the main content', async () => {
    renderSignedIn('/')
    const skip = await screen.findByRole('link', { name: 'Skip to content' })
    const target = document.querySelector(skip.getAttribute('href')!)
    expect(target).toBe(screen.getByRole('main'))
    expect(target).toHaveAttribute('tabindex', '-1')
  })
})
