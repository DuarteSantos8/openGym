// @vitest-environment happy-dom
// Stats: Apple Watch vs OpenStrap (v1.4.8), seven days read by source from Apple Health.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ file: null, mobile: true }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: true }))
vi.mock('../lib/health-sync.js', () => ({
  loadHealth: async () => h.file,
  healthCaps: async () => ({ reads: null }),
  onHealthChange: () => () => {},
}))

import VitalsCompareCard from './VitalsCompareCard.jsx'
import { vitalsReadable } from '../lib/health-caps.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { act(() => root.unmount()); host.remove() })

const isoBack = n => {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const today = isoBack(0)
const fixture = (withStrap = true) => ({
  readVitals: true,
  vitals: {
    splitFrom: isoBack(6),
    hrvKind: 'sdnn',
    days: { [today]: { sleepMin: 420, rhr: 55, hrv: 50, steps: 8000 } },
    ...(withStrap ? { secondary: { source: { name: 'OpenStrap' }, days: { [today]: { sleepMin: 360, rhr: 61, hrv: 40, steps: 6500 } } } } : {}),
  },
})

async function render(el) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(el); await Promise.resolve() })
}

describe('VitalsCompareCard', () => {
  it('shows seven days for Apple Watch and OpenStrap separately, with HRV labelled SDNN', async () => {
    h.file = fixture()
    expect(vitalsReadable({ reads: null })).toBe(true)
    await render(<VitalsCompareCard />)
    const card = host.querySelector('[data-vitals-compare]')
    expect(card).not.toBeNull()
    expect(card.textContent).toContain('Apple Watch vs OpenStrap')
    expect(card.textContent).toContain('Apple Watch')
    expect(card.textContent).toContain('OpenStrap')
    expect(card.textContent).toContain('HRV (SDNN)')
    // Metric column + seven days + average column.
    expect(card.querySelectorAll('thead th')).toHaveLength(9)
    // One section per source, four metric rows each.
    expect(card.querySelectorAll('tbody tr')).toHaveLength(10)
    // Watch 7 h sleep, OpenStrap 6 h; watch 55 bpm, OpenStrap 61 bpm.
    expect(card.textContent).toContain('7 h')
    expect(card.textContent).toContain('6 h')
    expect(card.textContent).toContain('55')
    expect(card.textContent).toContain('61')
    // Gaps render as a dash, never zero.
    expect(card.querySelectorAll('.vcc-na').length).toBeGreaterThan(10)
  })

  it('stays hidden without any OpenStrap readings', async () => {
    h.file = fixture(false)
    await render(<VitalsCompareCard />)
    expect(host.querySelector('[data-vitals-compare]')).toBeNull()
  })

  it('stays hidden when the vitals switch is off', async () => {
    h.file = { ...fixture(), readVitals: false }
    await render(<VitalsCompareCard />)
    expect(host.querySelector('[data-vitals-compare]')).toBeNull()
  })
})
