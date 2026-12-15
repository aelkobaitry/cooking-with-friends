import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { HomeIcon, PersonIcon, PlusIcon } from './Icons'

/** The frame around every screen: the app name on top and the tab bar at the bottom. */
export function Layout() {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const firstPath = useRef(pathname)

  // After moving to another screen, put focus on the new screen so screen
  // readers announce it. Not on first load, so the page doesn't jump.
  useEffect(() => {
    if (pathname !== firstPath.current) {
      firstPath.current = ''
      main.current?.focus({ preventScroll: true })
    }
  }, [pathname])

  return (
    <div className="app">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="app-header">
        <Link to="/" className="app-name">
          Cooking with Friends
        </Link>
      </header>
      <main id="content" ref={main} className="app-main" tabIndex={-1}>
        <Outlet />
      </main>
      <nav className="tab-bar" aria-label="Main">
        <NavLink to="/" end className="tab">
          <HomeIcon />
          Feed
        </NavLink>
        <NavLink to="/add" className="tab-add" aria-label="Add a dish">
          <PlusIcon />
        </NavLink>
        <NavLink to="/profile" className="tab">
          <PersonIcon />
          Profile
        </NavLink>
      </nav>
      <ScrollRestoration />
    </div>
  )
}
