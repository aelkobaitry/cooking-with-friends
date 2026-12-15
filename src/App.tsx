import { BrowserRouter, Route, Routes } from 'react-router'
import { Layout } from './components/Layout'
import {
  AddPage,
  FeedPage,
  MyProfilePage,
  NotFoundPage,
  PostPage,
  ProfilePage,
} from './pages/Placeholder'

/** Every screen's address. Tests render these inside a MemoryRouter. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<FeedPage />} />
        <Route path="add" element={<AddPage />} />
        <Route path="profile" element={<MyProfilePage />} />
        <Route path="u/:username" element={<ProfilePage />} />
        <Route path="p/:postId" element={<PostPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  )
}

export default App
