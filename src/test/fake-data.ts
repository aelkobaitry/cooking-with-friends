import { vi } from 'vitest'
import type { Category, DataBackend, NewDishPost, Profile } from '../lib/data'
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
    versions: 1,
    lastCookedAt: null,
    postId: null,
    thumbPath: null,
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
} = {}) {
  const state = {
    profiles: [...profiles],
    dishes,
    follows: [...follows],
    posts: [] as { userId: string; postId: string; post: NewDishPost }[],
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
    avatarUrl: vi.fn<DataBackend['avatarUrl']>((path) => `https://cdn.test/avatars/${path}`),
    photoUrl: vi.fn<DataBackend['photoUrl']>((path) => `https://cdn.test/photos/${path}`),
  } satisfies DataBackend
  return { data, state }
}
