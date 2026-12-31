// @vitest-environment happy-dom
// An app left open overnight shows the new day's plan when it is back in front, with nothing new
// from the server. The shell no longer redraws for every step of a sync (1.4.9), which did that before.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'

vi.mock('./lib/api.js', async orig => ({ ...await orig(), api: vi.fn(() => new Promise(() => {})), beacon: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => vi.useRealTimers())

it('the workout tab moves on to the new day when the app comes back', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-16T22:00:00'), toFake: ['Date'] })   // a Wednesday
  window.scrollTo = vi.fn()
  const routine = (id, name) => ({ id, name, ex: [{ id: '0025', sets: 3, reps: 8, w: 60 }] })
  const S = { ...structuredClone(DEF), routines: [routine('a', 'Wednesday legs'), routine('b', 'Thursday arms')], week: { 3: ['a'], 4: ['b'] } }
  const sync = useStore.getState().sync
  useStore.setState({ S, user: { id: 'u', name: 'Ann' }, ready: true, boot: async () => {} })
  window.location.hash = '#/workout'
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host)
  await act(async () => { root.render(<App />) })
  for (let i = 0; i < 200 && !host.textContent.includes('today is Wed'); i++) await act(() => new Promise(r => setTimeout(r, 20)))
  expect(host.textContent).toContain('today is Wed')
  vi.setSystemTime(new Date('2026-12-17T07:00:00'))
  // What a resume does when the server has nothing new: the time of the last look moves on.
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); useStore.setState({ sync: { ...sync, lastSynced: Date.now() } }) })
  expect(host.textContent).toContain('today is Thu')
  act(() => root.unmount())
  host.remove()
}, 60000)
