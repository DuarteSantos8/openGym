// Responsive & layout acceptance (Phase C3):
// Verifies Home, Plan, Library, Workout (active), Progress, History, Settings across 10 viewports
// (320x640 .. 2560x1440 + landscape 844x390) for horizontal overflow, primary-control
// visibility/hit-testing, dialog fit, mid-workout resize state retention, RTL (ar) layout,
// prefers-reduced-motion compliance, and 200% zoom usability.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, seedOnNextLoad, workout } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

const PHONE = { width: 390, height: 844 }
test.use({ ...mediaSafeOptions, viewport: PHONE, screen: PHONE, colorScheme: 'dark', reducedMotion: 'reduce' })

async function openRoute(page, route) {
  await page.evaluate(route => { location.hash = '#' + route }, route)
  await expect(page).toHaveURL(url => url.hash === '#' + route)
}

// Let layout and ResizeObserver updates land without a wall-clock sleep.
const afterLayout = page => page.evaluate(() => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
}))

const VIEWPORTS = [
  { name: '320x640', width: 320, height: 640 },
  { name: '375x667', width: 375, height: 667 },
  { name: '390x844', width: 390, height: 844 },
  { name: 'foldable-unfolded 712x814', width: 712, height: 814 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '844x390', width: 844, height: 390 },
]

const WORKOUT_CONTROLS = ['[data-tour="workout-more"]', '[data-tour="finish"]', '[data-tour="tick"]']

const SCREENS = [
  {
    key: 'plan',
    route: '/plan',
    ready: page => page.locator('.iv-plan h1'),
    controls: ['.iv-plan-more > summary', '[data-tour="plan-week"] .plan-day'],
    tabs: true,
    dialogTrigger: page => page.locator('[data-tour="plan-week"] .plan-day').first(),
  },
  {
    key: 'home',
    route: '/home',
    ready: page => page.locator('.iv-home h1'),
    controls: ['[data-tour="settings-gear"]', '[data-tour="today"]'],
    tabs: true,
    dialogTrigger: page => page.locator('.wday.today'),
  },
  {
    key: 'progress',
    route: '/stats',
    ready: page => page.locator('.iv-stats h1'),
    controls: ['.iv-stats-primary .btn', '[data-tour="stats-records"] .ex-pick .lrow'],
    tabs: true,
    dialogTrigger: page => page.locator('[data-tour="stats-records"] .ex-pick .lrow').first(),
  },
  {
    key: 'library',
    route: '/library',
    ready: page => page.locator('.iv-library h1'),
    controls: ['#iv-library-search', '.lib-fbtn', '.iv-lib-select'],
    tabs: true,
    dialogTrigger: page => page.locator('.lib-fbtn'),
  },
  {
    key: 'workout',
    route: '/workout',
    ready: page => page.locator('.whdr-name'),
    controls: WORKOUT_CONTROLS,
    tabs: false,
    dialogTrigger: page => page.locator('[data-tour="workout-more"]'),
  },
  {
    key: 'history',
    route: '/history',
    ready: page => page.locator('[data-tour="history-row"]'),
    controls: ['[data-tour="history-add"]', '[data-tour="history-row"]'],
    tabs: true,
    dialogTrigger: page => page.locator('[data-tour="history-row"]'),
  },
  {
    key: 'settings',
    route: '/settings',
    ready: page => page.locator('.sp-root-title'),
    controls: ['.sp-search input', '[data-tour="settings-account"]', '.sp-root-row'],
    tabs: true,
    dialogTrigger: async page => {
      await page.locator('[data-tour="settings-workout"]').click()
      // The row on the Workout page only: the Settings root has a "Rest timer" tile too, and it is
      // still mounted for about 130 ms after the click above, so a role-and-name locator aimed at it.
      return page.locator('button.lrow', { hasText: /^Rest timer/ })
    },
  },
]

const SHOT_DIR = join(process.cwd(), 'e2e-results', 'responsive')

const BARBELL_SQUAT_ID = '0043'

async function seedResponsiveState(page, lang = 'en', hasActive = true) {
  // Start one guest document with all its layout fixtures. Rapid reloads while the previous
  // document was still booting cancelled same-origin config/session fetches in WebKit.
  await seedOnNextLoad(page, ({ sq, lang, logged, hasActive }) => {
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
    const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    s.workouts = [logged]
    s.routines = [{ id: 'r-resp', name: 'Upper Body', ex: [{ id: sq, sets: 3, reps: 8 }] }]
    s.active = {
      id: 'resp-active',
      d: new Date().toISOString().slice(0, 10),
      name: 'Upper Body',
      start: Date.now() - 120_000,
      cur: 0,
      routineId: 'r-resp',
      routineIds: ['r-resp'],
      workoutView: 'cards',
      entries: [{
        id: sq,
        rid: 'r-resp',
        target: { id: sq, sets: 3, reps: 8 },
        sets: [
          { w: 60, r: 8, done: false },
          { w: 60, r: 8, done: false },
          { w: 60, r: 8, done: false },
        ],
      }],
    }
    s.lang = lang
    s.langAuto = false
    s.theme = 'dark'
    s.gifSize = 'off'
    s.modules = { ...(s.modules || {}), nutrition: true }
    if (!hasActive) delete s.active
    localStorage.setItem('gym_state_v1', JSON.stringify(s))
  }, { sq: BARBELL_SQUAT_ID, lang, logged: workout(1, BARBELL_SQUAT_ID, 3), hasActive })
  await page.goto('/#/home')
}

for (const viewport of [PHONE, { width: 1440, height: 900 }]) {
  test.describe(`Home ordering ${viewport.width}px`, () => {
    test.use({ viewport, screen: viewport })
    test('the heading and training action precede the optional nutrition card', async ({ page }) => {
      await seedResponsiveState(page)
      const header = page.locator('.iv-home > .hdr')
      const training = page.locator('.iv-home-training')
      const nutrition = page.locator('.nutrition-card')
      await expect(header).toBeVisible()
      await expect(training).toBeVisible()
      await expect(nutrition).toBeVisible()
      const order = await page.evaluate(() => {
        const header = document.querySelector('.iv-home > .hdr')
        const training = document.querySelector('.iv-home-training')
        const nutrition = document.querySelector('.nutrition-card')
        return {
          headingBeforeTraining: !!(header.compareDocumentPosition(training) & Node.DOCUMENT_POSITION_FOLLOWING),
          trainingBeforeNutrition: !!(training.compareDocumentPosition(nutrition) & Node.DOCUMENT_POSITION_FOLLOWING),
          headingBottom: header.getBoundingClientRect().bottom,
          trainingTop: training.getBoundingClientRect().top,
          nutritionTop: nutrition.getBoundingClientRect().top,
        }
      })
      expect(order.headingBeforeTraining).toBe(true)
      expect(order.trainingBeforeNutrition).toBe(true)
      expect(order.trainingTop).toBeGreaterThanOrEqual(order.headingBottom - 1)
      expect(order.nutritionTop).toBeGreaterThanOrEqual(order.trainingTop - 1)
    })
  })
}

for (const viewport of [PHONE, { width: 768, height: 1024 }]) {
  test.describe(`Back preview ${viewport.width}px`, () => {
    test.use({ viewport, screen: viewport })
    test('the page keeps its position when the preview becomes the current page', async ({ page }) => {
      await seedResponsiveState(page)
      await openRoute(page, '/settings')
      await expect(page.locator('.sp-root-title')).toBeVisible()
      await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
      await afterLayout(page)
      const original = await page.locator('.sp-root-title').boundingBox()

      await openRoute(page, '/settings/units')
      const back = page.locator('.page:not(.under) [data-back="/settings"]')
      await expect(back).toBeVisible()
      // Navigation clears any old preview in a passive effect; let that route commit finish
      // before sending the gesture's first event, as a rendered user gesture would do.
      await afterLayout(page)
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengym:back-preview', { detail: { path: '/settings' } })))
      const under = page.locator('#app > .page.under')
      await expect(under.locator('.sp-root-title')).toBeAttached()
      await expect(under).toHaveAttribute('aria-hidden', 'true')
      await expect(under).toHaveAttribute('inert', '')
      await afterLayout(page)
      const preview = await under.locator('.sp-root-title').evaluate(el => el.getBoundingClientRect().toJSON())
      expect(Math.abs(preview.x - original.x), 'preview horizontal position').toBeLessThanOrEqual(1)
      expect(Math.abs(preview.y - original.y), 'preview vertical position').toBeLessThanOrEqual(1)

      // Exercise the same commit event and existing back button as edge-swipe-back.js.
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengym:back-preview', { detail: { commit: '/settings' } })))
      await back.click()
      await expect(page).toHaveURL(/#\/settings$/)
      await expect(under).toHaveCount(0)
      await afterLayout(page)
      const promoted = await page.locator('.sp-root-title').boundingBox()
      expect(Math.abs(promoted.x - preview.x), 'promoted horizontal position').toBeLessThanOrEqual(1)
      expect(Math.abs(promoted.y - preview.y), 'promoted vertical position').toBeLessThanOrEqual(1)
    })
  })
}

// The 1000 to 1239 px rail (adaptive.css) stacks icon over label. When TabBar.css's desktop row
// rules won on sheet order, the label kept a third of the rail and "Progress" broke mid-word.
test('the compact desktop rail keeps every tab label on whole words', async ({ page }) => {
  await seedResponsiveState(page)
  await page.goto('/#/home')
  await expect(page.locator('.iv-home h1')).toBeVisible()
  for (const width of [1000, 1024, 1239]) {
    await page.setViewportSize({ width, height: 800 })
    await afterLayout(page)
    const broken = await page.evaluate(() => {
      const out = []
      for (const btn of document.querySelectorAll('#tabbar button')) {
        const span = btn.querySelector('span:last-child')
        if (!span || !span.textContent.trim()) continue
        // Each word on its own line fits the label box: a word wider than the box would be split.
        const range = document.createRange()
        for (const node of span.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE) continue
          const text = node.textContent
          const re = /\S+/g
          let m
          while ((m = re.exec(text))) {
            range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length)
            if (range.getClientRects().length > 1) out.push(`${m[0]} in "${span.textContent.trim()}"`)
          }
        }
      }
      return out
    })
    expect(broken, `${width}px`).toEqual([])
  }
})

test('Home keeps its position when returning from the toolbar-free first plan question', async ({ page }) => {
  await seedResponsiveState(page, 'en', false)
  const heading = page.locator('.iv-home h1')
  await expect(heading).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
  await afterLayout(page)
  const original = await heading.boundingBox()

  await openRoute(page, '/start')
  await expect(page.locator('.iv-quiz-q')).toHaveText('What do you want most?')
  await expect(page.locator('[data-app-navigator]')).toHaveCount(0)
  const back = page.locator('.page:not(.under) [data-back="/home"]')
  await expect(back).toBeVisible()
  await afterLayout(page)
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengym:back-preview', { detail: { path: '/home' } })))
  const under = page.locator('#app > .page.under')
  await expect(under.locator('.iv-home h1')).toBeAttached()
  await afterLayout(page)
  const preview = await under.locator('.iv-home h1').evaluate(el => el.getBoundingClientRect().toJSON())
  expect(Math.abs(preview.x - original.x), 'Home preview horizontal position').toBeLessThanOrEqual(1)
  expect(Math.abs(preview.y - original.y), 'Home preview vertical position').toBeLessThanOrEqual(1)
  await expect(page.locator('.iv-app-toolbar.is-measuring')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('[data-app-navigator]')).not.toBeVisible()
  await expect(page.locator('[data-app-navigator]')).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengym:back-preview', { detail: { commit: '/home' } })))
  await back.click()
  await expect(page).toHaveURL(/#\/home$/)
  await expect(under).toHaveCount(0)
  await expect(page.locator('[data-app-navigator]')).toBeVisible()
  await afterLayout(page)
  const promoted = await heading.boundingBox()
  expect(Math.abs(promoted.x - preview.x), 'Home promoted horizontal position').toBeLessThanOrEqual(1)
  expect(Math.abs(promoted.y - preview.y), 'Home promoted vertical position').toBeLessThanOrEqual(1)
})

async function assertNoOverflowAndControlsHitTestable(page, selectors, checkTabbar, viewport) {
  await afterLayout(page)
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.scrollingElement.scrollWidth,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }))
  if (viewport) {
    expect({ width: overflow.innerWidth, height: overflow.innerHeight }, 'effective layout viewport').toEqual(viewport)
  }
  expect(overflow.scrollWidth, `horizontal overflow: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`)
    .toBeLessThanOrEqual(overflow.innerWidth)

  for (const sel of selectors) {
    const loc = page.locator(sel).first()
    await expect(loc, `expected control ${sel} to be visible`).toBeVisible()
    await loc.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await afterLayout(page)
    const hit = await loc.evaluate(el => {
      const r = el.getBoundingClientRect()
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const topEl = document.elementFromPoint(cx, cy)
      const fitsX = r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= window.innerWidth + 1
      const inY = r.top >= -1 && r.bottom <= window.innerHeight + 1
      const overlapsBar = barSel => {
        const bar = document.querySelector(barSel)
        if (!bar) return false
        const br = bar.getBoundingClientRect()
        if (!br.width || !br.height) return false
        return Math.min(r.right, br.right) - Math.max(r.left, br.left) > 2 &&
          Math.min(r.bottom, br.bottom) - Math.max(r.top, br.top) > 2
      }
      return {
        fitsX,
        inY,
        hitSelf: el.contains(topEl),
        topDesc: topEl ? `${topEl.tagName}.${topEl.className}` : null,
        overTabbar: overlapsBar('#tabbar'),
        overTimer: overlapsBar('#timer'),
      }
    })
    expect(hit.fitsX, `control ${sel} outside viewport width`).toBe(true)
    expect(hit.inY, `control ${sel} outside viewport height`).toBe(true)
    expect(hit.hitSelf, `control ${sel} covered at center by ${hit.topDesc}`).toBe(true)
    expect(hit.overTabbar, `control ${sel} overlapped by #tabbar`).toBe(false)
    expect(hit.overTimer, `control ${sel} overlapped by #timer`).toBe(false)
  }

  if (checkTabbar) {
    const tabErrors = await page.evaluate(() => {
      const bar = document.querySelector('#tabbar')
      if (!bar) return ['missing #tabbar']
      const errs = []
      const br = bar.getBoundingClientRect()
      if (br.left < -1 || br.right > window.innerWidth + 1 || br.bottom > window.innerHeight + 1 || br.top < -1) {
        errs.push(`#tabbar out of viewport: ${JSON.stringify(br)}`)
      }
      for (const btn of bar.querySelectorAll('button')) {
        const r = btn.getBoundingClientRect()
        if (!r.width || !r.height) { errs.push('zero-size tab button'); continue }
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        if (!btn.contains(hit)) errs.push(`${btn.dataset.tour}: center of ${JSON.stringify(r)} hit ${hit?.tagName}.${hit?.className}`)
      }
      return errs.length ? [...errs, JSON.stringify({
        viewport: [innerWidth, innerHeight], scroll: [scrollX, scrollY],
        visual: [visualViewport.width, visualViewport.height, visualViewport.offsetLeft, visualViewport.offsetTop, visualViewport.scale],
        page: document.querySelector('#app > .page')?.getBoundingClientRect(),
        body: document.body.getBoundingClientRect(),
      })] : []
    })
    expect(tabErrors).toEqual([])
  }
}

async function assertDialogFits(page, trigger) {
  await trigger.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await afterLayout(page)
  const metrics = await dialog.evaluate(el => {
    const r = el.getBoundingClientRect()
    return {
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }
  })
  expect(metrics.left).toBeGreaterThanOrEqual(-1)
  expect(metrics.right).toBeLessThanOrEqual(metrics.innerWidth + 1)
  expect(metrics.top).toBeGreaterThanOrEqual(-1)
  expect(metrics.bottom).toBeLessThanOrEqual(metrics.innerHeight + 1)
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 2)
  // WebKit can expose the restored history.state before dispatching popstate.
  // Observe the traversal itself before assigning the next screen's hash.
  await expect.poll(() => page.evaluate(() => history.state?.openGymSheet)).toBe(true)
  const traversal = await page.evaluateHandle(() => {
    const marker = { returned: false }
    window.addEventListener('popstate', () => { marker.returned = true }, { once: true })
    return marker
  })
  try {
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => traversal.evaluate(m => m.returned && !history.state?.openGymSheet)).toBe(true)
  } finally {
    await traversal.dispose()
  }
}

for (const vp of VIEWPORTS) {
  test.describe(`viewport ${vp.name}`, () => {
    // Boot with this screen geometry. Resizing an iPhone WebKit page created at 390x664
    // can leave the original mobile hit-test extent in place even when innerHeight updates.
    const viewport = { width: vp.width, height: vp.height }
    test.use({ viewport, screen: viewport })
    const options = vp.name === '390x844' ? { tag: '@firefox-smoke' } : {}
    test('screens fit without overflow, controls unoccluded, dialogs fit', options, async ({ page, assertMediaSafe }, testInfo) => {
      // An iPhone's 3x pixels on a desktop screen, drawn without a GPU: 43 s of the 60 on an
      // ordinary CI runner at 2560x1440, and over it on a slow one.
      test.slow(vp.width >= 1920, 'a desktop viewport at 3x is slow to draw in software')
      const screenshots = process.env.E2E_TEXT_ONLY !== '1' && process.env.IV_W4_SCREENSHOTS === '1'
      if (screenshots) mkdirSync(SHOT_DIR, { recursive: true })
      await seedResponsiveState(page)

      for (const screen of SCREENS) {
        await test.step(screen.key, async () => {
          await openRoute(page, screen.route)
          await expect(screen.ready(page).first()).toBeVisible()
          if (screenshots) {
            assertMediaSafe()
            const shotPath = join(SHOT_DIR, `${testInfo.project.name}-${vp.name}-${screen.key}.png`)
            await page.screenshot({ path: shotPath, scale: 'css' })
          }
          await assertNoOverflowAndControlsHitTestable(page, screen.controls, screen.tabs, viewport)
          await assertDialogFits(page, await screen.dialogTrigger(page))
        })
      }
    })
  })
}

test('Library selection clears the wrapped rest timer and Resume bar', async ({ page }) => {
  await seedResponsiveState(page)
  await openRoute(page, '/workout')
  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('75')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('6')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  const timer = page.locator('#timer')
  await expect(timer).toBeVisible()
  await openRoute(page, '/library')
  await page.locator('.iv-lib-select').first().click()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(timer).toBeVisible()
    await assertNoOverflowAndControlsHitTestable(page, ['.iv-lib-primary .primary', '.iv-lib-unpick'], false)
  }
  await page.locator('.iv-lib-unpick').click()
  await expect(page.locator('.iv-lib-primary')).toHaveCount(0)
})

test('resizing mid-workout keeps logged sets, inputs and rest timer state', async ({ page, browserName }) => {
  await seedResponsiveState(page)
  await openRoute(page, '/workout')
  await expect(page.locator('.whdr-name')).toHaveText('Upper Body')

  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('75')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('6')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  const timer = page.locator('#timer')
  await expect(timer).toBeVisible()
  await timer.locator('.pause').click()
  await expect(timer.locator('.pause')).toHaveAttribute('aria-pressed', 'true')
  const clock = timer.locator('.tclock .t')
  const heldTime = await clock.innerText()

  for (const vp of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 844, height: 390 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(vp)
    await afterLayout(page)
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(page.getByRole('checkbox', { name: 'Set 1 done' })).toBeChecked()
    await expect(page.getByRole('textbox', { name: 'Set 1: Weight (kg)' })).toHaveValue('75')
    await expect(page.getByRole('textbox', { name: 'Set 1: Reps' })).toHaveValue('6')
    await expect(timer).toBeVisible()
    await expect(timer.locator('.pause')).toHaveAttribute('aria-pressed', 'true')
    await expect(clock).toHaveText(heldTime)
    await expect(page.locator('.whdr-mid .sub')).toContainText('1/3 sets')
    await expect(page.locator('[data-session-volume]')).toContainText('450')
    if (browserName === 'chromium') await assertNoOverflowAndControlsHitTestable(page, WORKOUT_CONTROLS, false, vp)
  }
})

test('a rest timer catches up from its deadline when the workout returns to view', async ({ page }) => {
  await seedResponsiveState(page)
  await openRoute(page, '/workout')
  const now = new Date('2026-01-01T12:00:00Z')
  await page.clock.setFixedTime(now)
  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('75')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('6')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  const clock = page.locator('#timer .tclock .t')
  await expect(clock).toHaveText(/^\d+:\d{2}$/)
  const [minutes, seconds] = (await clock.innerText()).split(':').map(Number)
  const duration = minutes * 60 + seconds
  expect(duration).toBeGreaterThan(1)

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.setFixedTime(new Date(now.getTime() + (duration + 5) * 1000))
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(clock).toHaveText('Ready')
  await expect(page.getByRole('checkbox', { name: 'Set 1 done' })).toBeChecked()
  await expect(page.locator('[data-session-volume]')).toContainText('450')
})

test('an active workout keeps completed sets and unsubmitted inputs after reload and tab closure', async ({ page, context }) => {
  await seedResponsiveState(page)
  await openRoute(page, '/workout')
  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('75')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('6')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await page.getByRole('textbox', { name: 'Set 2: Weight (kg)' }).fill('77.5')
  await page.getByRole('textbox', { name: 'Set 2: Reps' }).fill('7')
  await page.getByRole('textbox', { name: 'Set 2: Reps' }).press('Tab')
  const url = page.url()

  const expectDraft = async current => {
    await expect(current.getByRole('checkbox', { name: 'Set 1 done' })).toBeChecked()
    await expect(current.getByRole('textbox', { name: 'Set 2: Weight (kg)' })).toHaveValue('77.5')
    await expect(current.getByRole('textbox', { name: 'Set 2: Reps' })).toHaveValue('7')
    await expect(current.locator('[data-session-volume]')).toContainText('450')
  }
  await page.reload()
  await expectDraft(page)
  await page.close()
  const reopened = await context.newPage()
  await reopened.goto(url)
  await expectDraft(reopened)
})

for (const viewport of [PHONE, { width: 1280, height: 800 }]) {
  test.describe(`RTL ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, screen: viewport })
    test('Arabic renders all main screens without horizontal overflow', async ({ page }) => {
      await seedResponsiveState(page, 'ar')
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

      for (const screen of SCREENS) {
        await test.step(screen.key, async () => {
          await openRoute(page, screen.route)
          await expect(screen.ready(page).first()).toBeVisible()
          await assertNoOverflowAndControlsHitTestable(page, screen.controls, screen.tabs, viewport)
        })
      }
      await page.locator('#tabbar [data-tour="tab-home"]').click()
      await expect(page).toHaveURL(/#\/home$/)
    })
  })
}

test('prefers-reduced-motion disables animations and transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seedResponsiveState(page)
  await openRoute(page, '/workout')

  await page.locator('[data-tour="workout-more"]').click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false)
  expect(await sheet.evaluate(el => parseFloat(getComputedStyle(el).animationDuration))).toBeGreaterThan(0)

  // Compare the same open sheet with reduced motion enabled.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  await expect(sheet).toHaveCSS('animation-duration', '0s')
  const durations = await sheet.evaluate(el => {
    const sheetStyle = getComputedStyle(el)
    const pageEl = document.querySelector('.page')
    const pageStyle = pageEl ? getComputedStyle(pageEl) : null
    const running = document.getAnimations().filter(a => a.playState === 'running').length
    return {
      sheetAnim: sheetStyle.animationDuration,
      sheetTrans: sheetStyle.transitionDuration,
      pageAnim: pageStyle?.animationDuration,
      running,
    }
  })
  expect(['0s', '']).toContain(durations.sheetAnim)
  expect(['0s', '']).toContain(durations.sheetTrans)
  expect(['0s', '']).toContain(durations.pageAnim)
  expect(durations.running).toBe(0)
  await page.keyboard.press('Escape')
})

test('200% zoom keeps active workout controls visible, unoccluded, and usable', async ({ page }) => {
  await seedResponsiveState(page)

  // 1280x720 desktop at 200% browser zoom yields a 640x360 CSS layout viewport;
  // also verify CSS zoom: 2 on a 1280x800 viewport.
  await page.setViewportSize({ width: 640, height: 360 })
  await openRoute(page, '/workout')
  await expect(page.locator('.whdr-name')).toHaveText('Upper Body')
  await assertNoOverflowAndControlsHitTestable(page, WORKOUT_CONTROLS, false)

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => { document.documentElement.style.zoom = '2' })
  await expect(page.locator('html')).toHaveCSS('zoom', '2')
  await afterLayout(page)
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('70')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('10')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await expect(page.getByRole('checkbox', { name: 'Set 1 done' })).toBeChecked()
  await expect(page.locator('#timer')).toBeVisible()
  await expect(page.locator('[data-session-volume]')).toContainText('700')
})
