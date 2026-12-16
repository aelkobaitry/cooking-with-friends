import { expect, test } from '@playwright/test'
import { createConfirmedUser, mainNav, postDish, signIn } from './support.ts'

test('find and follow a cook, then like and comment on their dish from the feed', async ({
  page,
  browser,
  baseURL,
}) => {
  const [cook, friend] = await Promise.all([
    createConfirmedUser('cook'),
    createConfirmedUser('friend'),
  ])
  const dish = 'Miso ramen'
  const notes = 'Rich broth, soft eggs.'

  const cookContext = await browser.newContext({ baseURL })
  const cookPage = await cookContext.newPage()
  await signIn(cookPage, cook.username)
  const postId = await postDish(cookPage, { name: dish, notes })
  await expect(cookPage.getByRole('heading', { name: '#1 in your mains' })).toBeVisible()

  await signIn(page, friend.email)
  await expect(page.getByText('Nothing here yet.')).toBeVisible()
  await page.getByRole('link', { name: 'Find people' }).click()
  await expect(page.getByRole('heading', { name: 'Find people', level: 1 })).toBeVisible()
  await page.getByLabel('Username', { exact: true }).fill(cook.username)
  await expect(page.getByText('1 person found.')).toBeVisible()
  await page
    .getByRole('list', { name: 'People' })
    .getByRole('link', { name: cook.username })
    .click()

  await expect(page.getByRole('heading', { name: cook.username, level: 1 })).toBeVisible()
  await expect(page.getByRole('tabpanel').getByRole('listitem')).toContainText(dish)
  await page.getByRole('button', { name: 'Follow', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unfollow' })).toBeVisible()
  await expect(page.getByRole('link', { name: '1 follower', exact: true })).toBeVisible()

  await mainNav(page).getByRole('link', { name: 'Feed' }).click()
  const card = page.getByRole('article', { name: dish })
  await expect(card).toContainText(cook.username)
  await expect(card).toContainText(notes)
  await card.getByRole('button', { name: 'Like, 0 likes' }).click()
  const liked = card.getByRole('button', { name: 'Like, 1 like' })
  await expect(liked).toHaveAttribute('aria-pressed', 'true')
  // The count shows before the save finishes; reloading early would cancel it.
  await expect(liked).not.toHaveAttribute('aria-disabled')
  await page.reload()
  await expect(card.getByRole('button', { name: 'Like, 1 like' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await card.getByRole('link', { name: dish }).click()
  await expect(page.getByRole('heading', { name: dish, level: 1 })).toBeVisible()
  const comments = page.getByRole('region', { name: /^Comments/ })
  await expect(comments.getByText('No comments yet.')).toBeVisible()
  const comment = 'That broth looks amazing!'
  await comments.getByLabel('Add a comment').fill(comment)
  await comments.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(comments.getByRole('listitem')).toHaveCount(1)
  await expect(comments.getByRole('listitem')).toContainText(friend.username)
  await expect(comments.getByRole('listitem')).toContainText(comment)

  await cookPage.goto(`/p/${postId}`)
  await expect(cookPage.getByRole('button', { name: 'Like, 1 like' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  const cookComments = cookPage.getByRole('region', { name: /^Comments/ })
  await expect(cookComments.getByRole('listitem')).toContainText(comment)
  await expect(cookComments.getByRole('button', { name: 'Delete your comment' })).toHaveCount(0)
  await cookContext.close()

  await comments.getByRole('button', { name: 'Delete your comment' }).click()
  await comments
    .getByRole('group', { name: 'Delete this comment?' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect(comments.getByText('No comments yet.')).toBeVisible()
  await page.reload()
  await expect(comments.getByText('No comments yet.')).toBeVisible()
})
