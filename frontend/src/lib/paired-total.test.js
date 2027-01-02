import { expect, it } from 'vitest'
import { buildPlannedEntry } from './session-start.js'
import { nextPrescription, weightIncrement } from './progression.ts'
import { setProfileSteps } from './exercises.ts'
import { dropGrid } from './plates.ts'

const cfg = { id: '0289', dbLoad: 'total', mode: 'reps', prog: 'linear', sets: 3, reps: 8, weight: 35 }
const rows = r => Array.from({ length: 3 }, () => ({ w: 35, r, done: true }))
const log = (sets, target = cfg) => ({ unit: 'kg', workouts: [{ id: 'w', d: '2026-01-01', entries: [{ id: cfg.id, target, sets }] }], routines: [] })

it('uses a two-bell default only for paired dumbbell totals', () => {
  expect(weightIncrement(cfg, 'kg')).toBe(5)
  expect(weightIncrement(cfg, 'lb')).toBe(10)
  expect(weightIncrement({ ...cfg, id: '0292' }, 'kg')).toBe(2.5)
  expect(weightIncrement({ ...cfg, dbLoad: 'each' }, 'kg')).toBe(2.5)
  expect(weightIncrement({ ...cfg, dbLoad: 'as' }, 'kg')).toBe(2.5)
  expect(weightIncrement({ ...cfg, inc: 1.25 }, 'kg')).toBe(1.25)
  expect(dropGrid({}, cfg)).toBe(5)
  try {
    setProfileSteps({ kg: 1 })
    expect(weightIncrement(cfg, 'kg')).toBe(1)
  } finally { setProfileSteps(null) }
})

it('respects the exercise default and the actual rack without rewriting the log', () => {
  const S = { ...log(rows(8)), dbLoad: { [cfg.id]: { mode: 'total' } } }
  const copy = structuredClone(S)
  expect(buildPlannedEntry(S, { ...cfg, dbLoad: undefined }, null).plan.weight).toBe(40)
  expect(S).toEqual(copy)
  expect(nextPrescription({ ...S, dumbbells: { kg: { weights: [17.5, 22.5] } } }, cfg).weight).toBe(45)
})

it('optionally bridges a large linear jump once, ignoring warm-ups, drops and extra sets', () => {
  const lift = { ...cfg, repsBeforeJump: true }
  const first = buildPlannedEntry(log(rows(8)), lift, null)
  expect(first.plan).toMatchObject({ weight: 35, reps: 9, kind: 'hold' })
  expect(buildPlannedEntry(log(rows(8), first.target), lift, null).plan).toMatchObject({ weight: 35, reps: 9 })
  const sets = rows(9)
  sets[2].drops = [{ w: 25, r: 3, done: true }]
  const next = buildPlannedEntry(log([{ phase: 'warmup', w: 10, r: 1, done: true }, ...sets, { w: 15, r: 1, done: true }], first.target), lift, null)
  expect(next.plan).toMatchObject({ weight: 40, reps: 8, kind: 'up' })
  expect(next.sets.filter(s => s.phase !== 'warmup').map(s => s.r)).toEqual([8, 8, 8])
  sets[2].w = 30
  expect(nextPrescription(log(sets), lift).kind).toBe('hold')
  expect(nextPrescription(log(rows(8).map(s => ({ ...s, w: 50 }))), lift).weight).toBe(55)
})
