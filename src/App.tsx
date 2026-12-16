import { useState } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { supabaseAuthBackend } from './lib/auth-backend'
import { AuthProvider } from './lib/auth'
import { supabaseData } from './lib/data'
import { DataProvider } from './lib/data-context'
import { getSupabase, isSupabaseConfigured } from './lib/supabase'
import { routes } from './routes'

function App() {
  // Made on first render, not at import, so importing this file has no side effects.
  const [router] = useState(() => createBrowserRouter(routes))
  const [backend] = useState(() =>
    isSupabaseConfigured ? supabaseAuthBackend(getSupabase()) : null,
  )
  const [data] = useState(() => (isSupabaseConfigured ? supabaseData(getSupabase()) : null))
  return (
    <AuthProvider backend={backend}>
      <DataProvider data={data}>
        <RouterProvider router={router} />
      </DataProvider>
    </AuthProvider>
  )
}

export default App
