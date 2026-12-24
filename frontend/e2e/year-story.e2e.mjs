// Your year (components/Wrapped.jsx) in the two looks that draw it their own way: every card is
// readable, keeps inside the screen, and says its number in text, not only on the plate.
import AxeBuilder from '@axe-core/playwright'
import { expect, enterAsGuest, openRoute, seedOnNextLoad, EX } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, colorScheme: 'dark', reducedMotion: 'reduce' })

// Three weeks in a row, then one in March: 4 workouts, 1 record, a longest run of 3 weeks.
const WORKOUTS = [['2026-01-06', 60], ['2026-01-13', 62.5], ['2026-01-20', 65], ['2026-03-10', 70]].map(([d, w], i) => {
  const start = Date.parse(d + 'T18:00:00')
  return { id: 'year' + i, d, start, end: start + 3_600_000, name: 'Push', prs: i === 3 ? [EX.bench] : [],
    entries: [{ id: EX.bench, sets: Array.from({ length: 3 }, () => ({ w, r: 8, done: true })) }] }
})

for (const [look, theme, height] of [['glass', 'dark'], ['glass', 'light'], ['blocks', 'dark', 568]]) {
  test(`your year reads well on every card (${look}, ${theme}${height ? ', short screen' : ''})`, async ({ page }) => {
    if (height) await page.setViewportSize({ width: 320, height })
    await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
    await enterAsGuest(page, WORKOUTS)
    await seedOnNextLoad(page, extra => {
      const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
      localStorage.setItem('gym_state_v1', JSON.stringify(Object.assign(s, extra)))
    }, { look, theme, lang: 'en', langAuto: false, unit: 'kg', bodyweight: [{ d: '2026-01-02', w: 82 }, { d: '2026-03-20', w: 80.5 }] })
    await page.reload()
    await openRoute(page, '/stats?wrapped=2026')
    const dialog = page.getByRole('dialog', { name: 'Your 2026 in Ironvane', exact: true })
    await expect(dialog).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-look', look)
    const card = dialog.locator('.wr-card')
    const seen = []
    const total = Number((await card.getAttribute('aria-label')).split(' of ')[1])
    for (let i = 1; i <= total; i++) {
      await expect(card).toHaveAttribute('aria-label', `${i} of ${total}`)
      const id = await card.evaluate(el => el.className.match(/wr-card wr-(\w+)/)[1])
      seen.push(id)
      // The card's id is a class too: it must not pick up another part's styles and lose its margin.
      const box = await card.evaluate(el => ({ over: el.scrollWidth - el.clientWidth, pad: parseFloat(getComputedStyle(el).paddingInlineStart) }))
      expect(box, id).toEqual({ over: 0, pad: 24 })
      if (id === 'streak') {
        await expect(card.locator('.wr-num')).toHaveText('3')
        await expect(card.locator('.wr-plate g.on')).toHaveCount(3)
      }
      if (id === 'records') await expect(card.locator('.wr-plate .notch')).toHaveCount(1)
      const { violations } = await new AxeBuilder({ page }).include('.wrapped').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
        .map(v => `${id} ${v.id}: ${v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary).join(' | ')}`)).toEqual([])
      // Too tall for the screen: a keyboard can reach it, so it can scroll it.
      if (height && id === 'summary') {
        await expect(card).toHaveAttribute('tabindex', '0')
        await card.focus()
        await expect(card).toBeFocused()
      }
      if (i < total) await dialog.getByRole('button', { name: 'Next card', exact: true }).click()
    }
    expect(seen).toEqual(['intro', 'workouts', 'time', 'volume', 'streak', 'top', 'records', 'rhythm', 'month', 'body', 'personality', 'summary'])
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(dialog).toBeHidden()
  })
}
