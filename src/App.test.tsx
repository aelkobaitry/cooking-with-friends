import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import App, { routes } from './App'

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(<RouterProvider router={router} />)
}

describe('App', () => {
  it('shows the app name and the feed at the start', () => {
    render(<App />)
    expect(screen.getByRole('link', { name: 'Cooking with Friends' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it('has a tab bar with Feed, Add a dish and Profile', () => {
    renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Feed' }))
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Add a dish' }))
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Profile' }))
  })

  it('marks the current tab, and only that one', () => {
    renderAt('/profile')
    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Feed' })).not.toHaveAttribute('aria-current')
  })

  it("doesn't mark Feed as current on other screens", () => {
    renderAt('/u/ada')
    expect(screen.getByRole('link', { name: 'Feed' })).not.toHaveAttribute('aria-current')
  })

  it('moves between screens with the tab bar, and focuses the new screen', async () => {
    const user = userEvent.setup()
    renderAt('/')
    expect(screen.getByRole('main')).not.toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Add a dish' }))
    expect(screen.getByRole('heading', { name: 'Add a dish', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Feed' }))
    expect(screen.getByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it.each([
    ['/add', 'Add a dish'],
    ['/profile', 'Your profile'],
    ['/u/ada', '@ada'],
    ['/p/123', 'Dish'],
    ['/nowhere', 'Page not found'],
  ])('shows the right screen and page title at %s', async (path, title) => {
    renderAt(path)
    expect(screen.getByRole('heading', { name: title, level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe(`${title} · Cooking with Friends`))
  })

  it('offers a way home from a missing page', () => {
    renderAt('/nowhere')
    expect(screen.getByRole('link', { name: 'Go to your feed' })).toHaveAttribute('href', '/')
  })

  it('has a skip link to the main content', () => {
    renderAt('/')
    const skip = screen.getByRole('link', { name: 'Skip to content' })
    const target = document.querySelector(skip.getAttribute('href')!)
    expect(target).toBe(screen.getByRole('main'))
    expect(target).toHaveAttribute('tabindex', '-1')
  })
})
