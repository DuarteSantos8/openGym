import { expect, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

const layouts = [
  { width: 320, theme: 'dark', lang: 'en', label: 'Choose a workout', title: 'What are we training?' },
  { width: 390, theme: 'light', lang: 'ar', label: 'اختر تمرينًا', title: 'ماذا سنتمرّن اليوم؟' },
  { width: 320, theme: 'dark', lang: 'fa', label: 'یک تمرین انتخاب کنید', title: 'چه تمرین کنیم؟', sideInset: 24 },
  // An Android cutout on one side only: the picker must still clear Start's column.
  { width: 390, theme: 'light', lang: 'en', label: 'Choose a workout', title: 'What are we training?', sideInset: 48, sideInsetEnd: 0 },
  { width: 1100, theme: 'light', lang: 'en', label: 'Choose a workout', title: 'What are we training?' },
]

for (const { width, theme, lang, label, title, sideInset = 0, sideInsetEnd = sideInset } of layouts) {
  test.describe(`${width}px ${theme} ${lang}`, () => {
    const screen = { width, height: 844 }
    test.use({ viewport: screen, screen })

    test('the Start picker has its own target and opens the existing sheet', async ({ page, hasTouch }) => {
      await seedOnNextLoad(page, ({ lang, theme }) => {
        localStorage.setItem('gym_guest', '1')
        localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
        localStorage.setItem('gym_state_v1', JSON.stringify({
          lang, langAuto: false, theme, weighIn: false, seasonal: { halloween: 'off', christmas: 'off' },
        }))
      }, { lang, theme })
      await page.goto('/#/home')
      const bar = page.getByRole('navigation').filter({ has: page.locator('[data-tour="start"]') })
      const picker = bar.getByRole('button', { name: label, exact: true })
      await expect(picker).toBeVisible()
      const rtl = lang !== 'en'
      await expect(page.locator('html')).toHaveAttribute('dir', rtl ? 'rtl' : 'ltr')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

      const metrics = await picker.evaluate((button, { rtl, sideInset, sideInsetEnd }) => {
        const bar = button.closest('nav')
        const start = bar.querySelector('[data-tour="start"]')
        // Emulate safe-area insets and compare Start with the five destinations plus Start.
        const style = document.documentElement.style
        style.setProperty('--native-sab', '28px')
        style.setProperty('--native-sal', `${sideInset}px`)
        style.setProperty('--native-sar', `${sideInsetEnd}px`)
        const a = start.getBoundingClientRect()
        const b = button.getBoundingClientRect()
        const barBox = bar.getBoundingClientRect()
        const targets = [...bar.querySelectorAll('button')].map(control => {
          const r = control.getBoundingClientRect()
          return {
            name: control.dataset.tour || control.getAttribute('aria-label'),
            width: r.width, height: r.height,
            reachable: control.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
            withinSafeArea: r.left >= sideInset && r.right <= innerWidth - sideInsetEnd && r.top >= 0 && r.bottom <= innerHeight - 28,
          }
        })
        button.style.display = 'none'
        bar.classList.remove('has-start-picker')
        const before = start.getBoundingClientRect()
        const barBefore = bar.getBoundingClientRect()
        bar.classList.add('has-start-picker')
        button.style.removeProperty('display')
        return {
          targets,
          startWidthDelta: a.width - before.width, startHeightDelta: a.height - before.height,
          // The picker must not reshape the bar: same height, Start still raised exactly as before.
          barHeightDelta: barBox.height - barBefore.height, startTopDelta: a.top - before.top,
          besideStart: innerWidth >= 1000 ? b.top >= a.bottom
            : rtl ? b.right <= a.left + 1 : b.left >= a.right - 1,
          transition: getComputedStyle(button).transitionDuration,
        }
      }, { rtl, sideInset, sideInsetEnd })
      expect(metrics.targets).toHaveLength(7)
      for (const target of metrics.targets) {
        expect(target.width, target.name).toBeGreaterThanOrEqual(44)
        expect(target.height, target.name).toBeGreaterThanOrEqual(44)
        expect(target.reachable, target.name).toBe(true)
        expect(target.withinSafeArea, target.name).toBe(true)
      }
      expect(metrics.startWidthDelta).toBeGreaterThanOrEqual(-1)
      expect(metrics.startHeightDelta).toBeGreaterThanOrEqual(-1)
      expect(Math.abs(metrics.barHeightDelta)).toBeLessThanOrEqual(1)
      expect(Math.abs(metrics.startTopDelta)).toBeLessThanOrEqual(1)

      expect(metrics.besideStart).toBe(true)
      if (width < 1000) {
        // Page content ends at --tabbar-height above the bottom: the raised picker must sit inside it.
        await expect.poll(() => picker.evaluate(button => button.getBoundingClientRect().top
          - (innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tabbar-height'))))).toBeGreaterThanOrEqual(-1)
        // Content scrolling under it must not show through.
        // rgba(r, g, b, a) or color(srgb r g b / a): no alpha part means opaque. Alpha 0 (no fill) fails too.
        const fill = await picker.evaluate(button => getComputedStyle(button).backgroundColor)
        const alpha = fill.match(/^rgba\(.*,\s*([\d.]+)\)$/) || fill.match(/\/\s*([\d.]+)\s*\)$/)
        expect(alpha ? Number(alpha[1]) : 1, fill).toBe(1)
      }
      expect(metrics.transition).toBe('0s')

      const sheet = page.getByRole('dialog', { name: title, exact: true })
      if (width === 1100) {
        await picker.focus()
        await expect(picker).toHaveCSS('outline-style', 'solid')
        await page.keyboard.press('Enter')
        await expect(sheet).toBeFocused()
      } else if (hasTouch) {
        await picker.tap()
      } else {
        await picker.click()
      }
      await expect(sheet.getByRole('heading', { level: 3 })).toBeVisible()
      if (lang === 'en') {

        await sheet.getByRole('button', { name: 'Freestyle workout (pick as you go)' }).click()
        await expect(page).toHaveURL(/#\/workout$/)
        await expect(bar).toHaveCount(0)
      }
    })
  })
}
