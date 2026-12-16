/** Form checks that match the database's rules on dishes, recipes and posts. */
import { charLength } from './sign-up-rules'
import { MAX_PHOTOS_PER_POST } from './photos'

export type PostField = 'photos' | 'name' | 'category' | 'label' | 'ingredients' | 'steps' | 'notes'
export type PostErrors = Partial<Record<PostField, string>>

export const DISH_NAME_MAX = 80
export const NOTES_MAX = 2000
/** What changed in a new version: the database's variations_label_length. */
export const LABEL_MAX = 80
const MAX_LINES = 100
const INGREDIENT_MAX = 300
const STEP_MAX = 2000

/** One line per item, trimmed, with blank lines dropped. */
export function toLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

/**
 * Steps are numbered when shown, so "1. Boil water" or "2) Add salt" loses its
 * own number rather than showing two.
 */
export function toSteps(text: string) {
  return (
    toLines(text)
      // Only a number followed by a separator and a space (or nothing), so "2-3
      // minutes", "1.5 hours" and "1:1 water to rice" keep their numbers.
      .map((line) => line.replace(/^(?:step\s*)?\d{1,3}\s*[.):-](?=\s|$)\s*/i, '').trim())
      .filter(Boolean)
  )
}

export interface PostValues {
  photos: number
  name: string
  category: string
  ingredients: string
  steps: string
  notes: string
}

function linesProblem(lines: string[], one: string, many: string, maxLength: number) {
  if (lines.length === 0) return `Add at least one ${one}.`
  if (lines.length > MAX_LINES) return `Keep it to ${MAX_LINES} ${many} or fewer.`
  const long = lines.findIndex((line) => charLength(line) > maxLength)
  if (long >= 0) {
    const label = one[0].toUpperCase() + one.slice(1)
    return `${label} ${long + 1} is too long. Keep each to ${maxLength} characters or fewer.`
  }
}

/** Checks the new-dish form the same way the database will. */
export function checkPost(values: PostValues): PostErrors {
  const errors: PostErrors = {}
  if (values.photos === 0) errors.photos = 'Add at least one photo.'
  else if (values.photos > MAX_PHOTOS_PER_POST) {
    errors.photos = `Keep it to ${MAX_PHOTOS_PER_POST} photos or fewer.`
  }
  const name = values.name.trim()
  if (!name) errors.name = 'Enter the dish’s name.'
  else if (charLength(name) > DISH_NAME_MAX) {
    errors.name = `Keep the name to ${DISH_NAME_MAX} characters or fewer.`
  }
  if (!values.category) errors.category = 'Pick a category.'
  const ingredients = linesProblem(
    toLines(values.ingredients),
    'ingredient',
    'ingredients',
    INGREDIENT_MAX,
  )
  if (ingredients) errors.ingredients = ingredients
  const steps = linesProblem(toSteps(values.steps), 'step', 'steps', STEP_MAX)
  if (steps) errors.steps = steps
  if (charLength(values.notes.trim()) > NOTES_MAX) {
    errors.notes = `Keep your notes to ${NOTES_MAX} characters or fewer.`
  }
  return errors
}

/** Checks the note on what changed in a new version, the same way the database will. */
export function checkLabel(label: string): string | undefined {
  const trimmed = label.trim()
  if (!trimmed) return 'Say what you changed, like “less sugar”.'
  if (charLength(trimmed) > LABEL_MAX) return `Keep it to ${LABEL_MAX} characters or fewer.`
}
