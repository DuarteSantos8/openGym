// @vitest-environment happy-dom
// An EMOM or interval station with a calorie target keeps both the clock and the count on screen
// (#1847): the clock alone would hide what the monitor has to show.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useCircuit } from '../store/useCircuit.js'
import CircuitPlayer from './CircuitPlayer.jsx'
import { cleanCircuit, PREP_SEC } from '../lib/circuit.js'

const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  localStorage.clear()
  useCircuit.getState().reset()
  useUI.setState({ sheets: [], timer: null, work: null })
  const st = clone(DEF)
  st.sound = false
  st.spokenCues = false
  st.active = {
    id: 'w-cal', d: '2026-11-10', start: Date.now(), cur: 0, name: 'Conditioning', bw: null,
    entries: [{
      id: '2138', sg: 'g',
      target: { mode: 'cardio', sets: 1, cal: 21, sg: 'g', sgCircuit: cleanCircuit({ mode: 'emom', every: 60, count: 2 }) },
      sets: [{ cal: 21, done: false }],
    }],
  }
  useStore.setState({ S: st, user: null })
})

afterEach(() => {
  mounted.splice(0).forEach(r => act(() => r.unmount()))
  document.body.innerHTML = ''
  useCircuit.getState().reset()
  vi.useRealTimers()
})

describe('circuit player: a calorie station', () => {
  it('shows the target count beside the clock while the station runs', () => {
    const c = useCircuit.getState()
    c.openAt(0)
    c.start()
    vi.setSystemTime(1_000_000 + PREP_SEC * 1000 + 1000)
    useCircuit.getState().tick()
    useCircuit.setState({ open: true })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    act(() => root.render(<CircuitPlayer />))
    const target = host.querySelector('.cp-target')
    expect(target.textContent).toContain('21 cal')
    expect(target.textContent).toMatch(/\d+:\d\d/)
  })
})
