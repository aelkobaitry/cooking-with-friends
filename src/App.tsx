import { useState } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { supabaseAuthBackend } from './lib/auth-backend'
import { AuthProvider } from './lib/auth'
import { getSupabase, isSupabaseConfigured } from './lib/supabase'
import { routes } from './routes'

function App() {
  // Created once, on first render, so importing this file has no side effects.
  const [router] = useState(() => createBrowserRouter(routes))
  const [backend] = useState(() =>
    isSupabaseConfigured ? supabaseAuthBackend(getSupabase()) : null,
  )
  return (
    <AuthProvider backend={backend}>
      <RouterProvider router={router} />
    </AuthProvider>
  )
}

export default App
