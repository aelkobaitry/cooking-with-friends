import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { RankingStore } from './rank-handler.js'

/**
 * The ranking store backed by Supabase, using the secret (service role) key so
 * it can write ranked scores. It only ever touches the signed-in user's rows.
 *
 * Needs SUPABASE_SECRET_KEY (server only; never a VITE_ variable) and the
 * project URL in SUPABASE_URL or VITE_SUPABASE_URL.
 */
export function supabaseRankingStore(env: NodeJS.ProcessEnv = process.env): RankingStore {
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SECRET_KEY
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SECRET_KEY.')
  }
  const db: SupabaseClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  return {
    async userIdFromToken(token) {
      const { data, error } = await db.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },

    async categoryExists(slug) {
      const { data, error } = await db.from('categories').select('slug').eq('slug', slug)
      if (error) throw error
      return data.length === 1
    },

    async load(userId, category) {
      const [variations, comparisons, scores] = await Promise.all([
        db
          .from('variations')
          .select('id, dishes!inner(category)')
          .eq('owner_id', userId)
          .eq('dishes.category', category),
        db
          .from('comparisons')
          .select('variation_a_id, variation_b_id, better_variation_id')
          .eq('owner_id', userId)
          .eq('category', category),
        db.from('variation_scores').select('variation_id, manual_score').eq('owner_id', userId),
      ])
      for (const result of [variations, comparisons, scores]) {
        if (result.error) throw result.error
      }
      const variationIds = (variations.data ?? []).map((row: { id: string }) => row.id)
      const inCategory = new Set(variationIds)
      const scoreRows = (scores.data ?? []) as {
        variation_id: string
        manual_score: number | string | null
      }[]
      return {
        variationIds,
        comparisons: (
          (comparisons.data ?? []) as {
            variation_a_id: string
            variation_b_id: string
            better_variation_id: string
          }[]
        ).map((row) => ({
          a: row.variation_a_id,
          b: row.variation_b_id,
          better: row.better_variation_id,
        })),
        manualScores: new Map(
          scoreRows
            .filter((row) => row.manual_score !== null && inCategory.has(row.variation_id))
            .map((row) => [row.variation_id, Number(row.manual_score)]),
        ),
        scoredIds: new Set(
          scoreRows.filter((row) => inCategory.has(row.variation_id)).map((r) => r.variation_id),
        ),
      }
    },

    async save(userId, scores, rankedAt) {
      if (scores.length === 0) return
      const { error } = await db.from('variation_scores').upsert(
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
