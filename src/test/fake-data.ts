import { vi } from 'vitest'
import type {
  Category,
  DataBackend,
  DishHistory,
  DishVersion,
  NewDishPost,
  NewVersionPost,
  PostDetail,
  Profile,
} from '../lib/data'
import type { RankedDish } from '../lib/rankings'
import { fakeSession } from './fake-auth'

export const MY_ID = fakeSession().user.id

export const CATEGORIES: Category[] = [
  { slug: 'mains', name: 'Mains' },
  { slug: 'desserts', name: 'Desserts' },
  { slug: 'drinks', name: 'Drinks' },
]

export function fakeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: MY_ID,
    username: 'ada',
    displayName: 'Ada Lovelace',
    bio: 'Weeknight cook, weekend baker',
    avatarPath: null,
    ...overrides,
  }
}

export function fakeDish(overrides: Partial<RankedDish> = {}): RankedDish {
  return {
    id: crypto.randomUUID(),
    name: 'Short rib ragù',
    category: 'mains',
    score: 9.4,
    manual: false,
    variationId: null,
    versions: 1,
    lastCookedAt: null,
    postId: null,
    thumbPath: null,
    ...overrides,
  }
}

export function fakePost(overrides: Partial<PostDetail> = {}): PostDetail {
  return {
    id: 'post-1',
    notes: null,
    createdAt: '2026-12-13T19:00:00Z',
    author: fakeProfile(),
    dish: { id: 'dish-1', name: 'Chili', category: 'mains', categoryName: 'Mains' },
    variationId: 'variation-1',
    version: 1,
    versions: 1,
    photos: [{ fullPath: 'u/p/a.webp', thumbPath: 'u/p/a-thumb.webp', width: 1600, height: 1200 }],
    ingredients: [],
    steps: [],
    score: null,
    manual: false,
    dishScore: null,
    bestVariationId: null,
    previous: null,
    ...overrides,
  }
}

export function fakeVersion(overrides: Partial<DishVersion> = {}): DishVersion {
  const version = overrides.version ?? 1
  return {
    variationId: `variation-${version}`,
    version,
    label: null,
    cookedAt: '2026-12-13T19:00:00Z',
    score: null,
    manual: false,
    ingredients: [],
    steps: [],
    postId: `post-${version}`,
    thumbPath: `u/post-${version}/a-thumb.webp`,
    ...overrides,
  }
}

/** A dish with its versions, oldest first (Ada's chili with one version by default). */
export function fakeHistory(overrides: Partial<DishHistory> = {}): DishHistory {
  return {
    dish: { id: 'dish-1', name: 'Chili', category: 'mains', categoryName: 'Mains' },
    owner: fakeProfile(),
    versions: [fakeVersion()],
    ...overrides,
  }
}

/**
 * An in-memory database: `profiles`, `dishes` (by owner id) and `follows`
 * ([follower, followee], newest last) can be changed by tests.
 */
export function fakeData({
  profiles = [fakeProfile()],
  dishes = {} as Record<string, RankedDish[]>,
  follows = [] as [string, string][],
  postDetails = [] as PostDetail[],
  histories = [] as DishHistory[],
  feedPageSize = 20,
} = {}) {
  const state = {
    profiles: [...profiles],
    dishes,
    follows: [...follows],
    posts: [] as { userId: string; postId: string; post: NewDishPost }[],
    versionPosts: [] as { userId: string; postId: string; post: NewVersionPost }[],
    histories: [...histories],
    postDetails: [...postDetails],
    /** Saved answers, by the version they were saved for. */
    comparisons: {} as Record<string, { otherVariationId: string; newWasBetter: boolean }[]>,
    reranked: [] as string[],
    manualScores: {} as Record<string, number | null>,
  }
  const byId = (id: string) => state.profiles.find((p) => p.id === id)
  const newestFirst = (ids: string[]) =>
    ids
      .reverse()
      .map(byId)
      .filter((p) => p !== undefined)
  const data = {
    profileByUsername: vi.fn<DataBackend['profileByUsername']>(
      async (username) => state.profiles.find((p) => p.username === username) ?? null,
    ),
    profileById: vi.fn<DataBackend['profileById']>(
      async (id) => state.profiles.find((p) => p.id === id) ?? null,
    ),
    profileStats: vi.fn<DataBackend['profileStats']>(async (id) => ({
      dishes: state.dishes[id]?.length ?? 0,
      followers: state.follows.filter(([, b]) => b === id).length,
      following: state.follows.filter(([a]) => a === id).length,
    })),
    categories: vi.fn<DataBackend['categories']>(async () => CATEGORIES),
    dishesOf: vi.fn<DataBackend['dishesOf']>(async (id) => state.dishes[id] ?? []),
    post: vi.fn<DataBackend['post']>(async (id) => {
      const found = state.postDetails.find((p) => p.id === id)
      if (found) return found
      // A new version made with createVersionPost, as the page would read it back.
      const version = state.versionPosts.find((p) => p.postId === id)
      const history = version && state.histories.find((h) => h.dish.id === version.post.dishId)
      if (version && history) {
        const count = history.versions.length + 1
        return fakePost({
          id,
          author: history.owner,
          variationId: `variation-${id}`,
          dish: history.dish,
          version: count,
          versions: count,
          notes: version.post.notes || null,
          ingredients: version.post.ingredients,
          steps: version.post.steps,
          previous: { version: count - 1, score: history.versions.at(-1)?.score ?? null },
        })
      }
      // A post made with createDishPost, as the page would read it back.
      const made = state.posts.find((p) => p.postId === id)
      const author = made && byId(made.userId)
      if (!made || !author) return null
      return fakePost({
        id,
        author,
        variationId: `variation-${id}`,
        dish: {
          id: `dish-${id}`,
          name: made.post.name,
          category: made.post.category,
          categoryName: CATEGORIES.find((c) => c.slug === made.post.category)?.name ?? '',
        },
        notes: made.post.notes || null,
        ingredients: made.post.ingredients,
        steps: made.post.steps,
        photos: made.post.photos.map((_, i) => ({
          fullPath: `${made.userId}/${id}/${i}.webp`,
          thumbPath: `${made.userId}/${id}/${i}-thumb.webp`,
          width: 1600,
          height: 1200,
        })),
      })
    }),
    dishVersions: vi.fn<DataBackend['dishVersions']>(
      async (dishId) => state.histories.find((h) => h.dish.id === dishId) ?? null,
    ),
    dishCount: vi.fn<DataBackend['dishCount']>(
      async (ownerId, category) =>
        (state.dishes[ownerId] ?? []).filter((dish) => dish.category === category).length,
    ),
    // Your feed: posts in postDetails by people you (MY_ID) follow, newest first.
    feed: vi.fn<DataBackend['feed']>(async ({ category, after }) => {
      const followed = new Set(state.follows.filter(([a]) => a === MY_ID).map(([, b]) => b))
      const newest = (a: PostDetail, b: PostDetail) =>
        b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
      const all = state.postDetails
        .filter((p) => followed.has(p.author.id) && (!category || p.dish.category === category))
        .sort(newest)
      const start = after ? all.findIndex((p) => p.id === after.id) + 1 : 0
      const page = all.slice(start, start + feedPageSize)
      const last = page.at(-1)
      return {
        posts: page.map(({ ingredients: _i, steps: _s, ...rest }) => rest),
        next:
          start + feedPageSize < all.length && last
            ? { createdAt: last.createdAt, id: last.id }
            : null,
      }
    }),
    isUsernameTaken: vi.fn<DataBackend['isUsernameTaken']>(async (username, exceptId) =>
      state.profiles.some((p) => p.username === username && p.id !== exceptId),
    ),
    saveProfile: vi.fn<DataBackend['saveProfile']>(async (id, changes) => {
      const rest = state.profiles.filter((p) => p.id !== id)
      const old = state.profiles.find((p) => p.id === id)
      state.profiles = [
        ...rest,
        fakeProfile({
          ...old,
          id,
          displayName: changes.displayName,
          username: changes.username,
          bio: changes.bio || null,
        }),
      ]
      return { error: null }
    }),
    saveAvatar: vi.fn<DataBackend['saveAvatar']>(async () => ({ error: null })),
    isFollowing: vi.fn<DataBackend['isFollowing']>(async (a, b) =>
      state.follows.some(([x, y]) => x === a && y === b),
    ),
    follow: vi.fn<DataBackend['follow']>(async (a, b) => {
      if (!state.follows.some(([x, y]) => x === a && y === b)) state.follows.push([a, b])
      return { error: null }
    }),
    unfollow: vi.fn<DataBackend['unfollow']>(async (a, b) => {
      state.follows = state.follows.filter(([x, y]) => !(x === a && y === b))
      return { error: null }
    }),
    followersOf: vi.fn<DataBackend['followersOf']>(async (id) =>
      newestFirst(state.follows.filter(([, b]) => b === id).map(([a]) => a)),
    ),
    followingOf: vi.fn<DataBackend['followingOf']>(async (id) =>
      newestFirst(state.follows.filter(([a]) => a === id).map(([, b]) => b)),
    ),
    createDishPost: vi.fn<DataBackend['createDishPost']>(async (userId, post) => {
      const postId = `post-${state.posts.length + 1}`
      state.posts.push({ userId, postId, post })
      return { error: null, postId }
    }),
    createVersionPost: vi.fn<DataBackend['createVersionPost']>(async (userId, post) => {
      const postId = `post-${state.posts.length + state.versionPosts.length + 1}`
      state.versionPosts.push({ userId, postId, post })
      return { error: null, postId }
    }),
    saveComparisons: vi.fn<DataBackend['saveComparisons']>(async (variationId, answers) => {
      state.comparisons[variationId] = answers
      return { error: null }
    }),
    setManualScore: vi.fn<DataBackend['setManualScore']>(async (variationId, score) => {
      state.manualScores[variationId] = score
      // As the page would read the post back. Going back to the score from your
      // rankings keeps the score shown; a test can change it.
      state.postDetails = state.postDetails.map((post) =>
        post.variationId !== variationId
          ? post
          : score === null
            ? { ...post, manual: false }
            : {
                ...post,
                score,
                manual: true,
                dishScore: Math.max(score, post.dishScore ?? 0),
                bestVariationId:
                  score >= (post.dishScore ?? 0) ? variationId : post.bestVariationId,
              },
      )
      return { error: null }
    }),
    rerank: vi.fn<DataBackend['rerank']>(async (category) => {
      state.reranked.push(category)
      return { error: null }
    }),
    avatarUrl: vi.fn<DataBackend['avatarUrl']>((path) => `https://cdn.test/avatars/${path}`),
    photoUrl: vi.fn<DataBackend['photoUrl']>((path) => `https://cdn.test/photos/${path}`),
  } satisfies DataBackend
  return { data, state }
}
