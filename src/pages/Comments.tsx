import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { EmptyState } from '../components/EmptyState'
import { useAuth } from '../lib/auth'
import type { DataBackend, PostComment, PostDetail } from '../lib/data'
import { useLoad } from '../lib/data-context'
import { timeAgo } from '../lib/time'
import { Avatar, Loading, Retry } from './ProfilePages'

export function Comments({ post, data }: { post: PostDetail; data: DataBackend }) {
  const { user } = useAuth()
  const load = useCallback(() => data.comments(post.id), [data, post.id])
  const loaded = useLoad(load)
  const [added, setAdded] = useState<PostComment[]>([])
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [announce, setAnnounce] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const bar = useRef<HTMLDivElement>(null)

  // The page keeps room for the fixed bar, which grows when it shows an error.
  useEffect(() => {
    const element = bar.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const observer = new ResizeObserver(() => {
      root.style.setProperty('--comment-bar-height', `${element.offsetHeight}px`)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--comment-bar-height')
    }
  }, [])

  let shown: PostComment[] | null = null
  if (loaded.status === 'done') {
    const ids = new Set(loaded.value.map((comment) => comment.id))
    shown = [...loaded.value, ...added.filter((comment) => !ids.has(comment.id))].filter(
      (comment) => !removed.has(comment.id),
    )
  }
  const count = shown ? shown.length : post.commentCount + added.length

  const reload = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    reload.current = loaded.status === 'done' ? loaded.reload : undefined
  })

  const posted = (comment: PostComment) => {
    flushSync(() => {
      setAdded((list) => [...list, comment])
      setAnnounce('Comment posted')
    })
    document.getElementById(`comment-${comment.id}`)?.scrollIntoView({ block: 'nearest' })
  }

  const deleted = (id: string) => {
    flushSync(() => setAnnounce(''))
    flushSync(() => {
      setRemoved((ids) => new Set(ids).add(id))
      setAnnounce('Comment deleted')
    })
    heading.current?.focus()
  }

  return (
    <section className="post-section comments" id="comments" aria-labelledby="post-comments">
      <h2 className="post-section-title" id="post-comments" ref={heading} tabIndex={-1}>
        Comments <span className="comments-count">{count}</span>
      </h2>
      {loaded.status === 'loading' && <Loading />}
      {loaded.status === 'error' && (
        <Retry message="Couldn’t load the comments." retry={loaded.retry} />
      )}
      {shown && shown.length === 0 && (
        <EmptyState doodle="spoon" small>
          <p className="muted comments-empty">No comments yet.</p>
        </EmptyState>
      )}
      {shown && shown.length > 0 && (
        <ul
          className="comment-list"
          // Safari drops list semantics once the bullets are styled away.
          // oxlint-disable-next-line jsx-a11y/no-redundant-roles
          role="list"
        >
          {shown.map((comment) => (
            <CommentRow
              key={comment.id}
              comment={comment}
              data={data}
              isMine={comment.author.id === user?.id}
              onDeleted={deleted}
            />
          ))}
        </ul>
      )}
      <p className="visually-hidden" aria-live="polite">
        {announce}
      </p>
      <div className="comment-bar" ref={bar}>
        <CommentForm
          postId={post.id}
          data={data}
          onPosted={posted}
          onStart={() => setAnnounce('')}
          onUnsure={() => reload.current?.()}
        />
      </div>
    </section>
  )
}

function CommentRow({
  comment,
  data,
  isMine,
  onDeleted,
}: {
  comment: PostComment
  data: DataBackend
  isMine: boolean
  onDeleted: (id: string) => void
}) {
  const { author } = comment
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = useRef<HTMLFieldSetElement>(null)
  const start = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  const question = useId()

  useEffect(() => {
    if (confirming) ask.current?.focus()
    else if (refocus.current) {
      refocus.current = false
      start.current?.focus()
    }
  }, [confirming])

  async function remove() {
    if (busy) return
    setBusy(true)
    flushSync(() => setError(null))
    const result = await data.deleteComment(comment.id)
    setBusy(false)
    if (result.error) {
      setError(result.error)
      return
    }
    onDeleted(comment.id)
  }

  const profile = `/u/${author.username}`
  return (
    <li className="comment" id={`comment-${comment.id}`}>
      {/* The name next to it is the same link, so this one stays out of the tab order. */}
      <Link className="comment-avatar" to={profile} tabIndex={-1} aria-hidden="true">
        <Avatar profile={author} data={data} size={32} />
      </Link>
      <div className="comment-text">
        <Link className="comment-author" to={profile}>
          {author.username}
        </Link>{' '}
        <time className="comment-when" dateTime={comment.createdAt}>
          {timeAgo(comment.createdAt)}
        </time>
        <div className="comment-body">{comment.body}</div>
        {isMine && !confirming && (
          <button
            className="comment-action"
            type="button"
            ref={start}
            aria-label="Delete your comment"
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
        )}
        {isMine && confirming && (
          <fieldset className="comment-confirm" aria-labelledby={question} ref={ask} tabIndex={-1}>
            <p className="comment-confirm-text" id={question}>
              Delete this comment?
            </p>
            <div className="comment-confirm-buttons">
              <button
                className="button button-small button-danger"
                type="button"
                aria-disabled={busy || undefined}
                onClick={() => void remove()}
              >
                {busy ? 'Deleting…' : 'Delete'}
              </button>
              <button
                className="button button-small button-quiet"
                type="button"
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (busy) return
                  setError(null)
                  refocus.current = true
                  setConfirming(false)
                }}
              >
                Keep
              </button>
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </fieldset>
        )}
      </div>
    </li>
  )
}

function CommentForm({
  postId,
  data,
  onPosted,
  onStart,
  onUnsure,
}: {
  postId: string
  data: DataBackend
  onPosted: (comment: PostComment) => void
  onStart: () => void
  onUnsure: () => void
}) {
  const { status } = useAuth()
  const { pathname, search } = useLocation()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Enter and a click can both submit before busy shows.
  const posting = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const errorId = useId()

  if (status === 'loading') return null
  if (status !== 'signed-in') {
    return (
      <Link
        className="button button-quiet comment-sign-in"
        to="/sign-in"
        state={{ from: `${pathname}${search}#comments` }}
      >
        Sign in to comment
      </Link>
    )
  }

  const empty = text.trim() === ''

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (posting.current || empty) return
    posting.current = true
    setBusy(true)
    onStart()
    // Clear first so screen readers announce the same message again.
    flushSync(() => setError(null))
    const result = await data.addComment(postId, text)
    posting.current = false
    setBusy(false)
    if (result.error !== null) {
      setError(result.error)
      if (result.posted === true) setText('')
      if (result.posted) onUnsure()
      input.current?.focus()
      return
    }
    setText('')
    onPosted(result.comment)
    input.current?.focus()
  }

  return (
    <form className="comment-form" onSubmit={submit} noValidate>
      {error && (
        <p className="form-error comment-error" id={errorId} role="alert">
          {error}
        </p>
      )}
      <div className="comment-compose">
        <label className="visually-hidden" htmlFor={inputId}>
          Add a comment
        </label>
        <input
          className="comment-input"
          id={inputId}
          ref={input}
          type="text"
          placeholder="Add a comment…"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={1000}
          value={text}
          readOnly={busy}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => setText(event.target.value)}
        />
        <button
          className="button comment-post"
          type="submit"
          aria-disabled={empty || busy || undefined}
        >
          {busy ? 'Posting…' : 'Post'}
        </button>
      </div>
    </form>
  )
}
