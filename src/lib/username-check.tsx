import { useCallback, useEffect, useState } from 'react'
import { usernameProblem } from './sign-up-rules'

export const USERNAME_TAKEN = 'That username is taken. Try another.'
export const CHECK_DELAY_MS = 400

export type UsernameStatus = 'idle' | 'checking' | 'available' | 'taken' | 'unknown'
type IsTaken = (username: string) => Promise<boolean | null>

export function useUsernameCheck(username: string, isTaken: IsTaken | null, current?: string) {
  const [answer, setAnswer] = useState<{ username: string; taken: boolean | null }>()
  const skip = !isTaken || username === current || usernameProblem(username) !== undefined

  useEffect(() => {
    if (skip) return
    let stale = false
    const timer = setTimeout(() => {
      isTaken(username).then(
        (taken) => {
          if (!stale) setAnswer({ username, taken })
        },
        () => {
          if (!stale) setAnswer({ username, taken: null })
        },
      )
    }, CHECK_DELAY_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [skip, isTaken, username])

  const record = useCallback((name: string, taken: boolean | null) => {
    setAnswer({ username: name, taken })
  }, [])

  let status: UsernameStatus = 'checking'
  if (skip) status = 'idle'
  else if (answer?.username === username) {
    status = answer.taken === null ? 'unknown' : answer.taken ? 'taken' : 'available'
  }
  return { status, record }
}

export function usernameStatusText(status: UsernameStatus, username: string) {
  switch (status) {
    case 'checking':
      return 'Checking…'
    case 'available':
      return `${username} is available`
    case 'unknown':
      return 'Couldn’t check that username right now. You can still continue.'
    case 'taken':
      // The field error shows it; this copy is only for the announcement.
      return <span className="visually-hidden">{USERNAME_TAKEN}</span>
    case 'idle':
      return ''
  }
}
