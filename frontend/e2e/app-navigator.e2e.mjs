import AxeBuilder from '@axe-core/playwright'
import { expect, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

test.beforeEach(async ({ context }) => {
  // No media playback is part of navigation. Native WebKit media requests must not bypass
  // the media-safe fixture when a destination is opened or evidence is captured.
  await context.route(url => url.pathname === '/', async route => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "media-src 'none'" } })
  })
})

async function seed(page, state = {}, route = '/home') {
  await seedOnNextLoad(page, state => {
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
    localStorage.setItem('gym_state_v1', JSON.stringify({
      lang: 'en', langAuto: false, theme: 'dark', accent: 'ironvane', gifSize: 'off',
      seasonal: { halloween: 'off', christmas: 'off' }, ...state,
    }))
  }, state)
  await page.goto('/#' + route)
}

const trigger = page => page.locator('[data-app-navigator]')
const sheet = page => page.getByRole('dialog').filter({ has: page.locator('.app-navigator') })
const result = (page, route) => sheet(page).locator(`[data-navigation-route="${route}"]`)
const search = page => sheet(page).locator('input[type="search"]')
const closed = async page => {
  await expect(sheet(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => history.state?.openGymSheet === true)).toBe(false)
}

test('Overview opens Rep Buddy from Progress and Back returns to the starting page', async ({ page }) => {
  await seed(page)
  await page.locator('[data-app-overview]').click()
  await sheet(page).locator('.iv-category-tabs').getByRole('button', { name: 'Progress' }).click()
  await result(page, '/tools?repbuddy=1').click()
  await closed(page)
  await expect(page.getByRole('heading', { name: 'Rep Buddy' })).toBeVisible()
  await page.locator('.rb').getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.iv-home')).toBeVisible()
})

test('Overview links to Body weight in Progress even on a repeat visit', async ({ page }) => {
  await seed(page, { modules: { body: true, checkin: true }, showWeightCard: true })
  await expect(page.locator('.iv-home .checkin-card')).toBeVisible()
  await expect(page.locator('.iv-home')).not.toContainText('Body weight')
  const weight = page.locator('#stats-body')
  for (let pass = 0; pass < 2; pass++) {
    await page.locator('[data-app-overview]').click()
    await sheet(page).locator('.iv-category-tabs').getByRole('button', { name: 'Progress' }).click()
    await expect(result(page, '/plan')).toHaveCount(0)
    await result(page, '/stats?section=body').click()
    await closed(page)
    await expect(weight.getByRole('button', { name: 'Log', exact: true })).toBeInViewport()
    await expect(weight.getByRole('button', { name: 'Goal', exact: true })).toBeVisible()
    await expect(weight.getByRole('button', { name: 'All weigh-ins' })).toBeVisible()
  }
  await page.locator('[data-app-overview]').click()
  await sheet(page).locator('.iv-category-tabs').getByRole('button', { name: 'Train' }).click()
  await sheet(page).getByRole('button', { name: 'Schedule', exact: true }).click()
  await closed(page)
  await expect(page.locator('.iv-plan-schedule')).toBeVisible()
})

test('Back restores the original Train view and desktop shortcuts work without state', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 })
  await seed(page, {}, '/plan')
  const view = page.locator('.plan-views button.on')
  await expect(view).toHaveText('Schedule')
  await page.locator('[data-app-overview]').click()
  await sheet(page).getByRole('button', { name: 'Routines', exact: true }).click()
  await closed(page)
  await expect(view).toHaveText('Routines')
  await page.goBack()
  await expect(view).toHaveText('Schedule')
  await page.locator('#tabbar a[href="#/history"]').click()
  await expect(page).toHaveURL(/#\/history$/)
})

test('returning from a routine editor restores the Overview shortcut selection', async ({ page }) => {
  await seed(page, { routines: [{ id: 'return-routine', name: 'Session A', ex: [] }] })
  await page.locator('[data-app-overview]').click()
  await sheet(page).getByRole('button', { name: 'Routines', exact: true }).click()
  await closed(page)
  await page.locator('.plan-routine').filter({ hasText: 'Session A' }).click()
  await expect(page).toHaveURL(/#\/plan\/r\/return-routine$/)
  await page.locator('[data-tour="routine-back"]').click()
  await expect(page.locator('.plan-views button.on')).toHaveText('Routines')
})

test('plain questions open the exact section without editing the plan or starting a workout', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seed(page)
  for (const [phrase, selector] of [
    ['Where are my workouts?', '.plan-views button.on'],
    ['Change my schedule', '.iv-plan-workspace > .iv-plan-schedule:first-child'],
    ['Previous workout', '.iv-history'],
    ['How much did I lift?', '.iv-stats-primary'],
    ['Band exercises', '.iv-library [data-equipment="band"]'],
    ['Resistance band exercises', '.iv-library [data-equipment="resistance band"]'],
    ['What am I doing today?', '.iv-home-stations'],
  ]) {
    await trigger(page).click()
    await search(page).fill(phrase)
    await search(page).press('Enter')
    await closed(page)
    await expect(page.locator(selector)).toBeVisible()
    if (phrase.startsWith('Where')) await expect(page.locator(selector)).toHaveText('Routines')
    if (phrase.includes('exercises')) await expect(page.locator(selector + ' .item-open').first()).toBeVisible()
  }
  await expect(page.locator('[data-active-session]')).toHaveCount(0)
  await expect(page.locator('.iv-home-stations .iv-tile')).toHaveCount(4)
  await expect(page.locator('.iv-home-stations .iv-pose')).toHaveCount(0)
})

test('assistant sign-ins are readable on a narrow light screen and keep account setup local', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await seed(page, { theme: 'light', accent: 'kinetic' }, '/assistants')
  const assistants = page.locator('.as-page')
  for (const provider of ['ChatGPT', 'Claude', 'Grok']) {
    const link = assistants.getByRole('link', { name: new RegExp('Sign in to ' + provider) })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('target', '_blank')
    await link.focus()
    await expect(link).toBeFocused()
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const results = await new AxeBuilder({ page }).include('.as-page')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(results.violations.map(v => v.id)).toEqual([])
  await assistants.getByRole('button', { name: 'Sign in or create account' }).click()
  await expect(page).toHaveURL(/#\/settings\/account$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
})

test('keyboard search respects dialog focus, Escape and the destination back stack', async ({ page }) => {
  await seed(page)
  const opener = trigger(page)
  await expect(opener).toBeVisible()
  await opener.focus()
  await expect(opener).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(sheet(page)).toHaveAccessibleName('Search')
  await expect(search(page)).toBeFocused()

  // The existing modal owns the keyboard loop, including when search results change.
  const first = sheet(page).getByRole('button', { name: 'Close', exact: true })
  const last = sheet(page).getByRole('button').last()
  await last.focus()
  await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(last).toBeFocused()
  await page.keyboard.press('Escape')
  await closed(page)
  await expect(opener).toBeFocused()

  await page.keyboard.press('Control+k')
  await expect(sheet(page)).toBeVisible()
  await search(page).fill('history')
  // The key goes to the result itself, not to whatever holds focus by the time it is sent: the
  // sheet moves focus into the search field and re-renders its results when the deferred help
  // chunk resolves, and on WebKit that lands between a separate focus() and a page-level press.
  await result(page, '/history').press('Enter')
  await expect(page).toHaveURL(/#\/history$/)
  await expect(page.getByRole('heading', { name: 'History', level: 1, exact: true })).toBeVisible()
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.locator('[data-tour="tab-stats"]')).toHaveAttribute('aria-current', 'page')

  // A destination replaces the sheet's history entry, so Back returns once to the source.
  await page.goBack()
  await expect(page).toHaveURL(/#\/home$/)
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Today', level: 1, exact: true })).toBeVisible()
})

test('search finds existing settings and recovers from no results without losing a destination', async ({ page }) => {
  await seed(page)
  await trigger(page).click()
  await search(page).fill('zzzzqxnvzzzz')
  const empty = sheet(page).locator('.empty-state')
  await expect(empty).toContainText('No match')
  await expect(result(page, '/library')).toBeVisible()
  await expect(result(page, '/settings')).toBeVisible()
  await empty.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(search(page)).toHaveValue('')
  await expect(result(page, '/plan')).toBeVisible()

  await search(page).fill('dark')
  const theme = result(page, '/settings/look').filter({ hasText: 'Theme' }).first()
  await expect(theme).toBeVisible()
  await theme.click()
  await expect(page).toHaveURL(/#\/settings\/look$/)
  await expect.poll(() => page.evaluate(() => history.state?.usr?.find)).toBe('Theme')
  const themeRow = page.locator('.lrow').filter({ has: page.locator('.lrow-t', { hasText: /^Theme$/ }) })
  await expect(themeRow).toBeVisible()
  await expect(themeRow.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.goBack()
  await expect(page).toHaveURL(/#\/home$/)
  await expect(sheet(page)).toHaveCount(0)

  await trigger(page).click()
  await search(page).fill('bench press')
  await sheet(page).locator('.app-nav-next [data-navigation-route="/library"]').click()
  await expect(page).toHaveURL(/#\/library$/)
  await expect(page.locator('#iv-library-search')).toHaveValue('bench press')
  await expect(page.locator('.iv-lib-row').filter({ hasText: /bench press/i }).first()).toBeVisible()
  const librarySearch = page.locator('#iv-library-search')
  await librarySearch.fill('cable row')
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click()
  await closed(page)
  await expect(librarySearch).toHaveValue('cable row')
})

test('feature visibility follows module choices and guest server capabilities', async ({ page }) => {
  await seed(page, { modules: { body: false, nutrition: false, checkin: false } })
  await trigger(page).click()
  for (const route of ['/measurements', '/progress-photos', '/nutrition', '/checkin', '/coach', '/community', '/assistants', '/trainer', '/admin']) {
    await expect(result(page, route), route + ' must not be advertised').toHaveCount(0)
  }
  await result(page, '/settings/modules').click()
  await expect(page).toHaveURL(/#\/settings\/modules$/)
  const nutrition = page.getByRole('switch', { name: 'Nutrition diary', exact: true })
  await expect(nutrition).not.toBeChecked()
  await nutrition.click()
  await expect(nutrition).toBeChecked()
  await trigger(page).click()
  await result(page, '/nutrition').click()
  await expect(page).toHaveURL(/#\/nutrition$/)
  await expect(page.getByRole('heading', { name: 'Nutrition diary', level: 1, exact: true })).toBeVisible()
})

test('a failed help download keeps destinations available and retries the search', async ({ page, context }) => {
  let helpRequests = 0
  let releaseDownload
  const pendingDownload = new Promise(resolve => { releaseDownload = resolve })
  const chunk = /\/assets\/app-help-[^/]+\.js(?:\?|$)/
  await context.route(chunk, async route => {
    helpRequests++
    await pendingDownload
    await route.abort('failed')
  })
  await seed(page)
  await trigger(page).click()
  await search(page).fill('dark')
  try {
    await expect(sheet(page).locator('.app-nav-status')).toHaveText('Searching…')
  } finally {
    releaseDownload()
  }
  const error = sheet(page).getByRole('alert')
  await expect(error).toContainText('Could not load')
  expect(helpRequests).toBeGreaterThan(0)
  await expect(result(page, '/library')).toBeVisible()
  await expect(result(page, '/settings')).toBeVisible()

  await context.unroute(chunk)
  await error.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(result(page, '/settings/look').filter({ hasText: 'Theme' }).first()).toBeVisible()
  await expect(error).toHaveCount(0)
  await result(page, '/settings/look').filter({ hasText: 'Theme' }).first().click()
  await expect(page).toHaveURL(/#\/settings\/look$/)
  await expect(page.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('the shortcut leaves text entry and an active workout alone', async ({ page }) => {
  await seed(page, {
    active: {
      id: 'navigator-active', d: new Date().toISOString().slice(0, 10), name: 'Navigation fixture', start: Date.now() - 120000,
      cur: 0, workoutView: 'cards', entries: [{ id: '0043', target: { id: '0043', sets: 2, reps: 8 },
        sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }],
    },
  }, '/workout')
  await expect(page.locator('.whdr-name')).toHaveText('Navigation fixture')
  await expect(trigger(page)).toHaveCount(0)
  const weight = page.getByRole('textbox', { name: 'Set 1: Weight (kg)' })
  await weight.fill('72.5')
  await page.keyboard.press('Control+k')
  await expect(sheet(page)).toHaveCount(0)
  await expect(weight).toHaveValue('72.5')
  await page.evaluate(() => { location.hash = '#/home' })
  await expect(trigger(page)).toBeVisible()
  await trigger(page).focus()
  await expect(trigger(page)).not.toHaveAttribute('aria-keyshortcuts', /./)
  await page.keyboard.press('Control+k')
  await expect(sheet(page)).toHaveCount(0)
  await trigger(page).click()
  await expect(sheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await closed(page)
  await page.locator('[data-tour="start"]').click()
  await expect(page).toHaveURL(/#\/workout$/)
  await expect(weight).toHaveValue('72.5')
  await expect(page.getByRole('checkbox', { name: 'Set 1 done' })).not.toBeChecked()
})

for (const { width, lang, theme } of [
  { width: 320, lang: 'ar', theme: 'light' },
  { width: 390, lang: 'en', theme: 'dark' },
  { width: 1440, lang: 'en', theme: 'dark' },
]) {
  test.describe(`navigation ${width}px ${lang} ${theme}`, () => {
    const viewport = { width, height: width >= 1000 ? 900 : 844 }
    test.use({ viewport, screen: viewport })
    test('the feature directory fits, supports touch and has no serious accessibility violations', async ({ page, hasTouch, assertMediaSafe }, testInfo) => {
      await seed(page, { lang, theme, modules: { nutrition: true } })
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr')
      const opener = trigger(page)
      await expect(opener).toBeVisible()
      const target = await opener.boundingBox()
      expect(target.width).toBeGreaterThanOrEqual(44)
      expect(target.height).toBeGreaterThanOrEqual(44)
      if (hasTouch) await opener.tap()
      else await opener.click()
      await expect(sheet(page)).toBeVisible()
      const fit = await sheet(page).evaluate(el => {
        const r = el.getBoundingClientRect()
        const results = [...el.querySelectorAll('[data-navigation-route]')].map(button => {
          const box = button.getBoundingClientRect()
          return { width: box.width, height: box.height }
        })
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, innerWidth, innerHeight,
          scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, documentWidth: document.scrollingElement.scrollWidth, results }
      })
      expect(fit.left).toBeGreaterThanOrEqual(-1)
      expect(fit.right).toBeLessThanOrEqual(fit.innerWidth + 1)
      expect(fit.top).toBeGreaterThanOrEqual(-1)
      expect(fit.bottom).toBeLessThanOrEqual(fit.innerHeight + 1)
      expect(fit.scrollWidth).toBeLessThanOrEqual(fit.clientWidth + 1)
      expect(fit.documentWidth).toBeLessThanOrEqual(fit.innerWidth)
      for (const target of fit.results) {
        expect(target.width).toBeGreaterThanOrEqual(44)
        expect(target.height).toBeGreaterThanOrEqual(44)
      }
      const { violations } = await new AxeBuilder({ page }).include('.app-navigator')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))).toEqual([])
      if (process.env.IV_W4_SCREENSHOTS === '1' && process.env.E2E_TEXT_ONLY !== '1') {
        assertMediaSafe()
        await page.screenshot({ path: testInfo.outputPath(`navigator-${width}-${theme}-${lang}.png`), scale: 'css' })
      }
      const destination = result(page, '/library')
      await destination.scrollIntoViewIfNeeded()
      if (hasTouch) await destination.tap()
      else await destination.click()
      await expect(page).toHaveURL(/#\/library$/)
      await expect(page.locator('[data-tour="tab-library"]')).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#iv-library-search')).toHaveValue('')
      await expect(sheet(page)).toHaveCount(0)
    })
  })
}
