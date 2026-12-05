// @vitest-environment happy-dom
// FE-4: the measurements history's empty state carries the value sentence and opens the log.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', async importOriginal => ({ ...(await importOriginal()), api: vi.fn(() => Promise.reject(new Error('offline'))), beacon: vi.fn() }))

import Measurements from './Measurements.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host

function mount(measurements) {
  const S = JSON.parse(JSON.stringify(DEF))
  S.measurements = measurements
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><Measurements /></MemoryRouter>))
}

beforeEach(() => { useUI.setState({ sheets: [] }) })
afterEach(() => { act(() => root.unmount()); host.remove(); useUI.setState({ sheets: [] }) })

describe('Measurements — empty state', () => {
  it('says what measurements are for and opens the log sheet from the spot', () => {
    mount([])
    const empty = host.querySelector('.empty-state')
    expect(empty).toBeTruthy()
    expect(empty.textContent).toContain('Measurements show how your body changes')
    const cta = [...empty.querySelectorAll('button')].find(b => b.textContent.trim() === 'Log measurements')
    expect(cta).toBeTruthy()
    act(() => cta.click())
    expect(useUI.getState().sheets.length).toBe(1)
  })
})
