import { vi } from 'vitest'
import type { Category, DataBackend, Profile } from '../lib/data'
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

/** An in-memory database: `profiles` and `dishes` (by owner id) can be changed by tests. */
export function fakeData({
  profiles = [fakeProfile()],
  dishes = {} as Record<string, RankedDish[]>,
} = {}) {
  const state = { profiles: [...profiles], dishes }
  const data = {
    profileByUsername: vi.fn<DataBackend['profileByUsername']>(
      async (username) => state.profiles.find((p) => p.username === username) ?? null,
    ),
    profileById: vi.fn<DataBackend['profileById']>(
      async (id) => state.profiles.find((p) => p.id === id) ?? null,
    ),
    profileStats: vi.fn<DataBackend['profileStats']>(async (id) => ({
      dishes: state.dishes[id]?.length ?? 0,
      followers: 58,
      following: 1,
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
    avatarUrl: vi.fn<DataBackend['avatarUrl']>((path) => `https://cdn.test/avatars/${path}`),
    photoUrl: vi.fn<DataBackend['photoUrl']>((path) => `https://cdn.test/photos/${path}`),
  } satisfies DataBackend
  return { data, state }
}
