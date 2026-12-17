import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { createConfirmedUser, expectFeed, mainNav, postDish, signIn } from './support.ts'

const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../test-results/tour')
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }

test.use(PHONE)

async function stillPage(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
}

async function phonePage(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ ...PHONE, baseURL })
  const page = await context.newPage()
  await stillPage(page)
  return { context, page }
}

async function shoot(page: Page, name: string) {
  // Scrolling to the end starts any lazy photos below the fold.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect
    .poll(() =>
      page
        .locator('img')
        .evaluateAll((images: HTMLImageElement[]) =>
          images.every((image) => image.complete && image.naturalWidth > 0),
        ),
    )
    .toBe(true)
  await page.evaluate(async () => {
    await document.fonts.ready
    window.scrollTo(0, 0)
  })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true })
}

test('screenshot tour of the main screens at phone size', async ({ page, browser, baseURL }) => {
  test.slow()
  await stillPage(page)

  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible()
  await shoot(page, '01-sign-in')

  await page.goto('/sign-up')
  await expect(page.getByRole('heading', { name: 'Create an account', level: 1 })).toBeVisible()
  await shoot(page, '02-sign-up')

  const [cook, friend] = await Promise.all([
    createConfirmedUser('cook'),
    createConfirmedUser('friend'),
  ])
  const pasta = 'Lemon pasta'
  const curry = 'Chickpea curry'

  const { context: cookContext, page: cookPage } = await phonePage(browser, baseURL)
  try {
    await signIn(cookPage, cook.username)
    await mainNav(cookPage).getByRole('link', { name: 'Add a dish' }).click()
    await expect(cookPage.getByRole('heading', { name: 'New dish', level: 1 })).toBeVisible()
    await shoot(cookPage, '06-add-dish')

    await postDish(cookPage, { name: pasta, notes: 'Bright, zesty and done in 20 minutes.' })
    await expect(cookPage.getByRole('heading', { name: '#1 in your mains' })).toBeVisible()
    const curryId = await postDish(cookPage, { name: curry, notes: 'Creamy, with lots of ginger.' })
    await expect(cookPage.getByRole('heading', { name: 'Which was better?' })).toBeVisible()
    await expect(cookPage.getByRole('button', { name: `${pasta}, Your #1 · 5.0` })).toBeVisible()
    await shoot(cookPage, '05-which-was-better')
    await cookPage.getByRole('button', { name: `${curry}, New` }).click()
    await expect(cookPage.getByRole('heading', { name: '#1 in your mains' })).toBeVisible()

    await signIn(page, friend.username)
    await expect(page.getByText('Nothing here yet.')).toBeVisible()
    await shoot(page, '09-empty-feed')

    await page.getByRole('link', { name: 'Find people' }).click()
    await expect(page.getByRole('heading', { name: 'Find people', level: 1 })).toBeVisible()
    await page.getByLabel('Username', { exact: true }).fill(cook.username)
    await expect(page.getByText('1 person found.')).toBeVisible()
    await shoot(page, '08-people-search')

    await page
      .getByRole('list', { name: 'People' })
      .getByRole('link', { name: cook.username })
      .click()
    await expect(page.getByRole('heading', { name: cook.username, level: 1 })).toBeVisible()
    await page.getByRole('button', { name: 'Follow', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Unfollow' })).toBeVisible()

    await mainNav(page).getByRole('link', { name: 'Feed' }).click()
    await expectFeed(page)
    await expect(page.getByRole('article', { name: curry })).toBeVisible()
    await expect(page.getByRole('article', { name: pasta })).toBeVisible()
    await shoot(page, '03-feed')

    await page.goto(`/p/${curryId}`)
    await expect(page.getByRole('heading', { name: curry, level: 1 })).toBeVisible()
    await page.getByRole('button', { name: 'Like, 0 likes' }).click()
    const liked = page.getByRole('button', { name: 'Like, 1 like' })
    await expect(liked).toHaveAttribute('aria-pressed', 'true')
    await expect(liked).not.toHaveAttribute('aria-disabled')
    const comments = page.getByRole('region', { name: /^Comments/ })
    await expect(comments.getByText('No comments yet.')).toBeVisible()
    await comments.getByLabel('Add a comment').fill('That looks so cozy! Recipe please?')
    await comments.getByRole('button', { name: 'Post', exact: true }).click()
    await expect(comments.getByRole('listitem')).toHaveCount(1)
    await shoot(page, '04-post')

    await mainNav(cookPage).getByRole('link', { name: 'Profile' }).click()
    await expect(cookPage.getByRole('heading', { name: 'My rankings' })).toBeVisible()
    await expect(cookPage.getByRole('link', { name: '1 follower', exact: true })).toBeVisible()
    await shoot(cookPage, '07-profile')
  } finally {
    await cookContext.close()
  }
})
