import { Link, useLocation, useNavigate } from 'react-router'

/**
 * Back where you came from, or to `fallback` when the page was opened directly
 * (from a shared link, say), where going back would leave the app.
 */
export function BackLink({ fallback }: { fallback: { to: string; label: string } }) {
  const location = useLocation()
  // In the browser, react-router keeps its place in the history as idx. At 0 there's
  // no page of this app behind this one (it was opened directly, or replaced the
  // first page). Without it (as in tests), the first page has the key "default".
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  const canGoBack = typeof idx === 'number' ? idx > 0 : location.key !== 'default'
  const navigate = useNavigate()
  const icon = (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M15 5l-7 7 7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
  if (canGoBack) {
    return (
      <button className="icon-button" type="button" aria-label="Back" onClick={() => navigate(-1)}>
        {icon}
      </button>
    )
  }
  return (
    <Link className="icon-button" to={fallback.to} aria-label={fallback.label}>
      {icon}
    </Link>
  )
}
