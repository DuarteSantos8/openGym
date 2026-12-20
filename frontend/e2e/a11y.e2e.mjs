// Accessibility (EP16): WCAG 2.1 A/AA on the main screens, live workout controls, food forms,
// settings. All identities and entries below are synthetic local fixtures.
// Serious/critical violations fail; licensed catalogue media never reaches these pages.
import AxeBuilder from '@axe-core/playwright'
import { expect, click, enterAsGuest, openRoute, seedOnNextLoad, workout, EX } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, colorScheme: 'dark', reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await seedOnNextLoad(page, () => {
    const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    Object.assign(s, { lang: 'en', langAuto: false, theme: 'dark', gifSize: 'off',
      seasonal: { halloween: 'off', christmas: 'off' } })
    localStorage.setItem('gym_state_v1', JSON.stringify(s))
  })
})

async function expectAccessible(page) {
  // Readiness is tied to fonts and rendering, not a sleep that can expire during a lazy load.
  // Each caller first waits for the actual screen/form it intends to scan.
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

const SCREENS = [
  ['/home', '.iv-home h1'],
  ['/plan', '.iv-plan h1'],
  ['/stats', '.iv-stats h1'],
  ['/library', '.iv-library h1'],
  ['/addons', '.addon-anatomy'],
  ['/settings', '.sp-root-title'],
  ['/settings/units', '.sp-title'],
  ['/settings/look', '.sp-title'],
]

for (const [route, ready] of SCREENS) {
  test(`axe: no serious or critical violations on ${route}`, async ({ page }) => {
    await enterAsGuest(page, [workout(1, EX.squat, 6), workout(2, EX.bench, 6)])
    await openRoute(page, route)
    if (route !== '/addons') await expect(page.locator(ready).first()).toBeVisible()
    if (route === '/home') {
      const checkIn = page.getByRole('button', { name: 'At the gym Check in', exact: true })
      await expect(checkIn).toBeVisible()
      await expect(checkIn).not.toHaveAttribute('aria-labelledby')
    }
    if (route === '/addons') {
      const show = page.getByRole('button', { name: 'Show in 3D' })
      await expect(show).toBeVisible()
      await click(show)
      await expect(page.getByRole('button', { name: 'Close 3D' })).toBeVisible()
    }
    await expectAccessible(page)
  })
}

test('axe: signed-out sign-in and profile creation form', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Continue without account', exact: true })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Create new profile', exact: true }).click()
  await page.getByRole('button', { name: '18 or older', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Create your profile', exact: true })).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('axe: translated exercise-name settings explain the disabled preference', async ({ page }) => {
  await enterAsGuest(page)
  await seedOnNextLoad(page, () => {
    const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    Object.assign(s, { lang: 'fr', langAuto: false, enOnly: { fr: true }, enParens: { fr: true } })
    localStorage.setItem('gym_state_v1', JSON.stringify(s))
  })
  await page.reload()
  await openRoute(page, '/settings/units')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  const parentheses = page.getByRole('switch', { name: "Noms d'exercices en anglais", exact: true })
  const englishOnly = page.getByRole('switch', { name: 'Uniquement les noms anglais', exact: true })
  await expect(parentheses).toBeDisabled()
  await expect(parentheses).toBeChecked()
  await expect(parentheses).toHaveAccessibleDescription('Désactive Noms anglais uniquement pour modifier ce réglage.')
  await expectAccessible(page)
  await englishOnly.click()
  await expect(parentheses).toBeEnabled()
  await expect(parentheses).toBeChecked()
  await expectAccessible(page)
})

test('axe: active workout controls and workout options dialog', async ({ page }) => {
  await seedOnNextLoad(page, () => {
    const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_guest', '1')
    s.workoutView = 'cards'
    s.active = {
      id: 'a11y-workout', name: 'QA strength', d: new Intl.DateTimeFormat('sv-SE').format(new Date()),
      start: Date.now(), cur: 0, workoutView: 'cards',
      entries: [{ id: '0043', target: { mode: 'reps', sets: 2, reps: 8 },
        sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }],
    }
    localStorage.setItem('gym_state_v1', JSON.stringify(s))
  })
  await page.goto('/#/workout')
  await expect(page.locator('.whdr-name')).toHaveText('QA strength')
  await expect(page.locator('[data-tour="tick"]')).toHaveCount(2)
  await expectAccessible(page)
  const options = page.getByRole('button', { name: 'Workout options', exact: true })
  await options.focus()
  // Enter/Space intentionally log sets in the workout's USB-button mode. Exercise real
  // keyboard navigation so the focused control owns Enter, as it does for a Tab user.
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(options).toBeFocused()
  await options.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: /^Workout settings\b/ })).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(options).toBeFocused()
  await expect(page.locator('[data-tour="tick"]').first()).not.toBeChecked()
})

test('axe: mixed nutrition diary and food-edit form', async ({ page }) => {
  await seedOnNextLoad(page, () => {
    const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_guest', '1')
    const day = new Intl.DateTimeFormat('sv-SE').format(new Date())
    s.modules = { ...s.modules, nutrition: true }
    s.nutritionEntries = [{ id: 'f0f496b4-27a5-4338-a91a-bfd83f030001', schemaVersion: 1,
      day, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, meal: 'breakfast',
      label: 'QA oats', amountG: 100, energyKcal: 380, proteinG: 13, carbohydrateG: 61, fatG: 7 }]
    s.foodLog = { 'legacy-lentils': { d: day, meal: 'lunch', name: 'QA lentils', amount: 100,
      basis: 'g', per100: { kcal: 120, proteinG: 9, carbohydrateG: null, fatG: 1 },
      src: { kind: 'manual' }, _ts: Date.now() } }
    localStorage.setItem('gym_state_v1', JSON.stringify(s))
  })
  await page.goto('/#/nutrition')
  const oats = page.locator('[data-entry-kind="canonical"]')
  await expect(oats.locator('.nutrition-entry strong')).toHaveText('QA oats')
  await expect(page.locator('[data-entry-kind="legacy"] .nutrition-entry strong')).toHaveText('QA lentils')
  const totals = page.locator('.nutrition-summary')
  await expect(totals.getByRole('group', { name: 'Energy (kcal): 500', exact: true })).toBeVisible()
  await expect(totals.getByRole('group', { name: 'Protein (g): 22', exact: true })).toBeVisible()
  await expect(totals.getByRole('group', { name: 'Carbohydrate (g): 61', exact: true })).toContainText('1 entry unknown')
  await expectAccessible(page)
  await oats.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Edit food', exact: true })).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Food name', exact: true })).toHaveValue('QA oats')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toHaveCount(0)
})
