// @vitest-environment happy-dom
// The app inside the entry's first-rep screen (IV07). The entry draws that screen before any app
// code has loaded; the app then renders the sign-in form into it, keeps its own layers outside it,
// and asks for its normal mount when the visitor turns out not to be at the entrance.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { EntranceContext } from './first-rep/entrance.js'
import { useStore } from './store/useStore.js'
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
let root, original, release

// What the entry leaves behind: the first-rep screen with the app's root inside its panel.
const stage = () => {
  document.body.innerHTML = '<div class="first-rep"><div class="rep-stage"></div><section class="rep-auth" tabindex="-1"><div id="root"></div></section></div>'
  return document.getElementById('root')
}
const owned = () => ({ owned: true, release })
const open = async ui => {
  await act(async () => { root.render(ui) })
  await act(async () => {})
  await act(async () => {})
}

beforeEach(() => {
  original = useStore.getState()
  release = vi.fn()
  window.scrollTo = vi.fn()
  window.location.hash = ''
  useUI.setState({ sheets: [], work: null, timer: null, ageStop: false, toastMsg: '' })
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  act(() => root.unmount())
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useStore.setState(original)
  useUI.setState({ ageStop: false, sheets: [], toastMsg: '' })
  localStorage.clear()
  sessionStorage.clear()
  document.body.innerHTML = ''
})

it('renders the sign-in form into the screen the entry drew, and no second one', async () => {
  root = createRoot(stage())
  await open(<EntranceContext.Provider value={owned()}><App /></EntranceContext.Provider>)
  expect(document.querySelectorAll('.first-rep')).toHaveLength(1)
  expect(document.querySelector('#root > #app')).toBeNull()
  expect(document.querySelector('#root').textContent).toContain('Continue without account')
  expect(release).not.toHaveBeenCalled()
})

it('preserves scroll position when mounting into an entry-owned entrance', async () => {
  root = createRoot(stage())
  await open(<EntranceContext.Provider value={owned()}><App skipBoot /></EntranceContext.Provider>)
  expect(window.scrollTo).not.toHaveBeenCalled()
})

it('keeps its own layers outside that screen', async () => {
  root = createRoot(stage())
  await open(<EntranceContext.Provider value={owned()}><App /></EntranceContext.Provider>)
  await act(async () => { useUI.setState({ toastMsg: 'Saved' }) })
  const toast = document.getElementById('toast')
  expect(toast.parentElement).toBe(document.getElementById('root'))
  expect(toast.textContent).toContain('Saved')
})

it('asks for its normal mount when someone is signed in', async () => {
  root = createRoot(stage())
  useStore.setState({ user: { id: 'u1', name: 'U' }, ready: true })
  await open(<EntranceContext.Provider value={owned()}><App skipBoot /></EntranceContext.Provider>)
  expect(release).toHaveBeenCalledTimes(1)
})

it('draws its own first-rep screen when the entry did not draw one', async () => {
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root'))
  await open(<App />)
  expect(document.querySelector('#root > #app.rep-entry .first-rep')).not.toBeNull()
  expect(release).not.toHaveBeenCalled()
})

it('moves the focus the empty panel was given on to the sign-in form once it is there', async () => {
  root = createRoot(stage())
  await open(<EntranceContext.Provider value={owned()}><App skipBoot /></EntranceContext.Provider>)
  const panel = document.querySelector('.rep-auth')
  panel.focus()
  expect(document.activeElement).toBe(panel)
  await act(async () => { useStore.setState({ ready: true }) })
  expect(document.activeElement).toBe(panel.querySelector('button:not(:disabled), a[href], input:not(:disabled)'))
})

it('does not boot a second time when it is mounted again after the first boot', async () => {
  document.body.innerHTML = '<div id="root"></div>'
  const host = document.getElementById('root')
  root = createRoot(host)
  const boot = vi.fn()
  useStore.setState({ boot })
  await open(<App />)
  expect(boot).toHaveBeenCalledTimes(1)
  await act(async () => root.unmount())
  root = createRoot(host)
  await open(<App skipBoot />)
  expect(boot).toHaveBeenCalledTimes(1)
})
