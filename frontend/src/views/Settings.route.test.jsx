// @vitest-environment happy-dom
// The Settings route (SettingsRoute in views/Settings.jsx): /settings and /settings/<page>. A page
// that does not exist, or that this profile does not have (Reminders signed out, Trainer & gym on a
// server without trainers, API tokens without the tokens feature or with Integrations off, Seasonal
// themes with the module off), goes back to the root, and the bad address does not stay in history.
// A page that does exist renders under its own address, and its back arrow goes up to its parent when
// nothing is behind it. This runs the route through a real router; settings-pages.test.jsx renders
// the rows of every page.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, user: null, sync: null, config: null }
  state.snapshot = () => ({
    S: state.S, user: state.user, coachLocal: null, sync: state.sync, config: state.config,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(), setUnit: vi.fn(),
    resetEverything: vi.fn(), resetDemo: vi.fn(), importBackup: vi.fn(), importConflict: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: () => ({ close: vi.fn() }) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({ api: vi.fn(path => Promise.resolve(path === '/api/account/passkeys' ? { passkeys: [] } : {})), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false }))
vi.mock('../lib/push.js', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn(), syncPushSubscription: vi.fn(() => Promise.resolve(false)) }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => true }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(), importFromHevy: vi.fn(),
  equipmentProfileSheet: vi.fn(), plateInventorySheet: vi.fn(), menuSheet: vi.fn(),
}))
// Two pages read their own server data (ApiTokens.test.jsx and MyTrainer.test.jsx cover what they
// show); here only the route's decision about them matters, so the page header is what is checked.
vi.mock('./ApiTokens.jsx', () => ({ default: () => null }))
vi.mock('./MyTrainer.jsx', () => ({ default: () => null }))

import { SettingsRoute } from './Settings.jsx'
import { PAGES } from './settings-pages.js'

globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  mocks.S = {
    unit: 'kg', restSec: 90, restPauseSec: 15, sound: true, vibrate: true, effort: 'none', gifSize: 'full', lang: 'en',
    workouts: [], routines: [], exWeights: {}, equipProfiles: [{ id: 'p1', name: 'Home', equipment: [] }], activeEquipId: 'p1',
    reminder: { on: false, time: '17:30' }, modules: {},
  }
  // The richest profile a browser can have: signed in, on a server with trainers and API tokens, every
  // module on. Each case below takes one of those away, so a page that goes missing does so for that.
  mocks.user = { id: 'u1', name: 'Dana' }
  mocks.sync = { status: 'ok', server: 'https://gym.example' }
  mocks.config = { trainers: { on: true }, api_tokens: true }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  window.history.replaceState(null, '')
})

// The address, and a button that walks the router's history back one entry.
function Probe() {
  const nav = useNavigate()
  return <><output>{useLocation().pathname}</output><button className="history-back" onClick={() => nav(-1)} /></>
}
const mount = async (entries, index) => {
  await act(async () => root.render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <Probe />
      <Routes>
        <Route path="/home" element={<p>Home</p>} />
        <Route path="/settings" element={<SettingsRoute />} />
        <Route path="/settings/:page" element={<SettingsRoute />} />
      </Routes>
    </MemoryRouter>))
  // The pages that ask the server something (the passkeys on Account) answer inside the act.
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}
const at = () => host.querySelector('output').textContent
const rootShown = () => host.querySelector('.sp-root-title')?.textContent === 'Settings'
const pageTitle = () => host.querySelector('.sp-title')?.textContent ?? null
const click = selector => act(async () => host.querySelector(selector).click())

describe('a page that does not exist', () => {
  // Phone-only pages (watches, the Coach page) went with the native shells; an id with other casing
  // is not the page either.
  it.each(['nope', 'Workout', 'watches', 'coach', 'constructor', 'toString', '__proto__'])('/settings/%s goes to the root', async id => {
    await mount(['/settings/' + id])
    expect(at()).toBe('/settings')
    expect(rootShown()).toBe(true)
    expect(pageTitle()).toBeNull()
  })

  it('does not leave the bad address in history, so Back is not caught by it', async () => {
    await mount(['/home', '/settings/nope'], 1)
    expect(at()).toBe('/settings')
    await click('.history-back')
    expect(at()).toBe('/home')
  })
})

describe('a page this profile does not have', () => {
  // [what is missing, the page it hides, how it goes missing]. The profile in beforeEach has all of
  // them, which the next describe checks page by page, so these differ from it by that one thing.
  const missing = [
    ['a signed-in profile', 'reminders', () => { mocks.user = null }],
    ['a server with trainers', 'trainer', () => { mocks.config = { trainers: { on: false }, api_tokens: true } }],
    ['a signed-in profile', 'trainer', () => { mocks.user = null }],
    ['a server with API tokens', 'api-tokens', () => { mocks.config = { trainers: { on: true } } }],
    ['a signed-in profile', 'api-tokens', () => { mocks.user = null }],
    ['the Integrations module', 'api-tokens', () => { mocks.S.modules = { integrations: false } }],
    ['the Seasonal themes module', 'themes', () => { mocks.S.modules = { seasonal: false } }],
  ]
  it.each(missing)('without %s, /settings/%s goes to the root', async (_what, id, take) => {
    take()
    await mount(['/settings/' + id])
    expect(at()).toBe('/settings')
    expect(rootShown()).toBe(true)
    expect(pageTitle()).toBeNull()
  })

  it('does not leave that address in history either', async () => {
    mocks.user = null
    await mount(['/home', '/settings/reminders'], 1)
    expect(at()).toBe('/settings')
    await click('.history-back')
    expect(at()).toBe('/home')
  })
})

describe('a page this profile has', () => {
  it.each(['units', 'reminders', 'advanced', 'integrations', 'api-tokens', 'trainer', 'themes'])('/settings/%s opens under its own address', async id => {
    await mount(['/settings/' + id])
    expect(at()).toBe('/settings/' + id)
    expect(pageTitle()).toBe(PAGES[id].title)
    expect(rootShown()).toBe(false)
  })

  it('shows the root at /settings', async () => {
    await mount(['/settings'])
    expect(at()).toBe('/settings')
    expect(rootShown()).toBe(true)
    expect(pageTitle()).toBeNull()
  })
})

describe('the back arrow of a page', () => {
  it('goes up to the root from a page of the root', async () => {
    await mount(['/settings/units'])
    expect(host.querySelector('.sp-back').textContent).toBe('Settings')
    await click('.sp-back')
    expect(at()).toBe('/settings')
    expect(rootShown()).toBe(true)
  })

  // A page opened from a link has nothing behind it, so back goes to the page it belongs under.
  it.each([['advanced', 'workout'], ['api-tokens', 'integrations'], ['trainer', 'account'], ['themes', 'look']])('goes from %s up to %s when nothing is behind it', async (child, parent) => {
    await mount(['/settings/' + child])
    expect(host.querySelector('.sp-back').textContent).toBe(PAGES[parent].title)
    await click('.sp-back')
    expect(at()).toBe('/settings/' + parent)
    expect(pageTitle()).toBe(PAGES[parent].title)
  })

  // With a way back (the router counts the entries in history.state.idx), it is the way you came.
  it('goes back the way you came when something is behind it', async () => {
    window.history.replaceState({ idx: 1 }, '')
    await mount(['/settings', '/settings/api-tokens'], 1)
    await click('.sp-back')
    expect(at()).toBe('/settings')
    expect(rootShown()).toBe(true)
  })
})
