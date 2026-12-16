import { useEffect, useRef } from 'react'
import { Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { useAuth } from '../lib/auth'

// Stays mounted across tabbed and sign-in screens, which scroll restoration and focus need.
export function Root() {
  const { pathname } = useLocation()
  const firstPath = useRef(pathname)

  // Focus the new screen so screen readers announce it; not on first load, so the page won't jump.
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

export function RequireAuth() {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') {
    return <output className="muted loading">Loading…</output>
  }
  if (status !== 'signed-in') {
    // Supabase puts a failed email link's error in the hash (query with PKCE), e.g. otp_expired;
    // tokens that still left them signed out count as failed. Never return to either afterwards.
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
