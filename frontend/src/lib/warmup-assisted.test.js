import { describe, expect, it } from 'vitest'
import { buildSets, insertWarmupRow, liveReramp } from './history.ts'
import { applyPrescription } from './progression.ts'
import { isAssisted } from './exercises.ts'
import { buildPlannedEntry } from './session-start.js'
import { ownRowsFromSession } from './warmup-ramp.js'
import { isWarmupRow } from './workout-model.ts'

// On an assistance machine the weight is the help the stack gives: less is harder. A warm-up
// must therefore carry MORE help than the work set, ramping down toward it, the mirror of the
// 50% / 75% / 87.5% ramp of a plain lift. Before this the same halving ran on the raw number,
// so 30 of help warmed up at 15 then 22.5: harder than the set it was meant to prepare for.
describe('an assisted warm-up carries more help than the work set', () => {
  const S = { workouts: [], exWeights: {}, routines: [] }
  const cfg = { id: 'x-assisted', assisted: true, sets: 3, reps: 8, weight: 30 }
  const warmOf = rows => rows.filter(r => r.phase === 'warmup').map(r => r.w)
  const workOf = rows => rows.filter(r => r.phase !== 'warmup').map(r => r.w)

  it('the flag is what marks it (the catalogue marks the machines by name)', () => {
    expect(isAssisted(cfg)).toBe(true)
  })

  it('ramps down toward the work help: 45, 37.5, 35 for 30', () => {
    const rows = buildSets(S, { ...cfg, warmupSets: 3 }, { step: 2.5 })
    expect(workOf(rows)).toEqual([30, 30, 30])
    expect(warmOf(rows)).toEqual([45, 37.5, 35])
  })

  it('is the plain ramp when the exercise is not assisted', () => {
    const rows = buildSets(S, { ...cfg, assisted: false, warmupSets: 2 }, { step: 2.5 })
    expect(warmOf(rows)).toEqual([15, 22.5])
  })

  it('never has less help than the work set, whatever the step', () => {
    for (const step of [1, 2.5, 5, 10]) {
      const rows = buildSets(S, { ...cfg, warmupSets: 5 }, { step })
      for (const w of warmOf(rows)) expect(w).toBeGreaterThanOrEqual(30)
      // and each rung is no more help than the one before it
      const warm = warmOf(rows)
      for (let i = 1; i < warm.length; i++) expect(warm[i]).toBeLessThanOrEqual(warm[i - 1])
    }
  })

  it('"Add warm-up set" in a session ramps the same way', () => {
    let rows = [{ w: 30, r: 8, done: false }]
    rows = insertWarmupRow(rows, 'reps', cfg, 2.5)
    rows = insertWarmupRow(rows, 'reps', cfg, 2.5)
    expect(warmOf(rows)).toEqual([45, 37.5])
  })

  it('does not copy a hand-edited warm-up that has less help than the work set', () => {
    const rows = [{ phase: 'warmup', warmup: true, w: 20, r: 8 }, { w: 30, r: 8 }]
    const out = insertWarmupRow(rows, 'reps', cfg, 2.5)
    expect(warmOf(out)).toEqual([20, 30])
  })

  it('has nothing to ramp when the work set has no help at all', () => {
    const rows = buildSets(S, { ...cfg, weight: 0, warmupSets: 2 }, { step: 2.5 })
    expect(warmOf(rows)).toEqual([0, 0])
  })

  it('re-ramps after progression takes help away (less help)', () => {
    const rows = applyPrescription(buildSets(S, { ...cfg, warmupSets: 2 }, { step: 2.5 }), { kind: 'up', weight: 20 }, 2.5, 0, true)
    expect(workOf(rows)).toEqual([20, 20, 20])
    expect(warmOf(rows)).toEqual([30, 25])
  })

  it('re-ramps after a deload gives more help', () => {
    const rows = applyPrescription(buildSets(S, { ...cfg, warmupSets: 2 }, { step: 2.5 }), { kind: 'deload', weight: 40 }, 2.5, 0, true)
    expect(workOf(rows)).toEqual([40, 40, 40])
    expect(warmOf(rows)).toEqual([60, 50])
  })

  it('keeps a warm-up already logged and ramps the rest from it', () => {
    const base = buildSets(S, { ...cfg, warmupSets: 2 }, { step: 2.5 })
    base[0] = { ...base[0], done: true, w: 50 }
    const rows = applyPrescription(base, { kind: 'up', weight: 20 }, 2.5, 0, true)
    expect(warmOf(rows)).toEqual([50, 35])
  })

  it('a per-side warm-up ramps both limbs with the same help', () => {
    const rows = buildSets(S, { ...cfg, side: true, warmupSets: 2 }, { step: 2.5 })
    const warm = rows.filter(r => r.phase === 'warmup')
    expect(warm.map(r => r.w)).toEqual([45, 37.5])
    for (const r of warm) { expect(r.sides.L.w).toBe(r.w); expect(r.sides.R.w).toBe(r.w) }
  })
})

// #2028: "My own" rows are shares of the work weight, and on the machine a share is mirrored: a
// 50% row is as far from the work weight as on any other lift, on the side of more help.
describe('your own warm-up rows on an assistance machine (#2028)', () => {
  const ASSISTED = '0017'   // the catalogue's assisted pull-up, on a 5 kg step
  const S = { unit: 'kg', exWeights: {}, routines: [], workouts: [], week: {}, dayPlan: {} }
  const slot = (weight, warmupRows, extra = {}) => ({ id: ASSISTED, sets: 2, reps: 8, weight, prog: 'off', mode: 'reps', warmup: 'own', warmupRows, ...extra })
  const planned = c => buildPlannedEntry(S, c, { id: 'R', name: 'R', ex: [c] }).sets
  const pairs = rows => rows.filter(isWarmupRow).map(r => [r.w, r.r])
  const done = (w, r) => ({ w, r, done: true, phase: 'warmup', warmup: true })

  it('a 50% row before 28 kg of help is 45 kg of help, not 10', () => {
    expect(pairs(planned(slot(28, [{ wp: 50, r: 8 }])))).toEqual([[45, 8]])
  })

  it('more rows step down toward the work help, rounded up to the step', () => {
    expect(pairs(planned(slot(28, [{ wp: 50, r: 8 }, { wp: 75, r: 5 }])))).toEqual([[45, 8], [35, 5]])
    expect(pairs(planned(slot(28, [{ wp: 50, r: 8 }, { wp: 75, r: 5 }], { inc: 2.5 })))).toEqual([[42.5, 8], [35, 5]])
  })

  it('a row that rounds onto the one before it is one warm-up', () => {
    expect(pairs(planned(slot(28, [{ wp: 50, r: 8 }, { wp: 55, r: 5 }])))).toEqual([[45, 8]])
  })

  it('a row keeps its share when the work help changes mid-session', () => {
    const rows = planned(slot(30, [{ wp: 75, r: 5 }]))
    expect(pairs(rows)).toEqual([[40, 5]])
    const at = rows.findIndex(r => !isWarmupRow(r))
    rows[at] = { ...rows[at], w: 20 }
    expect(pairs(liveReramp(rows, 5, 0, true))).toEqual([[25, 5]])
  })

  it('drops a pending share that would give more help than a completed row', () => {
    const rows = planned(slot(30, [{ wp: 50, r: 8 }, { wp: 75, r: 5 }]))
    rows[0].done = true
    rows[2].w = 40
    const next = liveReramp(rows, 5, 0, true)
    expect(pairs(next)).toEqual([[45, 8]])
    expect(next[0]).toBe(rows[0])
    expect(next.slice(1)).toEqual(rows.slice(2))
  })

  it('keeps the original share when rounding doubles the help', () => {
    const rows = planned(slot(5, [{ wp: 50, r: 8 }]))
    expect(pairs(rows)).toEqual([[10, 8]])
    expect(ownRowsFromSession(rows, 0, true, 5)).toEqual([{ wp: 50, r: 8 }])
    expect(ownRowsFromSession([done(15, 8), { w: 5 }], 0, true, 5)).toBeNull()
  })

  it('warm-ups kept from a session come back as the same warm-ups', () => {
    const kept = ownRowsFromSession([done(42.5, 8), done(35, 5), { w: 28, r: 8, done: true }], 0, true)
    expect(kept).toEqual([{ wp: 49, r: 8 }, { wp: 75, r: 5 }])
    expect(pairs(planned(slot(28, kept, { inc: 2.5 })))).toEqual([[42.5, 8], [35, 5]])
  })
})
