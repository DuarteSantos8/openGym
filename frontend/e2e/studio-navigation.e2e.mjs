import { test, expect } from './fixtures.mjs'

test('switching profiles invalidates the studio and a separate export tab', async ({ context, page }) => {
  await page.goto('/kinelab/index.html')
  await page.evaluate(() => {
    localStorage.setItem('gym_owner', 'isolated-a')
    localStorage.setItem('gym_user', JSON.stringify({ id: 'isolated-a' }))
  })
  await page.reload()
  const exportPage = await context.newPage()
  await exportPage.goto('/kinelab/export.html')
  await expect(exportPage.locator('#export-all-btn')).toBeVisible()
  const settings = await context.newPage()
  await settings.goto('/manifest.json')
  await settings.evaluate(() => {
    // Sign-out may retain the sync owner for offline work.
    localStorage.removeItem('gym_user')
    localStorage.setItem('gym_guest', '1')
  })
  await expect(page).not.toHaveURL(/\/kinelab\//)
  await expect(exportPage).not.toHaveURL(/\/kinelab\//)
})

test('Back to IronVane finishes a video recording before navigating', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'requires a synthetic camera')
  test.setTimeout(90_000)
  await page.goto('/kinelab/index.html')
  await page.locator('#include-video').check()
  await page.locator('#start-button').click()
  const record = page.locator('#record-button')
  await expect(record).toBeEnabled({ timeout: 45_000 })
  await record.click()
  await expect(page.locator('#rec-timer')).not.toHaveText('00:00')
  await page.getByRole('link', { name: /Back to IronVane/ }).click()
  await expect(page).not.toHaveURL(/\/kinelab\//)
  await page.goto('/kinelab/index.html')
  await expect(page.locator('#session-count-badge')).toHaveText('1')
  await page.locator('#open-recordings').click()
  await page.locator('#session-select-top').selectOption({ index: 1 })
  await expect(page.locator('#replay-video')).toHaveAttribute('src', /^blob:/)
})
