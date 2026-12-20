import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'
import { expect, enterAsGuest, openRoute, seedOnNextLoad } from './fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

test.beforeEach(async ({ page, context }) => {
  // No playback in these journeys. Prevent native WebKit media requests from bypassing the fixture.
  await context.route(url => url.pathname === '/', async route => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "media-src 'none'" } })
  })
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await enterAsGuest(page)
})

async function setPreferences(page, preferences = {}) {
  await seedOnNextLoad(page, preferences => {
    const state = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    Object.assign(state, preferences, { langAuto: false, seasonal: { halloween: 'off', christmas: 'off' } })
    localStorage.setItem('gym_state_v1', JSON.stringify(state))
  }, preferences)
  // Let guest boot requests settle before replacing the document (WebKit reports aborts).
  await page.waitForLoadState('networkidle')
  await page.reload()
}

async function openLibrary(page) {
  await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.startsWith('/exercise-media/still/') && r.headers()['x-og-e2e-catalogue-placeholder'] === '1'),
    openRoute(page, '/library'),
  ])
  return page.getByRole('navigation', { name: 'Library', exact: true })
}

test('Library shortcuts open the existing destinations and Settings still opens the same page', async ({ page }) => {
  await setPreferences(page)
  const shortcuts = await openLibrary(page)
  await expect(shortcuts.getByRole('button')).toHaveText(['By muscle', 'Ladders', 'More ways to train'])
  await shortcuts.getByRole('button', { name: 'By muscle', exact: true }).click()
  await expect(page).toHaveURL(/#\/muscles$/)
  await expect(page.getByRole('heading', { name: 'Explore muscles' })).toBeVisible()
  await page.goBack()
  await shortcuts.getByRole('button', { name: 'Ladders', exact: true }).click()
  const ladders = page.getByRole('dialog', { name: 'Skill ladders' })
  await expect(ladders.getByRole('heading', { name: 'Skill ladders' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ladders).toBeHidden()

  const more = shortcuts.getByRole('button', { name: 'More ways to train', exact: true })
  await shortcuts.getByRole('button', { name: 'Ladders', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(more).toBeFocused()
  await expect(more).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/addons$/)
  const title = page.getByRole('heading', { name: 'More ways to train', exact: true })
  await expect(title).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(shortcuts).toBeVisible()

  await openRoute(page, '/settings/integrations')
  await page.getByRole('button', { name: /^More ways to train\b/ }).click()
  await expect(page).toHaveURL(/#\/addons$/)
  await expect(title).toBeVisible()
})

for (const [lang, name, theme] of [['ar', 'طرق أكثر للتمرين', 'light'], ['fa', 'راه‌های بیشتر برای تمرین', 'dark']]) {
  test.describe(`${lang} in ${theme} at 320px`, () => {
    const viewport = { width: 320, height: 750 }
    test.use({ viewport, screen: viewport })

    test('the RTL strip stays on one line and scrolls to the last 44px target', async ({ page }) => {
      await setPreferences(page, { lang, theme })
      await openLibrary(page)
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const last = page.getByRole('button', { name, exact: true })
      const strip = last.locator('..')
      const layout = await strip.evaluate(el => ({
        overflows: el.scrollWidth > el.clientWidth,
        docWidth: document.documentElement.scrollWidth,
        viewWidth: window.innerWidth,
        tops: [...el.children].map(child => child.getBoundingClientRect().top),
        minTarget: Math.min(...[...el.children].flatMap(child => {
          const { width, height } = child.getBoundingClientRect()
          return [width, height]
        })),
      }))
      expect(layout.overflows).toBe(true)
      expect(layout.docWidth).toBeLessThanOrEqual(layout.viewWidth + 1)
      expect(new Set(layout.tops).size).toBe(1)
      expect(layout.minTarget).toBeGreaterThanOrEqual(44)
      await last.scrollIntoViewIfNeeded()
      await last.click()
      await expect(page).toHaveURL(/#\/addons$/)
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    })
  })
}
