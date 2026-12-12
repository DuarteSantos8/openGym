import { test, expect, click, enterAsGuest, openRoute, seedOnNextLoad } from './fixtures.mjs'

test('reads circuit differences and restores the chosen deleted version', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await enterAsGuest(page)
  await seedOnNextLoad(page, () => {
    const state = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    const at = 1800000000000
    const workout = (id, station, round, duration) => ({
      id, d: '2026-12-01', start: at, end: at + 3600000, name: 'Circuit',
      entries: [{ id: station, sets: [{ w: 20, r: 10, done: true }] }],
      circuits: [{ mode: 'amrap', ids: [station], rounds: 1, extra: 2, roundTimes: [round], sec: duration }],
      _ts: at,
    })
    state.workouts = []
    state.replaceLineage = { B: { replaces: 'A', at }, C: { replaces: 'A', at: at + 1 } }
    state.deleted = { workouts: { B: at + 3 } }
    state.replaceConflicts = {
      A: { target: 'A', at, winner: 'B', kept: 'B', resolvedAt: at + 2, versions: [
        { key: 'B', at, workout: workout('B', '0028', 60, 90) },
        { key: 'C', at: at + 1, workout: workout('C', '0043', 75, 100) },
      ] },
    }
    localStorage.setItem('gym_state_v1', JSON.stringify(state))
  })
  await page.reload()
  await openRoute(page, '/replacements')
  const previous = page.locator('[data-repl-version="B"]')
  const other = page.locator('[data-repl-version="C"]')
  await expect(previous.locator('.repl-val').filter({ hasText: 'Round 1 1:00' })).toContainText('Duration 1:30')
  await expect(other.locator('.repl-val').filter({ hasText: 'Round 1 1:15' })).toContainText('Duration 1:40')
  await expect(page.locator('.repl-done')).toHaveCount(0)

  const secondTab = await page.context().newPage()
  await secondTab.goto('/#/replacements')
  const secondTabVersion = secondTab.locator('[data-repl-version="B"]')
  await expect(secondTabVersion.getByRole('button', { name: 'Keep this version' })).toBeVisible()

  await click(previous.getByRole('button', { name: 'Keep this version' }))
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').workouts)
  await expect.poll(async () => (await stored()).map(w => w.id)).toEqual(['B'])
  await expect(secondTabVersion.locator('.repl-kept')).toHaveText('Kept')
  await page.reload()
  await expect(previous.locator('.repl-kept')).toHaveText('Kept')
  await expect.poll(async () => (await stored()).map(w => w.id)).toEqual(['B'])
})
