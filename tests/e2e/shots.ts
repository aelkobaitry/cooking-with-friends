import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Browser, type Locator, type Page } from '@playwright/test'

export const SHOTS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../test-results/tour',
)
export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }

export async function stillPage(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
}

export async function phonePage(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ ...PHONE, baseURL })
  const page = await context.newPage()
  await stillPage(page)
  return { context, page }
}

// Viewport shots, so the fixed tab bar and comment bar sit where people see them.
export async function shoot(page: Page, name: string, scrollTo?: Locator) {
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
  if (scrollTo) await scrollTo.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function answerAllWithNew(page: Page, dishName: string) {
  const question = page.getByRole('heading', { name: 'Which was better?' })
  const done = page.getByRole('link', { name: 'See your dish' })
  const progress = page.getByText(/^Comparison \d+ of \d+$/)
  await expect(question.or(done)).toBeVisible()
  const newPick = new RegExp(`^${escapeRegExp(dishName)}, New`)
  for (let i = 0; i < 6 && (await question.isVisible()); i++) {
    const asked = (await progress.textContent()) ?? ''
    expect(asked).toMatch(/^Comparison \d+ of \d+$/)
    await page.getByRole('button', { name: newPick }).click()
    await expect(page.getByText(asked, { exact: true })).toBeHidden()
    await expect(question.or(done)).toBeVisible()
  }
  await expect(done).toBeVisible()
}
