// @vitest-environment happy-dom
// The shared Coach gate (lib/use-coach-gate.js) every Coach entry point reads, the running
// workout's exercise menu included (views/Workout.jsx onAskCoach and the swap picker's "Ask the
// Coach for a swap"): the Coach starts at 16 (lib/age-policy.js), so a 13 to 15 account gets no
// Coach from it, while logging the workout is untouched (the gate only decides the Coach).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ st: null }))
vi.mock('../store/useStore.js', () => {
  const useStore = sel => sel(mocks.st)
  useStore.getState = () => mocks.st
  return { useStore }
})
vi.mock('./demo.js', () => ({ DEMO: false }))

const { useCoachGate } = await import('./use-coach-gate.js')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => { act(() => root?.unmount()); host?.remove() })

function gate(st) {
  mocks.st = { config: { coach: { enabled: true } }, user: { id: 'u1' }, ready: true, coachLocal: null, ageDevice: null, refreshConfig: vi.fn(), ...st }
  let out
  const Probe = () => { out = useCoachGate(); return null }
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Probe />))
  return out
}

it('a 13 to 15 account gets no Coach; 16 or older, and an account not asked yet, do', () => {
  expect(gate({ S: { ageBand: 'young' } })).toEqual({ known: true, ok: false })
  act(() => root.unmount()); host.remove()
  for (const ageBand of ['teen', 'adult', undefined]) {
    expect(gate({ S: { ageBand } }).ok, String(ageBand)).toBe(true)
    act(() => root.unmount()); host.remove()
  }
  root = null; host = null
})

it('signed in, only the account\'s band counts: a device answer of 13 to 15 does not take an adult account\'s Coach', () => {
  expect(gate({ S: { ageBand: 'adult' }, ageDevice: 'young' }).ok).toBe(true)
})
