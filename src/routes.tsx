import type { RouteObject } from 'react-router'
import { Layout } from './components/Layout'
import { RequireAuth, Root } from './components/Root'
import { ResetPasswordPage, SignInPage, SignUpPage } from './pages/AuthPages'
import { FollowersPage, FollowingPage } from './pages/FollowPages'
import { AddPage, NewVersionPage } from './pages/AddPage'
import { CompareVersionsPage } from './pages/CompareVersionsPage'
import { FeedPage } from './pages/FeedPage'
import { PeoplePage } from './pages/PeoplePage'
import { NotFoundPage } from './pages/Placeholder'
import { PostPage } from './pages/PostPage'
import { RankPage } from './pages/RankPage'
import { EditProfilePage, MyProfilePage, ProfilePage } from './pages/ProfilePages'
import { VersionsPage } from './pages/VersionsPage'

export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: 'sign-in', element: <SignInPage /> },
      { path: 'sign-up', element: <SignUpPage /> },
      { path: 'reset-password', element: <ResetPasswordPage /> },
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
          { path: 'people', element: <PeoplePage /> },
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
