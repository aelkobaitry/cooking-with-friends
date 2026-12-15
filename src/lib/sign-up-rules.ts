export type SignUpField = 'displayName' | 'username' | 'email' | 'password'
export type SignUpErrors = Partial<Record<SignUpField, string>>

export const USERNAME_RULE = 'Use 3 to 30 lowercase letters, numbers or underscores.'

/** Checks the sign-up form the same way the database will. */
export function checkSignUp(values: Record<SignUpField, string>): SignUpErrors {
  const errors: SignUpErrors = {}
  const name = values.displayName.trim()
  if (!name) errors.displayName = 'Enter your name.'
  else if (name.length > 60) errors.displayName = 'Keep your name to 60 characters or fewer.'
  if (!/^[a-z0-9_]{3,30}$/.test(values.username) || !/[a-z0-9]/.test(values.username)) {
    errors.username = USERNAME_RULE
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) {
    errors.email = 'Enter an email address like name@example.com.'
  }
  const password = values.password
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    errors.password = 'Use at least 8 characters, with letters and numbers.'
  }
  return errors
}
