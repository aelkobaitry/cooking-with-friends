import type { RouteObject } from 'react-router'
import { Layout } from './components/Layout'
import { RequireAuth, Root } from './components/Root'
import { SignInPage, SignUpPage } from './pages/AuthPages'
import { FollowersPage, FollowingPage } from './pages/FollowPages'
import { AddPage, NewVersionPage } from './pages/AddPage'
import { CompareVersionsPage } from './pages/CompareVersionsPage'
import { FeedPage } from './pages/FeedPage'
import { NotFoundPage } from './pages/Placeholder'
import { PostPage } from './pages/PostPage'
import { RankPage } from './pages/RankPage'
import { EditProfilePage, MyProfilePage, ProfilePage } from './pages/ProfilePages'
import { VersionsPage } from './pages/VersionsPage'

/**
 * Every screen in the app. Profiles, dish pages and a dish's versions are
 * public; the feed, adding a dish or a new version of one, ranking it and your
 * own profile need you to be signed in, and so does comparing two versions.
 */
export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: 'sign-in', element: <SignInPage /> },
      { path: 'sign-up', element: <SignUpPage /> },
      {
        element: <Layout />,
        children: [
          {
            element: <RequireAuth />,
            children: [
              { index: true, element: <FeedPage /> },
              { path: 'add', element: <AddPage /> },
              { path: 'profile', element: <MyProfilePage /> },
              { path: 'profile/edit', element: <EditProfilePage /> },
              { path: 'p/:postId/rank', element: <RankPage /> },
              { path: 'd/:dishId/new', element: <NewVersionPage /> },
              { path: 'd/:dishId/compare', element: <CompareVersionsPage /> },
            ],
          },
          { path: 'u/:username', element: <ProfilePage /> },
          { path: 'u/:username/followers', element: <FollowersPage /> },
          { path: 'u/:username/following', element: <FollowingPage /> },
          { path: 'p/:postId', element: <PostPage /> },
          { path: 'd/:dishId', element: <VersionsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]
