import type { RouteObject } from 'react-router'
import { Layout } from './components/Layout'
import { RequireAuth, Root } from './components/Root'
import { SignInPage, SignUpPage } from './pages/AuthPages'
import {
  AddPage,
  FeedPage,
  MyProfilePage,
  NotFoundPage,
  PostPage,
  ProfilePage,
} from './pages/Placeholder'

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
            ],
          },
          { path: 'u/:username', element: <ProfilePage /> },
          { path: 'p/:postId', element: <PostPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]
