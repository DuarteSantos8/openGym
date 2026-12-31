// @vitest-environment happy-dom
// The percentage loads in the workout (lib/load-basis.ts, #2303): the target, the set the
// percentages are taken of and the reason, and "Update to X" once a better set is logged after it,
// in the list, in Focus and in the preview before starting.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { previewSheet } from '../components/StartSheets.jsx'
import { bindUI } from '../components/ui.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { buildSessionEntries, buildPlannedEntry, plannedConfigOf } from '../lib/session-start.js'
import { routineOffers } from '../lib/routine-update.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
bindUI(useUI)
const BENCH = '0025'
const slot = more => ({ id: BENCH, sets: 3, reps: 5, weight: 60, prog: 'linear', ...more })
const PCT = { loadStart: { pct: 80, rm: 1 }, loadGoal: { w: 110, u: 'kg' }, loadRef: { w: 100, reps: 5, u: 'kg', d: '2026-08-01' } }
const done = (d, w, r) => ({ id: d, d, entries: [{ id: BENCH, target: { mode: 'reps' }, sets: [{ w, r, done: true }] }] })
const mounted = []
function mount(node) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host); mounted.push([root, host])
  act(() => root.render(node))
  return host
}
function state(ex, workouts) {
  const S = structuredClone(DEF)
  S.routines = [{ id: 'main', name: 'Main', prog: 'linear', ex: [ex] }]
  S.workouts = workouts
  useStore.setState({ S, user: null }); useUI.setState({ sheets: [], toastMsg: '' })
  return S
}
function workout(ex, { workouts = [], view = 'list' } = {}) {
  const S = state(ex, workouts)
  S.active = { id: 'a', d: '2026-09-23', start: 1, routineIds: ['main'], routineId: 'main', name: 'Main', bw: null, cur: 0, workoutView: view, entries: buildSessionEntries(S, S.routines[0]).map(e => ({ ...e, rid: 'main' })) }
  useStore.setState({ S: { ...S } })
  return mount(<MemoryRouter><Workout /></MemoryRouter>)
}
const line = host => host.querySelector('.loadline')
afterEach(() => { act(() => mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() })) })

describe('percentage loads in the workout', () => {
  for (const view of ['list', 'cards', 'focus']) it('says the target, the set and the reason: ' + view, () => {
    const host = workout(slot(PCT), { view })
    expect(line(host).textContent).toContain('Target 110 kg · Based on 100 kg × 5')
    expect(host.textContent.split('80% of your 1RM: 92.5 kg.')).toHaveLength(2)   // once
    expect(line(host).querySelector('button')).toBeNull()
  })

  it('says nothing for a plan without them', () => {
    for (const view of ['list', 'focus']) expect(line(workout(slot(), { view, workouts: [done('2026-09-01', 100, 5)] }))).toBeNull()
  })

  for (const view of ['list', 'focus']) it('offers a better set logged since, and keeps it in the routine: ' + view, () => {
    const host = workout(slot(PCT), { view, workouts: [done('2026-07-01', 140, 5), done('2026-09-01', 105, 5)] })
    const btn = line(host).querySelector('button')
    expect(btn.textContent).toBe('Update to 105 kg × 5')
    act(() => btn.click())
    const S = useStore.getState().S
    expect(S.routines[0].ex[0].loadRef).toEqual({ w: 105, reps: 5, u: 'kg', d: '2026-09-01' })
    // Today's rows were built on the old set, so today still says that one; the offer is taken.
    expect(S.active.entries[0].target.loadRef).toEqual(PCT.loadRef)
    expect(line(host).textContent).toContain('Based on 100 kg × 5')
    expect(line(host).querySelector('button')).toBeNull()
  })

  // With progression off an older app opens every session at `weight`.
  for (const unit of ['kg', 'lb']) it('with progression off, also writes the new weight for older apps: ' + unit, () => {
    const S = state(slot({ ...PCT, prog: 'off', weight: 92.5 }), [done('2026-09-01', 105, 5)])
    if (unit === 'lb') S.exUnit = { [BENCH]: { unit: 'lb', _ts: 1 } }
    S.active = { id: 'a', d: '2026-09-23', start: 1, routineIds: ['main'], routineId: 'main', name: 'Main', bw: null, cur: 0, workoutView: 'list', entries: buildSessionEntries(S, S.routines[0]).map(e => ({ ...e, rid: 'main' })) }
    useStore.setState({ S: { ...S } })
    const host = mount(<MemoryRouter><Workout /></MemoryRouter>)
    act(() => line(host).querySelector('button').click())
    const now = useStore.getState().S
    expect(now.routines[0].ex[0].weight).not.toBe(92.5)
    expect(now.active.entries[0].planned.weight).toBe(now.routines[0].ex[0].weight)
    now.active.entries[0].sets.forEach(x => { x.done = true })
    expect(routineOffers(now.active, now.routines, {}).flatMap(o => o.changes).filter(c => c.kind === 'weight')).toEqual([])
  })

  it('with progression off, keeps a weight changed in the settings and not yet saved to the routine', () => {
    const host = workout(slot({ ...PCT, prog: 'off', weight: 92.5 }), { workouts: [done('2026-09-01', 105, 5)] })
    act(() => useStore.getState().update(s => { s.active.entries[0].planned = { ...s.active.entries[0].planned, weight: 70 } }))
    act(() => line(host).querySelector('button').click())
    const now = useStore.getState().S
    expect(now.routines[0].ex[0].weight).not.toBe(92.5)
    expect(now.active.entries[0].planned.weight).toBe(70)
  })

  // The exercise's settings rebuild the entry this way (Workout.jsx): the offer reads its target.
  for (const unit of ['kg', 'lb']) it('offers the percentage changed in the settings, and nothing when untouched: ' + unit, () => {
    const S = state(slot({ ...PCT, prog: 'off', weight: 92.5 }), [done('2026-09-01', 105, 5)])
    if (unit === 'lb') S.exUnit = { [BENCH]: { unit: 'lb', _ts: 1 } }
    const [built] = buildSessionEntries(S, S.routines[0])
    const changes = entry => {
      const sets = entry.sets.map(x => ({ ...x, done: true }))
      return routineOffers({ start: 1, routineIds: ['main'], entries: [{ ...entry, id: BENCH, rid: 'main', sets }] }, S.routines, {}).flatMap(o => o.changes)
    }
    expect(changes(built).filter(c => c.loadStart)).toEqual([])
    const cfg = { ...plannedConfigOf({ ...built, id: BENCH }), id: BENCH, loadStart: { pct: 70, rm: 1 } }
    expect(changes(buildPlannedEntry(S, cfg, S.routines[0]))).toMatchObject([{ kind: 'weight', loadStart: { pct: 70, rm: 1 }, wasStart: { pct: 80, rm: 1 } }])
  })

  // What finishing would offer after "Update to", with one set added beyond the plan.
  const offersAfterUpdate = routine => {
    const host = workout(slot(PCT), { workouts: [done('2026-09-01', 105, 5)] })
    if (routine) useStore.setState({ S: { ...useStore.getState().S, routines: [{ ...useStore.getState().S.routines[0], ...routine }] } })
    act(() => line(host).querySelector('button').click())
    const now = structuredClone(useStore.getState().S)
    const sets = now.active.entries[0].sets
    sets.push({ ...sets.at(-1) })
    sets.forEach(x => { x.done = true })
    return routineOffers(now.active, now.routines, {}).flatMap(o => o.changes).map(c => c.kind)
  }

  it('still offers what the session changed once the routine has the new set', () => {
    expect(offersAfterUpdate()).toContain('sets')
  })

  it('still makes no offer for a routine edited elsewhere during the session', () => {
    expect(offersAfterUpdate({ _f: { ex: 2 } })).toEqual([])
  })

  it('under a progression rule leaves the weight, so a discarded workout does not restart it', () => {
    const host = workout(slot(PCT), { workouts: [done('2026-09-01', 105, 5)] })
    act(() => line(host).querySelector('button').click())
    expect(useStore.getState().S.routines[0].ex[0].weight).toBe(60)
  })

  it('makes no offer where the routine has the exercise twice, and it could reach the wrong one', () => {
    const S = state(slot(PCT), [done('2026-09-01', 105, 5)])
    S.routines[0].ex.push(slot(PCT))
    const entries = buildSessionEntries(S, S.routines[0]).map(e => ({ ...e, rid: 'main' })).slice(1)
    useStore.setState({ S: { ...S, active: { id: 'a', d: '2026-09-23', start: 1, routineIds: ['main'], routineId: 'main', name: 'Main', bw: null, cur: 0, workoutView: 'list', entries } } })
    const host = mount(<MemoryRouter><Workout /></MemoryRouter>)
    expect(line(host).textContent).toContain('Based on 100 kg × 5')
    expect(line(host).querySelector('button')).toBeNull()
  })

  it('does not say what rows set for the day are based on, since they are not', () => {
    const host = workout(slot(PCT))
    act(() => useStore.setState(st => { const S = structuredClone(st.S); S.active.entries[0].sessionTarget = { id: 't' }; return { S } }))
    expect(line(host).textContent).toBe('Target 110 kg')
  })

  it('says it in the preview before starting', () => {
    state(slot(PCT), [])
    previewSheet(['main'])
    const host = mount(useUI.getState().sheets.at(-1).render(() => {}))
    expect(line(host).textContent).toBe('80% of your 1RM: 92.5 kg. Target 110 kg · Based on 100 kg × 5')
    state(slot(), [])
    previewSheet(['main'])
    expect(line(mount(useUI.getState().sheets.at(-1).render(() => {})))).toBeNull()
  })
})
