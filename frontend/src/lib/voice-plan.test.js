import { describe, expect, it } from 'vitest'
import { dayJob, dayJobLine, finishStory } from './voice-plan.js'
import { plannedOf } from './progression.js'

const BENCH = '0025'
const NOW = Date.parse('2026-11-18T18:50:00')
const CFG = { id: BENCH, sets: 3, reps: 8, weight: 80, prog: 'linear', restSec: 150 }
const OHP = { id: 'ohp', sets: 3, reps: 8, weight: 40, prog: 'linear', restSec: 120 }

const pastW = (cfg, w, reps, d = '2026-11-11') => ({
  id: 'w-' + d, d, start: Date.parse(d + 'T18:00:00'), end: Date.parse(d + 'T19:00:00'), routineIds: ['push'], prs: [],
  entries: [{ id: cfg.id, rid: 'push', target: { ...cfg, weight: w }, planned: plannedOf(cfg), sets: reps.map((r, j) => ({ w, r, done: true, at: Date.parse(d + 'T18:00:00') + j * 6e4 })) }]
})

describe('dayJob and finishStory (voice-plan)', () => {
  it('picks the first exercise moving up today', () => {
    const S = {
      unit: 'kg', routines: [{ id: 'push', name: 'Push', ex: [CFG, OHP] }],
      customEx: [{ id: 'ohp', n: 'Overhead press' }],
      workouts: [pastW(CFG, 80, [8, 8, 7]), pastW(OHP, 40, [8, 8, 8])],
      active: {
        id: 'a1', d: '2026-11-18', routineIds: ['push'],
        entries: [
          { id: BENCH, rid: 'push', target: { ...CFG, weight: 80 }, planned: plannedOf(CFG), sets: [{ w: 80, r: 8 }, { w: 80, r: 8 }, { w: 80, r: 8 }] },
          { id: 'ohp', rid: 'push', target: { ...OHP, weight: 42.5 }, planned: plannedOf(OHP), sets: [{ w: 42.5, r: 8 }, { w: 42.5, r: 8 }, { w: 42.5, r: 8 }] },
        ]
      }
    }
    expect(dayJob(S)).toMatchObject({ idx: 1, id: 'ohp', name: 'Overhead press', up: true, weight: 42.5 })
    expect(dayJobLine(S)).toBe('Overhead press moves up to 42.5 kilos today.')
  })

  it('falls back to the main lift and recalls a short set when holding', () => {
    const S = {
      unit: 'kg', routines: [{ id: 'push', name: 'Push', ex: [CFG] }],
      workouts: [pastW(CFG, 80, [8, 8, 7])],
      active: {
        id: 'a1', d: '2026-11-18', routineIds: ['push'],
        entries: [{ id: BENCH, rid: 'push', target: { ...CFG, weight: 80 }, planned: plannedOf(CFG), sets: [{ w: 80, r: 8 }, { w: 80, r: 8 }, { w: 80, r: 8 }] }]
      }
    }
    expect(dayJob(S)).toMatchObject({ idx: 0, id: BENCH, up: false, memory: { kind: 'shortLast', reps: 7 } })
    expect(dayJobLine(S)).toBe('Main lift today: Barbell bench press at 80 kilos. Last time a set stopped at 7.')
  })

  it('does not treat a deload entry as moving up', () => {
    const S = {
      unit: 'kg', routines: [{ id: 'push', name: 'Push', ex: [CFG] }],
      workouts: [pastW(CFG, 70, [8, 8, 8])],
      active: {
        id: 'a1', d: '2026-11-18', routineIds: ['push'],
        entries: [{ id: BENCH, rid: 'push', target: { ...CFG, weight: 75, deload: true }, planned: { kind: 'deload' }, sets: [{ w: 75, r: 8 }, { w: 75, r: 8 }, { w: 75, r: 8 }] }]
      }
    }
    expect(dayJob(S)?.up).toBe(false)
  })

  it('summarizes work sets hit and answers the job at finish', () => {
    const S = {
      unit: 'kg', routines: [{ id: 'push', name: 'Push', ex: [CFG] }],
      workouts: [pastW(CFG, 80, [8, 8, 7])],
    }
    const wHit = {
      id: 'a1', d: '2026-11-18', end: NOW, routineIds: ['push'],
      entries: [{ id: BENCH, rid: 'push', target: { ...CFG, weight: 80 }, planned: plannedOf(CFG), sets: [{ w: 80, r: 8, done: true }, { w: 80, r: 8, done: true }, { w: 80, r: 8, done: true }] }]
    }
    expect(finishStory(S, wHit)).toBe('Every work set on target. Barbell bench press moves to 82.5 kilos next time.')

    const wShort = {
      id: 'a1', d: '2026-11-18', end: NOW, routineIds: ['push'],
      entries: [{ id: BENCH, rid: 'push', target: { ...CFG, weight: 80 }, planned: plannedOf(CFG), sets: [{ w: 80, r: 8, done: true }, { w: 80, r: 8, done: true }, { w: 80, r: 6, done: true }] }]
    }
    expect(finishStory(S, wShort)).toBe('2 of 3 work sets on target. Barbell bench press stays at 80 kilos next time.')
  })
})
