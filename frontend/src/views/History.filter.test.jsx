// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { filterHistoryRows, historyRows } from './History.jsx'

const w = (id, d, entries) => ({ d, w: { id, entries } })
const all = [w('later', '2026-12-09', [{ id: '0025' }]), w('same-a', '2026-12-01', [{ id: 'other' }]),
  w('same-b', '2026-12-01', [{ id: '0025' }, { id: '0025' }]), { d: '2026-12-01', rec: {} },
  { d: '2026-12-01', act: {} }, { d: '2026-11-30', note: 'x' }, w('legacy', '2026-11-29')]

describe('history filters', () => {
  it('keeps the original rows, mixed timeline and sort when nothing is selected', () => {
    expect(filterHistoryRows(all, {})).toBe(all)
    expect(historyRows({ workouts: [], dayNotes: {} })).toEqual([])
  })
  it('includes both dates, keeps non-workout rows for dates alone and preserves ties', () => {
    expect(filterHistoryRows(all, { from: '2026-11-30', to: '2026-12-01' })).toEqual(all.slice(1, 6))
    expect(filterHistoryRows(all, { to: '2026-11-30' })).toEqual(all.slice(5))
    expect(filterHistoryRows(all, { from: '2026-12-09' })).toEqual(all.slice(0, 1))
  })
  it('matches exact workout exercise ids and combines filters with AND', () => {
    expect(filterHistoryRows(all, { exId: '0025' })).toEqual([all[0], all[2]])
    expect(filterHistoryRows(all, { exId: '0025', from: '2026-12-01', to: '2026-12-01' })).toEqual([all[2]])
    expect(filterHistoryRows(all, { exId: '0025', to: '2026-11-30' })).toEqual([])
    expect(filterHistoryRows(all, { exId: '25' })).toEqual([])
  })
})
