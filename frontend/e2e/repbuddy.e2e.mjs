import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, enterAsGuest, openRoute, skipTour } from './fixtures.mjs'

// Eight seconds of a moving rectangle on a plain backdrop, no user footage.
const clip = fileURLToPath(new URL('./fixtures/repbuddy-row.webm', import.meta.url))

test('a local POV clip can be reviewed, corrected, exported and discarded', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'VP9 + MediaRecorder fixture')
  await enterAsGuest(page)
  await openRoute(page, '/tools')
  await page.getByRole('button', { name: /Rep Buddy/ }).click()
  const studio = page.locator('.rb')
  await studio.locator('input[type=file]').setInputFiles(clip)
  await studio.getByRole('button', { name: /Automatic/ }).click()
  await expect(studio.locator('tbody tr')).toHaveCount(4, { timeout: 20000 })
  await skipTour(page)
  await studio.getByRole('button', { name: 'Rep 2', exact: true }).click()
  await studio.getByRole('button', { name: /Remove · Rep/ }).click()
  await expect(studio.locator('tbody tr')).toHaveCount(3)
  await studio.getByRole('button', { name: /Add · Rep/ }).click()
  await expect(studio.locator('tbody tr')).toHaveCount(4)
  await studio.getByRole('button', { name: 'Reset' }).click()
  expect(await studio.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const scan = await new AxeBuilder({ page }).include('.rb').analyze()
  expect(scan.violations.filter(v => ['critical', 'serious'].includes(v.impact))).toEqual([])
  await studio.getByRole('button', { name: /Export/ }).click()
  const link = studio.getByRole('link', { name: 'Download' })
  await expect(link).toBeVisible({ timeout: 20000 })
  const url = await link.getAttribute('href')
  expect(await page.evaluate(async src => {
    const v = document.createElement('video')
    v.src = src
    await new Promise((resolve, reject) => { v.onloadeddata = resolve; v.onerror = reject })
    return v.videoWidth
  }, url)).toBeGreaterThan(0)
  await studio.getByRole('button', { name: 'Remove video' }).click()
  await expect(studio.locator('video')).toHaveCount(0)
  expect(await page.evaluate(src => fetch(src).then(() => false, () => true), url)).toBe(true)
})
