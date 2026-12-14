import AxeBuilder from '@axe-core/playwright'
import { expect, enterAsGuest, openRoute, click, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use(mediaSafeOptions)

async function textFits(locator) {
  return locator.evaluateAll(els => els.every(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const box = el.closest('button').getBoundingClientRect()
    return [...range.getClientRects()].every(r => r.left >= Math.max(0, box.left) - 1
      && r.right <= Math.min(innerWidth, box.right) + 1)
      && el.scrollWidth <= el.clientWidth + 1
  }))
}
async function doubleText(page) {
  await page.evaluate(() => {
    const sizes = [...document.querySelectorAll('body *')].filter(el => el instanceof HTMLElement)
      .map(el => [el, parseFloat(getComputedStyle(el).fontSize)])
    for (const [el, size] of sizes) el.style.setProperty('font-size', size * 2 + 'px', 'important')
  })
}
async function overlaysFit(page) {
  return page.evaluate(() => {
    const bar = document.querySelector('#tabbar')
    const timer = document.querySelector('#timer')
    const app = document.querySelector('#app')
    if (!bar || !timer || !app) return false
    const resume = bar.querySelector('.start')
    const start = resume.getBoundingClientRect()
    const timerBox = timer.getBoundingClientRect()
    const tolerance = 1
    if (timerBox.bottom > Math.min(bar.getBoundingClientRect().top, start.top) + tolerance) return false
    function reachable(button) {
      const box = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
    }
    if (!reachable(resume) || [...timer.querySelectorAll('button')].filter(b => b.getClientRects().length).some(b => !reachable(b))) return false
    let top = timerBox.top
    if (document.body.classList.contains('totop-on')) {
      const button = document.querySelector('#totop')
      const box = button.getBoundingClientRect()
      if (box.bottom > timerBox.top + tolerance) return false
      if (!reachable(button)) return false
      top = Math.min(top, box.top)
    }
    return parseFloat(getComputedStyle(app).paddingBottom) >= innerHeight - top - tolerance
  })
}
for (const lang of ['de', 'ru', 'ar', 'fa']) {
  test('workout labels stay readable and named at 320px in ' + lang, async ({page, context, browserName}, testInfo) => {
    const screenshots = process.env.IV_W4_SCREENSHOTS === '1' && process.env.E2E_TEXT_ONLY !== '1'
    if (browserName === 'webkit') {
      // Playback is not under test. Keep WebKit's native loader from bypassing the media stub.
      await context.route(url => url.pathname === '/', async route => {
        if (route.request().resourceType() !== 'document') return route.fallback()
        const response = await route.fetch()
        await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "media-src 'none'" } })
      })
    }
    await page.setViewportSize({width:320,height:844})
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
    await enterAsGuest(page)
    await seedOnNextLoad(page, lang => {
      // Labels are under test, not the first-run tour: seed it finished, as a returning user has
      // it, so no tour step can appear and vanish while skipTour is reaching for its button.
      localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
      const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
      s.lang = lang; s.langAuto = false; s.theme = 'dark'; s.workoutView = 'cards'
      s.active = { id:'qa', d:'2026-11-27', start:Date.now(), name:'QA', cur:0, entries:[
        {id:'0025',target:{mode:'reps',sets:2,reps:8},sets:[{w:60,r:8,done:false},{w:60,r:8,done:false}],
          plan:{policy:'linear',kind:'up',weight:62.5,why:['Every rep last time. {0} {1} more.',2.5,'kg']}},
      ] }
      localStorage.setItem('gym_state_v1', JSON.stringify(s))
    },lang)
    await page.reload()
    for (const route of ['workout', 'settings']) {
      await openRoute(page, '/' + route)
      // Settings is a lazy view: wait for its rows, not the loading placeholder, so the text
      // doubled below lands on the real page (WebKit has no requestIdleCallback preload).
      if (route === 'settings') await expect(page.locator('.sp-root-row').first()).toBeVisible()
      const sel = route === 'workout'
        ? '.wk-acts button span, .progline > span:not(.vh)'
        : '#tabbar button:not(.start) > span:last-child, #tabbar .tab-resume'
      const labels = page.locator(sel)
      await expect(labels.first()).toBeVisible()
      expect.soft(await textFits(labels)).toBe(true)
      if (route === 'settings') await expect.poll(() => overlaysFit(page)).toBe(true)
      if (lang === 'de' && route === 'workout') {
        await page.setViewportSize({width:390,height:844})
        await labels.first().scrollIntoViewIfNeeded()
        if (screenshots) await page.screenshot({path:testInfo.outputPath('actions-390-dark.png'),mask:[page.locator('img,canvas,video')]})
        await page.setViewportSize({width:320,height:844})
      }
      const target = route === 'workout' ? '.progline' : '#tabbar .start'
      await expect(page.locator(target).first()).toBeVisible()
      if (route === 'settings') {
        const tab = page.locator(target)
        const resume = await tab.locator('.tab-resume').evaluate(el => el.firstChild.textContent.trim())
        await expect(tab).toHaveAccessibleName(resume, { exact: true })
        await expect(tab.locator('.tab-time')).toHaveAttribute('aria-hidden', 'true')
      } else {
        const line = page.locator(target).first()
        const visible = (await line.locator('span:not(.vh)').innerText()).trim()
        const purpose = (await line.locator('.vh').textContent()).trim()
        await expect(line).toHaveAccessibleName(visible + ' ' + purpose)
      }
      const {violations} = await new AxeBuilder({page}).include(target).withRules(['label-content-name-mismatch']).analyze()
      expect.soft(violations.map(v => v.id)).toEqual([])
      if (route === 'workout') {
        await click(page.locator('[data-tour="tick"]').first())
        await expect(page.locator('#timer')).toBeVisible()
      }
      if (lang === 'de') {
        const selector = route === 'workout' ? '#timer' : '#tabbar'
        const variable = route === 'workout' ? '--rest-bar-height' : '--tabbar-height'
        const bar = page.locator(selector)
        const measured = () => bar.evaluate((el, name) => parseFloat(el.ownerDocument.documentElement.style.getPropertyValue(name)), variable)
        const before = await measured()
        await bar.evaluate(el => el.style.paddingBottom = (parseFloat(getComputedStyle(el).paddingBottom) + 24) + 'px')
        await expect.poll(measured).toBeCloseTo(before + 24, 0)
        await bar.evaluate(el => el.style.removeProperty('padding-bottom'))
        await expect.poll(measured).toBeCloseTo(before, 0)
      }
      await doubleText(page)
      expect.soft(await textFits(labels)).toBe(true)
      if (route === 'settings') {
        await expect.poll(() => overlaysFit(page)).toBe(true)
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await expect(page.locator('body')).toHaveClass(/totop-on/)
        await expect.poll(() => overlaysFit(page)).toBe(true)
      }
      if (lang === 'de' && screenshots) {
        await labels.first().scrollIntoViewIfNeeded()
        if (process.env.E2E_TEXT_ONLY !== '1') await testInfo.attach(route + '-de-320-double-text', {body: await page.screenshot({mask:[page.locator('img,canvas,video')]}), contentType:'image/png'})
      }
      if (route === 'workout') {
        // Scroll again on every try: the page's bottom padding follows the docked timer's height
        // through a ResizeObserver, so it can still grow after a single scroll to the end.
        const last = page.locator('#app button:visible').last()
        await expect.poll(async () => {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
          return last.evaluate(el =>
            el.getBoundingClientRect().bottom <= document.querySelector('#timer').getBoundingClientRect().top + 1)
        }).toBe(true)
        // The docked timer's own buttons must take taps too, not only clear the page above them.
        await expect.poll(() => page.evaluate(() => {
          const buttons = [...document.querySelectorAll('#timer button')].filter(b => b.getClientRects().length)
          return buttons.length > 0 && buttons.every(b => {
            const box = b.getBoundingClientRect()
            return b.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
          })
        })).toBe(true)
      } else {
        const pause = page.locator('#timer .pause')
        for (let i = 0; i < 100 && !await pause.evaluate(el => el === document.activeElement); i++) {
          await page.keyboard.press('Tab')
        }
        await expect(pause).toBeFocused()
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(pause).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Tab')
        await expect(pause).toBeFocused()
        await page.reload()
        await expect(page.locator('#tabbar .start .tab-resume')).toBeVisible()
        await expect(page.locator('#timer')).toBeVisible()
        await openRoute(page, '/workout')
        const rows = page.locator('[data-tour="tick"]')
        await expect(rows).toHaveCount(2)
        await expect(rows.first()).toBeChecked()
        await expect(rows.last()).not.toBeChecked()
      }
    }
  })
}
