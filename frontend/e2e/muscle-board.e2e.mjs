import { test, expect, click, enterAsGuest, openRoute } from './fixtures.mjs'

test('Progress keeps the selected muscle when 3D is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.startsWith('webgl') ? null : original.call(this, kind, ...args)
    }
  })
  const now = Date.now()
  await enterAsGuest(page, [{
    id: 'push', name: 'Push', d: new Date(now).toISOString().slice(0, 10),
    start: now - 3600000, end: now, t: now, prs: [],
    entries: [{ id: '0025', sets: [{ done: true, w: 80, r: 8 }] }],
  }])
  await openRoute(page, '/stats?focus=weekly-muscle')
  const board = page.locator('[data-muscles]')
  const selector = board.locator('.muscle-board select')
  await selector.selectOption('chest')
  await click(board.getByText('Show in 3D', { exact: true }))
  await expect(board.locator('.anatomy-stage')).toHaveAttribute('data-state', 'error')
  await expect(board.locator('.stats-static .bodymap')).toBeVisible()
  await click(board.getByText('Fatigue', { exact: true }).first())
  await expect(selector).toHaveValue('chest')
  await expect(board.locator('.muscle-reading')).toContainText('%')
  await click(board.getByText('Close 3D', { exact: true }))
  await expect(selector).toHaveValue('chest')
})
