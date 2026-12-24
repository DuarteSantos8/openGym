// Into the app as Sam, past the account's own age question if it stays up.
import { test, expect } from '@playwright/test'

// A profile made just now on the app's server has no age range of its own yet: the first screen's
// answer stays on this device (src/lib/age-policy.js), so the app asks once more, for the account.
// It may ask a moment after Home shows (once boot has pulled), hence the wait.
//
// An account that has answered before is asked as well on a new device, for as long as its profile
// is still on the way: boot lets the app show before the profile has arrived (store/useStore.js
// boot, adoptProfile). The question then closes by itself, also between seeing it and clicking the
// answer. That is a fault of the app, not of the test, so a run that meets it says so in its
// annotations. A question that is still open and cannot be answered fails here as before.
export const inApp = async (page, timeout = 20_000) => {
  const hi = page.getByText(/^Hi Sam\b/)
  const asked = page.getByRole('heading', { name: 'How old are you?' })
  await expect(hi.or(asked)).toBeVisible({ timeout })
  await asked.waitFor({ timeout: 3000 }).catch(() => {})
  if (await asked.isVisible()) {
    await page.getByRole('button', { name: '18 or older' }).click({ timeout: 10_000 }).catch(async error => {
      if (await asked.isVisible()) throw error
      test.info().annotations.push({ type: 'issue', description: 'The age question closed by itself: this account had answered it before.' })
    })
  }
  await expect(asked).toBeHidden({ timeout })
  await expect(hi).toBeVisible({ timeout })
}
