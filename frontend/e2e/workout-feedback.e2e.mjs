import { test, expect, click, workout, seedOnNextLoad } from './fixtures.mjs'

for (const reduced of [false, true]) {
  test('a device workout saves with ' + (reduced ? 'reduced motion' : 'workout haptics'), async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await page.addInitScript(() => {
      window.workoutBuzzes = []
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value(pattern) { window.workoutBuzzes.push(pattern); return true },
      })
    })
    await seedOnNextLoad(page, logged => {
      localStorage.setItem('gym_guest', '1')
      localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
      const S = {workouts: [logged],
        sound: false, vibrate: true, workoutView:'list', active: {
        id:'active', d:logged.d, start:Date.now(), name:'Test session', cur:0, workoutView:'list',
        entries:[{id:'0025',target:{mode:'reps',sets:2,reps:8},sets:[
          {w:70,r:8,done:false}, {w:60,r:8,done:false},
        ]}],
      }}
      localStorage.setItem('gym_state_v1', JSON.stringify(S))
    }, workout(1, '0025', 2))
    // WebKit reports an aborted boot fetch as an access-control error. Boot one document and
    // wait for the signed-out config, which also tells the app not to fall back to /api/me.
    const [config] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/config'),
      page.goto('/#/workout'),
    ])
    expect(config.ok()).toBe(true)
    expect(await config.json()).toMatchObject({ signed_in: false })
    await expect(page.getByText('Test session', { exact: true }).first()).toBeVisible()
    await context.setOffline(true)
    await click(page.locator('[data-tour="tick"]'))
    const saved = page.locator('.iv-set-saved')
    await expect(saved).toHaveText('Saved')
    await expect(saved.locator('svg')).toBeVisible()
    // Simulate native bar geometry plus an occupied connection banner. Restore the
    // root properties in the same browser turn so the rest of the journey is unaffected.
    const safeTop = await saved.evaluate(el => {
      const style = document.documentElement.style
      const props = ['--native-sat', '--conn']
      const prior = props.map(p => [style.getPropertyValue(p), style.getPropertyPriority(p)])
      try {
        style.setProperty(props[0], '44px')
        style.setProperty(props[1], '26px')
        return el.getBoundingClientRect().top
      } finally {
        props.forEach((p, i) => prior[i][0] ? style.setProperty(p, ...prior[i]) : style.removeProperty(p))
      }
    })
    expect(safeTop).toBeGreaterThanOrEqual(82)
    await expect(saved.locator('path')).toHaveCSS('animation-name', reduced ? 'none' : 'iv-set-check-draw')
    await expect(saved).toHaveCount(0)
    const tick = page.locator('[data-tour="tick"]').first()
    await click(tick)
    await expect(tick).toHaveAttribute('aria-checked', 'false')
    await expect(saved).toHaveCount(0)
    await click(tick)
    await expect(saved).toBeVisible()
    await expect(page.locator('.setrec').first()).toBeVisible()
    await click(page.locator('[data-tour="finish"]'))
    const finish = page.getByRole('button', {name:/Finish and save/})
    await expect(finish).toBeVisible()
    const hasCompletion = () => page.evaluate(() => window.workoutBuzzes.some(p => JSON.stringify(p) === '[40,60,120]'))
    expect(await hasCompletion()).toBe(false)
    await click(finish)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).active)).toBeNull()
    expect(await hasCompletion()).toBe(!reduced)
    const buzzes = await page.evaluate(() => window.workoutBuzzes)
    expect(buzzes.includes(30)).toBe(!reduced)
    expect(buzzes.some(p => JSON.stringify(p) === '[40,60,40,60,120]')).toBe(!reduced)
  })
}


for (const collapse of [false, true]) {
  test('Saved survives ' + (collapse ? 'collapse-completed' : 'superset') + ' navigation', async ({ page, context }) => {
    await seedOnNextLoad(page, ({ logged, collapse }) => {
      localStorage.setItem('gym_guest', '1')
      localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
      const first = { id: '0025', target: { mode: 'reps', sets: 1, reps: 8 },
        sets: [{ w: 70, r: 8, done: false }] }
      const second = { id: '0005', target: { mode: 'reps', sets: 1, reps: 8 },
        sets: [{ w: 10, r: 8, done: false }] }
      if (!collapse) { first.sg = 'pair'; second.sg = 'pair' }
      localStorage.setItem('gym_state_v1', JSON.stringify({
        workouts: [logged], workoutView: 'list', active: {
          id: 'active', d: logged.d, start: Date.now(), name: 'Navigation session', cur: 0, workoutView: 'list',
          collapseCompleted: collapse, entries: [first, second],
        },
      }))
    }, { logged: workout(1, '0025', 2), collapse })
    const [config] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/config'),
      page.goto('/#/workout'),
    ])
    expect(config.ok()).toBe(true)
    expect(await config.json()).toMatchObject({ signed_in: false })
    await expect(page.getByText('Navigation session', { exact: true }).first()).toBeVisible()
    await context.setOffline(true)
    await click(page.locator('[data-tour="tick"]'))
    const saved = page.locator('.iv-set-saved')
    await expect(saved).toHaveText('Saved')
    const active = await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).active)
    expect(active.cur).toBe(1)
    expect(active.entries[0].sets[0].done).toBe(true)
    await expect(saved).toHaveCount(0)
  })
}
