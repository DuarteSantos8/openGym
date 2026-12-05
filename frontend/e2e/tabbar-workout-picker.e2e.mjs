import { expect, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

const layouts = [
  { width: 320, theme: 'dark', lang: 'en', label: 'Choose a workout' },
  { width: 390, theme: 'light', lang: 'ar', label: 'اختر تمرينًا' },
  { width: 320, theme: 'dark', lang: 'fa', label: 'یک تمرین انتخاب کنید' },
  { width: 1100, theme: 'light', lang: 'en', label: 'Choose a workout' },
]

for (const { width, theme, lang, label } of layouts) {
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
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'en' ? 'ltr' : 'rtl')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

      const metrics = await picker.evaluate(button => {
        const bar = button.closest('nav')
        const start = bar.querySelector('[data-tour="start"]')
        // Emulate the native bottom inset and compare Start with the original five-button layout.
        document.documentElement.style.setProperty('--native-sab', '28px')
        const a = start.getBoundingClientRect()
        const b = button.getBoundingClientRect()
        const direction = getComputedStyle(bar).direction
        const hit = r => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        const reachable = start.contains(hit(a)) && button.contains(hit(b))
        button.style.display = 'none'
        bar.classList.remove('has-start-picker')
        const before = start.getBoundingClientRect()
        bar.classList.add('has-start-picker')
        button.style.removeProperty('display')
        return {
          width: b.width, height: b.height, reachable,
          startWidthDelta: a.width - before.width, startHeightDelta: a.height - before.height,
          withinSafeArea: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight - 28,
          besideStart: innerWidth >= 1000 ? b.top >= a.bottom
            : direction === 'rtl' ? b.right <= a.left + 1 : b.left >= a.right - 1,
          transition: getComputedStyle(button).transitionDuration,
        }
      })
      expect(metrics.width).toBeGreaterThanOrEqual(44)
      expect(metrics.height).toBeGreaterThanOrEqual(44)
      expect(metrics.startWidthDelta).toBeGreaterThanOrEqual(-1)
      expect(metrics.startHeightDelta).toBeGreaterThanOrEqual(-1)
      expect(metrics.reachable).toBe(true)
      expect(metrics.withinSafeArea).toBe(true)
      expect(metrics.besideStart).toBe(true)
      expect(metrics.transition).toBe('0s')

      const sheet = page.getByRole('dialog')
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
        await expect(sheet).toHaveAccessibleName('What are we training?')
        await sheet.getByRole('button', { name: 'Freestyle workout (pick as you go)' }).click()
        await expect(page).toHaveURL(/#\/workout$/)
        await expect(bar).toHaveCount(0)
      }
    })
  })
}
