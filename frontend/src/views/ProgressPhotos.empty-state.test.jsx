// @vitest-environment happy-dom
// FE-4: the progress photos empty state keeps its sentence and the first step (Take photo).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', async importOriginal => ({ ...(await importOriginal()), api: vi.fn(() => Promise.reject(new Error('offline'))), beacon: vi.fn() }))

import ProgressPhotos from './ProgressPhotos.jsx'
import { DEF, useStore } from '../store/useStore.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host

function mount() {
  const S = JSON.parse(JSON.stringify(DEF))
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><ProgressPhotos /></MemoryRouter>))
}

beforeEach(() => {})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('ProgressPhotos — empty state', () => {
  it('keeps the sentence and the first step on the empty gallery', () => {
    mount()
    const empty = host.querySelector('.empty-state')
    expect(empty).toBeTruthy()
    expect(empty.textContent).toContain('No progress photos yet.')
    expect([...host.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Take photo')).toHaveLength(1)
    expect(host.querySelector('.iv-checkin-link')?.textContent).toBe('Body measurements')
    const cta = [...empty.querySelectorAll('button')].find(b => b.textContent.trim() === 'Take photo')
    expect(cta).toBeTruthy()
  })
})
