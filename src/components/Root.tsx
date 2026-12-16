import { useEffect, useRef } from 'react'
import { Navigate, Outlet, ScrollRestoration, useLocation, useNavigate } from 'react-router'
import { emailLinkFailed, useAuth } from '../lib/auth'

// Stays mounted across tabbed and sign-in screens, which scroll restoration and focus need.
export function Root() {
  const { pathname } = useLocation()
  const firstPath = useRef(pathname)
  const { backend } = useAuth()
  const navigate = useNavigate()

  // A reset link lands on the Site URL instead when /reset-password isn't an allowed Redirect URL.
  useEffect(
    () => backend?.onPasswordRecovery(() => navigate('/reset-password', { replace: true })),
    [backend, navigate],
  )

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
    // Never return to a failed email link afterwards.
    const linkError = emailLinkFailed(location)
    const search = new URLSearchParams(location.search)
    const queryError = search.has('error') || search.has('error_code')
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
