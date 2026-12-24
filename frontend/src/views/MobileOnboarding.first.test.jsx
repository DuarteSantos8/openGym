// @vitest-environment happy-dom
// The phone app's first screen: what it is, one button, a quiet way to an own server; and the
// fields of the connect sheet carry visible labels.
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import MobileOnboarding, { ConnectSheet } from './MobileOnboarding.jsx'

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const btn = x => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === x)

it('one line, Get started, and the server behind a quiet link; the language stays', () => {
  const chooseLocalMode = vi.fn()
  useStore.setState({ chooseLocalMode })
  act(() => root.render(<MobileOnboarding />))
  expect(host.textContent).toContain('Plan your workouts, log every set, watch it add up.')
  expect(host.querySelectorAll('.btn.primary')).toHaveLength(1)
  expect(host.querySelector('.lang-chip')).toBeTruthy()
  act(() => btn('I have an openGym server').click())
  expect(useUI.getState().sheets).toHaveLength(1)
  expect(chooseLocalMode).not.toHaveBeenCalled()
  act(() => btn('Get started').click())
  expect(chooseLocalMode).toHaveBeenCalledTimes(1)
})

it('labels stand over the address and the code, tied to their fields', () => {
  act(() => root.render(<ConnectSheet close={() => {}} />))
  const labels = [...host.querySelectorAll('label')]
  expect(labels.map(l => l.textContent)).toEqual(['Server address', 'Pairing code'])
  for (const l of labels) expect(document.getElementById(l.htmlFor)?.tagName).toBe('INPUT')
})
