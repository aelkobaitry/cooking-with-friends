/** Form checks that match the database's rules on profiles (see the profiles migration). */

export type SignUpField = 'displayName' | 'username' | 'email' | 'password'
export type SignUpErrors = Partial<Record<SignUpField, string>>

export const USERNAME_RULE = 'Use 3 to 30 lowercase letters, numbers or underscores.'
export const BIO_MAX = 280

/** Length in characters as Postgres counts them (code points, not UTF-16 units). */
export function charLength(text: string) {
  return [...text].length
}

export function nameProblem(displayName: string): string | undefined {
  const name = displayName.trim()
  if (!name) return 'Enter your name.'
  if (charLength(name) > 60) return 'Keep your name to 60 characters or fewer.'
}

export function usernameProblem(username: string): string | undefined {
  if (!/^[a-z0-9_]{3,30}$/.test(username) || !/[a-z0-9]/.test(username)) return USERNAME_RULE
}

export function bioProblem(bio: string): string | undefined {
  if (charLength(bio.trim()) > BIO_MAX) return `Keep your bio to ${BIO_MAX} characters or fewer.`
}

/** Checks the sign-up form the same way the database will. */
export function checkSignUp(values: Record<SignUpField, string>): SignUpErrors {
  const errors: SignUpErrors = {}
  const name = nameProblem(values.displayName)
  if (name) errors.displayName = name
  const username = usernameProblem(values.username)
  if (username) errors.username = username
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) {
    errors.email = 'Enter an email address like name@example.com.'
  }
  const password = values.password
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    errors.password = 'Use at least 8 characters, with letters and numbers.'
  }
  return errors
}
