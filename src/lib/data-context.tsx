import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { DataBackend } from './data'

const DataContext = createContext<DataBackend | null>(null)

/** Gives every screen below it the database, or null when Supabase isn't configured. */
export function DataProvider({
  data,
  children,
}: {
  data: DataBackend | null
  children: ReactNode
}) {
  return <DataContext value={data}>{children}</DataContext>
}

export function useData(): DataBackend | null {
  return useContext(DataContext)
}

export type Loaded<T> =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'done'; value: T; reload: () => void }

/**
 * Runs `load` and tracks its result. Pass a `useCallback`, so it runs again
 * only when what it reads changes. A null `load` stays loading.
 */
export function useLoad<T>(load: (() => Promise<T>) | null): Loaded<T> {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    load: unknown
    attempt: number
    value?: T
    failed?: boolean
  }>()
  const again = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (!load) return
    let active = true
    load().then(
      (value) => {
        if (active) setResult({ load, attempt, value })
      },
      (error: unknown) => {
        console.error(error)
        if (active) setResult({ load, attempt, failed: true })
      },
    )
    return () => {
      active = false
    }
  }, [load, attempt])

  // A result for an older `load` (say, another profile) doesn't count. A reload
  // keeps showing the old value until the new one arrives.
  if (!result || result.load !== load) return { status: 'loading' }
  if (result.failed)
    return result.attempt === attempt ? { status: 'error', retry: again } : { status: 'loading' }
  return { status: 'done', value: result.value as T, reload: again }
}
