import { expect, test, type Page } from '@playwright/test'
import { createConfirmedUser, mainNav, postDish, signIn } from './support.ts'

async function expectResult(page: Page, title: string, line: string) {
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  await expect(page.getByText(line, { exact: true })).toBeVisible()
}

async function expectRankings(page: Page, expected: [name: string, score: string][]) {
  await mainNav(page).getByRole('link', { name: 'Profile' }).click()
  await expect(page.getByRole('heading', { name: 'My rankings' })).toBeVisible()
  const rows = page.getByRole('tabpanel').getByRole('listitem')
  await expect(rows).toHaveCount(expected.length)
  for (const [i, [name, score]] of expected.entries()) {
    await expect(rows.nth(i)).toContainText(`Number ${i + 1}`)
    await expect(rows.nth(i)).toContainText(name)
    await expect(rows.nth(i)).toContainText(`Score ${score}`)
  }
}

test('post dishes with a photo and rank them against each other', async ({ page }) => {
  const cook = await createConfirmedUser('ranker')
  await signIn(page, cook.username)

  const pasta = 'Lemon pasta'
  await postDish(page, { name: pasta, notes: 'Bright and quick.' })
  await expectResult(page, '#1 in your mains', 'It’s the first dish in your mains.')

  await page.getByRole('link', { name: 'See your dish' }).click()
  await expect(page.getByRole('heading', { name: pasta, level: 1 })).toBeVisible()
  const photo = page.getByRole('list', { name: 'Photos' }).getByRole('img', { name: pasta })
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)

  const curry = 'Chickpea curry'
  await postDish(page, { name: curry })
  await expect(page.getByRole('heading', { name: 'Which was better?' })).toBeVisible()
  await expect(page.getByText('Comparison 1 of 1', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: `${pasta}, Your #1 · 5.0` })).toBeVisible()
  await page.getByRole('button', { name: `${curry}, New` }).click()
  await expectResult(page, '#1 in your mains', 'It’s now at the top of your mains.')

  // Changing your mind replaces the earlier answer instead of adding to it.
  await page.getByRole('button', { name: 'Redo comparisons' }).click()
  await page.getByRole('button', { name: `${pasta}, Your #2 · 3.3` }).click()
  await expectResult(page, '#2 in your mains', `It’s just below ${pasta}.`)
  await expectRankings(page, [
    [pasta, '6.7'],
    [curry, '3.3'],
  ])

  const tart = 'Tomato tart'
  await postDish(page, { name: tart })
  await expect(page.getByText('Comparison 1 of 2', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: `${curry}, Your #2 · 3.3` })).toBeVisible()
  await page.getByRole('button', { name: `${tart}, New` }).click()
  await expect(page.getByText('Comparison 2 of 2', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: `${pasta}, Your #1 · 6.7` }).click()
  await expectResult(page, '#2 in your mains', `It’s just below ${pasta}.`)
  await expectRankings(page, [
    [pasta, '7.5'],
    [tart, '5.0'],
    [curry, '2.5'],
  ])
})
