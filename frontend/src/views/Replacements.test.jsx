// @vitest-environment happy-dom
// The reconciliation surface (views/Replacements.jsx): the two versions of a session two
// devices logged differently, side by side, and the one choice that settles it.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const T = 1_800_000_000_000
const session = (id, over = {}) => ({
  id, d: '2026-03-03', start: T, end: T + 3600000, name: 'Bench',
  entries: [{ id: '0028', sets: [{ w: 100, r: 5, done: true }] }],
  _ts: T, ...over,
})

const mocks = vi.hoisted(() => {
  const state = { S: null, resolved: [] }
  state.snapshot = () => ({
    S: state.S,
    resolveReplacementConflict: (target, key) => { state.resolved.push([target, key]); return true },
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore }
})

import Replacements, { differenceFields, versionsOf } from './Replacements.jsx'

let host, root
const render = () => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root.render(<MemoryRouter><Replacements /></MemoryRouter>) })
  return host
}

beforeEach(() => {
  mocks.S = { unit: 'kg', workouts: [], replaceLineage: {}, replaceConflicts: {} }
  mocks.resolved = []
})

// Review of PR #269: a choice a later replacement superseded was labelled kept and could not be
// made again.
// Review of PR #269: two versions that differ only in what the circuit scored read as
// "No differences" with empty columns.
describe('the circuit result is part of what differs', () => {
  it('shows the scores of two versions that differ only there', () => {
    const withCircuit = (extra) => session('B', { circuits: [{ mode: 'amrap', ids: ['0028'], rounds: 3, extra }] })
    mocks.S = {
      unit: 'kg', workouts: [], replaceLineage: {}, replaceConflicts: {
        A: { target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null, versions: [
          { key: 'B', at: T + 1000, workout: withCircuit(2) },
          { key: 'C', at: T + 2000, workout: { ...withCircuit(8), id: 'C' } },
        ] },
      } }
    const h = render()
    expect(h.textContent).not.toContain('No differences')
    expect(h.textContent).toContain('Circuit')
    expect(h.textContent).toContain('+2')
    expect(h.textContent).toContain('+8')
  })
})

describe('circuit details distinguish otherwise equal scores', () => {
  it.each([
    [{ ids: ['custom-second'] }, 'First station', 'Second station'],
    [{ roundTimes: [75] }, 'Round 1 1:00', 'Round 1 1:15'],
    [{ sec: 100 }, 'Duration 1:30', 'Duration 1:40'],
  ])('marks the changed detail for %j', (change, first, second) => {
    const circuit = { mode: 'amrap', ids: ['custom-first'], rounds: 1, extra: 2, roundTimes: [60], sec: 90 }
    const withCircuit = (id, data) => session(id, { circuits: [data] })
    mocks.S.customEx = [
      { id: 'custom-first', n: 'First station' },
      { id: 'custom-second', n: 'Second station' },
    ]
    mocks.S.replaceConflicts.A = {
      target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null,
      versions: [
        { key: 'B', at: T, workout: withCircuit('B', circuit) },
        { key: 'C', at: T + 1, workout: withCircuit('C', { ...circuit, ...change }) },
      ],
    }

    const columns = render().querySelectorAll('.repl-col')
    expect(columns[0].querySelector('.repl-row.differs .repl-val')?.textContent).toContain(first)
    expect(columns[1].querySelector('.repl-row.differs .repl-val')?.textContent).toContain(second)
  })
})

describe('a superseded choice is offered again', () => {
  it('shows the button instead of the kept label', () => {
    mocks.S = {
      unit: 'kg',
      workouts: [session('D', { _ts: T + 30000 })],
      replaceLineage: { B: { replaces: 'A', at: T + 1000 }, D: { replaces: 'B', at: T + 30000 } },
      replaceConflicts: { A: { target: 'A', at: T + 1000, winner: 'B', kept: 'B', resolvedAt: T + 5000, versions: [
        { key: 'B', at: T + 1000, workout: session('B') },
        { key: 'D', at: T + 30000, workout: session('D', { _ts: T + 30000 }) },
      ] } },
    }
    const h = render()
    expect(h.querySelectorAll('.repl-col')).toHaveLength(2)
    expect(h.querySelector('.repl-kept')).toBeNull()
    expect(h.textContent).toContain('Keep this version')
  })
})

it('offers a new choice when the previously kept workout was deleted', () => {
  mocks.S.replaceLineage = {
    B: { replaces: 'A', at: T + 1000 },
    C: { replaces: 'A', at: T + 2000 },
  }
  mocks.S.deleted = { workouts: { B: T + 4000 } }
  mocks.S.replaceConflicts.A = {
    target: 'A', at: T + 2000, winner: 'B', kept: 'B', resolvedAt: T + 3000,
    versions: [
      { key: 'B', at: T + 1000, workout: session('B') },
      { key: 'C', at: T + 2000, workout: session('C') },
    ],
  }

  const h = render()
  expect(h.querySelector('.repl-done')).toBeNull()
  expect(h.querySelector('.repl-kept')).toBeNull()
  expect(h.querySelector('[data-repl-version="B"] button')?.textContent).toBe('Keep this version')
})

describe('the reconciliation surface', () => {
  it('says there is nothing to reconcile when there is nothing to reconcile', () => {
    const h = render()
    expect(h.textContent).toContain('There is nothing to reconcile.')
  })

  it('shows the two versions side by side and what differs between them', () => {
    mocks.S = {
      unit: 'kg', workouts: [], replaceLineage: {}, replaceConflicts: {
        A: {
          target: 'A', at: T, winner: 'C', kept: null, resolvedAt: null,
          versions: [
            { key: 'C', at: T + 2000, workout: session('C', { entries: [{ id: '0028', sets: [{ w: 80, r: 3, done: true }] }] }) },
            { key: 'B', at: T + 1000, workout: session('B') },
          ],
        },
      } }
    const h = render()
    const cols = h.querySelectorAll('.repl-col')
    expect(cols).toHaveLength(2)
    expect(h.textContent).toContain('Exercises')
    expect(h.querySelectorAll('.repl-row.differs').length).toBeGreaterThan(0)
  })

  it.each([
    ['logged machine brand', 'Life Fitness', 'Technogym',
      { brand: 'Life Fitness' }, { brand: 'Technogym' }],
    ['logged dumbbell load meaning', '20 each', '20 total',
      { target: { dbLoad: 'each' } }, { target: { dbLoad: 'total' } }],
  ])('shows and highlights the %s in both choices', (_field, first, second, a, b) => {
    const workout = (key, fields) => session(key, {
      entries: [{ id: '0289', sets: [{ w: 20, r: 8, done: true }], ...fields }],
    })
    mocks.S.replaceConflicts.A = {
      target: 'A', at: T, winner: 'B', kept: null, resolvedAt: null,
      versions: [
        { key: 'B', at: T, workout: workout('B', a) },
        { key: 'C', at: T + 1, workout: workout('C', b) },
      ],
    }
    const columns = render().querySelectorAll('.repl-col')
    expect(columns[0].querySelector('.repl-row.differs .repl-val')?.textContent).toContain(first)
    expect(columns[1].querySelector('.repl-row.differs .repl-val')?.textContent).toContain(second)
  })

  it('keeps the version the person chose, in one atomic call', () => {
    mocks.S = {
      unit: 'kg', workouts: [], replaceLineage: {}, replaceConflicts: {
        A: {
          target: 'A', at: T, winner: 'C', kept: null, resolvedAt: null,
          versions: [
            { key: 'C', at: T + 2000, workout: session('C') },
            { key: 'B', at: T + 1000, workout: session('B') },
          ],
        },
      } }
    const h = render()
    const buttons = [...h.querySelectorAll('button')].filter(b => b.textContent.includes('Keep this version'))
    expect(buttons).toHaveLength(2)
    act(() => { buttons[0].click() })
    expect(mocks.resolved).toEqual([['A', 'C']])
  })

  it('marks the version that was kept and offers no second button for it', () => {
    mocks.S = {
      unit: 'kg', workouts: [], replaceLineage: {}, replaceConflicts: {
        A: {
          target: 'A', at: T, winner: 'C', kept: 'C', resolvedAt: T + 5000,
          versions: [
            { key: 'C', at: T + 2000, workout: session('C') },
            { key: 'B', at: T + 1000, workout: session('B') },
          ],
        },
      } }
    const h = render()
    expect(h.querySelector('.repl-kept').textContent).toBe('Kept')
    const buttons = [...h.querySelectorAll('button')].filter(b => b.textContent.includes('Keep this version'))
    expect(buttons).toHaveLength(1)
  })

  it('says so when the records are over their limit, and deletes nothing', () => {
    const conflicts = {}
    for (let i = 0; i < 400; i++) {
      conflicts['t' + i] = { target: 't' + i, at: T, winner: 'B', kept: null, resolvedAt: null, versions: [{ key: 'B', at: T, workout: session('B') }, { key: 'C', at: T + 1, workout: session('C', { note: 'other' }) }] }
    }
    mocks.S = { unit: 'kg', workouts: [], replaceLineage: {}, replaceConflicts: conflicts }
    const h = render()
    expect(h.textContent).toContain('over their limit')
    expect(h.querySelectorAll('.repl-card').length).toBe(400)
  })
})

describe('the differences it shows', () => {
  const photo = hash => ({ kind: 'image', hash, mime: 'image/webp', size: 100, width: 8, height: 6, at: 1 })
  // What the media row of one column says.
  const mediaValue = col => [...col.querySelectorAll('.repl-row')]
    .find(r => r.querySelector('.repl-lbl')?.textContent === 'Photos and videos')
    ?.querySelector('.repl-val')?.textContent
  // What the exercises row of one column says.
  const exerciseValue = col => [...col.querySelectorAll('.repl-row')]
    .find(r => r.querySelector('.repl-lbl')?.textContent === 'Exercises')
    ?.querySelector('.repl-val')?.textContent
  const record = (versions) => ({
    unit: 'kg', workouts: [], replaceLineage: {},
    replaceConflicts: { A: { target: 'A', at: T, winner: 'C', kept: null, resolvedAt: null, versions } },
  })

  it('shows two versions with the same number of different photos as different', () => {
    // A count alone reads "1" on both sides and hides the difference: the person cannot tell
    // which of the two photos is theirs.
    mocks.S = record([
      { key: 'C', at: T + 2000, workout: session('C', { media: [photo('a'.repeat(64))] }) },
      { key: 'B', at: T + 1000, workout: session('B', { media: [photo('b'.repeat(64))] }) },
    ])
    const h = render()
    const values = [...h.querySelectorAll('.repl-col')].map(c => mediaValue(c))
    expect(values).toHaveLength(2)
    expect(values[0]).not.toEqual(values[1])
    expect(values[0]).toContain('a'.repeat(6))
    expect(values[1]).toContain('b'.repeat(6))
    expect(h.querySelectorAll('.repl-row.differs').length).toBeGreaterThan(0)
  })

  it('shows the form video of a set as well as the photo of the session', () => {
    mocks.S = record([
      { key: 'C', at: T + 2000, workout: session('C') },
      { key: 'B', at: T + 1000, workout: session('B', {
        entries: [{ id: '0028', sets: [{ w: 100, r: 5, done: true, media: [{ kind: 'video', hash: 'c'.repeat(64), mime: 'video/mp4', size: 10, width: 8, height: 6, at: 1 }] }] }],
      }) },
    ])
    const h = render()
    const values = [...h.querySelectorAll('.repl-col')].map(c => mediaValue(c))
    expect(values[1]).toContain('c'.repeat(6))
    expect(values[0]).not.toEqual(values[1])
  })

  it('shows the note of an exercise and the note of a set', () => {
    // The comparison counts both notes, so the surface has to show them: two versions that
    // differ only in a note otherwise read alike and the person cannot tell them apart.
    mocks.S = record([
      { key: 'C', at: T + 2000, workout: session('C', {
        entries: [{ id: '0028', note: 'felt heavy', sets: [{ w: 100, r: 5, done: true, note: 'last set shaky' }] }],
      }) },
      { key: 'B', at: T + 1000, workout: session('B', {
        entries: [{ id: '0028', note: 'felt light', sets: [{ w: 100, r: 5, done: true, note: 'last set steady' }] }],
      }) },
    ])
    const h = render()
    expect(h.textContent).toContain('felt heavy')
    expect(h.textContent).toContain('felt light')
    expect(h.textContent).toContain('last set shaky')
    expect(h.textContent).toContain('last set steady')
    expect(h.querySelectorAll('.repl-row.differs').length).toBeGreaterThan(0)
  })

  it('shows a mode difference even when the saved numbers are identical', () => {
    const row = { w: 100, r: 5, sec: 30, done: true }
    const edit = (id, mode) => session(id, {
      entries: [{ id: '0028', target: { mode: 'time' }, sets: [{ ...row, mode }] }],
    })
    mocks.S = record([
      { key: 'B', at: T + 1000, workout: edit('B', 'reps') },
      { key: 'C', at: T + 2000, workout: edit('C', 'time') },
    ])
    const h = render()
    expect(h.querySelector('[data-repl-version="B"] .repl-row.differs .repl-val')?.textContent || '').toContain('100×5')
    expect(h.querySelector('[data-repl-version="C"] .repl-row.differs .repl-val')?.textContent || '').toContain('0:30')
  })

  it('shows which completed load was a missed attempt', () => {
    const row = { w: 100, done: true }
    mocks.S = record([
      { key: 'B', at: T + 1000, workout: session('B', { entries: [{ id: '0028', sets: [row] }] }) },
      { key: 'C', at: T + 2000, workout: session('C', { entries: [{ id: '0028', sets: [{ ...row, r: 0 }] }] }) },
    ])
    const h = render()
    const missed = h.querySelector('[data-repl-version="C"] .repl-row.differs .repl-val')
    expect(missed?.textContent || '').toContain('Missed')
    expect(h.querySelector('[data-repl-version="B"] .repl-row.differs .repl-val').textContent).not.toContain('Missed')
  })

  it.each([
    ['single set', { done: true }, { done: false }, 'Completed', 'Planned'],
    ['split set', { done: false, sides: { L: { w: 100, r: 5, done: true }, R: { w: 100, r: 5, done: false } } },
      { done: false, sides: { L: { w: 100, r: 5, done: false }, R: { w: 100, r: 5, done: true } } },
      'L Completed, R Planned', 'L Planned, R Completed'],
  ])('highlights differences in completion for a %s', (_kind, first, second, firstLabel, secondLabel) => {
    const withSet = (id, status) => session(id, {
      entries: [{ id: '0028', sets: [{ w: 100, r: 5, ...status }] }],
    })
    mocks.S = record([
      { key: 'B', at: T + 1000, workout: withSet('B', first) },
      { key: 'C', at: T + 2000, workout: withSet('C', second) },
    ])
    const h = render()
    expect(h.querySelector('[data-repl-version="B"] .repl-row.differs .repl-val')?.textContent).toContain(firstLabel)
    expect(h.querySelector('[data-repl-version="C"] .repl-row.differs .repl-val')?.textContent).toContain(secondLabel)
  })

  it('shows and highlights the existing failure mark when that is the only difference', () => {
    const set = { w: 100, r: 5, done: true }
    mocks.S = record([
      { key: 'C', at: T + 2000, workout: session('C', { entries: [{ id: '0028', sets: [set] }] }) },
      { key: 'B', at: T + 1000, workout: session('B', { entries: [{ id: '0028', sets: [{ ...set, failure: true }] }] }) },
    ])
    const h = render()
    const normal = h.querySelector('[data-repl-version="C"] .repl-row.differs .repl-val')
    const failure = h.querySelector('[data-repl-version="B"] .repl-row.differs .repl-val')
    expect(normal).not.toBeNull()
    expect(failure.textContent).toBe(normal.textContent + ' F')
  })

  it.each([
    [{ tag: 'red' }, { tag: 'blue' }, 'Red', 'Blue'],
    [{ tempo: '3-1-X-0' }, { tempo: '1-1-1-0' }, 'Tempo 3-1-X-0', 'Tempo 1-1-1-0'],
  ])('shows a changed set annotation for %j', (before, after, first, second) => {
    const withSet = (id, fields) => session(id, {
      entries: [{ id: '0028', sets: [{ w: 100, r: 5, done: true, ...fields }] }],
    })
    mocks.S = record([
      { key: 'B', at: T + 1000, workout: withSet('B', before) },
      { key: 'C', at: T + 2000, workout: withSet('C', after) },
    ])
    const h = render()
    const read = id => h.querySelector('[data-repl-version="' + id + '"] .repl-row.differs .repl-val')
    expect(read('B')).not.toBeNull()
    expect(read('B').textContent).toContain(first)
    expect(read('C').textContent).toContain(second)
  })

  it('shows the sets as they were logged, the drops of a drop set and all', () => {
    // The comparison reads the canonical form, in which a drop set's drops are tuples. A label
    // built from that reads "100x5" for two versions that differ in their drops, so the person
    // cannot tell which one is theirs.
    const drop = (drops) => ({ w: 100, r: 5, done: true, type: 'dropset', drops })
    mocks.S = record([
      { key: 'C', at: T + 2000, workout: session('C', { entries: [{ id: '0028', sets: [drop([{ w: 80, r: 5 }, { w: 60, r: 5 }])] }] }) },
      { key: 'B', at: T + 1000, workout: session('B', { entries: [{ id: '0028', sets: [drop([{ w: 80, r: 5 }])] }] }) },
    ])
    const h = render()
    const values = [...h.querySelectorAll('.repl-col')].map(exerciseValue)
    expect(values[0]).toContain('↘')
    expect(values[0]).not.toEqual(values[1])
    expect(h.querySelectorAll('.repl-row.differs').length).toBeGreaterThan(0)
  })

  it('shows the gym a version was trained at', () => {
    mocks.S = {
      ...record([
        { key: 'C', at: T + 2000, workout: session('C', { gym: 'g2' }) },
        { key: 'B', at: T + 1000, workout: session('B', { gym: 'g1' }) },
      ]),
      equipProfiles: [{ id: 'g1', name: 'Home gym' }, { id: 'g2', name: 'City gym' }],
    }
    const h = render()
    expect(h.textContent).toContain('Gym')
    expect(h.textContent).toContain('Home gym')
    expect(h.textContent).toContain('City gym')
    expect(h.querySelectorAll('.repl-row.differs').length).toBeGreaterThan(0)
  })
})

describe('the comparison itself', () => {
  it('names what differs between two versions, and nothing else', () => {
    expect(differenceFields(session('A'), session('B', { _ts: T + 1 }))).toEqual([])
    expect(differenceFields(session('A'), session('B', { note: 'knee' }))).toEqual(['note'])
    expect(differenceFields(session('A'), session('B', { d: '2026-03-04' }))).toEqual(['day'])
    expect(differenceFields(session('A'), session('B', { entries: [{ id: '0028', sets: [{ w: 60, r: 3, done: true }] }] }))).toEqual(['exercises'])
    expect(differenceFields(session('A'), session('B', { gym: 'g1' }))).toEqual(['gym'])
  })

  it('reads one version per key, the latest of them', () => {
    const versions = versionsOf({ versions: [
      { key: 'B', at: 10, workout: session('B') },
      { key: 'B', at: 20, workout: session('B', { note: 'newer' }) },
      { key: 'C', at: 15, workout: session('C') },
    ] })
    expect(versions).toHaveLength(2)
    expect(versions.find(v => v.key === 'B').at).toBe(20)
  })
})
