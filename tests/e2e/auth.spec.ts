import { expect, test } from '@playwright/test'
import { confirmationLink, expectFeed, mainNav, newUser, signIn, signOut } from './support.ts'

test('sign up, confirm the email, then sign in by email and by username', async ({ page }) => {
  const user = newUser('signup')

  await page.goto('/sign-up')
  await page.getByLabel('Username', { exact: true }).fill(user.username)
  await expect(page.getByText(`${user.username} is available`)).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill(user.password)
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await expect(page.getByText(user.email)).toBeVisible()

  await page.goto(await confirmationLink(user.email))
  await expectFeed(page)
  await expect(page.getByText('Nothing here yet.')).toBeVisible()
  await mainNav(page).getByRole('link', { name: 'Profile' }).click()
  await expect(page.getByRole('heading', { name: user.username, level: 1 })).toBeVisible()

  await signOut(page)
  await signIn(page, user.email)

  await signOut(page)
  await page.getByLabel('Email or username').fill(user.username)
  await page.getByLabel('Password', { exact: true }).fill('not-the-password1')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText(
    "That username and password don't match. Check them and try again.",
  )

  await signIn(page, user.username)
  await mainNav(page).getByRole('link', { name: 'Profile' }).click()
  await expect(page.getByRole('heading', { name: user.username, level: 1 })).toBeVisible()
})

test('pages that need an account send you to sign in', async ({ page }) => {
  await page.goto('/add')
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible()
})
