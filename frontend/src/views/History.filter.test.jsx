// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { registerExerciseAliases } from '../lib/exercise-aliases.js'
import { filterHistoryRows, historyExerciseOptions, historyRows } from './History.jsx'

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


afterEach(() => registerExerciseAliases({}))

describe('history exercise selector labels and search', () => {
  it('distinguishes two missing custom exercises and uses the latest retained name', () => {
    const rows = [w('latest', '2026-12-09', [{ id: 'deleted-a' }, { id: 'deleted-b', n: 'Élévation B' }]),
      w('older', '2026-12-02', [{ id: 'deleted-a', n: 'Presse A' }]),
      w('oldest', '2026-12-01', [{ id: 'deleted-a', n: 'Ancien A' }])]
    const options = historyExerciseOptions(rows)
    expect(options).toHaveLength(2)
    expect(options.find(o => o.value === 'deleted-a')).toMatchObject({ label: 'Presse A', words: expect.stringContaining('presse a') })
    expect(options.find(o => o.value === 'deleted-b')).toMatchObject({ label: 'Élévation B', words: expect.stringContaining('elevation b') })
    expect(filterHistoryRows(rows, { exId: 'deleted-b' })).toEqual([rows[0]])
  })

  it('searches the displayed alias, other aliases and the original exercise name', () => {
    registerExerciseAliases({ '0025': ['Viking', 'Brustpresse'] }, { '0025': 'Viking' })
    const [option] = historyExerciseOptions([w('today', '2026-12-09', [{ id: '0025', n: 'Not the current name' }])])
    expect(option.label).toBe('Viking')
    for (const word of ['viking', 'brustpresse', 'bench press']) expect(option.words).toContain(word)
    expect(option.words).not.toContain('not the current name')
  })
})
