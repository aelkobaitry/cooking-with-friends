import { expect, test } from '@playwright/test'
import { answerAllWithNew, PHONE, phonePage, shoot, stillPage } from './shots.ts'
import {
  createConfirmedUser,
  DISH_PHOTO,
  expectFeed,
  mainNav,
  postDish,
  signIn,
} from './support.ts'

test.use(PHONE)

test('screenshot tour of the main screens at phone size', async ({ page, browser, baseURL }) => {
  test.slow()
  await stillPage(page)

  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible()
  await shoot(page, '01-sign-in')

  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await expect(page.getByRole('heading', { name: 'Reset your password', level: 1 })).toBeVisible()
  await shoot(page, '01b-forgot-password')

  await page.goto('/sign-up')
  await expect(page.getByRole('heading', { name: 'Create an account', level: 1 })).toBeVisible()
  await shoot(page, '02-sign-up')

  await page.goto('/reset-password')
  await expect(page.getByRole('heading', { name: 'Reset link expired', level: 1 })).toBeVisible()
  await shoot(page, '02b-reset-link-expired')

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
    await shoot(cookPage, '05b-rank-result')
    await shoot(cookPage, '05c-score-editor', cookPage.getByRole('group', { name: 'Score' }))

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
    await shoot(page, '08b-people-start')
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
    await shoot(page, '04b-post-comments', comments.getByRole('listitem'))

    await page.goto('/no-such-page')
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible()
    await shoot(page, '12-not-found')

    await mainNav(cookPage).getByRole('link', { name: 'Profile' }).click()
    await expect(cookPage.getByRole('heading', { name: 'My rankings' })).toBeVisible()
    await expect(cookPage.getByRole('link', { name: '1 follower', exact: true })).toBeVisible()
    await shoot(cookPage, '07-profile')

    await cookPage.getByRole('link', { name: '1 follower', exact: true }).click()
    await expect(
      cookPage.getByRole('heading', { name: 'People who follow you', level: 1 }),
    ).toBeVisible()
    await expect(cookPage.getByRole('link', { name: friend.username })).toBeVisible()
    await shoot(cookPage, '07b-followers')

    await mainNav(cookPage).getByRole('link', { name: 'Profile' }).click()
    await cookPage.getByRole('link', { name: 'Edit profile' }).click()
    await expect(cookPage.getByRole('heading', { name: 'Edit profile', level: 1 })).toBeVisible()
    await shoot(cookPage, '07c-edit-profile')

    await cookPage.goto(`/p/${curryId}`)
    await cookPage.getByRole('link', { name: 'Cook a new version' }).click()
    await expect(cookPage.getByRole('heading', { name: 'New version', level: 1 })).toBeVisible()
    const dishId = new URL(cookPage.url()).pathname.split('/')[2]
    await cookPage.getByLabel('Add photo').setInputFiles(DISH_PHOTO)
    await expect(cookPage.getByRole('img', { name: '1 of 1' })).toBeVisible()
    await cookPage.getByLabel('What did you change?').fill('Double the ginger')
    await shoot(cookPage, '10-new-version')
    await shoot(cookPage, '10b-new-version-recipe', cookPage.getByLabel('Ingredients'))
    await cookPage.getByRole('button', { name: 'Post version' }).click()
    await expect(cookPage).toHaveURL(/\/p\/[0-9a-f-]+\/rank$/)
    await answerAllWithNew(cookPage, curry)

    await cookPage.goto(`/d/${dishId}`)
    await expect(
      cookPage.getByRole('heading', { name: `${curry} versions`, level: 1 }),
    ).toBeVisible()
    await shoot(cookPage, '11-versions')

    await cookPage.getByRole('link', { name: 'Compare two versions' }).click()
    await expect(cookPage.getByRole('heading', { name: 'Compare two versions' })).toBeVisible()
    await shoot(cookPage, '11b-compare-versions')
    await cookPage.getByRole('button', { name: 'Compare', exact: true }).click()
    await expect(cookPage.getByRole('heading', { name: 'Which was better?' })).toBeVisible()
    await shoot(cookPage, '11c-compare-question')
  } finally {
    await cookContext.close()
  }
})
