import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { RankingStore } from './rank-handler.js'
import type { VariationDish } from './ranking.js'

/** Rows asked for per request (PostgREST's max_rows is 1000 by default). */
export const PAGE_SIZE = 1000

interface Page<T> {
  data: T[] | null
  error: unknown
}

/**
 * Reads every row of a query, a page at a time, until a page comes back
 * empty, so a lower max_rows setting can't cut the read short. `page(from, to)`
 * must return the rows in a fixed order (order by a unique column).
 */
export async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<Page<T>>,
): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const from = rows.length
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) throw error
    if (!data || data.length === 0) return rows
    rows.push(...data)
  }
}

type ScoreEmbed = { manual_score: number | string | null; ranked_score: number | string | null }

interface VariationRow {
  id: string
  dish_id: string
  version: number
  // An array of 0 or 1 rows here (the foreign key isn't the primary key, so
  // PostgREST treats it as one-to-many); an object is handled too.
  variation_scores: ScoreEmbed | ScoreEmbed[] | null
}

interface ComparisonRow {
  variation_a_id: string
  variation_b_id: string
  better_variation_id: string
}

function toNumber(value: number | string | null): number | null {
  return value === null ? null : Number(value)
}

/**
 * The ranking store backed by Supabase, using the secret (service role) key so
 * it can write ranked scores. It only ever touches the signed-in user's rows.
 *
 * Needs SUPABASE_SECRET_KEY (or the older SUPABASE_SERVICE_ROLE_KEY; server only,
 * never a VITE_ or NEXT_PUBLIC_ variable) and the project URL in SUPABASE_URL or
 * VITE_SUPABASE_URL.
 */
export function supabaseRankingStore(
  env: NodeJS.ProcessEnv = process.env,
  client?: SupabaseClient,
): RankingStore {
  let db = client
  if (!db) {
    const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) {
      throw new Error('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SECRET_KEY.')
    }
    db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  }
  const supabase = db

  return {
    async userIdFromToken(token) {
      const { data, error } = await supabase.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },

    async categoryExists(slug) {
      const { data, error } = await supabase.from('categories').select('slug').eq('slug', slug)
      if (error) throw error
      return data.length === 1
    },

    async load(userId, category) {
      const [variations, comparisons] = await Promise.all([
        readAll<VariationRow>((from, to) =>
          supabase
            .from('variations')
            .select(
              'id, dish_id, version, dishes!inner(category), variation_scores(manual_score, ranked_score)',
            )
            .eq('owner_id', userId)
            .eq('dishes.category', category)
            .order('id')
            .range(from, to),
        ),
        readAll<ComparisonRow>((from, to) =>
          supabase
            .from('comparisons')
            .select('variation_a_id, variation_b_id, better_variation_id')
            .eq('owner_id', userId)
            .eq('category', category)
            .order('id')
            .range(from, to),
        ),
      ])

      const manualScores = new Map<string, number>()
      const currentScores = new Map<string, number | null>()
      const dishes = new Map<string, VariationDish>()
      for (const row of variations) {
        dishes.set(row.id, { dishId: row.dish_id, version: Number(row.version) })
        const embed = row.variation_scores
        const score = Array.isArray(embed) ? embed[0] : embed
        if (!score) continue
        const manual = toNumber(score.manual_score)
        if (manual !== null) manualScores.set(row.id, manual)
        currentScores.set(row.id, toNumber(score.ranked_score))
      }
      return {
        variationIds: variations.map((row) => row.id),
        comparisons: comparisons.map((row) => ({
          a: row.variation_a_id,
          b: row.variation_b_id,
          better: row.better_variation_id,
        })),
        manualScores,
        currentScores,
        dishes,
      }
    },

    async save(userId, scores, rankedAt) {
      if (scores.length === 0) return
      const { error } = await supabase.from('variation_scores').upsert(
        scores.map((s) => ({
          variation_id: s.variationId,
          owner_id: userId,
          ranked_score: s.rankedScore,
          ranked_at: s.rankedScore === null ? null : rankedAt.toISOString(),
        })),
        { onConflict: 'variation_id' },
      )
      if (error) throw error
    },
  }
}
