import type { RouteObject } from 'react-router'
import { Layout } from './components/Layout'
import { RequireAuth, Root } from './components/Root'
import { SignInPage, SignUpPage } from './pages/AuthPages'
import { FollowersPage, FollowingPage } from './pages/FollowPages'
import { AddPage } from './pages/AddPage'
import { FeedPage } from './pages/FeedPage'
import { NotFoundPage } from './pages/Placeholder'
import { PostPage } from './pages/PostPage'
import { EditProfilePage, MyProfilePage, ProfilePage } from './pages/ProfilePages'

/**
 * Every screen in the app. Profiles and dish pages are public; the feed, adding
 * a dish and your own profile need you to be signed in.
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
            ],
          },
          { path: 'u/:username', element: <ProfilePage /> },
          { path: 'u/:username/followers', element: <FollowersPage /> },
          { path: 'u/:username/following', element: <FollowingPage /> },
          { path: 'p/:postId', element: <PostPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]
