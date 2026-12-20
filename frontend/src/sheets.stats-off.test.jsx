// @vitest-environment happy-dom
// Leave an exercise out of statistics and records (R10): the switch on the exercise's own sheet
// (in view, not folded under Setup), and the plain note its history and a logged workout show, where the sets stay.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { exerciseDetailSheet, exerciseHistorySheet, workoutDetailSheet } from './sheets.jsx'
import { EXIDX } from './lib/exercises.js'

vi.mock('./lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
bindUI(useUI)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025', SQUAT = '0043'
let root, host
beforeEach(() => {
  const S = structuredClone(DEF)
  Object.assign(S, { unit: 'kg', weighIn: false })
  useStore.setState({ S, user: null, config: null })
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const patch = p => useStore.setState(s => ({ S: { ...s.S, ...p } }))
const renderTop = () => {
  const sheet = useUI.getState().sheets.at(-1)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}
const W = { id: 'w1', d: '2026-10-01', name: 'Push', prs: [BENCH, SQUAT], entries: [
  { id: BENCH, sets: [{ w: 60, r: 8, done: true }] },
  { id: SQUAT, sets: [{ w: 100, r: 5, done: true }] },
] }
const switchIn = () => host.querySelector('button[role="switch"][aria-label="Leave out of statistics"]')

describe('leave an exercise out of statistics (R10)', () => {
  it('is in view on the exercise sheet without opening Setup, where people did not find it', () => {
    exerciseDetailSheet(EXIDX[BENCH]); renderTop()
    expect(host.querySelector('.ex-setup-h').getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('.ex-setup-b')).toBeNull()
    const sw = switchIn()
    expect(sw).not.toBeNull()
    expect(sw.closest('.ex-setup')).toBeNull()
    expect(host.textContent).toContain('Its sets stay in History and still move your weights. Records, rankings and statistics skip them; trainers still see the work.')
    // Opening Setup does not show a second one.
    act(() => host.querySelector('.ex-setup-h').click())
    expect(host.querySelectorAll('button[role="switch"][aria-label="Leave out of statistics"]')).toHaveLength(1)
  })
  it('a missing exercise has no switch', () => {
    exerciseDetailSheet({ id: 'gone-1', n: 'Gone', missing: true }); renderTop()
    expect(switchIn()).toBeNull()
  })
  it('sets and clears the stamped entry from the exercise sheet', () => {
    exerciseDetailSheet(EXIDX[BENCH]); renderTop()
    const sw = switchIn()
    expect(sw).not.toBeNull()
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(host.textContent).toContain('Its sets stay in History and still move your weights. Records, rankings and statistics skip them; trainers still see the work.')
    act(() => sw.click())
    const on = useStore.getState().S.exStatsOff[BENCH]
    expect(on.off).toBe(true)
    expect(Number.isFinite(on._ts)).toBe(true)
    expect(switchIn().getAttribute('aria-checked')).toBe('true')
    act(() => switchIn().click())
    const off = useStore.getState().S.exStatsOff[BENCH]
    expect(off.off).toBe(false)            // a clear is a stamped entry, so it syncs
    expect(Number.isFinite(off._ts)).toBe(true)
    expect(switchIn().getAttribute('aria-checked')).toBe('false')
  })
  it('the exercise’s history keeps every session and says it is left out', () => {
    patch({ workouts: [W] })
    exerciseHistorySheet(BENCH); renderTop()
    expect(host.textContent).not.toContain('Left out of statistics')
    act(() => patch({ exStatsOff: { [BENCH]: { off: true, _ts: 1 } } }))
    expect(host.textContent).toContain('Left out of statistics')
    expect(host.textContent).toContain('1 session')
  })
  it('a logged workout keeps the sets, marks the exercise and drops its PR badge', () => {
    patch({ workouts: [W], exStatsOff: { [BENCH]: { off: true, _ts: 1 } } })
    workoutDetailSheet(W); renderTop()
    const rows = [...host.querySelectorAll('.wd-ex')]
    expect(rows).toHaveLength(2)
    const [bench, squat] = rows
    expect(bench.textContent).toContain('Left out of statistics')
    expect(bench.querySelector('.pr')).toBeNull()
    expect(squat.textContent).not.toContain('Left out of statistics')
    expect(squat.querySelector('.pr')).not.toBeNull()
  })
})
