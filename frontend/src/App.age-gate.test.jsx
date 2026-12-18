// @vitest-environment happy-dom
// The age gate in the app shell (App.jsx, lib/age-policy.js): a running workout keeps its own
// screen, and only that one. A 13 to 15 account is shown why accounts start at 16 everywhere else,
// workout or not, and nothing flashes while a new account's band is still on its way.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { ageQuestionSheet } from './components/AgeQuestion.jsx'
import { STOP_KEY } from './lib/age-policy.js'

vi.mock('./lib/sound.js', () => ({
  setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn(),
  beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(),
  playOnSilentSupported: vi.fn(() => false), vibrateSupported: vi.fn(() => false), appleTouchDevice: vi.fn(() => false),
}))
vi.mock('./lib/api.js', async importOriginal => ({
  ...await importOriginal(), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(),
}))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, original

const running = () => ({ id: 'test', name: 'Test', start: Date.now(), cur: 0, entries: [
  { id: '1001', target: { mode: 'reps' }, sets: [{ w: 10, r: 5, done: false }] },
] })
function profile({ ageBand, active = false } = {}) {
  const S = structuredClone(DEF)
  S.sound = false
  if (ageBand) S.ageBand = ageBand
  if (active) S.active = running()
  return S
}
const notice = () => [...host.querySelectorAll('h1, h2, h3')].some(h => h.textContent === 'Accounts start at 16')
const asked = () => host.textContent.includes('How old are you?')
// Each route opened fresh, as on a reload or a link: the store (and the running workout) stays.
async function open(path) {
  act(() => root.unmount())
  root = createRoot(host)
  window.location.hash = '#' + path
  await act(async () => root.render(<App />))
  await act(async () => {})
}

beforeEach(() => {
  original = useStore.getState()
  window.scrollTo = vi.fn()
  useUI.setState({ sheets: [], work: null, timer: null, ageStop: false })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useStore.setState(original)
  useUI.setState({ ageStop: false, sheets: [] })
  localStorage.clear()
  sessionStorage.clear()
})

it('a 13 to 15 account with a workout running: the workout keeps its screen, anywhere else says accounts start at 16', async () => {
  useStore.setState({ S: profile({ ageBand: 'young', active: true }), user: { id: 'u-young', name: 'Y' }, ready: true, boot: vi.fn(), ageDevice: null })
  await open('/workout')
  expect(host.querySelector('.whdr')).not.toBeNull()
  expect(notice()).toBe(false)
  for (const path of ['/coach', '/community', '/stats', '/settings/integrations', '/settings/api-tokens']) {
    await open(path)
    expect(window.location.hash, path).toBe('#' + path)
    expect(notice(), path).toBe(true)
    expect(host.querySelector('.whdr'), path).toBeNull()
  }
})

it('a restricted account can reach only the account-exit settings, not other settings pages', async () => {
  useStore.setState({
    S: profile({ ageBand: 'young' }), user: { id: 'u-young', name: 'Y' },
    ready: true, boot: vi.fn(), ageDevice: null,
    config: { api_tokens: true, trainers: { on: true } },
  })
  for (const path of ['/settings', '/settings/integrations', '/settings/api-tokens', '/settings/trainer', '/settings/data', '/app-help']) {
    await open(path)
    expect(notice(), path).toBe(true)
    expect(host.querySelector('[data-age="young-account"]'), path).not.toBeNull()
  }
  await open('/settings/account')
  // Settings is its own chunk (App.jsx lazyView): on a cold import the loading placeholder is
  // still up when open() returns, so wait for the page itself, as App.swipe-preview.test.jsx does.
  await vi.waitFor(() => expect(host.querySelector('.sp-title')).not.toBeNull(), { timeout: 8000 })
  await act(async () => {})
  expect(host.querySelector('[data-age="young-account"]')).toBeNull()
  expect(host.textContent).toContain('Export backup')
  expect(host.textContent).toContain('Sign out everywhere')
  expect(host.textContent).toContain('Delete my account')
  expect(host.textContent).not.toContain('Add another device')
})

it('an account with no band and a workout left running is asked everywhere but the workout', async () => {
  useStore.setState({ S: profile({ active: true }), user: { id: 'u-old', name: 'O' }, ready: true, boot: vi.fn(), ageDevice: 'adult' })
  await open('/workout')
  expect(asked()).toBe(false)
  await open('/home')
  expect(asked()).toBe(true)
  await act(async () => host.querySelector('[data-answer="under13"]').click())
  expect(host.querySelector('[data-age="stop"]')).not.toBeNull()
  expect(sessionStorage.getItem(STOP_KEY)).toBe('1')
  await open('/workout')
  expect(host.querySelector('[data-age="stop"]')).not.toBeNull()
  expect(useStore.getState().S.active).toBeTruthy()
  expect(useStore.getState().S.ageBand).toBeUndefined()
})

it('while a new account\'s band is on its way, a 13 to 15 guest copy pushed into it shows no notice', async () => {
  useStore.setState({ S: profile({ ageBand: 'young' }), user: { id: 'u-new', name: 'N' }, ready: true, boot: vi.fn(),
    ageDevice: 'adult', ageCarry: { band: 'adult', uid: 'u-new' } })
  await open('/home')
  expect(notice()).toBe(false)
  expect(asked()).toBe(false)
  await act(async () => useStore.getState().finishAgeCarry())
  expect(useStore.getState().S.ageBand).toBe('adult')
  expect(notice()).toBe(false)
})

it('"Under 13" picked again in Settings stops the app, and no swipe, Escape, Back or reload brings the old band back', async () => {
  useStore.setState({ S: profile({ ageBand: 'adult', active: true }), user: { id: 'u-adult', name: 'A' }, ready: true, boot: vi.fn(), ageDevice: null })
  await open('/home')
  const stopped = () => host.querySelector('[data-age="stop"]') !== null
  const tabs = () => document.querySelector('#tabbar')
  expect(stopped()).toBe(false)
  expect(tabs()).not.toBeNull()
  // Settings → Account → Age range, as views/Settings.jsx changeAge opens it.
  const answered = vi.fn(band => useStore.getState().setAgeBand(band, { device: false }))
  await act(async () => ageQuestionSheet(answered))
  const under13 = document.querySelector('.sheet [data-answer="under13"], [data-answer="under13"]')
  expect(under13).not.toBeNull()
  await act(async () => under13.click())
  // The sheet is gone, and the stop screen is the app's, not the sheet's.
  expect(useUI.getState().sheets).toEqual([])
  expect(stopped()).toBe(true)
  expect(answered).not.toHaveBeenCalled()
  // The ways a sheet is dismissed (Modals.jsx): Escape, the browser's Back, a swipe (closeSheet).
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')) })
  await act(async () => useUI.getState().closeAll())
  expect(stopped()).toBe(true)
  // Every route, the running workout's own screen too, and a reload of each.
  for (const path of ['/home', '/settings/account', '/coach', '/workout', '/account']) {
    await open(path)
    expect(stopped(), path).toBe(true)
    expect(host.querySelector('.whdr'), path).toBeNull()
  }
  expect(tabs()).toBeNull()
  // Nothing about under 13 is stored: the profile keeps its band (unused meanwhile), the
  // persisted and synced state never says it, and only this session's flag remembers.
  expect(useStore.getState().S.ageBand).toBe('adult')
  expect(useStore.getState().S.active).toBeTruthy()
  expect(localStorage.getItem('gym_state_v1') || '').not.toContain('under13')
  expect(sessionStorage.getItem(STOP_KEY)).toBe('1')
  // Back on the stop screen is the question again, still in place of the app.
  const back = [...host.querySelectorAll('[data-age="stop"] button')].find(b => b.textContent === 'Back')
  await act(async () => back.click())
  expect(asked()).toBe(true)
  expect(host.querySelector('.age-q [data-answer="teen"]')).not.toBeNull()
  // Only another answer lifts the stop, and that answer is stored as any other.
  await act(async () => host.querySelector('.age-q [data-answer="teen"]').click())
  expect(stopped()).toBe(false)
  expect(asked()).toBe(false)
  expect(useUI.getState().ageStop).toBe(false)
  expect(sessionStorage.getItem(STOP_KEY)).toBeNull()
  expect(useStore.getState().S.ageBand).toBe('teen')
})

it('keeps an adult guest profile intact when the device answer later changes', async () => {
  useStore.setState({ S: profile(), user: null, ready: true, boot: vi.fn(), ageDevice: 'adult' })
  useStore.getState().setGuest(true)
  await open('/settings')
  expect(useStore.getState().S.ageBand).toBe('adult')
  const { weighIn, experience, modules } = useStore.getState().S
  await act(async () => {
    const store = useStore.getState()
    store.setGuest(false)
    store.setAgeBand('young', { profile: false })
    store.setGuest(true)
  })
  await open('/settings')
  expect(useStore.getState().ageDevice).toBe('young')
  const current = useStore.getState().S
  expect(current.ageBand).toBe('adult')
  expect(current.weighIn).toBe(weighIn)
  expect(current.experience).toBe(experience)
  expect(current.modules).toEqual(modules)
})

it('does not stamp a later device answer onto a returning legacy guest', async () => {
  const S = profile({ active: true })
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  useStore.setState({ S, user: null, ready: true, boot: vi.fn(), ageDevice: 'young' })
  useStore.getState().setGuest(true)
  await open('/workout')
  expect(useStore.getState().S.ageBand).toBeUndefined()
  expect(useStore.getState().S.active).toBeTruthy()
})

it('offers a pending device link once when the session stop is lifted', async () => {
  useStore.setState({ S: profile({ ageBand: 'adult' }), user: { id: 'u', name: 'A' }, ready: true, boot: vi.fn(), linkCode: 'pending' })
  useUI.setState({ ageStop: true })
  await open('/home')
  expect(useUI.getState().sheets).toHaveLength(0)
  await act(async () => useUI.getState().setAgeStop(false))
  expect(useUI.getState().sheets).toHaveLength(1)
})
