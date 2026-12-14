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
  useUI.setState({ sheets: [], work: null, timer: null })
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
  localStorage.clear()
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
