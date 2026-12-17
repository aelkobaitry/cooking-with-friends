import { Link, NavLink, Outlet, useMatch } from 'react-router'
import { PotDoodle } from './Doodles'
import { HomeIcon, PersonIcon, PlusIcon, SearchIcon } from './Icons'

export function Layout() {
  const onFeed = useMatch('/')
  return (
    <div className="app">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="app-header">
        <Link to="/" className="app-name">
          <PotDoodle className="app-mark" size={34} />
          Cooking with Friends
        </Link>
        {onFeed && (
          <Link to="/people" className="icon-button header-action" aria-label="Find people">
            <SearchIcon />
          </Link>
        )}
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
