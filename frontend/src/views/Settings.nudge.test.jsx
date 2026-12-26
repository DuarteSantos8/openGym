// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'
import { bindUI } from '../components/ui.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// The missed-workout nudge lives under the workout-day reminder in Settings → Notifications: a
// switch, and once it is on, a tone. Both the self-hosted card (web push) and the mobile card
// (native notifications) carry it, and only while the reminder itself is on.
const mocks = vi.hoisted(() => {
  const state = { S: null, MOBILE: false, user: { id: 'u1', name: 'One' } }
  state.snapshot = () => ({
    S: state.S,
    user: state.user,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(),
    signOut: vi.fn(), signOutAll: vi.fn(), resetDemo: vi.fn(), disconnectServer: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { on: false, time: '08:00', tz: null, nudge: false, tone: 'friendly' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: vi.fn() })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false,
}))
vi.mock('../lib/push.js', () => ({
  pushSupported: () => true, syncPushSubscription: () => Promise.resolve(true),
  enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn(),
}))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/mobile.js', () => ({
  get MOBILE() { return mocks.MOBILE }, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(),
  syncReminder: vi.fn(() => Promise.resolve(true)),
}))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.jsx', () => ({
  loadStarterPlan: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(),
}))

globalThis.__APP_VERSION__ ??= 'test'

let sheet = null
bindUI({ getState: () => ({ openSheet: render => { sheet = render; return { close: () => {} } } }) })

let host, root
beforeEach(() => {
  sheet = null
  mocks.MOBILE = false
  mocks.user = { id: 'u1', name: 'One' }
  mocks.S = {
    unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none',
    gifSize: 'full', workouts: [], routines: [], exWeights: {},
    reminder: { on: true, time: '08:00', tz: 'Europe/Zurich' },
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = async () => { await act(async () => { root.render(<Settings page="reminders" />) }) }
const row = text => [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes(text))
const nudgeRow = () => row('Nudge me when I skip a planned workout')
const toneRow = () => row('Nudge tone')
const toggleNudge = async () => {
  const sw = nudgeRow().querySelector('input[type=checkbox], button, [role=switch]')
  await act(async () => { sw.click() })
  await mount()
}
const choose = async label => {
  act(() => { toneRow().click() })
  expect(sheet).toBeTypeOf('function')
  const box = document.createElement('div')
  document.body.appendChild(box)
  const sheetRoot = createRoot(box)
  act(() => sheetRoot.render(sheet(() => {})))
  const option = [...box.querySelectorAll('button.lrow')].find(b => b.querySelector('.lrow-t')?.textContent === label)
  expect(option).toBeTruthy()
  act(() => { option.click() })
  act(() => sheetRoot.unmount())
  box.remove()
  await mount()
}

describe.each([['self-hosted (web push)', false], ['mobile (native)', true]])('Settings — missed-workout nudge, %s', (_, mobile) => {
  beforeEach(() => { mocks.MOBILE = mobile })

  it('is off by default, under the reminder, with no tone until it is on', async () => {
    await mount()
    expect(nudgeRow()).toBeTruthy()
    expect(toneRow()).toBeFalsy()
    expect(host.textContent).not.toContain('After 3 missed days in a row')
  })

  it('switches on, keeps the reminder as it was, and offers the three tones', async () => {
    await mount()
    await toggleNudge()
    expect(mocks.S.reminder).toMatchObject({ on: true, time: '08:00', nudge: true })
    expect(toneRow().textContent).toContain('Friendly')
    expect(host.textContent).toContain('After 3 missed days in a row it goes quiet until your next workout.')
    await choose('Drill sergeant')
    expect(mocks.S.reminder.tone).toBe('drill')
    expect(toneRow().textContent).toContain('Drill sergeant')
    await choose('Guilt trip')
    expect(mocks.S.reminder.tone).toBe('guilt')
    await toggleNudge()
    expect(mocks.S.reminder.nudge).toBe(false)
    expect(toneRow()).toBeFalsy()
  })

  // The iPhone UI test (ios/App/AppUITests) finds these switches by name; so does VoiceOver.
  it('names its switch, so it can be found without reading the row around it', async () => {
    await mount()
    expect(nudgeRow().querySelector('[role=switch]').getAttribute('aria-label')).toBe('Nudge me when I skip a planned workout')
    if (mobile) expect(host.querySelector('[role=switch][aria-label="Workout day reminder"]')).toBeTruthy()
  })

  it('is not offered while the reminder is off', async () => {
    mocks.S.reminder = { on: false, time: '08:00', nudge: true }
    await mount()
    expect(nudgeRow()).toBeFalsy()
  })
})

// A paired phone checks with the server before the nudge (lib/nudge-check.js): the footer says
// so, and that the phone decides when. A phone kept local has no server to ask.
describe('Settings — the background check before the nudge (mobile)', () => {
  const NOTE = 'Logged a workout on another device? Before the nudge goes out, the phone checks with your server whenever it lets the app run in the background.'
  beforeEach(() => { mocks.MOBILE = true })

  it('is said on a paired phone with the nudge on', async () => {
    mocks.S.reminder = { on: true, time: '08:00', nudge: true }
    await mount()
    expect(host.textContent).toContain(NOTE)
  })

  it('is not said with the nudge off, or on a phone kept local', async () => {
    mocks.S.reminder = { on: true, time: '08:00', nudge: false }
    await mount()
    expect(host.textContent).not.toContain(NOTE)
    mocks.S.reminder = { on: true, time: '08:00', nudge: true }
    mocks.user = null
    await mount()
    expect(host.textContent).not.toContain(NOTE)
  })
})

// On the day or the evening before (#201), and a pause until a date (#2276): the same rows on both.
describe.each([['self-hosted (web push)', false], ['mobile (native)', true]])('Settings — when to remind, and a pause, %s', (_, mobile) => {
  beforeEach(() => { mocks.MOBILE = mobile })
  const time = () => host.querySelector('input[type=time]')
  const pickWhen = async label => {
    act(() => { row('Remind me').click() })
    const box = document.createElement('div'), sheetRoot = createRoot(box)
    act(() => sheetRoot.render(sheet(() => {})))
    act(() => { [...box.querySelectorAll('button.lrow')].find(b => b.textContent.includes(label)).click() })
    act(() => sheetRoot.unmount())
    await mount()
  }

  it('the evening before has a time of its own and leaves the other one alone', async () => {
    await mount()
    expect(row('Remind me').textContent).toContain('On the day')
    await pickWhen('Evening before')
    expect(mocks.S.reminder).toMatchObject({ eve: true, time: '08:00' })
    expect(time().value).toBe('20:00')
    expect(host.textContent).toContain('Sent at this time on the evening before a day with a routine planned.')
    await pickWhen('On the day')
    expect(time().value).toBe('08:00')
  })

  it('pauses for a week, shows the day it starts again, and off resumes at once', async () => {
    await mount()
    const sw = () => host.querySelector('[role=switch][aria-label="Pause workout reminders"]')
    expect(row('Remind me again from')).toBeFalsy()
    await act(async () => { sw().click() }); await mount()
    const d = new Date(); d.setDate(d.getDate() + 7)
    expect(mocks.S.reminder.pausedUntil).toBe([d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'))
    expect(row('Remind me again from').querySelector('[data-datefield]').value).toBe(mocks.S.reminder.pausedUntil)
    await act(async () => { sw().click() }); await mount()
    expect(mocks.S.reminder).toMatchObject({ on: true, pausedUntil: null })
  })

  it('a pause that has run out reads as off', async () => {
    mocks.S.reminder.pausedUntil = '2026-01-02'
    await mount()
    expect(host.querySelector('[role=switch][aria-label="Pause workout reminders"]').getAttribute('aria-checked')).toBe('false')
  })

  it('the row on the first page shows the time that counts, or that it is paused', () => {
    const value = r => { mocks.S.reminder = r; act(() => root.render(<Settings key={JSON.stringify(r)} />)); return [...host.querySelectorAll('.sp-root-row')].find(x => x.textContent.startsWith('Reminders')).querySelector('.lrow-v').textContent }
    const r = { on: true, time: '08:00', eveTime: '19:30' }
    expect(value(r)).toBe('08:00')
    expect(value({ ...r, eve: true })).toBe('19:30')
    expect(value({ ...r, eve: true, pausedUntil: '2999-01-01' })).toBe('Paused')
    expect(value({ ...r, on: false, pausedUntil: '2999-01-01' })).toBe('Off')
  })
})
