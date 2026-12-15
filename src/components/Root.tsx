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
    // #error=access_denied&error_code=otp_expired (or in the query string with
    // the PKCE flow). Say so on the sign-in screen, and don't come back to it
    // (or to any tokens) afterwards.
    // A link with tokens that still left them signed out counts as failed too.
    const hash = new URLSearchParams(location.hash.slice(1))
    const search = new URLSearchParams(location.search)
    const queryError = search.has('error') || search.has('error_code')
    const linkError =
      hash.has('error') || hash.has('error_code') || hash.has('access_token') || queryError
    let query = location.search
    if (queryError) {
      for (const key of ['error', 'error_code', 'error_description']) search.delete(key)
      const rest = search.toString()
      query = rest ? `?${rest}` : ''
    }
    const from = location.pathname + query + (linkError ? '' : location.hash)
    return <Navigate to="/sign-in" replace state={{ from, linkError }} />
  }
  return <Outlet />
}
