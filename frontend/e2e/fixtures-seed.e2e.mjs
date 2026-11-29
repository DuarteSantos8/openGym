// The fixtures' own contract: a state seeded for the next load survives whatever the running app
// writes before that load. Seeding straight into localStorage lost that race now and then.
import { test, expect, enterAsGuest, seedOnNextLoad } from './fixtures.mjs'

test('seeded state survives a save the running app makes before the reload', async ({ page }) => {
  await enterAsGuest(page)
  await seedOnNextLoad(page, level => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, experience: level }))
  }, 'beginner')
  // The running app saves its own copy, which knows nothing of the seed.
  await page.evaluate(() => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, experience: 'regular' }))
  })
  await page.reload()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).experience)).toBe('beginner')
  // Applied once: a later reload keeps what the app saved since.
  await page.evaluate(() => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1'))
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, experience: 'regular' }))
  })
  await page.reload()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).experience)).toBe('regular')
})
