// @vitest-environment happy-dom
// The boot entry (main.jsx -> first-rep/shell.jsx): a first-run visitor gets the first-rep screen
// straight from the small entry, and the app, when it arrives, renders the sign-in panel into
// that same screen. A device that has been here goes straight to the app, as before.
import React, { act, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Shell from './shell.jsx'
import { EntranceContext } from './entrance.js'
import { hideBoot } from '../lib/boot.js'

vi.mock('./scene.js', () => ({
  createScene: vi.fn(() => ({ dispose() {}, finish() {}, lift() {}, grip() {}, complete() {} })),
}))
vi.mock('../lib/boot.js', () => ({ hideBoot: vi.fn() }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root

function MockApp({ skipBoot }) {
  const shell = useContext(EntranceContext)
  return <button data-testid="app" data-owned={String(!!shell?.owned)} data-skip-boot={String(!!skipBoot)}
    onClick={() => shell?.release()}>app</button>
}

const deferred = () => {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

const render = async (load, loadScene) => { await act(async () => { root.render(<Shell load={load} loadScene={loadScene} />) }) }
const settle = async () => { await act(async () => { await vi.dynamicImportSettled() }) }
const frame = () => host.querySelector('#app.rep-entry > .page:not(.vfade)[data-path="/"][role="main"] > .page-in > .first-rep')
const panel = () => host.querySelector('.first-rep .rep-auth')
const app = () => host.querySelector('[data-testid="app"]')

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  vi.mocked(hideBoot).mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  localStorage.clear()
})

it('draws the first-rep screen itself and puts the app into its panel', async () => {
  await render(() => Promise.resolve({ default: MockApp }))
  await settle()
  expect(frame()).not.toBeNull()
  expect(host.querySelectorAll('.first-rep')).toHaveLength(1)
  expect(panel().querySelector('[data-testid="app"]').dataset.owned).toBe('true')
  expect(hideBoot).toHaveBeenCalled()
})

it('shows the placeholder in the panel until the app arrives, and keeps the one screen', async () => {
  const arriving = deferred()
  await render(() => arriving.promise)
  await settle()
  expect(frame()).not.toBeNull()
  expect(panel().querySelector('[data-testid="app"]')).toBeNull()
  expect(panel().querySelector('svg')).not.toBeNull()
  await act(async () => { arriving.resolve({ default: MockApp }) })
  expect(host.querySelectorAll('.first-rep')).toHaveLength(1)
  expect(panel().querySelector('svg')).toBeNull()
  expect(panel().querySelector('[data-testid="app"]')).not.toBeNull()
})

it('leaves a device that has been here to the app', async () => {
  localStorage.setItem('iv_first_rep_seen', '1')
  await render(() => Promise.resolve({ default: MockApp }))
  await settle()
  expect(host.querySelector('.first-rep')).toBeNull()
  expect(host.firstElementChild.dataset.testid).toBe('app')
  expect(hideBoot).not.toHaveBeenCalled()
})

it('lets the app take the screen back without booting twice', async () => {
  await render(() => Promise.resolve({ default: MockApp }))
  await settle()
  await act(async () => { app().click() })
  expect(host.querySelector('.first-rep')).toBeNull()
  expect(host.firstElementChild.dataset.testid).toBe('app')
  expect(host.firstElementChild.dataset.owned).toBe('false')
  expect(host.firstElementChild.dataset.skipBoot).toBe('true')
})

it('waits to fetch the app until the scene has loaded, so the app does not block it', async () => {
  const scene = deferred()
  const load = vi.fn(() => Promise.resolve({ default: MockApp }))
  await render(load, () => scene.promise)
  expect(load).not.toHaveBeenCalled()
  await act(async () => {
    scene.resolve({ createScene: () => ({ dispose() {}, finish() {}, lift() {}, grip() {}, complete() {} }) })
  })
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  expect(panel().querySelector('[data-testid="app"]')).not.toBeNull()
})

it('fetches the app right away when the visitor skips before the scene arrives', async () => {
  const scene = deferred()
  const load = vi.fn(() => Promise.resolve({ default: MockApp }))
  await render(load, () => scene.promise)
  expect(load).not.toHaveBeenCalled()
  await act(async () => { host.querySelector('.rep-skip').click() })
  expect(load).toHaveBeenCalledTimes(1)
})

it('fetches the app right away when the visitor scrolls toward sign-in', async () => {
  const scene = deferred()
  const load = vi.fn(() => Promise.resolve({ default: MockApp }))
  await render(load, () => scene.promise)
  expect(load).not.toHaveBeenCalled()
  Object.defineProperty(window, 'scrollY', { value: 80, configurable: true })
  try {
    await act(async () => { window.dispatchEvent(new Event('scroll')) })
    expect(load).toHaveBeenCalledTimes(1)
  } finally {
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
  }
})

it('fetches the app right away when the scene fails to load', async () => {
  const load = vi.fn(() => Promise.resolve({ default: MockApp }))
  await render(load, () => Promise.reject(new Error('offline')))
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  expect(panel().querySelector('[data-testid="app"]')).not.toBeNull()
})

it('shows a reload fallback inside the panel when the app chunk fails to load on a first visit', async () => {
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await render(() => Promise.reject(new Error('chunk 404')))
    await settle()
    expect(frame()).not.toBeNull()
    const alert = panel().querySelector('[role="alert"]')
    expect(alert).not.toBeNull()
    expect(alert.querySelector('button')).not.toBeNull()
  } finally { errSpy.mockRestore() }
})

it('lifts the boot splash and shows a reload fallback when the app chunk fails for a returning visitor', async () => {
  localStorage.setItem('iv_first_rep_seen', '1')
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await render(() => Promise.reject(new Error('chunk 404')))
    await settle()
    expect(hideBoot).toHaveBeenCalled()
    const alert = host.querySelector('[role="alert"]')
    expect(alert).not.toBeNull()
    expect(alert.querySelector('button')).not.toBeNull()
  } finally { errSpy.mockRestore() }
})
