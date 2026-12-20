// The fixtures' own contract: a state seeded for the next load survives whatever the running app
// writes before that load. Seeding straight into localStorage lost that race now and then.
import { test, expect, click, enterAsGuest, openRoute, seedOnNextLoad } from './fixtures.mjs'

test('seeded state survives a save the running app makes before the reload', async ({ page }) => {
  // Reloads are part of this test, but interrupting WebKit's boot requests is not.
  await page.addInitScript(() => localStorage.setItem('gym_guest', '1'))
  const loadGuest = async navigate => {
    const [config] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/config'),
      navigate(),
    ])
    expect(config.ok()).toBe(true)
    expect(await config.json()).toMatchObject({ signed_in: false })
    await expect(page.locator('.iv-home h1')).toBeVisible()
  }
  await loadGuest(() => page.goto('/#/home'))
  await seedOnNextLoad(page, level => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, experience: level }))
  }, 'beginner')
  // The running app saves its own copy, which knows nothing of the seed.
  await page.evaluate(() => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, experience: 'regular' }))
  })
  await loadGuest(() => page.reload())
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).experience)).toBe('beginner')
  // Applied once: a later reload keeps what the app saved since.
  await page.evaluate(() => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1'))
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, experience: 'regular' }))
  })
  await loadGuest(() => page.reload())
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).experience)).toBe('regular')
})

// A seed lands before the seeded tab's app runs, while another tab of the same browser may be
// live. The app's tabs only merge a copy written under a new write id (gym_state_wid); a seed
// without one looked like nothing had changed, and the live tab's next save wrote over it.
test('a seed survives a save by another open tab before the seeded tab boots', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/stats')
  const seeded = await page.context().newPage()
  // The seeded tab's app never starts, so it cannot save the seed on its own behalf.
  await seeded.route(/\/assets\/.*\.js$/, route => route.abort())
  await seedOnNextLoad(seeded, () => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, active: {
      id: 'seeded', d: '2026-01-01', start: Date.now(), name: 'Seeded session', cur: 0, workoutView: 'list',
      entries: [{ id: '0025', target: { mode: 'reps', sets: 1, reps: 8 }, sets: [{ w: 60, r: 8, done: false }] }],
    } }))
  })
  await seeded.goto('/')
  await expect.poll(() => seeded.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).active?.id)).toBe('seeded')
  // The live tab saves something unrelated: a body weight.
  await click(page.locator('#stats-body').getByRole('button', { name: 'Log', exact: true }))
  const sheet = page.locator('div', { has: page.getByRole('heading', { name: 'Log body weight' }) }).last()
  await sheet.getByRole('textbox', { name: 'Weight (kg)' }).fill('81.5')
  await click(sheet.getByRole('button', { name: 'Save', exact: true }))
  await expect.poll(() => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('gym_state_v1')).bodyweight || null))).toContain('81.5')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).active?.id), 'the seeded workout is still there').toBe('seeded')
  await seeded.close()
})
