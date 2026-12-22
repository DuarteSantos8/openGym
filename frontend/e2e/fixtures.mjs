// Shared E2E fixtures: a guard that fails any test whose page reached another host or threw,
// and helpers for the guest flow. Clicks go through element.click() because the onboarding
// tour's overlay sits over the page and would swallow a pointer click.
import { test as base, expect } from '@playwright/test'
import { startNavDiag, dumpNavDiag } from './nav-diag.mjs'

const LOCAL = new Set(['localhost', '127.0.0.1'])

/**
 * Answer the age question (lib/age-policy.js) on every page of `context` before the app loads, as
 * this device's own answer: the specs that are not about age see the app as an adult does, the
 * way it was before the question existed. A device that answered already keeps its answer.
 */
export async function answerAge(context, band = 'adult') {
  await context.addInitScript(b => {
    try { if (!localStorage.getItem('gym_age_band')) localStorage.setItem('gym_age_band', b) } catch { /* no storage: the question shows */ }
  }, band)
}

export const test = base.extend({
  // 'adult' by default; test.use({ ageBand: null }) leaves the question to the test.
  ageBand: ['adult', { option: true }],
  answeredAge: [async ({ context, ageBand }, use) => {
    if (ageBand) await answerAge(context, ageBand)
    await use()
  }, { auto: true }],
  // Test-only navigation diagnostic (e2e/nav-diag.mjs): a bounded, text-only
  // event ring buffer in the page, written next to error-context.md only when
  // the test fails or times out, including timelines of pages the test closed
  // itself (cloud journeys close their second device in `finally`). It never
  // alters pass/fail: it only observes.
  navDiag: [async ({ page, browser }, use, testInfo) => {
    if (process.env.E2E_NAV_DIAG === '0') {
      const noop = { collect: async () => ['(nav-diag: disabled)'], attachDirectly: async () => {}, restore: () => {}, contexts: [], snapshots: [] }
      await use(noop)
      return
    }
    const diag = startNavDiag(browser)
    await diag.attachDirectly(page.context())
    await use(diag)
    diag.restore()
    if (testInfo.status === 'failed' || testInfo.status === 'timedOut') await dumpNavDiag(testInfo, page, diag)
  }, { auto: true }],
  guard: [async ({ page }, use) => {
    const external = [], thrown = []
    page.on('request', r => {
      const u = new URL(r.url())
      if (/^https?:$/.test(u.protocol) && !LOCAL.has(u.hostname)) external.push(u.origin + u.pathname)
    })
    page.on('pageerror', e => thrown.push(e.message))
    await use({ external, thrown })
    expect([...new Set(external)], 'requests that left this device').toEqual([])
    expect(thrown, 'uncaught errors in the page').toEqual([])
  }, { auto: true }],
})
export { expect }

export const click = locator => locator.first().evaluate(el => el.click())

/**
 * Change the stored state for the next load of `page`. `fn(arg)` runs on that load before any app
 * code, so the running app cannot write its own copy over the change between the write and the
 * reload (seen on WebKit: a boot-time save landed 5 ms after a direct write and dropped it).
 * A changed gym_state_v1 gets a new write id, as every save by the app does, so another open tab
 * merges it instead of writing over it (useStore.js: joinSaved).
 * `fn` must be self-contained, as for page.evaluate. The caller reloads or navigates.
 */
let seeds = 0
export async function seedOnNextLoad(page, fn, arg) {
  const once = JSON.stringify(`og-e2e-seed-${++seeds}`)
  await page.addInitScript({ content: `(() => {
    if (sessionStorage.getItem(${once})) return
    sessionStorage.setItem(${once}, '1');
    const before = localStorage.getItem('gym_state_v1');
    (${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})
    if (localStorage.getItem('gym_state_v1') !== before) {
      localStorage.setItem('gym_state_wid', 'e2e-seed-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8))
    }
  })()` })
}

/** Dismiss the first-run tour if it is showing. */
export async function skipTour(page) {
  // The optional tour can disappear during navigation. Read visibility and click in
  // one browser turn rather than waiting on a locator that vanished after isVisible().
  await page.getByRole('button', { name: 'Skip' }).evaluateAll(elements => {
    const el = elements[0]
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    if (width > 0 && height > 0 && getComputedStyle(el).visibility === 'visible') el.click()
  })
}

const today = () => {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
}

/** One logged workout with `sets` done sets of exercise `id`, dated today. */
export const workout = (i, id, sets) => ({
  id: 'e2e' + i, d: today(), t: Date.now() - i * 3_600_000,
  entries: [{ id, sets: Array.from({ length: sets }, () => ({ w: 60, r: 8, done: true })) }],
})

/**
 * Start as a guest. A guest's state is only written on its first change, and the store merges a
 * partial state over its defaults, so seeding writes `workouts` alone and reloads.
 */
export async function enterAsGuest(page, workouts) {
  await page.goto('/')
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gym_guest'))).toBeTruthy()
  if (workouts?.length) {
    await seedOnNextLoad(page, w => {
      const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
      S.workouts = [...w, ...(S.workouts || [])]
      localStorage.setItem('gym_state_v1', JSON.stringify(S))
    }, workouts)
    await page.reload()
  }
}

export async function openRoute(page, route) {
  await page.evaluate(r => { location.hash = '#' + r }, route)
  await page.waitForLoadState('networkidle')
  await skipTour(page)
}

// Catalogue ids (frontend/src/lib/exercises.js): a squat, a bench press, a row, a curl.
export const EX = { squat: '3948', bench: '1254', row: '0010', curl: '4437' }
