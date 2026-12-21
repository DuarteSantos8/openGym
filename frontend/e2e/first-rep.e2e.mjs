import { expect } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'no-preference' })

const sceneChunk = /\/assets\/scene-[^/]+\.js$/
const state = (page, name) => expect(page.locator('.first-rep')).toHaveAttribute('data-state', name, { timeout: 12_000 })
const guest = page => page.getByRole('button', { name: 'Continue without account' })
const grip = page => page.getByRole('button', { name: 'Lift to sign in' })

test('provider errors and a direct sign-in link bypass the lift', async ({ page }) => {
  await page.goto('/?oidc-error=group')
  await expect(page.getByRole('alert').filter({ hasText: 'only takes certain groups' })).toBeInViewport()
  await expect(page.locator('.first-rep')).toHaveCount(0)
  await expect(guest(page)).toBeEnabled()
  await page.goto('/#/plan')
  await expect(guest(page)).toBeVisible()
  await expect(page.locator('.first-rep')).toHaveCount(0)
  await guest(page).click()
  await expect(page).toHaveURL(/#\/plan$/)
})

async function ready(page) {
  await state(page, 'AUTH_READY')
  await expect(page.locator('.rep-auth button:enabled').first()).toBeFocused()
  await expect(guest(page)).toBeVisible()
}

async function openScene(page, browserName) {
  await page.goto('/')
  const available = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  })
  if (!available && browserName !== 'chromium') {
    await state(page, 'FALLBACK')
    await expect(guest(page)).toBeVisible()
    test.skip(true, 'Verified static sign-in on a browser without WebGL2')
  }
  expect(available, 'Chromium must exercise the real 3D scene').toBe(true)
  await expect(page.locator('.first-rep')).toHaveAttribute('data-rendered', 'true', { timeout: 12_000 })
  await expect(page.locator('.rep-stage canvas')).toBeVisible()
  await expect(grip(page)).toBeEnabled()
  await state(page, 'IDLE')
}

test('skip keeps sign-in and guest routing usable while the scene is still downloading', async ({ page }) => {
  let release
  const hold = new Promise(resolve => { release = resolve })
  await page.route(sceneChunk, async route => {
    await hold
    await route.continue()
  })
  const loading = page.waitForRequest(sceneChunk)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  try {
    await loading
    await page.getByRole('button', { name: 'Skip to sign in' }).click()
    await ready(page)
  } finally {
    release()
  }
  await page.reload()
  await state(page, 'AUTH_READY')
  await expect(grip(page)).toHaveCount(0)
  await guest(page).click()
  await expect(page).toHaveURL(/#\/home$/)
  await page.reload()
  await expect(page.locator('.iv-home')).toBeVisible()
  await expect(page.locator('.first-rep')).toHaveCount(0)
})

test('reduced motion shows authentication immediately without requesting the scene', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const graphics = []
  page.on('request', request => { if (sceneChunk.test(request.url())) graphics.push(request.url()) })
  await page.goto('/')
  await state(page, 'AUTH_READY')
  await expect(guest(page)).toBeVisible()
  await expect(page.locator('.first-rep')).toHaveAttribute('data-rendered', 'false')
  expect(graphics).toEqual([])
})

test('missing WebGL keeps the guest action reachable at 320px and in landscape', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === 'webgl2' || kind === 'webgl' ? null : original.call(this, kind, ...args)
    }
  })
  await page.goto('/')
  await state(page, 'FALLBACK')
  for (const [width, height] of [[320, 640], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await guest(page).scrollIntoViewIfNeeded()
    await expect(guest(page)).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await guest(page).click()
  await expect(page).toHaveURL(/#\/home$/)
})

test('a failed scene import preserves sign-in', async ({ page }) => {
  await page.route(sceneChunk, route => route.abort())
  const failed = page.waitForEvent('requestfailed', request => sceneChunk.test(request.url()))
  await page.goto('/')
  await failed
  await state(page, 'FALLBACK')
  await expect(guest(page)).toBeEnabled()
})

test('losing the graphics context while gripping restores the sign-in panel', async ({ page, browserName }) => {
  await openScene(page, browserName)
  await grip(page).hover()
  await page.mouse.down()
  await state(page, 'GRIPPED')
  await page.locator('.rep-stage canvas').dispatchEvent('webglcontextlost', { cancelable: true })
  await page.mouse.up()
  await state(page, 'FALLBACK')
  await expect(guest(page)).toBeVisible()
})

test('Space completes the lift without a pointer', async ({ page, browserName }) => {
  await openScene(page, browserName)
  await grip(page).press('Space')
  await ready(page)
  await expect(page.locator('.rep-status')).toHaveText('Rep complete')
})

test('the drag instruction offers direct activation without dragging', async ({ page, browserName, hasTouch }) => {
  await openScene(page, browserName)
  const button = page.getByRole('button', { name: /Drag up to lift/ })
  if (hasTouch) await button.tap()
  else await button.click()
  await ready(page)
})

test('short lift resets, then a full lift reveals sign-in', async ({ page, browserName, hasTouch }) => {
  if (!hasTouch) await page.setViewportSize({ width: 1366, height: 768 })
  await openScene(page, browserName)
  // WebKit can finish drawing the model before the boot splash releases hit testing.
  // Raw input coordinates bypass Playwright's usual actionability checks.
  await grip(page).click({ trial: true })
  const box = await grip(page).boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  // Chromium's input domain drives a real touch sequence, including pointer capture
  // and cancellation. Playwright's touchscreen API alone only supports single taps.
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null
  const send = (type, dy = 0) => touch.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y: y - dy }],
  })
  const down = async () => {
    if (touch) return send('touchStart')
    await page.mouse.move(x, y)
    await page.mouse.down()
  }
  const move = dy => touch ? send('touchMove', dy) : page.mouse.move(x, y - dy, { steps: 4 })
  const up = () => touch ? send('touchEnd') : page.mouse.up()
  const progress = page.getByRole('progressbar')
  await down()
  await move(50)
  await state(page, 'LIFTING')
  await expect(progress).toHaveAttribute('aria-valuenow', /^[1-9]\d?$/)
  await up()
  await state(page, 'IDLE')
  await expect(progress).toHaveAttribute('aria-valuenow', '0')
  if (touch) {
    await down()
    await move(60)
    await state(page, 'LIFTING')
    await send('touchCancel')
    await state(page, 'IDLE')
  }
  await down()
  if (!hasTouch) {
    await move(142)
    await expect(progress).toHaveAttribute('aria-valuenow', '99')
  }
  await move(158)
  await up()
  await ready(page)
  await touch?.detach()
})

test('the entry paints the first-rep screen before the app chunk arrives, and keeps one screen', async ({ page }) => {
  const appChunk = /\/assets\/App-[^/]+\.js$/
  let release
  const hold = new Promise(resolve => { release = resolve })
  await page.route(appChunk, async route => {
    await hold
    await route.continue()
  })
  const appRequested = page.waitForRequest(appChunk)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  try {
    await expect(page.locator('h1.rep-title')).toBeVisible({ timeout: 10_000 })
    await expect(page.locator('.first-rep')).toHaveCount(1)
    await expect(guest(page)).toHaveCount(0)
    await appRequested
    const skipBtn = page.getByRole('button', { name: 'Skip to sign in' })
    const skipped = await skipBtn.isVisible()
    if (skipped) {
      await skipBtn.click()
      await state(page, 'AUTH_READY')
    }
    await expect(page.locator('.rep-auth svg')).toBeVisible()
  } finally {
    release()
  }
  await expect(guest(page)).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('.first-rep')).toHaveCount(1)
  if (await page.locator('.first-rep').getAttribute('data-state') === 'AUTH_READY') {
    await expect(page.locator('.rep-auth button:enabled').first()).toBeFocused()
  }
})

test('a signed-in session with empty local storage leaves the first-rep screen for the app', async ({ page }) => {
  await page.route('**/api/config', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ allow_guest: true, signed_in: true }),
  }))
  await page.route('**/api/me', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: { id: 'u-session-only', name: 'Session User' } }),
  }))
  await page.route('**/api/data', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ state: { ageBand: 'adult' }, rev: 1 }),
  }))
  await page.goto('/')
  await expect(page.locator('.first-rep')).toHaveCount(0, { timeout: 12_000 })
  await expect(page.locator('.iv-home')).toBeVisible({ timeout: 12_000 })
})

