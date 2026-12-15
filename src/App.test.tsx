import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import App, { AppRoutes } from './App'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

describe('App', () => {
  it('shows the app name and the feed at the start', () => {
    render(<App />)
    expect(screen.getByRole('link', { name: 'Cooking with Friends' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it('has a tab bar with Feed, Add a dish and Profile', () => {
    renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Feed' }))
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Add a dish' }))
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Profile' }))
  })

  it('marks the current tab', () => {
    renderAt('/profile')
    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Feed' })).not.toHaveAttribute('aria-current')
  })

  it('moves between screens with the tab bar', async () => {
    const user = userEvent.setup()
    renderAt('/')
    await user.click(screen.getByRole('link', { name: 'Add a dish' }))
    expect(screen.getByRole('heading', { name: 'Add a dish', level: 1 })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Feed' }))
    expect(screen.getByRole('heading', { name: 'Feed', level: 1 })).toBeInTheDocument()
  })

  it.each([
    ['/add', 'Add a dish'],
    ['/profile', 'Your profile'],
    ['/u/ada', '@ada'],
    ['/p/123', 'Dish'],
    ['/nowhere', 'Page not found'],
  ])('shows the right screen at %s', (path, title) => {
    renderAt(path)
    expect(screen.getByRole('heading', { name: title, level: 1 })).toBeInTheDocument()
  })

  it('offers a way home from a missing page', () => {
    renderAt('/nowhere')
    expect(screen.getByRole('link', { name: 'Go to your feed' })).toHaveAttribute('href', '/')
  })
})
