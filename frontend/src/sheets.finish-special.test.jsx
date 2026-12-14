// @vitest-environment happy-dom
// QA 1.4.7 (build 86): the finish summary's "Today" flattened special sets, a rest-pause set as
// "60 kg × 16" and a drop set without its drop. They now read as the set labels write them.
import { describe, expect, it } from 'vitest'
import { setsLine } from './sheets.jsx'
import { finishCompare } from './lib/finish-compare.js'
import { setLabel } from './lib/history.ts'

const rp = { w: 60, r: 16, done: true, type: 'restpause', act: true, clusters: [4, 2, 1, 1].map(r => ({ r, restSec: 15 })) }
const drop = { w: 100, r: 8, done: true, type: 'dropset', drops: [{ w: 80, r: 6 }] }
const now = (sets, target = { id: '0025', sets: 1, reps: 8, mode: 'reps' }) => ({ id: 'w1', d: '2026-12-13', start: Date.parse('2026-12-13T10:00:00'), end: Date.parse('2026-12-13T10:30:00'),
  entries: [{ id: '0025', target, sets }] })

describe('special sets on the finish summary', () => {
  it('a rest-pause set reads as its bursts, as its set label does', () => {
    const w = now([rp], { id: '0025', sets: 1, reps: 8, mode: 'reps', intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } })
    const [row] = finishCompare({ unit: 'kg', routines: [], workouts: [w], exWeights: {} }, w)
    expect(row.today).toEqual([{ w: 60, r: 16, rt: '8+4+2+1+1' }])
    expect(setsLine(row.today, 'kg')).toBe('60 kg × 8+4+2+1+1')
    expect(setLabel('0025', rp, w.entries[0].target)).toBe('60×8+4+2+1+1')
  })
  it('a drop set keeps its drops', () => {
    const w = now([drop, { w: 100, r: 7, done: true }])
    const [row] = finishCompare({ unit: 'kg', routines: [], workouts: [w], exWeights: {} }, w)
    expect(row.today[0]).toEqual({ w: 100, r: 8, drops: [{ w: 80, r: 6 }] })
    expect(setsLine(row.today, 'kg')).toBe('100 kg × 8 ↘ 80×6, 7')
    expect(setsLine([...row.today, { w: 90, r: 5 }], 'kg')).toBe('100×8 ↘ 80×6 · 100×7 · 90×5')
  })
  it('a plain set reads as it always did', () => {
    expect(setsLine([{ w: 60, r: 5 }, { w: 60, r: 9, f: true }], 'kg')).toBe('60 kg × 5, 9 F')
  })
})
