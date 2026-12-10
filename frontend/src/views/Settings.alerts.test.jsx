// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'
import { SEARCH } from './settings-pages.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, MOBILE: false }
  state.snapshot = () => ({
    S: state.S, user: null,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(),
    signOut: vi.fn(), signOutAll: vi.fn(), resetDemo: vi.fn(), disconnectServer: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: vi.fn() })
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
  isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn(),
}))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), importFromApp: vi.fn(), importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(), menuSheet: vi.fn(),
}))
globalThis.__APP_VERSION__ ??= 'test'

let host, root
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const speak = on => {
  if (on) { window.speechSynthesis = { getVoices: () => [], addEventListener() {}, removeEventListener() {}, cancel() {}, speak() {} }; window.SpeechSynthesisUtterance = function () {} }
  else { delete window.speechSynthesis; delete window.SpeechSynthesisUtterance }
}
beforeEach(() => {
  mocks.MOBILE = false
  mocks.S = { unit: 'kg', restSec: 90, restPauseSec: 15, sound: true, effort: 'none', gifSize: 'full', workouts: [], routines: [], exWeights: {} }
  Object.defineProperty(navigator, 'userAgent', { value: IPHONE, configurable: true })
  Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true, writable: true })
  delete navigator.vibrate
  speak(true)
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); speak(false); Object.defineProperty(navigator, 'audioSession', { value: undefined, configurable: true, writable: true }) })
const mount = (find = null) => act(() => root.render(<Settings page="alerts" find={find} />))
const names = () => [...host.querySelectorAll('.at .nm')].map(e => e.textContent)

describe('Timer alerts page', () => {
  it('iPhone: Sound and Flash tiles only (no duplicate Spoken cues tile) and concise iPhone footer', () => {
    mount()
    expect(names()).toEqual(['Sound', 'Flash the screen'])
    expect(host.querySelectorAll('.at.wide')).toHaveLength(0)
    expect([...host.querySelectorAll('.alert-foot .sect-f')].map(p => p.textContent)).toEqual([
      'Only while the app is on screen. Music turns down for a moment, it never stops.',
      'iPhone doesn’t let openGym vibrate. A sound or a flash does the job.',
    ])
    expect([...host.querySelectorAll('.lrow-t')].map(e => e.textContent)).not.toContain('Play a sound')
  })

  it('a browser that cannot speak: two tiles, no Spoken cues console, and only the cannot-speak footer', () => {
    speak(false)
    mount()
    expect(names()).toEqual(['Sound', 'Flash the screen'])
    expect(host.querySelector('.vdock')).toBeNull()
    expect([...host.querySelectorAll('.alert-foot .sect-f')].map(p => p.textContent)).toEqual(['This browser can’t speak. Try another one.'])
  })

  it('Live Studio Console: 3 focus presets with durations, Before rest ends, and unified Spoken cues card', () => {
    mount()
    const pills = [...host.querySelectorAll('.ri-pill')]
    expect(pills.map(b => b.querySelector('span')?.textContent)).toEqual(['Strength', 'Hypertrophy', 'Conditioning'])
    expect(pills.map(b => b.querySelector('.ri-dur')?.textContent)).toEqual(['3:00', '1:30', '45s'])
    const strength = pills.find(b => b.querySelector('span')?.textContent === 'Strength')
    act(() => { strength.click() })
    expect(mocks.S.restSec).toBe(180)
    expect(mocks.S.compoundRestSec).toBe(210)
    expect(mocks.S.restStepSec).toBe(30)

    const warn30 = [...host.querySelectorAll('.seg button')].find(b => b.textContent === '30 s')
    act(() => { warn30.click() })
    expect(mocks.S.restWarnSec).toBe(30)

    expect(host.querySelector('.vdock.off')).not.toBeNull()
    expect(host.querySelector('.vdock-fold.open')).toBeNull()
    const cueSwitch = host.querySelector('.vdock [role="switch"]')
    act(() => { cueSwitch.click() })
    expect(mocks.S.spokenCues).toBe(true)
    mount()
    expect(host.querySelector('.vdock.on')).not.toBeNull()
    expect(host.querySelector('.vdock-fold.open')).not.toBeNull()
    expect(host.querySelector('.vdock-go').textContent).toContain('Voice')
    const trainer = [...host.querySelectorAll('.vdock-seg button')].find(b => b.textContent === 'Trainer')
    act(() => { trainer.click() })
    expect(mocks.S.cueLevel).toBe('every')
  })

  it('Spoken cues: has a single Voice entry point inside the console card when on', () => {
    mount()
    expect(host.querySelectorAll('.vdock-go')).toHaveLength(1)
    expect(host.querySelector('.vdock-fold').hasAttribute('inert')).toBe(true)
    expect(host.querySelector('.vdock-go').dataset.find).toBeUndefined()
    mocks.S.spokenCues = true
    mount()
    expect(host.querySelector('.vdock-fold').hasAttribute('inert')).toBe(false)
    const go = host.querySelector('button.vdock-go')
    expect(go.dataset.find).toBe('Voice')
    expect(host.querySelectorAll('[data-find="Voice"]')).toHaveLength(1)
  })
})

describe('Search landing on the tiles', () => {
  const flashed = () => [...host.querySelectorAll('.sp-flash')]
  it('an option in the Sound sheet flashes the Sound strip', () => {
    mount('Play even on silent')
    expect(flashed().map(e => e.className)).toEqual(['at-op sp-flash'])
    expect(flashed()[0].dataset.find).toBe('Sound|Play even on silent|3-2-1 countdown ticks')
  })
  it('a tile name flashes its top, and the iPhone Vibrate entry flashes the footer', () => {
    mount('Play a sound')
    expect(flashed()[0].getAttribute('aria-label')).toMatch(/^Sound,/)
    act(() => root.unmount()); root = createRoot(host)
    mount('Vibrate')
    expect(flashed()[0].tagName).toBe('P')
  })
  it('Vibrate is listed only where it can land', () => {
    const e = SEARCH.find(x => x.page === 'alerts' && x.title === 'Vibrate')
    expect(e.when({ canVibrate: false, iPhone: false })).toBe(false)
    expect(e.when({ canVibrate: false, iPhone: true })).toBe(true)
    expect(e.when({ canVibrate: true, iPhone: false })).toBe(true)
  })
})
