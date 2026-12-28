// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { it, expect, vi } from 'vitest'
import CircuitPlayer from '../components/CircuitPlayer.jsx'
import { setLabel } from '../lib/history.ts'
import RoutineEdit, { reorderRoutineUnit } from './RoutineEdit.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useCircuit } from '../store/useCircuit.js'
import { buildSessionEntries } from '../lib/session-start.js'
import { restoreRegular, lockCues, runStep, runResult, plannedLength, PREP_SEC, defaultCircuit, cleanCircuit, tickRun, startRun } from '../lib/circuit.js'
import { cueWords } from '../lib/circuit-copy.js'
import { buildCues } from '../lib/rest-alert.js'

it('creates a run/walk routine and logs all ten pairs including the final walk', () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.setSystemTime(1000000)
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'r1', name: 'Morning', ex: [] }]
  S.sound = false
  S.spokenCues = false
  useStore.setState({ S, user: null })
  const host = document.createElement('div')
  const root = createRoot(host)
  const state = () => useStore.getState().S
  const click = text => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text)).click())
  try {
    act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
    click('Custom run/walk')
    expect(state().routines[0].ex).toHaveLength(0)
    act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
    expect(host.textContent).toContain('30:00')
    click('Save')
    const routine = state().routines[0]
    expect(routine.ex.map(x => [x.id, x.min, x.sets])).toEqual([['0685', 1, 10], ['2258', 2, 10]])
    const entries = buildSessionEntries(state(), routine)
    useStore.setState({ S: { ...state(), active: { id: 'w', entries, routineId: 'r1', cur: 0, start: Date.now() } } })
    const c = () => useCircuit.getState()
    c().openAt(0)
    c().start()
    const run = c().run
    expect(plannedLength(run.cfg, run.stations)).toBe(1800)
    const plan = lockCues(run, cueWords, String)
    expect(buildCues(plan.cues)).toHaveLength(20)
    expect(plan.cues.at(-1).dt).toBe(1800000)
    const at = sec => { vi.setSystemTime(1000000 + (PREP_SEC + sec) * 1000); c().tick() }
    at(0)
    expect(runStep(c().run).phase).toBe('run')
    at(60)
    expect(runStep(c().run).phase).toBe('walk')
    at(1799)
    expect(runStep(c().run)).toMatchObject({ phase: 'walk', r: 9 })
    at(1800)
    expect(runResult(c().run)).toMatchObject({ ended: 'done', rounds: 10, sec: 1800, roundTimes: Array(10).fill(180) })
    expect(state().active.entries.map(e => e.sets.filter(s => s.done).map(s => s.min))).toEqual([Array(10).fill(1), Array(10).fill(2)])
  } finally {
    act(() => root.unmount())
    useCircuit.getState().reset()
    useUI.getState().closeAll()
    vi.useRealTimers()
  }
})

it('preserves custom seconds and rounds across reload and ignores old round rest', () => {
  const cfg = cleanCircuit({ ...defaultCircuit('runwalkCustom'), work: 45, walk: 75, rounds: 3 })
  const stations = [{ id: '2258' }, { id: '0685' }]
  const run = startRun({ cfg, stations, unit: [0, 1], roundRest: 20 }, 0)
  const result = tickRun(JSON.parse(JSON.stringify(run)), (PREP_SEC + 360) * 1000).run
  expect(result.log.map(e => e.m)).toEqual([1, 0, 1, 0, 1, 0])
  expect(runResult(result)).toMatchObject({ sec: 360, rounds: 3, ended: 'done' })
})

it('adds, moves and runs an independent block in a mixed routine with existing cardio', () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.setSystemTime(1000000)
  const original = [{ id: '0025', sets: 3, reps: 8, weight: 20 }, { id: '0685', sets: 1, min: 12, speed: 8 }]
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'r1', name: 'Mixed', ex: structuredClone(original) }]
  S.sound = S.spokenCues = false
  useStore.setState({ S, user: null })
  const state = () => useStore.getState().S
  const host = document.createElement('div')
  const root = createRoot(host)
  const routine = () => state().routines[0]
  try {
    act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent.includes('Add run/walk intervals')).click())
    expect(routine().ex).toEqual(original)
    act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
    const toggle = name => act(() => host.querySelector('[aria-label="' + name + '"]').click())
    toggle('Warm-up walk')
    expect(host.textContent).toContain('35:00')
    toggle('Cool-down walk')
    expect(host.textContent).toContain('40:00')
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Save').click())
    const copy = JSON.parse(JSON.stringify(routine()))
    expect(copy.ex.slice(0, 2)).toEqual(original)
    expect(copy.ex.slice(2).map(x => x.sets)).toEqual([10, 12])
    expect(reorderRoutineUnit(copy.ex, 3, 1)).toBe(true)
    expect(copy.ex.map(e => e.id)).toEqual(['0025', '0685', '2258', '0685'])
    const entries = buildSessionEntries(state(), copy)
    const walks = [5, ...Array(10).fill(2), 5]
    expect(entries[2].sets.map(s => s.min)).toEqual(walks)
    const untouched = JSON.stringify([entries[0], entries[3]])
    useStore.setState({ S: { ...state(), active: { id: 'mix', entries, routineId: 'r1', cur: 1, start: Date.now() } } })
    const c = () => useCircuit.getState()
    c().openAt(1)
    c().start()
    const run = c().run
    const plan = lockCues(run, cueWords, String)
    expect(plan.title).toBe('Warm-up walk')
    expect(plan.cues.at(-2).title).toBe('Cool-down walk')
    expect(plan.cues.at(-1).dt).toBe(2400000)
    const at = sec => { vi.setSystemTime(1000000 + (PREP_SEC + sec) * 1000); c().tick() }
    at(0)
    expect(runStep(c().run).phase).toBe('warmWalk')
    at(300)
    expect(runStep(c().run).phase).toBe('run')
    at(2100)
    expect(runStep(c().run).phase).toBe('coolWalk')
    at(2400)
    expect(runResult(c().run)).toMatchObject({ sec: 2400, rounds: 10, ended: 'done', roundTimes: Array(10).fill(180) })
    const saved = state().active.entries
    expect(JSON.stringify([saved[0], saved[3]])).toEqual(untouched)
    expect(saved[2].sets.filter(s => s.done).map(s => s.min)).toEqual(walks)
    expect(saved[1].sets.filter(s => s.done).map(s => s.min)).toEqual(Array(10).fill(1))
  } finally {
    act(() => root.unmount())
    useCircuit.getState().reset()
    useUI.getState().closeAll()
    vi.useRealTimers()
  }
})

it.each([[0, 0], [45, 0], [0, 70], [45, 70]])('handles %i warm-up and %i cool-down seconds across 50 pairs', (warmWalk, coolWalk) => {
  const cfg = { ...defaultCircuit('runwalkCustom'), warmWalk, coolWalk, rounds: 50, work: 15, walk: 30 }
  const stations = [{ id: '0685' }, { id: '2258' }]
  const run = startRun({ cfg, stations, unit: [0, 1] }, 0)
  const sec = warmWalk + 2250 + coolWalk
  expect(plannedLength(cfg, stations)).toBe(sec)
  expect(buildCues(lockCues(run, cueWords, String).cues).at(-1).dt).toBe(sec * 1000)
  const result = tickRun(run, (PREP_SEC + sec) * 1000).run
  expect(runResult(result)).toMatchObject({ sec, rounds: 50, ended: 'done' })
})

it('keeps a saved 1.4.7 schedule unchanged', () => {
  const old = { mode: 'intervals', program: 'runwalkCustom', work: 50, walk: 80, rounds: 7 }
  expect(cleanCircuit(old)).toEqual({ ...old, warmWalk: 0, coolWalk: 0 })
  expect(plannedLength(old, [{ id: '0685' }, { id: '2258' }])).toBe(910)
})

function renderRoutine(ex) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const S = structuredClone(DEF)
  S.routines = [{ id: 'r1', name: 'Intervals', ex }]
  useStore.setState({ S, user: null })
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
  return {
    host,
    state: () => useStore.getState().S,
    click: text => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text)).click()),
    sheet: () => act(() => root.render(useUI.getState().sheets.at(-1).render(() => {}))),
    player: () => act(() => root.render(<CircuitPlayer />)),
    close: () => {
      act(() => root.unmount())
      useCircuit.getState().reset()
      useUI.getState().closeAll()
    },
  }
}

it('restores the original minutes or their absence after converting to intervals', () => {
  const original = [{ id: '0685', min: 20, sets: 1 }, { id: '2258', sets: 2 }]
  const ui = renderRoutine(structuredClone(original))
  try {
    ui.click('Custom run/walk')
    ui.sheet()
    ui.click('Save')
    const saved = JSON.parse(JSON.stringify(ui.state().routines[0].ex))
    expect(saved.map(e => e.min)).toEqual([1, 2])
    expect(restoreRegular(saved)).toEqual(original)
  } finally { ui.close() }
})

it('leaves the live routine untouched if a different exercise arrived while the sheet was open', () => {
  const ui = renderRoutine([{ id: '0685', sets: 1 }])
  try {
    ui.click('Custom run/walk')
    ui.sheet()
    const changed = [{ id: '0685', sets: 1 }, { id: '0025', sets: 3 }]
    act(() => useStore.setState({ S: { ...ui.state(), routines: [{ id: 'r1', ex: structuredClone(changed) }] } }))
    ui.click('Save')
    expect(ui.state().routines[0].ex).toEqual(changed)
  } finally { ui.close() }
})

it('blocks linking into either end of a custom pair and ignores an invalid three-member group', () => {
  const cfg = defaultCircuit('runwalkCustom')
  const pair = ['0685', '2258'].map(id => ({ id, sets: 10, sg: 'pair', sgCircuit: cfg }))
  const other = { id: '0685', sets: 1, min: 12 }
  const ui = renderRoutine([other, ...pair, { ...other }])
  try {
    const links = [...ui.host.querySelectorAll('button.re-link')]
    expect(links.map(b => b.disabled)).toEqual([true, false, true])
    const invalid = { id: 'bad', ex: [...pair, { ...other, sg: 'pair', sgCircuit: cfg }] }
    const entries = buildSessionEntries(ui.state(), invalid)
    expect(entries[2].sets.map(s => s.min)).toEqual([12])
  } finally { ui.close() }
})

it('finds walk-first history while previewing run first and logs 50 short pairs exactly', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000000)
  const cfg = { ...defaultCircuit('runwalkCustom'), work: 15, walk: 30, rounds: 50 }
  const ids = ['2258', '0685']
  const ui = renderRoutine(ids.map(id => ({ id, mode: 'cardio', sets: 50, sg: 'pair', sgCircuit: cfg })))
  try {
    const entries = buildSessionEntries(ui.state(), ui.state().routines[0])
    expect(entries[1].sets[0].min).toBe(0.25)
    const active = { id: 'w', entries, routineId: 'r1', cur: 0, start: Date.now() }
    const workouts = [{ id: 'prev', circuits: [{ ids, cfg, mode: 'intervals', sec: 777 }] }]
    act(() => useStore.setState({ S: { ...ui.state(), sound: false, spokenCues: false, active, workouts } }))
    useCircuit.getState().openAt(0)
    ui.player()
    expect(ui.host.textContent).toContain('Last time:')
    expect(ui.host.textContent).toContain('12:57')
    expect(ui.host.querySelector('.cp-st-s').textContent).toBe('0:15')
    act(() => useCircuit.getState().start())
    const run = useCircuit.getState().run
    vi.setSystemTime(run.startedAt + (PREP_SEC + 2250) * 1000)
    act(() => useCircuit.getState().tick())
    expect(runResult(useCircuit.getState().run)).toMatchObject({ ended: 'done', rounds: 50, sec: 2250 })
    const saved = ui.state().active.entries
    expect(saved.flatMap(e => e.sets).filter(s => s.done).reduce((n, s) => n + s.min, 0)).toBe(37.5)
    expect(setLabel('0685', saved[1].sets[0], saved[1].target)).toContain('0:15')
  } finally { ui.close(); vi.useRealTimers() }
})
