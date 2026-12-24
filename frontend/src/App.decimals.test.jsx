// @vitest-environment happy-dom
// The decimal places of a weight (Settings → Weight decimals, or a weight step of 0.25) are set before
// a page is drawn. They used to be set after it, and the rows and cards History and Stats keep
// (1.4.9) went on showing 52.3 for 52.25 when the setting came in from another device.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'
import { setWeightDecimals } from './lib/format.ts'

vi.mock('./lib/api.js', async orig => ({ ...await orig(), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

it('History follows the decimal places when the setting comes from another device', async () => {
  window.scrollTo = vi.fn()
  setWeightDecimals(1)
  const start = Date.now() - 86400000
  const S = { ...structuredClone(DEF), wdec: 2, workouts: [{ id: 'w', name: 'Push', d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, prs: [],
    entries: [{ id: '0025', target: { id: '0025', sets: 1, reps: 1 }, sets: [{ w: 52.25, r: 1, done: true }] }] }] }
  useStore.setState({ S, user: { id: 'u', name: 'Ann' }, ready: true, boot: async () => {} })
  window.location.hash = '#/history'
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host)
  await act(async () => { root.render(<App />) })
  for (let i = 0; i < 200 && !host.querySelector('.list .item'); i++) await act(() => new Promise(r => setTimeout(r, 20)))   // the page comes in its own chunk
  const row = () => host.querySelector('.list .item .ss')?.textContent
  expect(row()).toContain('52.25')
  await act(async () => { useStore.setState({ S: { ...S, wdec: 1 } }) })
  expect(row()).toContain('52.3')
  await act(async () => { useStore.setState({ S: { ...S, wdec: 2 } }) })
  expect(row()).toContain('52.25')
  act(() => root.unmount())
  host.remove()
}, 60000)
