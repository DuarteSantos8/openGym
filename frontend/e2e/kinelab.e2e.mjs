import { test, expect, enterAsGuest, openRoute } from './fixtures.mjs'

test('Today opens KineLab Motion with the camera off and offers a return to Today', async ({ page }) => {
  // The welcome tour has its own browser coverage. It can open after Home is ready.
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await enterAsGuest(page)
  await openRoute(page, '/home')
  const shortcut = page.getByRole('link', { name: 'Open KineLab Motion' })
  await expect(shortcut).toBeInViewport()
  await shortcut.click()
  await expect(page).toHaveURL(/\/kinelab\/index\.html#home$/)
  await expect(page.locator('#camera-video')).toHaveJSProperty('srcObject', null)
  await expect(page.locator('#record-button')).toBeDisabled()
  await page.getByRole('link', { name: /Back to IronVane/ }).click()
  await expect(page).toHaveURL(/#\/home$/)
  await expect(shortcut).toBeVisible()
})

test('Movement lab opens the local studio on demand and returns to Add-ons', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/addons')
  const studio = page.getByRole('link', { name: /Open KineLab Motion/ })
  await expect(studio).toBeVisible()
  await studio.click()
  await expect(page).toHaveURL(/\/kinelab\/index\.html$/)
  await expect(page.locator('#include-video')).not.toBeChecked()
  await expect(page.locator('#record-button')).toBeDisabled()
  await expect(page.locator('#camera-video')).toHaveJSProperty('srcObject', null)
  await expect(page.locator('#session-count-badge')).toHaveText('0')
  await page.getByRole('link', { name: /Back to IronVane/ }).click()
  await expect(studio).toBeVisible()
})

test('Add-ons cards reflow at twice the normal text size', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/addons')
  await page.locator('details.addon-advanced summary').click()
  for (const width of [752, 360, 834]) {
    await page.setViewportSize({ width, height: 720 })
    const clipped = await page.locator('.addon-card').evaluateAll(cards => {
      const text = cards.flatMap(card => [...card.querySelectorAll('*')]).filter(n =>
        n instanceof HTMLElement && (n.matches('input,select') ||
          [...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())))
      const sizes = text.map(n => parseFloat(getComputedStyle(n).fontSize))
      text.forEach((n, i) => n.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important'))
      const issues = cards.filter(n => n.scrollWidth > n.clientWidth + 2)
        .map(n => n.querySelector('h2')?.textContent)
      const field = document.querySelector('.addon-prog-form .addon-outcomes')
      if (!field || field.scrollWidth > field.clientWidth + 2) issues.push('Session outcomes')
      text.forEach(n => n.style.removeProperty('font-size'))
      return issues
    })
    expect(clipped).toEqual([])
  }
})

test.describe('studio recording', () => {
  test.beforeEach(async ({ page, browserName }) => {
    // Chromium supplies the synthetic camera and video encoder in this matrix.
    test.skip(browserName !== 'chromium', 'requires a synthetic camera')
    test.setTimeout(90_000)
    await page.goto('/kinelab/index.html')
    await page.locator('#open-settings').click()
    await page.locator('#cfg-camera-res').selectOption('480p')
    await page.locator('#close-settings').click()
    await page.locator('.advanced-controls > summary').click()
    await page.locator('#model-choice').selectOption('lite')
    await page.locator('#precision-mode').selectOption('adaptive')
    await page.locator('#start-button').click()
    await expect(page.locator('#record-button')).toBeEnabled({ timeout: 45_000 })
    await expect(page.locator('#include-video')).not.toBeChecked()
    await expect(page.locator('#session-count-badge')).toHaveText('0')
  })

  async function recordSession(page) {
    const record = page.locator('#record-button')
    const video = page.locator('#include-video')
    await record.click()
    await expect(video).not.toBeChecked()
    await expect(video).toBeDisabled()
    await expect(page.locator('#rec-timer')).not.toHaveText('00:00', { timeout: 10_000 })
    // Video replay needs at least two captured pose frames to advance the scrubber.
    await expect.poll(() => page.locator('#recording-indicator').evaluate(
      indicator => Number(indicator.dataset.frameCount)), { timeout: 30_000 }).toBeGreaterThan(1)
    await record.click()
    await expect(page.locator('#session-count-badge')).toHaveText('1', { timeout: 12_000 })
    await expect(page.locator('#active-session-title')).toContainText('frames')
  }

  test('saves movement without video by default', async ({ page }) => {
    await recordSession(page)
    expect(await page.locator('#replay-video').getAttribute('src')).toBeFalsy()
  })

  test('replays an opted-in clip only in the recording profile', async ({ page }) => {
    const badge = page.locator('#session-count-badge')
    await page.locator('#include-video').check()
    await recordSession(page)
    await expect(page.locator('#replay-video')).toHaveAttribute('src', /^blob:/)
    await page.locator('#stop-button').click()
    await page.reload()
    await expect(badge).toHaveText('1')
    await page.locator('#open-recordings').click()
    await page.locator('#session-select-top').selectOption({ index: 1 })
    await expect(page.locator('#replay-video')).toHaveAttribute('src', /^blob:/)
    await page.locator('#play-pause-btn').click()
    await expect.poll(() => page.locator('#timeline-scrubber').evaluate(n => Number(n.value))).toBeGreaterThan(0)
    await page.evaluate(() => {
      localStorage.setItem('gym_user', JSON.stringify({ id: 'another-fixture' }))
      localStorage.setItem('gym_owner', 'another-fixture')
    })
    await page.reload()
    await expect(badge).toHaveText('0')
    await page.evaluate(() => localStorage.removeItem('gym_user'))
    await page.reload()
    await expect(badge).toHaveText('1')
  })
})
