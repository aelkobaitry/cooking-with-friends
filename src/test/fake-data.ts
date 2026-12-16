import { vi } from 'vitest'
import {
  byUsernameMatch,
  PEOPLE_SEARCH_LIMIT,
  usernameQuery,
  type Category,
  type DataBackend,
  type DishHistory,
  type DishVersion,
  type NewDishPost,
  type NewVersionPost,
  type PostComment,
  type PostDetail,
  type Profile,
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
    commentCount: 0,
    likeCount: 0,
    likedByMe: false,
    ...overrides,
  }
}

export function fakeComment(overrides: Partial<PostComment> = {}): PostComment {
  return {
    id: crypto.randomUUID(),
    body: 'Looks great!',
    createdAt: '2026-12-14T09:00:00Z',
    author: fakeProfile(),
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

export function fakeHistory(overrides: Partial<DishHistory> = {}): DishHistory {
  return {
    dish: { id: 'dish-1', name: 'Chili', category: 'mains', categoryName: 'Mains' },
    owner: fakeProfile(),
    versions: [fakeVersion()],
    ...overrides,
  }
}

export function fakeData({
  profiles = [fakeProfile()],
  dishes = {} as Record<string, RankedDish[]>,
  follows = [] as [string, string][],
  postDetails = [] as PostDetail[],
  histories = [] as DishHistory[],
  feedPageSize = 20,
  comments = {} as Record<string, PostComment[]>,
} = {}) {
  const state = {
    profiles: [...profiles],
    dishes,
    follows: [...follows],
    posts: [] as { userId: string; postId: string; post: NewDishPost }[],
    versionPosts: [] as { userId: string; postId: string; post: NewVersionPost }[],
    histories: [...histories],
    postDetails: [...postDetails],
    comparisons: {} as Record<string, { otherVariationId: string; newWasBetter: boolean }[]>,
    reranked: [] as string[],
    manualScores: {} as Record<string, number | null>,
    comments: Object.fromEntries(
      Object.entries(comments).map(([postId, list]) => [postId, [...list]]),
    ),
    liked: new Set<string>(),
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
    searchProfiles: vi.fn<DataBackend['searchProfiles']>(async (text) => {
      const query = usernameQuery(text)
      if (!query) return []
      return state.profiles
        .filter((p) => p.username.includes(query))
        .sort(byUsernameMatch(query))
        .slice(0, PEOPLE_SEARCH_LIMIT + 1)
    }),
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
      // Clearing a hand-set score keeps the old score shown; a test can change it.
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
    comments: vi.fn<DataBackend['comments']>(async (postId) =>
      [...(state.comments[postId] ?? [])].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      ),
    ),
    addComment: vi.fn<DataBackend['addComment']>(async (postId, body) => {
      const author = byId(MY_ID) ?? fakeProfile()
      const comment = fakeComment({
        body: body.trim(),
        createdAt: new Date().toISOString(),
        author,
      })
      state.comments[postId] = [...(state.comments[postId] ?? []), comment]
      return { error: null, comment }
    }),
    deleteComment: vi.fn<DataBackend['deleteComment']>(async (id) => {
      for (const [postId, list] of Object.entries(state.comments)) {
        state.comments[postId] = list.filter((comment) => comment.id !== id)
      }
      return { error: null }
    }),
    like: vi.fn<DataBackend['like']>(async (postId) => {
      state.liked.add(postId)
      return { error: null }
    }),
    unlike: vi.fn<DataBackend['unlike']>(async (postId) => {
      state.liked.delete(postId)
      return { error: null }
    }),
    avatarUrl: vi.fn<DataBackend['avatarUrl']>((path) => `https://cdn.test/avatars/${path}`),
    photoUrl: vi.fn<DataBackend['photoUrl']>((path) => `https://cdn.test/photos/${path}`),
  } satisfies DataBackend
  return { data, state }
}
