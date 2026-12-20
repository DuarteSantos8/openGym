// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// #200: the Health Connect card. Only on the Android app, only where Health Connect is there or
// can be installed, off until switched on, and turning it off asks what happens to what was
// already written. lib/health-sync.js is mocked; its own tests cover the writing.
const mocks = vi.hoisted(() => {
  const state = { S: null, MOBILE: true, android: true, status: { status: 'available', granted: false }, health: { on: false, written: {}, error: null } }
  state.snapshot = () => ({
    S: state.S, user: state.user, update: state.update, config: state.config,
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(),
    signOut: vi.fn(), signOutAll: vi.fn(), resetDemo: vi.fn(), disconnectServer: vi.fn(),
  })
  state.enableHealth = vi.fn(async () => { state.health = { ...state.health, on: true }; return { ok: true, health: state.health } })
  state.disableHealth = vi.fn(async ({ removeWritten }) => { state.health = { ...state.health, on: false, written: removeWritten ? {} : state.health.written }; return state.health })
  state.openHealthConnect = vi.fn(async () => {})
  state.readGrant = true
  state.enableRead = vi.fn(async kind => {
    if (!state.readGrant) return { ok: false, reason: 'denied' }
    state.health = { ...state.health, [kind === 'hr' ? 'readHr' : 'readWeight']: true }
    return { ok: true, health: state.health }
  })
  state.disableRead = vi.fn(async kind => { state.health = { ...state.health, [kind === 'hr' ? 'readHr' : 'readWeight']: false }; return state.health })
  state.allowBirthDate = vi.fn(async () => {})
  state.user = null
  state.update = vi.fn()
  state.setKeepVitals = vi.fn(async (on, opts) => { state.health = { ...state.health, keepVitals: on }; state.lastKeep = opts; return state.health })
  state.menuSheet = vi.fn()
  state.toast = vi.fn()
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: mocks.toast, openSheet: vi.fn() })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false }))
vi.mock('../lib/push.js', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/mobile.js', () => ({
  get MOBILE() { return mocks.MOBILE },
  isAndroid: () => Promise.resolve(mocks.android),
  shareExport: vi.fn(), syncReminder: vi.fn(),
}))
vi.mock('../lib/update.js', () => ({ checkForUpdate: () => Promise.resolve({ hasUpdate: false }), downloadAndInstall: vi.fn() }))
vi.mock('../lib/health-sync.js', () => ({
  healthStatus: () => Promise.resolve(mocks.status),
  loadHealth: () => Promise.resolve(mocks.health),
  enableHealth: (...a) => mocks.enableHealth(...a),
  disableHealth: (...a) => mocks.disableHealth(...a),
  openHealthConnect: (...a) => mocks.openHealthConnect(...a),
  onHealthChange: () => () => {},
  enableRead: (...a) => mocks.enableRead(...a),
  disableRead: (...a) => mocks.disableRead(...a),
  allowBirthDate: (...a) => mocks.allowBirthDate(...a),
  setKeepVitals: (...a) => mocks.setKeepVitals(...a),
  // Bound to the profile it was turned on for (health-sync.js): 'other' stands for another one here.
  vitalsKept: h => !!h?.keepVitals && h.vOwner !== 'other',
  vitalsClearing: h => !!h?.vClear,
}))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(), menuSheet: (...a) => mocks.menuSheet(...a),
}))

globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  mocks.S = { unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none', gifSize: 'full', workouts: [], routines: [], exWeights: {} }
  mocks.MOBILE = true
  mocks.android = true
  mocks.status = { status: 'available', granted: false }
  mocks.health = { on: false, written: {}, error: null }
  mocks.readGrant = true
  mocks.user = null
  mocks.config = { vitals: true }
  for (const k of ['enableHealth', 'disableHealth', 'openHealthConnect', 'menuSheet', 'toast', 'enableRead', 'disableRead', 'allowBirthDate', 'setKeepVitals', 'update']) mocks[k].mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = async () => {
  // Since 1.4.4 the card is a page of its own under Integrations, one per platform.
  await act(async () => { root.render(<Settings page={mocks.android ? 'health-connect' : 'apple-health'} />) })
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
const row = text => [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes(text))
const writeSwitch = () => row('Write to Health Connect')?.querySelector('[role="switch"]')

describe('Settings — Health Connect', () => {
  it('is not there on the web build, on iOS, or on a phone without Health Connect', async () => {
    mocks.MOBILE = false
    await mount()
    expect(row('Health Connect')).toBeUndefined()

    mocks.MOBILE = true
    mocks.android = false
    await mount()
    expect(row('Health Connect')).toBeUndefined()

    mocks.android = true
    mocks.status = { status: 'unsupported', granted: false }
    await mount()
    expect(row('Health Connect')).toBeUndefined()
  })

  it('starts off, and turning it on goes through enableHealth', async () => {
    await mount()
    expect(writeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(row('Open Health Connect')).toBeUndefined()
    await act(async () => { writeSwitch().click() })
    expect(mocks.enableHealth).toHaveBeenCalledTimes(1)
    expect(writeSwitch().getAttribute('aria-checked')).toBe('true')
    expect(row('Open Health Connect')).toBeTruthy()
  })

  it('turning it off asks whether to keep or remove what was written', async () => {
    mocks.health = { on: true, written: { 'opengym-w-w1': { k: 'session', h: 'x' } }, error: null }
    await mount()
    act(() => { writeSwitch().click() })
    expect(mocks.disableHealth).not.toHaveBeenCalled()
    const items = mocks.menuSheet.mock.calls[0][0].items
    await act(async () => { await items[1].onClick() })
    expect(mocks.disableHealth).toHaveBeenCalledWith({ removeWritten: true })
    expect(writeSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('offers to grant the permission again when Health Connect refused it', async () => {
    mocks.health = { on: true, written: {}, error: 'permission' }
    await mount()
    await act(async () => { row('Permission withdrawn').click() })
    expect(mocks.enableHealth).toHaveBeenCalledTimes(1)
  })

  it('points to installing Health Connect where it is an app of its own', async () => {
    mocks.status = { status: 'missing', granted: false }
    await mount()
    expect(writeSwitch()).toBeUndefined()
    await act(async () => { row('Install Health Connect').click() })
    expect(mocks.openHealthConnect).toHaveBeenCalledTimes(1)
  })
})

// The iPhone app: the same card for Apple Health, the switch the Apple Watch app goes by too.
describe('Settings — Apple Health', () => {
  beforeEach(() => { mocks.android = false; mocks.status = { status: 'available', granted: false, platform: 'ios' } })
  const appleSwitch = () => row('Write to Apple Health')?.querySelector('[role="switch"]')

  it('is there on the iPhone app, in Apple Health words', async () => {
    await mount()
    expect(appleSwitch().getAttribute('aria-checked')).toBe('false')
    expect(row('Health Connect')).toBeUndefined()
    await act(async () => { appleSwitch().click() })
    expect(mocks.enableHealth).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith('Writing to Apple Health')
    expect(row('Open Apple Health')).toBeTruthy()
  })

  it('asks in Apple Health words before turning it off', async () => {
    mocks.health = { on: true, written: {}, error: null }
    await mount()
    act(() => { appleSwitch().click() })
    expect(mocks.menuSheet.mock.calls[0][0].title).toBe('Stop writing to Apple Health?')
  })

  // The Apple Watch's Zones page (#1108): the age from Apple Health, asked for from here too.
  it('switches the watch’s heart-rate zones, asking for the birth date when on, on the iPhone only', async () => {
    await mount()
    const zones = () => row('Birth date, for heart-rate zones').querySelector('[role="switch"]')
    expect(zones().getAttribute('aria-checked')).toBe('true')
    await act(async () => { zones().click() })
    expect(JSON.parse(localStorage.getItem('gym_watch_v1')).show.zones).toBe(false)
    expect(mocks.allowBirthDate).not.toHaveBeenCalled()
    await act(async () => { zones().click() })
    expect(JSON.parse(localStorage.getItem('gym_watch_v1')).show.zones).toBe(true)
    expect(mocks.allowBirthDate).toHaveBeenCalledTimes(1)
    mocks.android = true
    mocks.status = { status: 'available', granted: false }
    await mount()
    expect(row('Birth date, for heart-rate zones')).toBeFalsy()
  })

  // watch-apple (#1108 review): the row belongs to the Apple Watch, so it goes with the Watch module.
  it('leaves the birth date row out with the Watch module off', async () => {
    mocks.S.modules = { watch: false }
    await mount()
    expect(appleSwitch()).toBeTruthy()
    expect(row('Birth date, for heart-rate zones')).toBeFalsy()
  })

  it('is not there on an iPhone without Apple Health', async () => {
    mocks.status = { status: 'unsupported', granted: false, platform: 'ios' }
    await mount()
    expect(appleSwitch()).toBeUndefined()
  })

  // The "Export & import" tutorial stops on Data & backup: its health stop is the row that leads here.
  it('gives the tour its health stop on Data & backup', async () => {
    await act(async () => { root.render(<Settings page="data" />) })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(host.querySelector('[data-tour="data-health"]').textContent).toContain('Apple Health')
  })
})

// v1.4.3: reading heart rate and weigh-ins back, each its own switch, independent of writing.
describe('Settings — reading back', () => {
  const sw = text => row(text)?.querySelector('[role="switch"]')

  it('offers both reads, off, next to the write switch on Android and iPhone', async () => {
    await mount()
    expect(sw('Heart rate from your watch').getAttribute('aria-checked')).toBe('false')
    expect(sw('Weigh-ins from other apps').getAttribute('aria-checked')).toBe('false')
    mocks.android = false
    mocks.status = { status: 'available', granted: false, platform: 'ios' }
    await mount()
    expect(sw('Heart rate from your watch')).toBeTruthy()
  })

  it('turns one on without the write switch and without the other read', async () => {
    await mount()
    await act(async () => { sw('Heart rate from your watch').click() })
    expect(mocks.enableRead).toHaveBeenCalledWith('hr', expect.any(Function))
    expect(sw('Heart rate from your watch').getAttribute('aria-checked')).toBe('true')
    expect(sw('Weigh-ins from other apps').getAttribute('aria-checked')).toBe('false')
    expect(writeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(mocks.enableHealth).not.toHaveBeenCalled()
    expect(host.textContent).toContain('openGym reads only while it is open')
    expect(row('Open Health Connect')).toBeTruthy()
  })

  it('says so when the permission was not granted', async () => {
    mocks.readGrant = false
    await mount()
    await act(async () => { sw('Weigh-ins from other apps').click() })
    expect(mocks.toast).toHaveBeenCalledWith('Health Connect permission not granted')
    expect(sw('Weigh-ins from other apps').getAttribute('aria-checked')).toBe('false')
  })

  it('turns off without asking, and offers to ask again after a withdrawn permission', async () => {
    mocks.health = { on: false, written: {}, error: null, readWeight: true, readError: 'permission' }
    await mount()
    await act(async () => { row('Permission withdrawn').click() })
    expect(mocks.enableRead).toHaveBeenCalledWith('weight', expect.any(Function))
    await act(async () => { sw('Weigh-ins from other apps').click() })
    expect(mocks.disableRead).toHaveBeenCalledWith('weight')
    expect(mocks.menuSheet).not.toHaveBeenCalled()
  })
})

// v1.4.7, Google Play review 2026-12-11: the Play build declares fewer read permissions and the
// native status lists the ones it has; the page offers only those.
describe('Settings — a build with fewer Health Connect permissions (Play)', () => {
  const PLAY = ['heartRate', 'weight', 'bodyFat', 'leanMass', 'exercise']

  it('hides the vitals switch and offers body fat and lean mass only', async () => {
    mocks.status = { status: 'available', granted: false, available: PLAY }
    // Turned on in a build that had them: shown as off, never as a switch that cannot work.
    mocks.health = { on: false, written: {}, error: null, readVitals: true, readBody: true }
    await mount()
    expect(row('Sleep, resting heart rate, HRV and steps')).toBeUndefined()
    expect(row('Body composition from your scale').textContent).toContain('Body fat and lean mass, as your scale saved them')
    expect(row('Body composition from your scale').textContent).not.toContain('bone mass')
    expect(row('Runs, rides and matches from other apps')).toBeTruthy()
  })

  it('a build that declares them all looks as before', async () => {
    mocks.status = { status: 'available', granted: false, available: [...PLAY, 'boneMass', 'bodyWater', 'bmr', 'sleep', 'restingHeartRate', 'hrv', 'steps', 'history'] }
    await mount()
    expect(row('Sleep, resting heart rate, HRV and steps')).toBeTruthy()
    expect(row('Body composition from your scale').textContent).toContain('bone mass')
  })
})

// The vitals' copy on the server (lib/vitals.js, S.vitals): a second switch, off by default, only
// with the vitals read on and a server to keep them; off asks what happens to the days there.
describe('Settings — daily vitals on the server', () => {
  const keepRow = () => row('Keep my daily vitals on my server')
  const keepSwitch = () => keepRow()?.querySelector('[role="switch"]')

  it('is not offered on a local-only profile', async () => {
    mocks.health = { on: false, written: {}, error: null, readVitals: true }
    await mount()
    expect(keepRow()).toBeUndefined()
    expect(row('Read on this phone only, never sent anywhere')).toBeTruthy()
  })

  it('is not offered while the vitals read is off', async () => {
    mocks.user = { id: 'u1' }
    mocks.health = { on: false, written: {}, error: null, readVitals: false }
    await mount()
    expect(keepRow()).toBeUndefined()
  })

  // A server from before the copy would keep the vitals as a setting any token reads.
  it('is not offered by a server that does not say it keeps them, and once on can still be turned off', async () => {
    mocks.user = { id: 'u1' }
    mocks.config = { gzip_body: true }
    mocks.health = { on: false, written: {}, error: null, readVitals: true }
    await mount()
    expect(keepRow()).toBeUndefined()
    act(() => root.unmount())
    root = createRoot(host)
    mocks.health = { on: false, written: {}, error: null, readVitals: true, keepVitals: true }
    await mount()
    expect(keepSwitch()).toBeTruthy()
  })

  it('starts off on a profile with a server, and turns on without asking', async () => {
    mocks.user = { id: 'u1' }
    mocks.health = { on: false, written: {}, error: null, readVitals: true }
    await mount()
    expect(keepSwitch().getAttribute('aria-checked')).toBe('false')
    await act(async () => { keepSwitch().click() })
    expect(mocks.setKeepVitals).toHaveBeenCalledTimes(1)
    expect(mocks.setKeepVitals.mock.calls[0][0]).toBe(true)
    expect(mocks.setKeepVitals.mock.calls[0][1].clear).toBe(false)
    expect(keepSwitch().getAttribute('aria-checked')).toBe('true')
    // The read's own line no longer says "never sent anywhere".
    expect(row('A summary per day also goes to your server')).toBeTruthy()
  })

  it('turning it off asks whether the days already there stay or go', async () => {
    mocks.user = { id: 'u1' }
    mocks.health = { on: false, written: {}, error: null, readVitals: true, keepVitals: true }
    await mount()
    act(() => { keepSwitch().click() })
    expect(mocks.setKeepVitals).not.toHaveBeenCalled()
    const sheet = mocks.menuSheet.mock.calls[0][0]
    expect(sheet.title).toBe('Stop keeping your vitals on your server?')
    await act(async () => { await sheet.items[1].onClick() })
    expect(mocks.setKeepVitals).toHaveBeenCalledWith(false, expect.objectContaining({ clear: true }))
    expect(keepSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('off, with days still on the server: the read no longer says they were never sent', async () => {
    mocks.user = { id: 'u1' }
    mocks.S = { ...mocks.S, vitals: { '2026-12-14': { steps: 9000, _ts: 5 } } }
    mocks.health = { on: false, written: {}, error: null, readVitals: true, keepVitals: false }
    await mount()
    expect(row('never sent anywhere')).toBeUndefined()
    expect(row('the days it already has stay until you remove them')).toBeTruthy()
    expect(row('Off: no new days are sent, and the ones already on your server stay until you remove them')).toBeTruthy()
  })

  it('shows the copy off on a profile it was not turned on for', async () => {
    mocks.user = { id: 'u2' }
    mocks.health = { on: false, written: {}, error: null, readVitals: true, keepVitals: true, vOwner: 'other' }
    await mount()
    expect(keepSwitch().getAttribute('aria-checked')).toBe('false')
    expect(row('A summary per day also goes to your server')).toBeUndefined()
  })

  it('a removal still on its way says so, not that the days stay', async () => {
    mocks.user = { id: 'u1' }
    mocks.S = { ...mocks.S, vitals: { '2026-12-14': { steps: 9000, _ts: 5 } } }
    mocks.health = { on: false, written: {}, error: null, readVitals: true, keepVitals: false, vClear: { at: 9, owner: 'u1' } }
    await mount()
    expect(keepSwitch().getAttribute('aria-checked')).toBe('false')
    expect(row('The days on your server are being removed')).toBeTruthy()
    expect(row('the days it already has stay until you remove them')).toBeUndefined()
  })

  it('an off that could not be saved says so and stays on', async () => {
    mocks.user = { id: 'u1' }
    mocks.health = { on: false, written: {}, error: null, readVitals: true, keepVitals: true }
    mocks.setKeepVitals.mockImplementationOnce(async () => { throw Object.assign(new Error('not saved'), { code: 'save' }) })
    await mount()
    act(() => { keepSwitch().click() })
    await act(async () => { await mocks.menuSheet.mock.calls[0][0].items[0].onClick() })
    expect(mocks.toast).toHaveBeenCalled()
    expect(keepSwitch().getAttribute('aria-checked')).toBe('true')
  })
})
