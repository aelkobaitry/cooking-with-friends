/**
 * Turns dish rows from the database into the ranked lists on a profile. Kept
 * free of Supabase so it can be tested on its own.
 */

/** One dish on someone's profile, with its score and the picture to show. */
export interface RankedDish {
  id: string
  name: string
  category: string
  /** The dish's score: its best version's (see the dish_scores view). Null until ranked. */
  score: number | null
  /** True when that score was set by hand rather than by comparisons. */
  manual: boolean
  /**
   * The version a new dish is compared with: the one the score belongs to, or
   * the newest version while the dish has no score. Null only with no versions.
   */
  variationId: string | null
  /** How many versions of the dish there are. */
  versions: number
  /** When it was last cooked: the newest post, or when the newest version was added. */
  lastCookedAt: string | null
  /** The post to open, and its first photo: the newest post of the best version, or of the dish if that version has none. */
  postId: string | null
  thumbPath: string | null
}

/** The shape PostgREST returns for the profile's dish query. Embeds may be objects or arrays. */
export interface DishRow {
  id: string
  name: string
  category: string
  variations?: VariationRow[] | null
}

export interface VariationRow {
  id: string
  created_at: string
  variation_scores?: ScoreRow | ScoreRow[] | null
  posts?: PostRow[] | null
}

interface ScoreRow {
  score: number | string | null
  manual_score: number | string | null
}

interface PostRow {
  id: string
  created_at: string
  post_photos?: { thumb_path: string; position: number }[] | null
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function newest<T extends { created_at: string }>(rows: T[]): T | null {
  let best: T | null = null
  for (const row of rows) if (!best || row.created_at > best.created_at) best = row
  return best
}

export function toRankedDish(row: DishRow): RankedDish {
  const variations = row.variations ?? []
  let best: { variation: VariationRow; score: number; manual: boolean } | null = null
  for (const variation of variations) {
    const scores = one(variation.variation_scores)
    const score = toNumber(scores?.score)
    if (score === null) continue
    // Ties go to the newer version, which is the one people will want to see.
    if (
      !best ||
      score > best.score ||
      (score === best.score && variation.created_at > best.variation.created_at)
    ) {
      best = { variation, score, manual: toNumber(scores?.manual_score) !== null }
    }
  }

  const allPosts = variations.flatMap((variation) => variation.posts ?? [])
  const shownVariation = best?.variation ?? newest(variations)
  const shownPost = newest(shownVariation?.posts ?? []) ?? newest(allPosts)
  const firstPhoto = [...(shownPost?.post_photos ?? [])].sort((a, b) => a.position - b.position)[0]
  const lastCooked = newest(allPosts)?.created_at ?? newest(variations)?.created_at ?? null

  return {
    id: row.id,
    name: row.name,
    category: row.category,
    score: best?.score ?? null,
    manual: best?.manual ?? false,
    variationId: shownVariation?.id ?? null,
    versions: variations.length,
    lastCookedAt: lastCooked,
    postId: shownPost?.id ?? null,
    thumbPath: firstPhoto?.thumb_path ?? null,
  }
}

/**
 * A category's dishes in ranked order: scored dishes from highest to lowest
 * (ties by name), then dishes that have no score yet, by name.
 */
export function rankDishes(dishes: RankedDish[], category: string) {
  const inCategory = dishes.filter((dish) => dish.category === category)
  const byName = (a: RankedDish, b: RankedDish) => a.name.localeCompare(b.name)
  const ranked = inCategory
    .filter((dish) => dish.score !== null)
    .sort((a, b) => b.score! - a.score! || byName(a, b))
  const unranked = inCategory.filter((dish) => dish.score === null).sort(byName)
  return { ranked, unranked }
}

/**
 * The short line under a dish's name, like the design's "3 takes" or "Cooked
 * Nov 18". On your own profile a score you set says "set by you".
 */
export function dishMeta(
  dish: RankedDish,
  { now = new Date(), isMine = false }: { now?: Date; isMine?: boolean } = {},
): string {
  if (dish.manual) return isMine ? 'Score set by you' : 'Score set by hand'
  if (dish.versions > 1) return `${dish.versions} versions`
  if (dish.lastCookedAt) return `Cooked ${formatDay(dish.lastCookedAt, now)}`
  return ''
}

/** A day like "Dec 13", with the year when it isn't this year. */
export function formatDay(iso: string, now = new Date()) {
  const date = new Date(iso)
  const sameYear = date.getFullYear() === now.getFullYear()
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}
