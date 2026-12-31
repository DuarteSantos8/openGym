// @vitest-environment happy-dom
// A tour that breaks halfway closes, and the sheets it had open on the practice copy go with it.
import React, { act, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { openTour, tourState } from './lib/tour.js'

vi.mock('./lib/api.js', async importOriginal => ({
  ...await importOriginal(), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(),
}))
const tour = vi.hoisted(() => ({ fail: null }))
vi.mock('./components/Tour.jsx', () => ({
  default: () => {
    const [broken, setBroken] = useState(false)
    useEffect(() => { tour.fail = () => setBroken(true) }, [])
    if (broken) throw new Error('tour broke')
    return <p id="fake-tour" />
  },
}))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, original

beforeEach(() => {
  original = useStore.getState()
  localStorage.setItem('gym_guest', '1')
  window.location.hash = '#/home'
  window.scrollTo = vi.fn()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useStore.setState({ S: structuredClone(DEF), user: null, ready: true, boot: vi.fn() })
  useUI.setState({ sheets: [], work: null, timer: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState(original)
  localStorage.clear()
  vi.restoreAllMocks()
})

it('closes the tour and its sheets, and the app stays', async () => {
  await act(async () => root.render(<App />))
  await act(async () => openTour({ kind: 'run', at: null, flow: 'edit' }))
  await act(() => vi.waitFor(() => expect(host.querySelector('#fake-tour')).not.toBeNull()))
  await act(async () => { useUI.getState().openSheet(() => <p>Practice workout</p>) })
  expect(useUI.getState().sheets).toHaveLength(1)
  await act(async () => tour.fail())
  expect(tourState()).toBe(null)
  expect(useUI.getState().sheets).toEqual([])
  expect(host.querySelector('#tabbar')).not.toBeNull()
})
