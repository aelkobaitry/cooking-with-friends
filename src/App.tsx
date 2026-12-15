import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router'
import { Layout } from './components/Layout'
import {
  AddPage,
  FeedPage,
  MyProfilePage,
  NotFoundPage,
  PostPage,
  ProfilePage,
} from './pages/Placeholder'

/**
 * Every screen's address. Screens with the tab bar sit inside Layout; screens
 * without it (like sign-in, T-17) go alongside it. Tests render these with
 * createMemoryRouter.
 */
export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { index: true, element: <FeedPage /> },
      { path: 'add', element: <AddPage /> },
      { path: 'profile', element: <MyProfilePage /> },
      { path: 'u/:username', element: <ProfilePage /> },
      { path: 'p/:postId', element: <PostPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]

const router = createBrowserRouter(routes)

function App() {
  return <RouterProvider router={router} />
}

export default App
