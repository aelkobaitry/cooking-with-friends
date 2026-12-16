import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router'
import { Field, TextAreaField } from '../components/Field'
import { VersionsIcon } from '../components/Icons'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import type { Category, DataBackend, DishHistory } from '../lib/data'
import { useData, useLoad } from '../lib/data-context'
import { makePostPhotoVersions, MAX_PHOTOS_PER_POST, PhotoError, photoProblem } from '../lib/photos'
import {
  checkLabel,
  checkPost,
  LABEL_MAX,
  NOTES_MAX,
  toLines,
  toSteps,
  type PostErrors,
  type PostField,
} from '../lib/post-rules'
import { formatDay } from '../lib/rankings'
import { charLength } from '../lib/sign-up-rules'
import { Loading, Retry } from './ProfilePages'

interface PickedPhoto {
  key: string
  file: File
  url: string
}

/** Each field's control name in the form, in the order errors are checked. */
const FIELD_NAMES: [PostField, string][] = [
  ['photos', 'photos'],
  ['name', 'name'],
  ['category', 'category'],
  ['label', 'label'],
  ['ingredients', 'ingredients'],
  ['steps', 'steps'],
  ['notes', 'notes'],
]

function notesHint(left: number) {
  if (left >= 0) return `Optional. ${left} ${left === 1 ? 'character' : 'characters'} left.`
  return `Optional. ${-left} ${left === -1 ? 'character' : 'characters'} too many.`
}

/** Add a dish: /add. */
export function AddPage() {
  const data = useData()
  const { user } = useAuth()
  const load = useCallback(() => (data ? data.categories() : Promise.resolve([])), [data])
  const categories = useLoad(data ? load : null)

  if (!data || !user) {
    return (
      <Screen title="New dish">
        <output className="notice">
          Adding dishes can’t work yet. The Supabase settings are missing (see the README).
        </output>
      </Screen>
    )
  }
  if (categories.status === 'loading') return <Loading />
  if (categories.status === 'error') {
    return (
      <Screen title="New dish">
        <Retry message="Couldn’t load the categories." retry={categories.retry} />
      </Screen>
    )
  }
  return (
    <PostForm
      userId={user.id}
      target={{ kind: 'dish', categories: categories.value }}
      data={data}
    />
  )
}

/** Add a new version of one of your dishes: /d/:dishId/new. */
export function NewVersionPage() {
  const { dishId = '' } = useParams()
  const data = useData()
  const { user } = useAuth()
  const load = useCallback(
    () => (data ? data.dishVersions(dishId) : Promise.resolve(null)),
    [data, dishId],
  )
  const loaded = useLoad(data ? load : null)

  if (!data || !user) {
    return (
      <Screen title="New version">
        <output className="notice">
          Adding versions can’t work yet. The Supabase settings are missing (see the README).
        </output>
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title="New version">
        <Retry message="Couldn’t load this dish." retry={loaded.retry} />
      </Screen>
    )
  }
  const history = loaded.value
  if (!history) {
    return (
      <Screen title="Dish not found">
        <p className="muted">
          This dish isn’t here. It may have been deleted. <Link to="/add">Add a new dish</Link>
        </p>
      </Screen>
    )
  }
  if (history.owner.id !== user.id) {
    return (
      <Screen title="New version">
        <p className="muted">
          Only the cook can add a version of this dish.{' '}
          <Link to={`/d/${history.dish.id}`}>See its versions</Link>
        </p>
      </Screen>
    )
  }
  return (
    <PostForm
      key={history.dish.id}
      userId={user.id}
      target={{ kind: 'version', history }}
      data={data}
    />
  )
}

/** What the form posts: a new dish, or a new version of one of yours. */
type Target = { kind: 'dish'; categories: Category[] } | { kind: 'version'; history: DishHistory }

/** The newest version with a recipe, to start a new version from. */
function startingRecipe(history: DishHistory) {
  const withRecipe = history.versions.filter((v) => v.ingredients.length > 0 || v.steps.length > 0)
  return withRecipe.at(-1) ?? null
}

function PostForm({ userId, target, data }: { userId: string; target: Target; data: DataBackend }) {
  const navigate = useNavigate()
  const form = useRef<HTMLFormElement>(null)
  const ids = useId()
  const history = target.kind === 'version' ? target.history : null
  const categories = target.kind === 'dish' ? target.categories : []
  const [photos, setPhotos] = useState<PickedPhoto[]>([])
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [label, setLabel] = useState('')
  // A new version starts from the latest recipe, to change what changed.
  const [ingredients, setIngredients] = useState(() =>
    history ? (startingRecipe(history)?.ingredients.join('\n') ?? '') : '',
  )
  const [steps, setSteps] = useState(() =>
    history ? (startingRecipe(history)?.steps.join('\n') ?? '') : '',
  )
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<PostErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Free the previews' memory when the screen closes. Removing one frees it then.
  const latest = useRef(photos)
  useEffect(() => {
    latest.current = photos
  }, [photos])
  useEffect(() => () => latest.current.forEach((photo) => URL.revokeObjectURL(photo.url)), [])

  function showErrors(next: PostErrors) {
    // Update the fields first, so the error is on the field when it gets focus.
    flushSync(() => setErrors(next))
    const first = FIELD_NAMES.find(([field]) => next[field])
    if (!first) return
    const control = form.current?.elements.namedItem(first[1])
    const focusable = control instanceof RadioNodeList ? control[0] : control
    if (focusable instanceof HTMLElement) focusable.focus()
  }

  function pickPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])]
    // Let the same file be picked again after it's removed.
    event.target.value = ''
    if (files.length === 0 || photos.length >= MAX_PHOTOS_PER_POST) return
    const room = MAX_PHOTOS_PER_POST - photos.length
    const problem = files.map(photoProblem).find(Boolean)
    const valid = files.filter((file) => !photoProblem(file))
    const usable = valid.slice(0, Math.max(room, 0))
    const added = usable.map((file) => ({
      key: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    }))
    setPhotos((current) => [...current, ...added])
    const tooMany = valid.length > room
    setErrors((current) => ({
      ...current,
      photos: problem ?? (tooMany ? `You can add up to ${MAX_PHOTOS_PER_POST} photos.` : undefined),
    }))
  }

  function removePhoto(index: number) {
    const photo = photos[index]
    URL.revokeObjectURL(photo.url)
    setPhotos((current) => current.filter((p) => p.key !== photo.key))
    setErrors((current) => ({ ...current, photos: undefined }))
    // The button is gone; keep focus in the photo picker.
    form.current?.querySelector<HTMLInputElement>('input[name="photos"]')?.focus()
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setFormError(null)
    const found = checkPost({
      photos: photos.length,
      // A new version keeps the dish's name and category.
      name: history ? history.dish.name : name,
      category: history ? history.dish.category : category,
      ingredients,
      steps,
      notes,
    })
    if (history) {
      const problem = checkLabel(label)
      if (problem) found.label = problem
    }
    if (Object.keys(found).length > 0) {
      showErrors(found)
      return
    }
    setErrors({})
    setBusy(true)
    try {
      // Open every photo before saving anything, so one that can't be read stops
      // the post rather than leaving half of it saved.
      const versions = []
      for (const [index, photo] of photos.entries()) {
        try {
          versions.push(await makePostPhotoVersions(photo.file))
        } catch (error) {
          const why = error instanceof PhotoError ? ` ${error.message}` : ''
          showErrors({
            photos: `Photo ${index + 1} couldn’t be opened.${why} Remove it or try another.`,
          })
          return
        }
      }
      const recipe = {
        ingredients: toLines(ingredients),
        steps: toSteps(steps),
        notes: notes.trim(),
        photos: versions,
      }
      const result = history
        ? await data.createVersionPost(userId, {
            dishId: history.dish.id,
            label: label.trim(),
            ...recipe,
          })
        : await data.createDishPost(userId, { name: name.trim(), category, ...recipe })
      if (result.error !== null) {
        setFormError(result.error)
        return
      }
      navigate(`/p/${result.postId}/rank`, { replace: true })
    } catch (error) {
      console.error(error)
      setFormError(
        history
          ? 'Couldn’t post your new version. Try again.'
          : 'Couldn’t post your dish. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const photosHintId = `${ids}-photos-hint`
  const photosErrorId = `${ids}-photos-error`
  const categoryErrorId = `${ids}-category-error`
  const notesLeft = NOTES_MAX - charLength(notes.trim())
  const full = photos.length >= MAX_PHOTOS_PER_POST
  const labelLeft = LABEL_MAX - charLength(label.trim())
  const startedFrom = history ? startingRecipe(history) : null

  return (
    <Screen title={history ? 'New version' : 'New dish'}>
      <form ref={form} className="form" onSubmit={onSubmit} noValidate>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}

        <div className="field">
          <span className="field-label" id={`${ids}-photos-label`}>
            Photos
          </span>
          <ul className="photo-picker" aria-labelledby={`${ids}-photos-label`}>
            {photos.map((photo, index) => (
              <li key={photo.key} className="photo-tile">
                <img src={photo.url} alt={`${index + 1} of ${photos.length}`} />
                <button
                  type="button"
                  className="photo-remove"
                  onClick={() => removePhoto(index)}
                  aria-label={`Remove photo ${index + 1}`}
                >
                  ×
                </button>
              </li>
            ))}
            {/* Always here, so the photo errors always have a field to focus. At the
                limit it stays focusable but won't open the picker. */}
            <li>
              <label className="photo-add">
                <input
                  className="visually-hidden"
                  type="file"
                  name="photos"
                  accept="image/*"
                  multiple
                  onChange={pickPhotos}
                  onClick={(event) => {
                    if (full) event.preventDefault()
                  }}
                  aria-disabled={full || undefined}
                  aria-invalid={errors.photos ? true : undefined}
                  aria-describedby={[errors.photos && photosErrorId, photosHintId]
                    .filter(Boolean)
                    .join(' ')}
                />
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                Add photo
              </label>
            </li>
          </ul>
          {errors.photos && (
            <p className="field-error" id={photosErrorId}>
              {errors.photos}
            </p>
          )}
          <p className="hint" id={photosHintId}>
            {full
              ? `That’s the most photos a post can have (${MAX_PHOTOS_PER_POST}).`
              : `Up to ${MAX_PHOTOS_PER_POST}. The first one shows in the feed.`}
          </p>
        </div>

        {history ? (
          <>
            <VersionBase history={history} />
            <Field
              label="What did you change?"
              name="label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              error={errors.label}
              autoComplete="off"
              maxLength={200}
              hint={
                labelLeft >= 0
                  ? `Like “less sugar” or “added feta”. ${labelLeft} ${labelLeft === 1 ? 'character' : 'characters'} left.`
                  : `${-labelLeft} ${labelLeft === -1 ? 'character' : 'characters'} too many.`
              }
            />
          </>
        ) : (
          <>
            <Field
              label="Dish name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={errors.name}
              autoComplete="off"
              maxLength={200}
            />

            <fieldset
              className={errors.category ? 'field chips-field invalid' : 'field chips-field'}
            >
              <legend className="field-label">Category</legend>
              <div className="chips">
                {categories.map((c) => (
                  <label key={c.slug} className="chip-option">
                    <input
                      className="visually-hidden"
                      type="radio"
                      name="category"
                      value={c.slug}
                      checked={category === c.slug}
                      onChange={() => {
                        setCategory(c.slug)
                        setErrors((current) => ({ ...current, category: undefined }))
                      }}
                      aria-describedby={errors.category ? categoryErrorId : undefined}
                    />
                    <span className="chip-face">{c.name}</span>
                  </label>
                ))}
              </div>
              {errors.category && (
                <p className="field-error" id={categoryErrorId}>
                  {errors.category}
                </p>
              )}
            </fieldset>
          </>
        )}

        <TextAreaField
          label="Ingredients"
          name="ingredients"
          rows={5}
          value={ingredients}
          onChange={(e) => setIngredients(e.target.value)}
          error={errors.ingredients}
          hint={
            startedFrom
              ? `Filled in from version ${startedFrom.version}. One per line.`
              : 'One per line, like “6 eggs”.'
          }
        />

        <TextAreaField
          label="Steps"
          name="steps"
          rows={5}
          value={steps}
          onChange={(e) => setSteps(e.target.value)}
          error={errors.steps}
          hint="One step per line, in order. They’re numbered for you."
        />

        <TextAreaField
          label="Notes"
          name="notes"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          error={errors.notes}
          placeholder="How did it turn out?"
          hint={notesHint(notesLeft)}
        />

        <div className="form-actions">
          <Link className="button button-quiet" to={history ? `/d/${history.dish.id}` : '/'}>
            Cancel
          </Link>
          <button className="button" type="submit" aria-disabled={busy || undefined}>
            {busy ? 'Posting…' : history ? 'Post version' : 'Post dish'}
          </button>
        </div>
      </form>
    </Screen>
  )
}

/**
 * The dish a new version belongs to, fixed: its name and category, and how the
 * latest version did, like the design's "Yes, take two of Shakshuka".
 */
function VersionBase({ history }: { history: DishHistory }) {
  const latest = history.versions.at(-1)
  const next = history.versions.length + 1
  let line = history.dish.categoryName
  if (latest) {
    const when = formatDay(latest.cookedAt)
    line +=
      latest.score !== null
        ? ` · Version ${latest.version} scored ${latest.score.toFixed(1)} on ${when}`
        : ` · Version ${latest.version} cooked ${when}, not ranked yet`
  }
  return (
    <div className="version-base">
      <span className="versions-card-icon">
        <VersionsIcon />
      </span>
      <span className="versions-card-text">
        <span className="versions-card-title">
          Version {next} of {history.dish.name}
        </span>
        <span className="versions-card-line">{line}</span>
      </span>
    </div>
  )
}
