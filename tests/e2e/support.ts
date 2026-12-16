import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'

export const PASSWORD = 'cooking2gether'
export const DISH_PHOTO = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures/dish.png',
)

export interface TestUser {
  username: string
  email: string
  password: string
}

export function supabaseEnv() {
  const url = process.env.E2E_SUPABASE_URL
  const publishableKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY
  const secretKey = process.env.E2E_SUPABASE_SECRET_KEY
  const mailpitUrl = process.env.E2E_MAILPIT_URL
  if (!url || !publishableKey || !secretKey || !mailpitUrl) {
    throw new Error(
      'The local Supabase stack isn’t running. Start it first (see README, End-to-end tests).',
    )
  }
  return { url, publishableKey, secretKey, mailpitUrl }
}

// Every test gets its own people, so tests can run in parallel and again on the same stack.
export function newUser(prefix: string): TestUser {
  const username = `${prefix}_${randomBytes(5).toString('hex')}`
  return { username, email: `${username}@example.com`, password: PASSWORD }
}

export async function createConfirmedUser(prefix: string): Promise<TestUser> {
  const user = newUser(prefix)
  const { url, secretKey } = supabaseEnv()
  const admin = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error } = await admin.auth.admin.createUser({
    email: user.email,
    password: user.password,
    email_confirm: true,
    user_metadata: { username: user.username },
  })
  if (error) throw error
  return user
}

interface MailpitSearch {
  messages?: { ID: string }[]
}

export async function confirmationLink(email: string): Promise<string> {
  const { mailpitUrl } = supabaseEnv()
  const query = encodeURIComponent(`to:"${email}"`)
  let link: string | undefined
  await expect
    .poll(
      async () => {
        const search = (await (
          await fetch(`${mailpitUrl}/api/v1/search?query=${query}`)
        ).json()) as MailpitSearch
        const id = search.messages?.[0]?.ID
        if (!id) return undefined
        const message = (await (await fetch(`${mailpitUrl}/api/v1/message/${id}`)).json()) as {
          Text: string
          HTML: string
        }
        link =
          /https?:\/\/\S+\/auth\/v1\/verify\?[^\s)]+/.exec(message.Text)?.[0] ??
          /href="(https?:\/\/[^"]+\/auth\/v1\/verify\?[^"]+)"/
            .exec(message.HTML)?.[1]
            ?.replaceAll('&amp;', '&')
        return link
      },
      { message: `confirmation email to ${email}`, timeout: 15_000 },
    )
    .toBeTruthy()
  return link!
}

export function mainNav(page: Page) {
  return page.getByRole('navigation', { name: 'Main' })
}

export async function expectFeed(page: Page) {
  await expect(page).toHaveTitle('Feed · Cooking with Friends')
}

export async function signIn(page: Page, identifier: string, password = PASSWORD) {
  // From /, the redirect replaces any earlier page the sign-in would return to.
  await page.goto('/')
  await expect(page).toHaveTitle('Sign in · Cooking with Friends')
  await page.getByLabel('Email or username').fill(identifier)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expectFeed(page)
}

export async function signOut(page: Page) {
  await mainNav(page).getByRole('link', { name: 'Profile' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveTitle('Sign in · Cooking with Friends')
}

export async function postDish(
  page: Page,
  dish: { name: string; category?: string; notes?: string },
): Promise<string> {
  await mainNav(page).getByRole('link', { name: 'Add a dish' }).click()
  await expect(page.getByRole('heading', { name: 'New dish', level: 1 })).toBeVisible()
  await page.getByLabel('Add photo').setInputFiles(DISH_PHOTO)
  await expect(page.getByRole('img', { name: '1 of 1' })).toBeVisible()
  await page.getByLabel('Dish name').fill(dish.name)
  const category = page.getByRole('group', { name: 'Category' })
  await category.getByText(dish.category ?? 'Mains', { exact: true }).click()
  await expect(category.getByRole('radio', { name: dish.category ?? 'Mains' })).toBeChecked()
  await page.getByLabel('Ingredients').fill('4 eggs\n200 g flour')
  await page.getByLabel('Steps').fill('Mix everything\nCook until golden')
  if (dish.notes) await page.getByLabel('Notes').fill(dish.notes)
  await page.getByRole('button', { name: 'Post dish' }).click()
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]+\/rank$/)
  return new URL(page.url()).pathname.split('/')[2]
}
