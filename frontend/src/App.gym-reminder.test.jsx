// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'
import { setNav } from './lib/nav.js'

const m = vi.hoisted(() => ({
  reminderOpen: null,
  nav: vi.fn(),
  autoGymHere: vi.fn(),
}))

// Run App's effects without mounting the screen tree. The real nav helper records the route.
vi.mock('react-router-dom', async importOriginal => ({
  ...await importOriginal(),
  HashRouter: () => null,
}))
vi.mock('./lib/mobile.js', async importOriginal => ({
  ...await importOriginal(),
  MOBILE: true,
  nativePlatform: async () => 'ios',
}))
vi.mock('./lib/sound.js', async importOriginal => ({
  ...await importOriginal(),
  setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn(), setNativeBuzzer: vi.fn(),
}))
vi.mock('./lib/api.js', async importOriginal => ({
  ...await importOriginal(),
  api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(),
}))
vi.mock('./lib/gym-reminder.js', async importOriginal => ({
  ...await importOriginal(),
  onGymReminderOpen: cb => { m.reminderOpen = cb; return () => {} },
  readGymConfig: () => ({ on: false }),
  readGymLeft: async () => null,
  onGymLeft: () => () => {},
}))
vi.mock('./lib/gym-auto.js', async importOriginal => ({
  ...await importOriginal(),
  autoGymHere: m.autoGymHere,
}))
vi.mock('./lib/watch-sync.ts', async importOriginal => ({
  ...await importOriginal(),
  startWatchSync: async () => () => {}, bindWatchAppActions: () => () => {},
}))
vi.mock('./lib/watch-relay.js', async importOriginal => ({
  ...await importOriginal(), startWatchRelay: async () => () => {},
}))
vi.mock('./lib/phone-workout.js', async importOriginal => ({
  ...await importOriginal(), startPhoneWorkout: async () => () => {},
}))
vi.mock('./lib/widgets.js', async importOriginal => ({
  ...await importOriginal(), startWidgetSync: async () => () => {},
}))
vi.mock('./lib/widget-logger.js', async importOriginal => ({
  ...await importOriginal(), startWidgetActions: async () => () => {},
}))
vi.mock('./lib/live-activity.js', async importOriginal => ({
  ...await importOriginal(), startLiveActivitySync: async () => () => {},
}))
vi.mock('./lib/widget-links.js', async importOriginal => ({
  ...await importOriginal(), startWidgetLinks: async () => () => {},
}))
vi.mock('./lib/voice.js', async importOriginal => ({
  ...await importOriginal(), startVoice: async () => () => {},
}))
vi.mock('./lib/back.js', async importOriginal => ({
  ...await importOriginal(), initBackButton: async () => () => {},
}))
vi.mock('./lib/edge-swipe-back.js', async importOriginal => ({
  ...await importOriginal(), installEdgeSwipeBack: () => () => {},
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, original

beforeEach(() => {
  original = useStore.getState()
  localStorage.clear()
  useStore.setState({ S: structuredClone(DEF), user: null, ready: false, boot: vi.fn() })
  window.location.hash = '#/'
  window.history.replaceState({ idx: 0 }, '')
  window.scrollTo = vi.fn()
  m.reminderOpen = null
  m.nav.mockClear()
  m.autoGymHere.mockClear()
  setNav(m.nav)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState(original)
  localStorage.clear()
  setNav(() => {})
})

const renderApp = async () => {
  await act(async () => { root.render(<App />) })
  expect(m.reminderOpen).toBeTypeOf('function')
}

it('the check-in action navigates to check-in without opening the workout', async () => {
  await renderApp()
  act(() => m.reminderOpen('checkin'))
  expect(m.nav).toHaveBeenCalledWith('/checkin')
  expect(m.autoGymHere).not.toHaveBeenCalled()
})

it('the default tap keeps workout navigation and gym auto-selection', async () => {
  await renderApp()
  act(() => m.reminderOpen('workout'))
  expect(m.nav.mock.calls.at(-1)[0]).toBe('/workout')
  expect(m.autoGymHere).toHaveBeenCalledTimes(1)
})
