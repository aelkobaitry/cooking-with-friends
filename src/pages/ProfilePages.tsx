import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Field, TextAreaField } from '../components/Field'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import type { Category, DataBackend, Profile, ProfileStats } from '../lib/data'
import { useData, useLoad } from '../lib/data-context'
import { makeAvatar, PhotoError, photoProblem } from '../lib/photos'
import { dishMeta, rankDishes, type RankedDish } from '../lib/rankings'
import {
  BIO_MAX,
  bioProblem,
  charLength,
  nameProblem,
  USERNAME_RULE,
  usernameProblem,
} from '../lib/sign-up-rules'

const TITLE_SUFFIX = ' · Cooking with Friends'

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words
  return letters.map((word) => [...word][0]?.toUpperCase() ?? '').join('')
}

export function Avatar({
  profile,
  data,
  size = 76,
}: {
  profile: Pick<Profile, 'displayName' | 'avatarPath'>
  data: DataBackend
  size?: number
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.37) }
  if (profile.avatarPath) {
    // Decorative: the name always sits next to it.
    return <img className="avatar" src={data.avatarUrl(profile.avatarPath)} alt="" style={style} />
  }
  return (
    <span className="avatar avatar-initials" aria-hidden="true" style={style}>
      {initials(profile.displayName)}
    </span>
  )
}

/** A dish's score in a ring, coloured like the designs: herb for 8+, amber for 7+, tomato below. */
export function ScoreBadge({ score }: { score: number }) {
  const tone = score >= 8 ? 'score-high' : score >= 7 ? 'score-mid' : 'score-low'
  return (
    <span className={`score-ring ${tone}`}>
      <span className="visually-hidden">Score </span>
      {score.toFixed(1)}
    </span>
  )
}

export function Retry({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="notice">
      <p className="notice-text" role="alert">
        {message}
      </p>
      <button className="button button-quiet" type="button" onClick={retry}>
        Try again
      </button>
    </div>
  )
}

export function Loading() {
  return <output className="loading muted">Loading…</output>
}

export function NoData() {
  return (
    <output className="notice">
      Nothing can load yet. The Supabase settings are missing (see the README).
    </output>
  )
}

/** Dishes, followers and following. The last two open their lists. */
function Stats({ stats, username }: { stats: ProfileStats; username: string }) {
  const items: [number, string, string, string | null][] = [
    [stats.dishes, 'dish', 'dishes', null],
    [stats.followers, 'follower', 'followers', `/u/${username}/followers`],
    [stats.following, 'following', 'following', `/u/${username}/following`],
  ]
  return (
    <ul className="stats">
      {items.map(([n, one, many, to]) => {
        const body = (
          <>
            <span className="stat-number">{n}</span>{' '}
            <span className="stat-label">{n === 1 ? one : many}</span>
          </>
        )
        return (
          <li key={many} className="stat">
            {to ? (
              <Link className="stat-link" to={to}>
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Follow or unfollow someone else. Signed out, it offers to sign in and comes
 * back here afterwards.
 */
export function FollowButton({
  profile,
  data,
  onChange,
}: {
  profile: Profile
  data: DataBackend
  onChange: () => void
}) {
  const { user, status } = useAuth()
  const { pathname, search } = useLocation()
  const userId = user?.id ?? null
  const load = useCallback(
    () => (userId ? data.isFollowing(userId, profile.id) : Promise.resolve(false)),
    [data, userId, profile.id],
  )
  const loaded = useLoad(userId ? load : null)
  // What you changed it to here, for this person and this signed-in account.
  const key = `${userId}:${profile.id}`
  const [changed, setChanged] = useState<{ key: string; following: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState('')

  // Until we know who's signed in, show nothing rather than a sign-in link that may be wrong.
  if (status === 'loading') return null
  if (!userId) {
    return (
      <Link className="button" to="/sign-in" state={{ from: pathname + search }}>
        Sign in to follow
      </Link>
    )
  }
  if (loaded.status === 'loading') return null
  if (loaded.status === 'error') {
    return (
      <Retry
        message={`Couldn’t check whether you follow ${profile.displayName}.`}
        retry={loaded.retry}
      />
    )
  }
  const following = changed?.key === key ? changed.following : loaded.value

  async function toggle() {
    if (busy || !userId) return
    setBusy(true)
    setError(null)
    setSaid('')
    const result = following
      ? await data.unfollow(userId, profile.id)
      : await data.follow(userId, profile.id)
    setBusy(false)
    if (result.error) {
      setError(result.error)
      return
    }
    setChanged({ key, following: !following })
    setSaid(
      following
        ? `You unfollowed ${profile.displayName}.`
        : `You’re following ${profile.displayName}.`,
    )
    onChange()
  }

  return (
    <div className="follow">
      <button
        className={following ? 'button button-quiet' : 'button'}
        type="button"
        onClick={toggle}
        aria-disabled={busy || undefined}
      >
        {following ? 'Unfollow' : 'Follow'}
      </button>
      <output className="visually-hidden">{said}</output>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** Mains, Desserts, Drinks: one tab per category, kept in the address as ?cat=. */
function CategoryTabs({
  categories,
  selected,
  onSelect,
  panelId,
}: {
  categories: Category[]
  selected: string
  onSelect: (slug: string) => void
  panelId: string
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = categories.length - 1
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null
    if (next === null) return
    event.preventDefault()
    onSelect(categories[next].slug)
    tabs.current[next]?.focus()
  }

  return (
    <div className="tabs" role="tablist" aria-label="Category">
      {categories.map((category, index) => {
        const isSelected = category.slug === selected
        return (
          <button
            key={category.slug}
            ref={(element) => {
              tabs.current[index] = element
            }}
            type="button"
            role="tab"
            id={`tab-${category.slug}`}
            className="tab-button"
            aria-selected={isSelected}
            aria-controls={panelId}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(category.slug)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {category.name}
          </button>
        )
      })}
    </div>
  )
}

function DishRow({
  dish,
  rank,
  isMe,
  data,
}: {
  dish: RankedDish
  rank?: number
  isMe: boolean
  data: DataBackend
}) {
  const meta = dishMeta(dish, { isMine: isMe })
  // Your own dish with no score yet gets a way to rank it, beside the row.
  const rankLink = isMe && dish.score === null && dish.postId ? `/p/${dish.postId}/rank` : null
  const content = (
    <>
      {rank !== undefined && (
        <span className="rank-number">
          <span className="visually-hidden">Number </span>
          {rank}
        </span>
      )}
      {dish.thumbPath ? (
        <img className="rank-thumb" src={data.photoUrl(dish.thumbPath)} alt="" loading="lazy" />
      ) : (
        <span className="rank-thumb rank-thumb-empty" aria-hidden="true" />
      )}
      <span className="rank-text">
        <span className="rank-name">{dish.name}</span>
        {meta && <span className="rank-meta">{meta}</span>}
      </span>
      {dish.score !== null ? (
        <ScoreBadge score={dish.score} />
      ) : rankLink ? (
        <span className="rank-action-space" aria-hidden="true" />
      ) : (
        <span className="rank-meta">No score yet</span>
      )}
    </>
  )
  return (
    <li className={rankLink ? 'rank-item' : undefined}>
      {dish.postId ? (
        <Link className="rank-row" to={`/p/${dish.postId}`}>
          {content}
        </Link>
      ) : (
        <div className="rank-row">{content}</div>
      )}
      {rankLink && (
        <Link
          className="button button-quiet rank-row-action"
          to={rankLink}
          aria-label={`Rank it: ${dish.name}`}
        >
          Rank it
        </Link>
      )}
    </li>
  )
}

function Rankings({ profile, isMe, data }: { profile: Profile; isMe: boolean; data: DataBackend }) {
  const [params, setParams] = useSearchParams()
  const load = useCallback(
    () => Promise.all([data.categories(), data.dishesOf(profile.id)]),
    [data, profile.id],
  )
  const loaded = useLoad(load)
  const panelId = 'rankings-panel'

  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return <Retry message="Couldn’t load the rankings." retry={loaded.retry} />
  }
  const [categories, dishes] = loaded.value
  if (categories.length === 0) return null

  // The category in the address, else the first one with dishes, else the first.
  const wanted = params.get('cat')
  const selected =
    categories.find((c) => c.slug === wanted)?.slug ??
    categories.find((c) => dishes.some((d) => d.category === c.slug))?.slug ??
    categories[0].slug
  const category = categories.find((c) => c.slug === selected)!
  const { ranked, unranked } = rankDishes(dishes, selected)

  return (
    <section className="rankings" aria-labelledby="rankings-heading">
      <h2 id="rankings-heading" className="section-title">
        {isMe ? 'My rankings' : 'Rankings'}
      </h2>
      <CategoryTabs
        categories={categories}
        selected={selected}
        panelId={panelId}
        onSelect={(slug) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current)
              next.set('cat', slug)
              return next
            },
            { replace: true, preventScrollReset: true },
          )
        }
      />
      <div id={panelId} role="tabpanel" aria-labelledby={`tab-${selected}`} tabIndex={0}>
        {ranked.length === 0 && unranked.length === 0 ? (
          <p className="muted empty">
            No {category.name.toLowerCase()} yet.
            {isMe && (
              <>
                {' '}
                <Link to="/add">Add a dish</Link>
              </>
            )}
          </p>
        ) : (
          <>
            {ranked.length > 0 && (
              <ol className="rank-list">
                {ranked.map((dish, i) => (
                  <DishRow key={dish.id} dish={dish} rank={i + 1} isMe={isMe} data={data} />
                ))}
              </ol>
            )}
            {unranked.length > 0 && (
              <>
                <h3 className="subsection-title">Not ranked yet</h3>
                <ul className="rank-list">
                  {unranked.map((dish) => (
                    <DishRow key={dish.id} dish={dish} isMe={isMe} data={data} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function ProfileView({
  profile,
  isMe,
  data,
}: {
  profile: Profile
  isMe: boolean
  data: DataBackend
}) {
  const load = useCallback(() => data.profileStats(profile.id), [data, profile.id])
  const stats = useLoad(load)
  return (
    <div className="profile">
      <title>{`${profile.displayName} (@${profile.username})${TITLE_SUFFIX}`}</title>
      <div className="profile-head">
        <Avatar profile={profile} data={data} />
        <div className="profile-names">
          <h1 className="profile-name">{profile.displayName}</h1>
          <p className="profile-username">@{profile.username}</p>
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
        </div>
      </div>
      {stats.status === 'done' && <Stats stats={stats.value} username={profile.username} />}
      {stats.status === 'error' && (
        <Retry message="Couldn’t load the counts." retry={stats.retry} />
      )}
      {isMe ? (
        <Link className="button button-quiet" to="/profile/edit">
          Edit profile
        </Link>
      ) : (
        <FollowButton
          profile={profile}
          data={data}
          onChange={stats.status === 'done' ? stats.reload : () => {}}
        />
      )}
      <Rankings profile={profile} isMe={isMe} data={data} />
      {isMe && <SignOut />}
    </div>
  )
}

function SignOut() {
  const { backend } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function signOut() {
    if (!backend || busy) return
    setBusy(true)
    setError(null)
    const result = await backend.signOut()
    setBusy(false)
    if (result.error) setError(result.error)
    else navigate('/sign-in', { replace: true })
  }

  return (
    <div className="sign-out">
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="button button-quiet"
        type="button"
        onClick={signOut}
        aria-disabled={busy || undefined}
      >
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    </div>
  )
}

/** Someone's public profile, at /u/:username. */
export function ProfilePage() {
  const { username = '' } = useParams()
  const data = useData()
  const { user } = useAuth()
  const load = useCallback(
    () => (data ? data.profileByUsername(username) : Promise.resolve(null)),
    [data, username],
  )
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title={`@${username}`}>
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title={`@${username}`}>
        <Retry message="Couldn’t load this profile." retry={loaded.retry} />
      </Screen>
    )
  }
  if (!loaded.value) {
    return (
      <Screen title="Profile not found">
        <p className="muted">
          No one here goes by @{username}. <Link to="/">Go to your feed</Link>
        </p>
      </Screen>
    )
  }
  return <ProfileView profile={loaded.value} isMe={loaded.value.id === user?.id} data={data} />
}

/** Your own profile, at /profile. */
export function MyProfilePage() {
  const data = useData()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const load = useCallback(
    () => (data ? data.profileById(userId) : Promise.resolve(null)),
    [data, userId],
  )
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title="Your profile">
        <NoData />
        <SignOut />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="Your profile">
        <Retry message="Couldn’t load your profile." retry={loaded.retry} />
      </Screen>
    )
  }
  if (!loaded.value) {
    // The sign-up trigger couldn't make one; let them make it now.
    return (
      <Screen title="Your profile">
        <p>Your profile isn’t set up yet.</p>
        <Link className="button" to="/profile/edit">
          Set up your profile
        </Link>
        <SignOut />
      </Screen>
    )
  }
  return <ProfileView profile={loaded.value} isMe data={data} />
}

function bioHint(left: number) {
  const count = (n: number) => `${n} character${n === 1 ? '' : 's'}`
  return left >= 0 ? `${count(left)} left.` : `${count(-left)} too many.`
}

type EditField = 'displayName' | 'username' | 'bio' | 'avatar'
type EditErrors = Partial<Record<EditField, string>>
const FIELD_NAMES: [EditField, string][] = [
  ['avatar', 'avatar'],
  ['displayName', 'name'],
  ['username', 'username'],
  ['bio', 'bio'],
]

/** Editing your own profile, at /profile/edit. */
export function EditProfilePage() {
  const data = useData()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const load = useCallback(
    () => (data ? data.profileById(userId) : Promise.resolve(null)),
    [data, userId],
  )
  const loaded = useLoad(data ? load : null)

  if (!data) {
    return (
      <Screen title="Edit profile">
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="Edit profile">
        <Retry message="Couldn’t load your profile." retry={loaded.retry} />
      </Screen>
    )
  }
  return <EditProfileForm userId={userId} profile={loaded.value} data={data} />
}

function EditProfileForm({
  userId,
  profile,
  data,
}: {
  userId: string
  profile: Profile | null
  data: DataBackend
}) {
  const navigate = useNavigate()
  const form = useRef<HTMLFormElement>(null)
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '')
  const [username, setUsername] = useState(profile?.username ?? '')
  const [bio, setBio] = useState(profile?.bio ?? '')
  const [avatar, setAvatar] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [errors, setErrors] = useState<EditErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Free the preview's memory when it changes or the screen closes.
  useEffect(() => {
    if (!preview) return
    return () => URL.revokeObjectURL(preview)
  }, [preview])

  function showErrors(next: EditErrors) {
    // Update the fields first, so the error is on the field when it gets focus.
    flushSync(() => setErrors(next))
    const first = FIELD_NAMES.find(([field]) => next[field])
    if (!first) return
    const input = form.current?.elements.namedItem(first[1])
    if (input instanceof HTMLElement) input.focus()
  }

  function pickAvatar(file: File | undefined) {
    // No file (the picker was cancelled) clears the choice, and any error with it,
    // so a picture that couldn't be opened never blocks saving the other details.
    const problem = file ? photoProblem(file) : null
    if (!file) {
      setAvatar(null)
      setPreview(null)
      setErrors((current) => ({ ...current, avatar: undefined }))
      return
    }
    if (problem) {
      setAvatar(null)
      setPreview(null)
      setErrors((current) => ({ ...current, avatar: problem }))
      return
    }
    setErrors((current) => ({ ...current, avatar: undefined }))
    setAvatar(file)
    setPreview(URL.createObjectURL(file))
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setFormError(null)
    const found: EditErrors = {}
    const nameError = nameProblem(displayName)
    if (nameError) found.displayName = nameError
    const usernameError = usernameProblem(username)
    if (usernameError) found.username = usernameError
    const bioError = bioProblem(bio)
    if (bioError) found.bio = bioError
    if (errors.avatar) found.avatar = errors.avatar
    if (Object.keys(found).length > 0) {
      showErrors(found)
      return
    }
    setErrors({})
    setBusy(true)
    try {
      // Read the picture first, so a picture that can't be opened stops the whole
      // save rather than leaving the details saved without it.
      let photo = null
      if (avatar) {
        try {
          photo = await makeAvatar(avatar)
        } catch (error) {
          const message =
            error instanceof PhotoError ? error.message : 'Couldn’t open that picture. Try another.'
          showErrors({ avatar: message })
          return
        }
      }
      if (username !== profile?.username && (await data.isUsernameTaken(username, userId))) {
        showErrors({ username: 'That username is taken. Try another.' })
        return
      }
      const saved = await data.saveProfile(userId, {
        displayName: displayName.trim(),
        username,
        bio: bio.trim(),
      })
      if (saved.error) {
        if (saved.error.includes('username')) showErrors({ username: saved.error })
        else setFormError(saved.error)
        return
      }
      if (photo) {
        const uploaded = await data.saveAvatar(userId, photo, profile?.avatarPath ?? null)
        if (uploaded.error) {
          setFormError(`Your details are saved, but the picture isn’t. ${uploaded.error}`)
          return
        }
      }
      navigate('/profile')
    } finally {
      setBusy(false)
    }
  }

  const bioLeft = BIO_MAX - charLength(bio.trim())
  const shown = preview ?? (profile?.avatarPath ? data.avatarUrl(profile.avatarPath) : null)

  return (
    <Screen title={profile ? 'Edit profile' : 'Set up your profile'}>
      <form ref={form} className="form" onSubmit={onSubmit} noValidate>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}
        <div className="avatar-picker">
          {shown ? (
            <img className="avatar" src={shown} alt="" style={{ width: 76, height: 76 }} />
          ) : (
            <span
              className="avatar avatar-initials"
              aria-hidden="true"
              style={{ width: 76, height: 76, fontSize: 28 }}
            >
              {initials(displayName || '?')}
            </span>
          )}
          <Field
            label="Profile picture"
            hint="A JPEG, PNG or WebP photo. We’ll shrink it for you."
            type="file"
            name="avatar"
            accept="image/*"
            error={errors.avatar}
            onChange={(e) => pickAvatar(e.target.files?.[0])}
          />
        </div>
        <Field
          label="Name"
          hint="Shown on your dishes and profile."
          name="name"
          autoComplete="name"
          maxLength={60}
          value={displayName}
          error={errors.displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <Field
          label="Username"
          hint={`For your profile link. ${USERNAME_RULE}`}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          value={username}
          error={errors.username}
          onChange={(e) => setUsername(e.target.value.toLowerCase().trim())}
        />
        <TextAreaField
          label="Bio"
          hint={bioHint(bioLeft)}
          name="bio"
          rows={3}
          value={bio}
          error={errors.bio}
          onChange={(e) => setBio(e.target.value)}
        />
        <div className="form-actions">
          <button className="button" type="submit" aria-disabled={busy || undefined}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <Link className="button button-quiet" to="/profile">
            Cancel
          </Link>
        </div>
      </form>
    </Screen>
  )
}
