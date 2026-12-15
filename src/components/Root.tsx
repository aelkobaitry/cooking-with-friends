import { useEffect, useRef } from 'react'
import { Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { useAuth } from '../lib/auth'

/**
 * The top of every route, around both the tabbed screens and the sign-in screens.
 * It stays mounted when moving between the two, so scroll restoration and focus
 * handling keep working.
 */
export function Root() {
  const { pathname } = useLocation()
  const firstPath = useRef(pathname)

  // After moving to another screen, put focus on the new screen so screen
  // readers announce it. Not on first load, so the page doesn't jump.
  useEffect(() => {
    if (pathname !== firstPath.current) {
      firstPath.current = ''
      document.getElementById('content')?.focus({ preventScroll: true })
    }
  }, [pathname])

  return (
    <>
      <Outlet />
      <ScrollRestoration />
    </>
  )
}

/** Shows its screens only to someone signed in; sends everyone else to sign in first. */
export function RequireAuth() {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') {
    return <output className="muted loading">Loading…</output>
  }
  if (status !== 'signed-in') {
    // An email link that failed lands here with the reason in the hash, e.g.
    // #error=access_denied&error_code=otp_expired. Say so on the sign-in screen,
    // and don't come back to that hash (or to any tokens) afterwards.
    const hash = new URLSearchParams(location.hash.slice(1))
    const linkError = hash.has('error') || hash.has('error_code')
    const keepHash = !linkError && !hash.has('access_token')
    const from = location.pathname + location.search + (keepHash ? location.hash : '')
    return <Navigate to="/sign-in" replace state={{ from, linkError }} />
  }
  return <Outlet />
}
