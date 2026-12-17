import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { answerAllWithNew, PHONE, phonePage, shoot, SHOTS, stillPage } from './shots.ts'
import { DISH_PHOTO, expectFeed, mainNav, PASSWORD, signIn, supabaseEnv } from './support.ts'

// Screenshots of the preview themes (index.html's ?theme=) next to today's look, for comparing.
const THEMES = ['sticker', 'supper-club', 'night-kitchen', 'market-fresh'] as const
const PHOTOS = path.join(SHOTS, '../photos')
const HOUR = 60 * 60 * 1000

interface DemoDish {
  name: string
  category: 'Mains' | 'Desserts'
  photo: string
  notes: string
  ingredients: string[]
  steps: string[]
  score: number
  hoursAgo: number
}

const CURRY: DemoDish = {
  name: 'Chickpea curry',
  category: 'Mains',
  photo: 'https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=1200&q=80',
  notes: 'Creamy, with lots of ginger. Better the next day.',
  ingredients: [
    '2 cans chickpeas, rinsed',
    '1 can coconut milk',
    '1 onion, finely diced',
    '3 cloves garlic',
    '2 tbsp grated ginger',
    '1 tbsp garam masala',
    'Lime and cilantro to finish',
  ],
  steps: [
    'Soften the onion in oil until golden, about 8 minutes.',
    'Add the garlic, ginger and spices and cook until fragrant.',
    'Stir in the chickpeas and coconut milk, then simmer for 20 minutes.',
    'Finish with lime and cilantro. Serve with rice or warm naan.',
  ],
  score: 9.1,
  hoursAgo: 3,
}

const PANCAKES: DemoDish = {
  name: 'Brown butter pancakes',
  category: 'Desserts',
  photo: 'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=1200&q=80',
  notes: 'Brown the butter until it smells like toffee. Worth the extra pan.',
  ingredients: ['200 g flour', '2 eggs', '300 ml buttermilk', '60 g butter', '1 tbsp sugar'],
  steps: ['Brown the butter and let it cool.', 'Whisk wet into dry.', 'Cook until bubbles pop.'],
  score: 7.6,
  hoursAgo: 52,
}

const PIZZA: DemoDish = {
  name: 'Sourdough margherita',
  category: 'Mains',
  photo: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=1200&q=80',
  notes: 'The 48-hour dough finally paid off. Leopard spots on a home oven!',
  ingredients: ['500 g 00 flour', '100 g sourdough starter', 'San Marzano tomatoes', 'Mozzarella'],
  steps: ['Ferment the dough for 48 hours.', 'Stretch, top and bake on a hot steel.'],
  score: 8.7,
  hoursAgo: 27,
}

const BOWL: DemoDish = {
  name: 'Rainbow grain bowl',
  category: 'Mains',
  photo: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=1200&q=80',
  notes: 'Weeknight staple. The lemon-tahini dressing makes it.',
  ingredients: ['1 cup quinoa', '1 avocado', 'Cherry tomatoes', 'Cucumber', '2 tbsp tahini'],
  steps: ['Cook the quinoa and let it cool.', 'Whisk tahini with lemon and water.'],
  score: 8.2,
  hoursAgo: 0.7,
}

function admin() {
  const { url, secretKey } = supabaseEnv()
  return createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } })
}

function photoExtension(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg'
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    return 'webp'
  }
  return null
}

// The network is a nice-to-have here: without it the shots use the test fixture photo.
async function downloadPhoto(url: string, name: string): Promise<string> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) return DISH_PHOTO
    const bytes = Buffer.from(await response.arrayBuffer())
    const extension = photoExtension(bytes)
    if (!extension) return DISH_PHOTO
    const file = path.join(PHOTOS, `${name}.${extension}`)
    await writeFile(file, bytes)
    return file
  } catch (error) {
    console.warn(`Couldn’t download ${url}, using the fixture photo.`, error)
    return DISH_PHOTO
  }
}

// Fixed names read better in the shots; a retry starts over with fresh accounts.
async function demoUser(username: string) {
  const db = admin()
  const email = `${username}@example.com`
  const { data: list, error: listError } = await db.auth.admin.listUsers({ perPage: 1000 })
  if (listError) throw listError
  const old = list.users.find((user) => user.email === email)
  if (old) {
    const { error } = await db.auth.admin.deleteUser(old.id)
    if (error) throw error
  }
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { username },
  })
  if (error) throw error
  return { username, id: data.user.id }
}

async function postDemoDish(page: Page, dish: DemoDish, photo: string): Promise<string> {
  await mainNav(page).getByRole('link', { name: 'Add a dish' }).click()
  await expect(page.getByRole('heading', { name: 'New dish', level: 1 })).toBeVisible()
  await page.getByLabel('Add photo').setInputFiles(photo)
  await expect(page.getByRole('img', { name: '1 of 1' })).toBeVisible()
  await page.getByLabel('Dish name').fill(dish.name)
  const category = page.getByRole('group', { name: 'Category' })
  await category.getByText(dish.category, { exact: true }).click()
  await expect(category.getByRole('radio', { name: dish.category })).toBeChecked()
  await page.getByLabel('Ingredients').fill(dish.ingredients.join('\n'))
  await page.getByLabel('Steps').fill(dish.steps.join('\n'))
  await page.getByLabel('Notes').fill(dish.notes)
  await page.getByRole('button', { name: 'Post dish' }).click()
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]+\/rank$/)
  const postId = new URL(page.url()).pathname.split('/')[2]
  await answerAllWithNew(page, dish.name)
  return postId
}

// Sets a believable score and age, which the UI can't backdate.
async function settle(postId: string, dish: DemoDish) {
  const db = admin()
  const { data: post, error } = await db
    .from('posts')
    .select('variation_id, author_id')
    .eq('id', postId)
    .single()
  if (error) throw error
  const scored = await db
    .from('variation_scores')
    .upsert(
      { variation_id: post.variation_id, owner_id: post.author_id, manual_score: dish.score },
      { onConflict: 'variation_id' },
    )
  if (scored.error) throw scored.error
  const createdAt = new Date(Date.now() - dish.hoursAgo * HOUR).toISOString()
  const dated = await db.from('posts').update({ created_at: createdAt }).eq('id', postId)
  if (dated.error) throw dated.error
}

test.use(PHONE)

test('screenshots of the design options at phone size', async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000)
  await stillPage(page)
  await mkdir(PHOTOS, { recursive: true })

  const dishes = [CURRY, PANCAKES, PIZZA, BOWL]
  const [photos, viewer, maya, theo] = await Promise.all([
    Promise.all(dishes.map((dish, i) => downloadPhoto(dish.photo, `dish-${i + 1}`))),
    demoUser('sam_cooks'),
    demoUser('maya_bakes'),
    demoUser('theo_eats'),
  ])
  const photoOf = (dish: DemoDish) => photos[dishes.indexOf(dish)]

  const cook = async (username: string, cooked: DemoDish[]) => {
    const { context, page: cookPage } = await phonePage(browser, baseURL)
    try {
      await signIn(cookPage, username)
      const ids: string[] = []
      for (const dish of cooked) ids.push(await postDemoDish(cookPage, dish, photoOf(dish)))
      return ids
    } finally {
      await context.close()
    }
  }
  const [[curryId, pancakesId], [pizzaId, bowlId]] = await Promise.all([
    cook(maya.username, [CURRY, PANCAKES]),
    cook(theo.username, [PIZZA, BOWL]),
  ])
  await settle(curryId, CURRY)
  await settle(pancakesId, PANCAKES)
  await settle(pizzaId, PIZZA)
  await settle(bowlId, BOWL)

  const db = admin()
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()
  const inserts = [
    await db.from('follows').insert([
      { follower_id: viewer.id, followee_id: maya.id },
      { follower_id: viewer.id, followee_id: theo.id },
      { follower_id: maya.id, followee_id: theo.id },
    ]),
    await db.from('likes').insert([
      { post_id: curryId, user_id: theo.id },
      { post_id: pizzaId, user_id: maya.id },
      { post_id: bowlId, user_id: maya.id },
      { post_id: pancakesId, user_id: theo.id },
    ]),
    await db.from('comments').insert([
      {
        post_id: curryId,
        author_id: theo.id,
        body: 'Making this tonight. Did you use dried or canned chickpeas?',
        created_at: ago(2),
      },
      {
        post_id: curryId,
        author_id: maya.id,
        body: 'Canned! Rinse them well and it’s on the table in 30 minutes.',
        created_at: ago(1.8),
      },
      {
        post_id: bowlId,
        author_id: maya.id,
        body: 'Stealing this for lunch prep.',
        created_at: ago(0.3),
      },
    ]),
  ]
  for (const { error } of inserts) if (error) throw error

  await signIn(page, viewer.username)
  await expect(page.getByRole('article', { name: BOWL.name })).toBeVisible()
  await page.goto(`/p/${curryId}`)
  await expect(page.getByRole('heading', { name: CURRY.name, level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Like, 1 like' }).click()
  const liked = page.getByRole('button', { name: 'Like, 2 likes' })
  await expect(liked).toHaveAttribute('aria-pressed', 'true')
  await expect(liked).not.toHaveAttribute('aria-disabled')
  const comments = page.getByRole('region', { name: /^Comments/ })
  await expect(comments.getByRole('listitem')).toHaveCount(2)
  await comments
    .getByLabel('Add a comment')
    .fill('The ginger tip is so good. I added spinach at the end.')
  await comments.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(comments.getByRole('listitem')).toHaveCount(3)

  for (const theme of THEMES) {
    const shot = (n: number, screen: string) => `opt-${theme}-${n}-${screen}`

    const { context: signedOut, page: signInPage } = await phonePage(browser, baseURL)
    try {
      await signInPage.goto(`/sign-in?theme=${theme}`)
      await expect(signInPage.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible()
      await shoot(signInPage, shot(1, 'sign-in'))
    } finally {
      await signedOut.close()
    }

    await page.goto(`/?theme=${theme}`)
    await expectFeed(page)
    await expect(page.getByRole('article')).toHaveCount(dishes.length)
    await shoot(page, shot(2, 'feed'))

    await page.goto(`/p/${curryId}?theme=${theme}`)
    await expect(page.getByRole('heading', { name: CURRY.name, level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Unfollow' })).toBeVisible()
    await expect(page.getByText('#1 in mains')).toBeVisible()
    await expect(comments.getByRole('listitem')).toHaveCount(3)
    await shoot(page, shot(3, 'dish'))
    await shoot(page, shot(4, 'dish-comments'), comments.getByRole('heading', { level: 2 }))
  }
})
