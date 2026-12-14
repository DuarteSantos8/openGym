// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AppHelp from './AppHelp.jsx'
import { api } from '../lib/api.js'
const nav = vi.hoisted(() => vi.fn())
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
let root, host
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))
const click = el => act(async () => { el.click() })
const change = question => act(() => {
  const input = host.querySelector('input')
  Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, question)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
beforeEach(() => {
  vi.resetAllMocks()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<AppHelp ctx={{}} />))
})
afterEach(() => { act(() => root.unmount()); host.remove() })
it('searches on this device only and opens the place a result names', async () => {
  change('rest timer')
  expect(api).not.toHaveBeenCalled()
  await click(button('Rest timer'))
  expect(api).not.toHaveBeenCalled()
  expect(nav.mock.lastCall[0]).toBe('/settings/workout')
})
it('offers Settings and Learn when nothing matches', async () => {
  change('qzxjv')
  expect(host.querySelector('[role=status]').textContent).toBe('No matching help found.')
  await click(button('Learn'))
  expect(nav.mock.lastCall[0]).toBe('/learn')
})
