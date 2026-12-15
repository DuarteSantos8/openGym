// Nutrition foods (IronVane completion, slice 2): favourites, recipes, water in US fl oz, and the
// diary screen with its sheets at 320, 375, 768 and 1440 px. Everything runs as a guest with the
// nutrition module on, in the dark theme, and every name, number and id is a synthetic fixture.
// A request to any other host fails the test (fixtures.mjs); the screen asks for no catalogue media.
import AxeBuilder from '@axe-core/playwright'
import { test as offline, expect, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, colorScheme: 'dark', reducedMotion: 'reduce' })

// A synthetic guest. With `data`, the diary holds two foods, a favourite, a recipe whose lentils
// have no protein value, two water entries and a goal. Self-contained: it runs inside the page.
function seedState({ lang, data }) {
  const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
  localStorage.setItem('gym_guest', '1')
  Object.assign(s, { lang, langAuto: false, theme: 'dark', gifSize: 'off', seasonal: { halloween: 'off', christmas: 'off' } })
  s.modules = { ...s.modules, nutrition: true }
  if (data) {
    const now = new Date()
    const day = new Intl.DateTimeFormat('sv-SE').format(now)
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const id = n => 'f0f496b4-27a5-4338-a91a-bfd83f03' + String(n).padStart(4, '0')
    s.nutritionEntries = [
      { id: id(1), schemaVersion: 1, day, timeZone, meal: 'breakfast', label: 'QA oats', amountG: 100, energyKcal: 380, proteinG: 13, carbohydrateG: 61, fatG: 7 },
      { id: id(2), schemaVersion: 1, day, timeZone, meal: 'lunch', label: 'QA leftover lentil and vegetable stew with a deliberately long name', amountG: 250, energyKcal: 310, proteinG: 22 },
    ]
    s.nutritionFoods = [
      { schemaVersion: 1, id: id(11), kind: 'favorite', label: 'QA yogurt', createdAt: '2026-12-01T08:00:00.000Z', amountG: 150, energyKcal: 120, proteinG: 15, carbohydrateG: 6, fatG: 3 },
      { schemaVersion: 1, id: id(12), kind: 'recipe', label: 'QA soup', createdAt: '2026-12-01T08:00:00.000Z', servings: 2, ingredients: [
        { label: 'QA carrot', amountG: 300, energyKcal: 120, proteinG: 3, carbohydrateG: 28, fatG: 1 },
        { label: 'QA lentils', amountG: 200, energyKcal: 700, carbohydrateG: 120, fatG: 3 },
      ] },
    ]
    s.hydrationEntries = [250, 500].map((ml, i) => ({ id: id(21 + i), schemaVersion: 1, createdAt: now.toISOString(), createdBy: 'manual', day, timeZone, ml, occurredAt: now.toISOString() }))
    s.waterGoalMl = 2000
  }
  localStorage.setItem('gym_state_v1', JSON.stringify(s))
}

async function openNutrition(page, { lang = 'en', data = false } = {}) {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await seedOnNextLoad(page, seedState, { lang, data })
  await page.goto('/#/nutrition')
  await expect(page.locator('.nutrition h1')).toBeVisible()
}

const afterLayout = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}'))
// Modals rewinds a closed sheet's history entry asynchronously, and puts the page's scroll position back
// on the frame after the close. Wait for both before a reload (the traversal cannot take it with it) and
// before scrolling the page: a scroll made earlier is undone by that restore.
async function settle(page) {
  await expect.poll(() => page.evaluate(() => history.state?.openGymSheet === true)).toBe(false)
  await afterLayout(page)
}
async function closeSheet(page) {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await settle(page)
}

const DASH = String.fromCharCode(0x2013) // an unknown total reads as a dash, never as a zero
const total = (page, label, value) => page.locator('.nutrition-summary').getByRole('group', { name: `${label}: ${value}`, exact: true })
async function expectTotals(page, { energy, protein, carbs, fat }) {
  await expect(total(page, 'Energy (kcal)', energy)).toBeVisible()
  await expect(total(page, 'Protein (g)', protein)).toBeVisible()
  await expect(total(page, 'Carbohydrate (g)', carbs)).toBeVisible()
  await expect(total(page, 'Fat (g)', fat)).toBeVisible()
}

const diaryRows = page => page.locator('[data-entry-kind="canonical"]')
const favouritesCard = page => page.locator('section[aria-labelledby="nutrition-favourites-title"]')
const recipesCard = page => page.locator('section[aria-labelledby="nutrition-recipes-title"]')
const waterCard = page => page.locator('section.card', { has: page.getByRole('heading', { name: 'Water', exact: true }) })

// One ingredient typed by hand. A nutrient left out stays blank, which the recipe reads as unknown.
async function addByHand(dialog, { label, amount, unit = 'g', ...nutrients }) {
  await dialog.getByRole('button', { name: 'Add by hand', exact: true }).click()
  await dialog.locator('input[name="handLabel"]').fill(label)
  await dialog.locator('input[name="handAmount"]').fill(amount)
  await dialog.locator('select[name="handUnit"]').selectOption(unit)
  for (const [key, value] of Object.entries(nutrients)) await dialog.locator(`input[name="hand-${key}"]`).fill(value)
  await dialog.getByRole('button', { name: 'Add ingredient', exact: true }).click()
  await expect(dialog.locator('input[name="handLabel"]')).toHaveCount(0)
}

// Log a food by hand, star it, find it, reuse it at twice the portion, then unstar and undo.
async function favouriteFlow(page) {
  const diary = diaryRows(page), favourites = favouritesCard(page), dialog = page.getByRole('dialog')
  const field = name => dialog.getByLabel(name, { exact: true })
  const star = row => row.getByRole('button', { name: 'Favourite: QA yogurt', exact: true })

  await page.getByRole('button', { name: 'Add food', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Add food', exact: true })).toBeVisible()
  await field('Food name').fill('QA yogurt')
  await dialog.locator('select[name="meal"]').selectOption('breakfast')
  await field('Amount').fill('150')
  await field('Energy (kcal)').fill('120')
  await field('Protein (g)').fill('15')
  await field('Carbohydrate (g)').fill('6')
  await field('Fat (g)').fill('3')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(diary).toHaveCount(1)
  const original = diary.filter({ hasText: '150 g' })
  await expect(original.locator('.nutrition-entry strong')).toHaveText('QA yogurt')
  await expectTotals(page, { energy: '120', protein: '15', carbs: '6', fat: '3' })

  // Star it: it appears in Favourites, and a search finds it or says nothing matches.
  await expect(star(original)).toHaveAttribute('aria-pressed', 'false')
  await star(original).click()
  await expect(star(original)).toHaveAttribute('aria-pressed', 'true')
  const saved = favourites.locator('[data-favourite]')
  await expect(saved).toHaveCount(1)
  await expect(saved).toContainText('150 g')
  const search = favourites.locator('input[name="favouriteSearch"]')
  await search.fill('zzz')
  await expect(favourites.getByText('Nothing matches this search.')).toBeVisible()
  await expect(saved).toHaveCount(0)
  await search.fill('yog')
  await expect(saved).toHaveCount(1)

  // Use it: the sheet opens on the saved portion. Another portion scales the totals with it, and the
  // diary stays as it was until Save.
  await saved.locator('.nutrition-pick').click()
  await expect(dialog.getByRole('heading', { name: 'Add food', exact: true })).toBeVisible()
  await expect(field('Food name')).toHaveValue('QA yogurt')
  await expect(field('Amount')).toHaveValue('150')
  await expect(field('Energy (kcal)')).toHaveValue('120')
  await field('Amount').fill('300')
  await expect(field('Energy (kcal)')).toHaveValue('240')
  await expect(field('Protein (g)')).toHaveValue('30')
  await expect(field('Carbohydrate (g)')).toHaveValue('12')
  await expect(field('Fat (g)')).toHaveValue('6')
  await expect(diary).toHaveCount(1)
  await expectTotals(page, { energy: '120', protein: '15', carbs: '6', fat: '3' })
  expect((await stored(page)).nutritionEntries).toHaveLength(1)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(diary).toHaveCount(2)
  await expect(diary.filter({ hasText: '300 g' })).toHaveCount(1)
  await expectTotals(page, { energy: '360', protein: '45', carbs: '18', fat: '9' })
  // Only the 150 g portion is the saved food; the 300 g entry is another amount of it.
  await expect(star(diary.filter({ hasText: '300 g' }))).toHaveAttribute('aria-pressed', 'false')

  // A reload brings both entries and the favourite back.
  await settle(page)
  await page.reload()
  await expect(diary).toHaveCount(2)
  await expectTotals(page, { energy: '360', protein: '45', carbs: '18', fat: '9' })
  await expect(saved).toHaveCount(1)
  await expect(star(diary.filter({ hasText: '150 g' }))).toHaveAttribute('aria-pressed', 'true')

  // Unstar and undo. Focus never falls to the page: it goes to the list's heading, then to the row brought back.
  await saved.getByRole('button', { name: 'Favourite: QA yogurt', exact: true }).click()
  await expect(favourites.getByText('Favourite removed')).toBeVisible()
  await expect(saved).toHaveCount(0)
  await expect(favourites.getByText('No favourites yet. Save one from a diary entry or a food lookup.')).toBeVisible()
  await expect(star(diary.filter({ hasText: '150 g' }))).toHaveAttribute('aria-pressed', 'false')
  await expect(favourites.getByRole('heading', { name: 'Favourites', exact: true })).toBeFocused()
  await favourites.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(saved).toHaveCount(1)
  await expect(saved.locator('.nutrition-pick')).toBeFocused()
  await expect(favourites.getByText('Favourite removed')).toHaveCount(0)
  await expect(star(diary.filter({ hasText: '150 g' }))).toHaveAttribute('aria-pressed', 'true')
  await expect(diary).toHaveCount(2)
}

test('favourite: log, star, find, reuse at another portion, save, reload, unstar and undo', async ({ page }) => {
  await openNutrition(page)
  await expect(favouritesCard(page).getByText('No favourites yet. Save one from a diary entry or a food lookup.')).toBeVisible()
  await favouriteFlow(page)
})

test('recipe: two ingredients, one without protein, edited, logged at 1.5 servings, edited, deleted and restored', async ({ page }) => {
  await openNutrition(page)
  const dialog = page.getByRole('dialog'), recipes = recipesCard(page), diary = diaryRows(page)
  const row = recipes.locator('[data-recipe]')
  const logged = diary.filter({ hasText: '1.5 × QA soup' })
  await expect(recipes.getByText('No recipes yet.')).toBeVisible()

  await page.getByRole('button', { name: 'New recipe', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'New recipe', exact: true })).toBeVisible()
  await dialog.locator('input[name="recipeName"]').fill('QA soup')
  await dialog.locator('input[name="servings"]').fill('2')
  await addByHand(dialog, { label: 'QA carrot', amount: '300', energyKcal: '120', proteinG: '3', carbohydrateG: '28', fatG: '1' })
  await addByHand(dialog, { label: 'QA lentils', amount: '100', energyKcal: '350', carbohydrateG: '60', fatG: '1.5' })
  const perServing = key => dialog.locator(`[data-nutrient="${key}"] dd`)
  const incomplete = 'At least 1.5 (incomplete, ingredients without a value: 1)'
  await expect(perServing('energyKcal')).toHaveText('235')
  await expect(perServing('proteinG')).toHaveText(incomplete)
  await expect(perServing('carbohydrateG')).toHaveText('44')
  await expect(perServing('fatG')).toHaveText('1.25')

  // A quantity is edited: its totals scale, and the unknown protein stays unknown.
  await dialog.getByRole('spinbutton', { name: 'Amount: QA lentils (g)', exact: true }).fill('200')
  await expect(perServing('energyKcal')).toHaveText('410')
  await expect(perServing('proteinG')).toHaveText(incomplete)
  await expect(perServing('carbohydrateG')).toHaveText('74')
  await expect(perServing('fatG')).toHaveText('2')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('QA soup')
  await expect(row).toContainText('Servings: 2')

  // 1.5 servings: the totals are the serving's times 1.5, and the unknown protein is unknown, not zero.
  await recipes.getByRole('button', { name: 'Log recipe: QA soup', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Log recipe', exact: true })).toBeVisible()
  await dialog.getByLabel('Servings to log', { exact: true }).fill('1.5')
  await dialog.locator('select[name="meal"]').selectOption('lunch')
  const entryTotal = key => dialog.locator(`[data-nutrient="${key}"] dd`)
  await expect(entryTotal('energyKcal')).toHaveText('615')
  await expect(entryTotal('proteinG')).toHaveText('Unknown')
  await expect(entryTotal('carbohydrateG')).toHaveText('111')
  await expect(entryTotal('fatG')).toHaveText('3')
  await expect(dialog.getByText('Nutrients an ingredient does not know are left out.')).toBeVisible()
  await expect(diary).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Log food', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(diary).toHaveCount(1)
  await expect(logged).toHaveCount(1)
  await expect(logged.locator('.nutrition-entry strong')).toHaveText('QA soup')
  await expect(logged.locator('.ss')).toHaveText('375 g · 1.5 × QA soup (250 g)')
  const diaryTotals = { energy: '615', protein: DASH, carbs: '111', fat: '3' }
  await expectTotals(page, diaryTotals)
  await expect(total(page, 'Protein (g)', DASH)).toContainText('1 entry unknown')

  // The recipe is edited, then deleted. The diary entry is a copy: neither touches it.
  await recipes.getByRole('button', { name: 'Edit: QA soup', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Edit recipe', exact: true })).toBeVisible()
  await dialog.locator('input[name="recipeName"]').fill('QA soup, big pot')
  await dialog.locator('input[name="servings"]').fill('4')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row).toContainText('QA soup, big pot')
  await expect(row).toContainText('Servings: 4')
  await expect(logged.locator('.ss')).toHaveText('375 g · 1.5 × QA soup (250 g)')
  await expectTotals(page, diaryTotals)

  await recipes.getByRole('button', { name: 'Delete: QA soup, big pot', exact: true }).click()
  await expect(recipes.getByText('Recipe deleted')).toBeVisible()
  await expect(row).toHaveCount(0)
  await expect(recipes.getByText('No recipes yet.')).toBeVisible()
  await expect(logged.locator('.nutrition-entry strong')).toHaveText('QA soup')
  await expect(logged.locator('.ss')).toHaveText('375 g · 1.5 × QA soup (250 g)')
  await expectTotals(page, diaryTotals)

  // Undo brings the recipe back as it was last saved, and it survives a reload.
  await recipes.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('QA soup, big pot')
  await expect(row).toContainText('Servings: 4')
  await settle(page)
  await page.reload()
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('QA soup, big pot')
  await expect(row).toContainText('Servings: 4')
  await expect(diary).toHaveCount(1)
  await expect(logged.locator('.ss')).toHaveText('375 g · 1.5 × QA soup (250 g)')
  await expectTotals(page, diaryTotals)
})

test('invalid input: no ingredients, zero servings and an unusable ingredient are refused, and nothing is saved', async ({ page }) => {
  await openNutrition(page, { data: true })
  const dialog = page.getByRole('dialog'), failure = dialog.getByRole('alert')
  const before = (await stored(page)).nutritionFoods
  const recipes = recipesCard(page).locator('[data-recipe]')
  await expect(recipes).toHaveCount(1)

  await page.getByRole('button', { name: 'New recipe', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'New recipe', exact: true })).toBeVisible()
  await dialog.locator('input[name="recipeName"]').fill('QA empty')
  await dialog.locator('input[name="servings"]').fill('2')
  // No ingredient: nothing to total, and Save says what is missing.
  await expect(dialog.getByText('Add at least one ingredient.')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Per serving', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(failure).toContainText('Could not save recipe')
  await expect(failure).toContainText('Add at least one ingredient.')
  await expect(failure).not.toContainText('another device')
  await expect(dialog).toBeVisible()

  // An ingredient with no amount is not added.
  await dialog.getByRole('button', { name: 'Add by hand', exact: true }).click()
  await dialog.locator('input[name="handLabel"]').fill('QA carrot')
  await dialog.locator('input[name="handAmount"]').fill('0')
  await dialog.locator('input[name="hand-energyKcal"]').fill('120')
  await dialog.getByRole('button', { name: 'Add ingredient', exact: true }).click()
  await expect(dialog.getByText('Check the amount and calculated totals.')).toBeVisible()
  await expect(dialog.locator('.nutrition-ingredients li')).toHaveCount(0)
  await dialog.locator('input[name="handAmount"]').fill('300')
  await dialog.getByRole('button', { name: 'Add ingredient', exact: true }).click()
  await expect(dialog.locator('.nutrition-ingredients li')).toHaveCount(1)

  // A yield of zero: no totals either, and Save names the allowed range.
  await dialog.locator('input[name="servings"]').fill('0')
  await expect(dialog.getByRole('heading', { name: 'Per serving', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(failure).toContainText('Could not save recipe')
  await expect(failure).toContainText('Servings must be from 0.01 to 1,000.')
  await expect(dialog).toBeVisible()
  expect((await stored(page)).nutritionFoods).toEqual(before)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await settle(page)
  await expect(recipes).toHaveCount(1)
  expect((await stored(page)).nutritionFoods).toEqual(before)

  // Logging a recipe: no servings, or more than the limit, cannot be logged.
  await recipesCard(page).getByRole('button', { name: 'Log recipe: QA soup', exact: true }).click()
  const count = dialog.getByLabel('Servings to log', { exact: true }), log = dialog.getByRole('button', { name: 'Log food', exact: true })
  await expect(log).toBeEnabled()
  for (const bad of ['0', '101']) {
    await count.fill(bad)
    await expect(log).toBeDisabled()
    await expect(dialog.getByText('Check the amount and calculated totals.')).toBeVisible()
  }
  await count.fill('1')
  await expect(log).toBeEnabled()
  await closeSheet(page)
  await expect(diaryRows(page)).toHaveCount(2)
})

test('water in US fl oz: switch, add, edit, reload and switch back, with the stored millilitres never moving', async ({ page }) => {
  await openNutrition(page)
  const water = waterCard(page), rows = water.locator('.nutrition-list li')
  const totalLine = water.getByText(/^Daily totals: /)
  const unit = water.locator('select[name="waterUnit"]')
  const quick = name => water.getByRole('button', { name, exact: true })
  const ml = async () => ((await stored(page)).hydrationEntries || []).map(e => e.ml)
  const rowOf = text => rows.filter({ has: page.locator('strong', { hasText: new RegExp(`^${text}$`) }) })
  // The row open for edit has its own Save and Cancel; the goal's Save is the card's own.
  const editing = rows.filter({ has: page.locator('input[name="waterEntry"]') })

  // 250 mL typed in mL.
  await water.locator('input[name="waterAmount"]').fill('250')
  await water.getByRole('button', { name: 'Add water', exact: true }).click()
  await expect(rowOf('250 mL')).toHaveCount(1)
  await expect(totalLine).toHaveText('Daily totals: 250 mL')
  expect(await ml()).toEqual([250])

  // Switching the unit changes what is shown, and the stored amount stays 250.
  await unit.selectOption('floz')
  await expect(quick('8 fl oz')).toBeVisible()
  await expect(quick('16 fl oz')).toBeVisible()
  await expect(quick('250 mL')).toHaveCount(0)
  await expect(rowOf('8.5 fl oz')).toHaveCount(1)
  await expect(totalLine).toHaveText('Daily totals: 8.5 fl oz')
  expect(await ml()).toEqual([250])
  expect((await stored(page)).waterUnit).toBe('floz')

  // The field opens on the shown 8.5. Saved as it is, it writes nothing: 8.5 fl oz would be 251 mL.
  await rowOf('8.5 fl oz').getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(water.locator('input[name="waterEntry"]')).toHaveValue('8.5')
  await editing.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(rowOf('8.5 fl oz')).toHaveCount(1)
  expect(await ml()).toEqual([250])

  // Quick add: a cup and a pint, stored as 237 and 473 mL.
  await quick('8 fl oz').click()
  await quick('16 fl oz').click()
  await expect(rowOf('8 fl oz')).toHaveCount(1)
  await expect(rowOf('16 fl oz')).toHaveCount(1)
  await expect(totalLine).toHaveText('Daily totals: 32.5 fl oz')
  expect(await ml()).toEqual([250, 237, 473])

  // Edit the cup to 10 fl oz: 296 mL.
  await rowOf('8 fl oz').getByRole('button', { name: 'Edit', exact: true }).click()
  await water.locator('input[name="waterEntry"]').fill('10')
  await editing.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(rowOf('10 fl oz')).toHaveCount(1)
  await expect(totalLine).toHaveText('Daily totals: 34.5 fl oz')
  expect(await ml()).toEqual([250, 296, 473])

  // The goal is whole mL too: shown in fl oz, saved as shown, it stays 2000.
  await unit.selectOption('ml')
  await water.locator('input[name="waterGoal"]').fill('2000')
  await water.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(totalLine).toHaveText('Daily totals: 1,019 mL / 2,000 mL')
  await unit.selectOption('floz')
  await expect(water.locator('input[name="waterGoal"]')).toHaveValue('67.6')
  await expect(totalLine).toHaveText('Daily totals: 34.5 fl oz / 67.6 fl oz')
  await water.getByRole('button', { name: 'Save', exact: true }).click()
  expect((await stored(page)).waterGoalMl).toBe(2000)

  // A reload keeps the unit and the amounts.
  await page.reload()
  await expect(unit).toHaveValue('floz')
  await expect(rowOf('10 fl oz')).toHaveCount(1)
  await expect(rowOf('16 fl oz')).toHaveCount(1)
  await expect(totalLine).toHaveText('Daily totals: 34.5 fl oz / 67.6 fl oz')

  // Back to mL: the amounts are exactly what was stored, not what the fl oz rounded to.
  const beforeSwitch = await ml()
  await unit.selectOption('ml')
  await expect(rowOf('250 mL')).toHaveCount(1)
  await expect(rowOf('296 mL')).toHaveCount(1)
  await expect(rowOf('473 mL')).toHaveCount(1)
  await expect(totalLine).toHaveText('Daily totals: 1,019 mL / 2,000 mL')
  expect(await ml()).toEqual(beforeSwitch)
  expect(await ml()).toEqual([250, 296, 473])
  const after = await stored(page)
  expect(after.waterUnit).toBe('ml')
  expect(after.waterGoalMl).toBe(2000)
})

// The same favourite flow with the network gone. The service worker answers the reloads, and the
// rest of the flow never needed a server. Plain fixtures: no media route in the way (Firefox rejects
// an offline navigation before the worker can answer when a route is active).
offline.describe('offline', () => {
  offline.use({ serviceWorkers: 'allow' })
  offline('the favourite flow works after the network goes away, reloads included', async ({ page, context }) => {
    await openNutrition(page)
    await page.evaluate(() => navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready))
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    try {
      expect(await page.evaluate(() => navigator.onLine)).toBe(false)
      const response = await page.reload()
      expect(response.fromServiceWorker()).toBe(true)
      await expect(page.locator('.nutrition h1')).toBeVisible()
      await favouriteFlow(page)
    } finally { await context.setOffline(false) }
  })
})

// The sheets, as a person opens them: the control that opens each, the heading it shows and the
// actions at its foot.
const SHEETS = [
  { name: 'Add food', heading: 'Add food', actions: ['Cancel', 'Save'],
    opener: page => page.getByRole('button', { name: 'Add food', exact: true }) },
  { name: 'Edit food', heading: 'Edit food', actions: ['Copy to', 'Cancel', 'Save'],
    opener: page => diaryRows(page).first().getByRole('button', { name: 'Edit', exact: true }) },
  { name: 'New recipe', heading: 'New recipe', actions: ['Add by hand', 'Cancel', 'Save'],
    opener: page => page.getByRole('button', { name: 'New recipe', exact: true }) },
  { name: 'Edit recipe', heading: 'Edit recipe', actions: ['Add by hand', 'Cancel', 'Save'],
    opener: page => page.getByRole('button', { name: 'Edit: QA soup', exact: true }) },
  { name: 'Log recipe', heading: 'Log recipe', actions: ['Cancel', 'Log food'],
    opener: page => page.getByRole('button', { name: 'Log recipe: QA soup', exact: true }) },
]

async function expectNoOverflow(page, where) {
  await afterLayout(page)
  const m = await page.evaluate(() => {
    const sheet = document.querySelector('#modal-root .sheet')
    return { scroll: document.scrollingElement.scrollWidth, inner: window.innerWidth,
      sheet: sheet && { scroll: sheet.scrollWidth, client: sheet.clientWidth } }
  })
  expect(m.scroll, `${where}: page scrollWidth ${m.scroll} over innerWidth ${m.inner}`).toBeLessThanOrEqual(m.inner)
  if (m.sheet) expect(m.sheet.scroll, `${where}: sheet scrollWidth over clientWidth`).toBeLessThanOrEqual(m.sheet.client + 1)
}

async function expectSheetFits(page, where) {
  const m = await page.getByRole('dialog').evaluate(el => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight }
  })
  expect(m.left, `${where}: sheet left`).toBeGreaterThanOrEqual(-1)
  expect(m.right, `${where}: sheet right`).toBeLessThanOrEqual(m.w + 1)
  expect(m.top, `${where}: sheet top`).toBeGreaterThanOrEqual(-1)
  expect(m.bottom, `${where}: sheet bottom`).toBeLessThanOrEqual(m.h + 1)
}

// Every control in `scope` is at least 44 by 44 CSS px (WCAG 2.5.5 target size).
async function expectTargets(scope, where) {
  const small = await scope.evaluate(root => [...root.querySelectorAll('button, input:not([type="hidden"]), select, textarea')]
    .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
    .map(el => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.height < 43.5 || r.width < 43.5)
    .map(({ el, r }) => `${el.tagName.toLowerCase()}${el.name ? `[${el.name}]` : ''} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`))
  expect(small, `${where}: controls under 44px`).toEqual([])
}

// The date a date field shows is whole: the field ellipsizes a value that does not fit, and "Tue, 15 D..." is not a date.
async function expectDateWhole(scope, where) {
  const cut = await scope.evaluate(root => [...root.querySelectorAll('.datef time')]
    .filter(el => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map(el => el.textContent))
  expect(cut, `${where}: date cut off`).toEqual([])
}

// The control can be scrolled to, lies inside the screen and takes the tap at its centre. A control of the
// page also stays clear of the tab bar and the rest timer; a sheet stacks above both.
async function expectReachable(page, control, where, { bars = false } = {}) {
  await expect(control, `${where}: visible`).toBeVisible()
  await control.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
  await afterLayout(page)
  const hit = await control.evaluate(el => {
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const over = sel => {
      const bar = document.querySelector(sel), b = bar?.getBoundingClientRect()
      return !!b && b.width > 0 && b.height > 0 && Math.min(r.right, b.right) - Math.max(r.left, b.left) > 2 && Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 2
    }
    return { w: r.width, h: r.height, top: Math.round(r.top), bottom: Math.round(r.bottom), inner: innerHeight, scrolled: Math.round(scrollY),
      inX: r.left >= -1 && r.right <= innerWidth + 1, inY: r.top >= -1 && r.bottom <= innerHeight + 1,
      hitSelf: el.contains(top), cover: top ? `${top.tagName}.${top.className}` : null, tabbar: over('#tabbar'), timer: over('#timer') }
  })
  expect(hit.h, `${where}: height`).toBeGreaterThanOrEqual(43.5)
  expect(hit.w, `${where}: width`).toBeGreaterThanOrEqual(43.5)
  expect(hit.inX, `${where}: inside the screen's width`).toBe(true)
  expect(hit.inY, `${where}: inside the screen's height (top ${hit.top}, bottom ${hit.bottom}, screen ${hit.inner}, scrolled ${hit.scrolled})`).toBe(true)
  expect(hit.hitSelf, `${where}: covered at its centre by ${hit.cover}`).toBe(true)
  if (bars) {
    expect(hit.tabbar, `${where}: under the tab bar`).toBe(false)
    expect(hit.timer, `${where}: under the rest timer`).toBe(false)
  }
}

async function expectAccessible(page) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await page.waitForFunction(() => document.getAnimations().every(a =>
    a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity))
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
    .map(v => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`)).toEqual([])
}

// Press Tab until `target` has focus: it is in the tab order, and a keyboard alone reaches it.
async function tabTo(page, target, limit = 120) {
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate(el => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('Tab did not reach the control within ' + limit + ' presses')
}
const focusInSheet = page => page.evaluate(() => !!document.activeElement?.closest('#modal-root .sheet'))

const VIEWPORTS = [
  { name: '320x640', width: 320, height: 640 },
  { name: '375x667', width: 375, height: 667 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1440x900', width: 1440, height: 900 },
]
for (const vp of VIEWPORTS) {
  test.describe(`viewport ${vp.name}`, () => {
    // Boot at this geometry: resizing a WebKit phone page can leave its first hit-test extent behind.
    const viewport = { width: vp.width, height: vp.height }
    test.use({ viewport, screen: viewport })

    test('the screen and every sheet fit, with 44px controls that a tap reaches', async ({ page }) => {
      await openNutrition(page, { data: true })
      await expect(diaryRows(page)).toHaveCount(2)
      await expectNoOverflow(page, 'screen')
      await expectTargets(page.locator('.nutrition'), 'screen')
      await expectDateWhole(page.locator('.nutrition'), 'screen')
      for (const control of [page.getByRole('button', { name: 'Add food', exact: true }), page.getByRole('button', { name: 'New recipe', exact: true }),
        page.getByRole('button', { name: 'Log recipe: QA soup', exact: true })]) await expectReachable(page, control, 'screen', { bars: true })
      for (const sheet of SHEETS) {
        await expectReachable(page, sheet.opener(page), `${sheet.name} opener`, { bars: true })
        await sheet.opener(page).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('heading', { name: sheet.heading, exact: true })).toBeVisible()
        await afterLayout(page)
        await expectNoOverflow(page, sheet.name)
        await expectSheetFits(page, sheet.name)
        await expectTargets(dialog, sheet.name)
        await expectDateWhole(dialog, sheet.name)
        for (const action of sheet.actions) await expectReachable(page, dialog.getByRole('button', { name: action, exact: true }), `${sheet.name}: ${action}`)
        await closeSheet(page)
      }
    })

    test('keyboard only: Enter opens each sheet, Tab stays inside it, Escape returns focus to the opener', async ({ page }) => {
      await openNutrition(page, { data: true })
      await expect(diaryRows(page)).toHaveCount(2)
      // In page order, so each Tab run starts where the last sheet left the focus.
      const cases = [
        { opener: page.getByRole('button', { name: 'Add food', exact: true }), heading: 'Add food' },
        { opener: diaryRows(page).first().getByRole('button', { name: 'Edit', exact: true }), heading: 'Edit food' },
        { opener: page.locator('[data-favourite] .nutrition-pick'), heading: 'Add food' },
        { opener: page.getByRole('button', { name: 'New recipe', exact: true }), heading: 'New recipe' },
        { opener: page.getByRole('button', { name: 'Log recipe: QA soup', exact: true }), heading: 'Log recipe' },
        { opener: page.getByRole('button', { name: 'Edit: QA soup', exact: true }), heading: 'Edit recipe' },
      ]
      for (const { opener, heading } of cases) {
        await tabTo(page, opener)
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeVisible()
        await expect.poll(() => focusInSheet(page), `${heading}: focus moves into the sheet`).toBe(true)
        // Forward and back around the sheet: the focus never reaches the page behind it.
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press('Tab')
          expect(await focusInSheet(page), `${heading}: Tab ${i + 1} left the sheet`).toBe(true)
        }
        for (let i = 0; i < 8; i++) {
          await page.keyboard.press('Shift+Tab')
          expect(await focusInSheet(page), `${heading}: Shift+Tab ${i + 1} left the sheet`).toBe(true)
        }
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(opener, `${heading}: focus returns to what opened it`).toBeFocused()
        await settle(page)
      }
    })

    test('keyboard only: a food and a recipe are logged by typing and Enter, and focus comes back to their buttons', async ({ page }) => {
      await openNutrition(page, { data: true })
      await expect(diaryRows(page)).toHaveCount(2)
      const dialog = page.getByRole('dialog')
      const add = page.getByRole('button', { name: 'Add food', exact: true })
      await tabTo(page, add)
      await page.keyboard.press('Enter')
      await expect(dialog.getByRole('heading', { name: 'Add food', exact: true })).toBeVisible()
      await expect(dialog.locator('input[name="label"]')).toBeFocused()
      await page.keyboard.type('QA keyed')
      await page.keyboard.press('Tab') // Meal
      await page.keyboard.press('Tab') // Amount
      await expect(dialog.locator('input[name="amount"]')).toBeFocused()
      await page.keyboard.type('50')
      await page.keyboard.press('Enter')
      await expect(dialog).toHaveCount(0)
      await expect(diaryRows(page)).toHaveCount(3)
      await expect(diaryRows(page).filter({ hasText: 'QA keyed' }).locator('.ss')).toContainText('50 g')
      await expect(add).toBeFocused()
      await settle(page)

      const log = page.getByRole('button', { name: 'Log recipe: QA soup', exact: true })
      await tabTo(page, log)
      await page.keyboard.press('Enter')
      await expect(dialog.getByRole('heading', { name: 'Log recipe', exact: true })).toBeVisible()
      await expect(dialog.locator('input[name="count"]')).toBeFocused()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type('2')
      await page.keyboard.press('Enter')
      await expect(dialog).toHaveCount(0)
      await expect(diaryRows(page)).toHaveCount(4)
      await expect(diaryRows(page).filter({ hasText: '2 × QA soup' })).toHaveCount(1)
      await expect(log).toBeFocused()
    })

    test('axe: the screen and its sheets have no serious or critical violations', async ({ page }) => {
      await openNutrition(page, { data: true })
      await expect(diaryRows(page)).toHaveCount(2)
      await expectAccessible(page)
      for (const sheet of SHEETS) {
        await sheet.opener(page).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('heading', { name: sheet.heading, exact: true })).toBeVisible()
        if (sheet.heading === 'New recipe') await dialog.getByRole('button', { name: 'Add by hand', exact: true }).click()
        await expectAccessible(page)
        await closeSheet(page)
      }
    })
  })
}

// The common phone widths between those: a date that fits at 414 px must not be cut at 360 (side by side with
// its select, it was, at every width from 351 to 413).
for (const width of [351, 360, 390, 414, 430]) {
  test.describe(`phone ${width}`, () => {
    const viewport = { width, height: 800 }
    test.use({ viewport, screen: viewport })
    test('the date is whole on the screen and in the sheets that carry one', async ({ page }) => {
      await openNutrition(page, { data: true })
      await expect(diaryRows(page)).toHaveCount(2)
      await expectNoOverflow(page, 'screen')
      await expectDateWhole(page.locator('.nutrition'), 'screen')
      for (const sheet of SHEETS.filter(s => ['Edit food', 'Log recipe'].includes(s.name))) {
        await sheet.opener(page).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('heading', { name: sheet.heading, exact: true })).toBeVisible()
        await afterLayout(page)
        await expectNoOverflow(page, sheet.name)
        await expect(dialog.locator('.datef time')).toHaveCount(1)
        await expectDateWhole(dialog, sheet.name)
        await closeSheet(page)
      }
    })
  })
}

test.describe('Arabic, right to left, at 320 px', () => {
  const viewport = { width: 320, height: 640 }
  test.use({ viewport, screen: viewport })
  test('the screen and its sheets do not overflow', async ({ page }) => {
    await openNutrition(page, { lang: 'ar', data: true })
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(diaryRows(page)).toHaveCount(2)
    await expectNoOverflow(page, 'screen')
    // The labels are Arabic here, so the controls are found by their place in the page.
    const openers = [
      page.locator('.nutrition .btn.primary').first(),
      diaryRows(page).first().locator('.nutrition-actions .btn').nth(1),
      recipesCard(page).locator('.nutrition-header .btn'),
      recipesCard(page).locator('[data-recipe] .btn.primary'),
      recipesCard(page).locator('[data-recipe] .nutrition-actions .btn').nth(1),
    ]
    for (const [i, opener] of openers.entries()) {
      await opener.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await afterLayout(page)
      await expectNoOverflow(page, `sheet ${i + 1}`)
      await expectSheetFits(page, `sheet ${i + 1}`)
      await expectTargets(dialog, `sheet ${i + 1}`)
      const submit = dialog.locator('button[type="submit"]')
      await expectReachable(page, submit, `sheet ${i + 1}: submit`)
      await closeSheet(page)
    }
  })
})

// 200% text: the computed font size of every element under `root` is doubled in place, as in
// workout-control-labels. Each part of the page is doubled once: the screen, then a sheet on top of it.
async function doubleText(page, root) {
  await page.evaluate(root => {
    const sizes = [...document.querySelectorAll(root + ' *')].filter(el => el instanceof HTMLElement)
      .map(el => [el, parseFloat(getComputedStyle(el).fontSize)])
    for (const [el, size] of sizes) el.style.setProperty('font-size', size * 2 + 'px', 'important')
  }, root)
}
// Buttons whose text is cut off by their own box or by the edge of the screen.
const clippedButtons = scope => scope.evaluate(root => [...root.querySelectorAll('button')].filter(b => b.getClientRects().length).flatMap(b => {
  const box = b.getBoundingClientRect(), range = document.createRange()
  range.selectNodeContents(b)
  const cut = [...range.getClientRects()].some(r => r.left < Math.max(0, box.left) - 1 || r.right > Math.min(innerWidth, box.right) + 1
    || r.top < box.top - 1 || r.bottom > box.bottom + 1) || b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1
  return cut ? [(b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 40)] : []
}))

test.describe('200 percent text at 375 px', () => {
  const viewport = { width: 375, height: 667 }
  test.use({ viewport, screen: viewport })
  test('no action is clipped or pushed off the screen, on the screen or in a sheet', async ({ page }) => {
    await openNutrition(page, { data: true })
    await expect(diaryRows(page)).toHaveCount(2)
    await doubleText(page, '.nutrition')
    await expectNoOverflow(page, 'screen')
    expect(await clippedButtons(page.locator('.nutrition')), 'screen: clipped buttons').toEqual([])
    await expectTargets(page.locator('.nutrition'), 'screen')
    for (const sheet of SHEETS) {
      await sheet.opener(page).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: sheet.heading, exact: true })).toBeVisible()
      await doubleText(page, '#modal-root')
      await afterLayout(page)
      await expectNoOverflow(page, sheet.name)
      expect(await clippedButtons(dialog), `${sheet.name}: clipped buttons`).toEqual([])
      await expectTargets(dialog, sheet.name)
      for (const action of sheet.actions) await expectReachable(page, dialog.getByRole('button', { name: action, exact: true }), `${sheet.name}: ${action}`)
      await closeSheet(page)
    }
  })
})

test('reduced motion: sheets open without animation, and with motion allowed they animate', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openNutrition(page, { data: true })
  await page.getByRole('button', { name: 'Add food', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false)
  expect(await sheet.evaluate(el => parseFloat(getComputedStyle(el).animationDuration))).toBeGreaterThan(0)

  // The same open sheet with reduced motion asked for.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  await expect(sheet).toHaveCSS('animation-duration', '0s')
  await closeSheet(page)

  for (const opener of [page.getByRole('button', { name: 'New recipe', exact: true }), page.getByRole('button', { name: 'Log recipe: QA soup', exact: true })]) {
    await opener.click()
    await expect(sheet).toBeVisible()
    const state = await sheet.evaluate(el => ({
      animation: getComputedStyle(el).animationDuration, transition: getComputedStyle(el).transitionDuration,
      running: document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity).length,
    }))
    expect(['0s', '']).toContain(state.animation)
    expect(['0s', '']).toContain(state.transition)
    expect(state.running).toBe(0)
    await closeSheet(page)
  }
})
