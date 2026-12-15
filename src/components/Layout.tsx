import { Link, NavLink, Outlet } from 'react-router'
import { HomeIcon, PersonIcon, PlusIcon } from './Icons'

/** The frame around every screen: the app name on top and the tab bar at the bottom. */
export function Layout() {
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
      <main id="content" className="app-main" tabIndex={-1}>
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
    </div>
  )
}
