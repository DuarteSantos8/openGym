// Rest-pause on the last set only (1.4.8, Discord: kodaqi, captainkeyes): `intensifier.on: 'last'`
// plans the sets straight and turns the last one into the rest-pause row. Without it a rest-pause
// is still the one long set it has been since #1252, and an app from before reads the mixed slot
// that way too, without losing the field.
import { describe, it, expect } from 'vitest'
import { applyIntensifierPlan, restPauseOnLast, restPauseWhole } from './history.ts'
import { readSession } from './progression.ts'
import { buildPlannedEntry } from './session-start.js'
import { restPauseParts, isWarmupRow, isRestPauseSet, activationReps, makeSideSet } from './workout-model.ts'
import { mergeSlotEdit } from './slot-edit.ts'
import { routineOffers } from './routine-update.ts'
import { routineFromSession } from './session-routines.js'
import { buildSnapshot, patchSetIn } from './watch-sync.ts'
import { workoutVolume, setLabel } from './history.ts'

const BENCH = '0025'
const RP_LAST = { type: 'restpause', totalReps: 6, restSec: 15, on: 'last' }
const RP_WHOLE = { type: 'restpause', totalReps: 6, restSec: 15 }
const work = rows => rows.filter(r => !isWarmupRow(r))
const state = extra => ({ unit: 'kg', exWeights: {}, routines: [], workouts: [], week: {}, dayPlan: {}, ...extra })
const cfg = extra => ({ id: BENCH, sets: 3, reps: 8, weight: 60, prog: 'off', mode: 'reps', ...extra })
const planned = (S, c) => buildPlannedEntry(S, c, { id: 'R', name: 'R', ex: [c] })
const burstSum = row => (row.clusters || []).reduce((n, c) => n + c.r, 0)

describe('which rest-pause it is', () => {
  it('on: last is the last set only; anything else is the whole exercise', () => {
    expect(restPauseOnLast(RP_LAST)).toBe(true)
    expect(restPauseWhole(RP_LAST)).toBe(false)
    expect(restPauseWhole(RP_WHOLE)).toBe(true)
    expect(restPauseWhole({ ...RP_WHOLE, on: 'odd' })).toBe(true)
    expect(restPauseOnLast({ type: 'dropset', on: 'last' })).toBe(false)
    expect(restPauseWhole(undefined)).toBe(false)
  })
})

describe('planning the rows', () => {
  it('keeps the sets straight and makes the last one the rest-pause row', () => {
    const rows = applyIntensifierPlan([{ w: 20, r: 10, done: false, warmup: true }, { w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }, { w: 62.5, r: 8, done: false }], cfg({ intensifier: RP_LAST }))
    expect(rows).toHaveLength(4)
    expect(rows[0]).toEqual({ w: 20, r: 10, done: false, warmup: true })
    expect(rows[1]).toEqual({ w: 60, r: 8, done: false })
    expect(rows[2]).toEqual({ w: 60, r: 8, done: false })
    expect(rows[3]).toMatchObject({ w: 62.5, r: 14, type: 'restpause', act: true, done: false })
    expect(burstSum(rows[3])).toBe(6)
    expect(rows[3].clusters.every(c => c.restSec === 15)).toBe(true)
    expect(activationReps(rows[3])).toBe(8)
  })

  it('starts the activation set like the set before it, not at a total history handed the last row', () => {
    const rows = applyIntensifierPlan([{ w: 60, r: 10, done: false }, { w: 60, r: 16, done: false }], cfg({ intensifier: RP_LAST }))
    expect(rows[1]).toMatchObject({ r: 16, act: true })
    expect(activationReps(rows[1])).toBe(10)
  })

  it('one set is the rest-pause set, at the plan reps', () => {
    const rows = applyIntensifierPlan([{ w: 60, r: 14, done: false }], cfg({ sets: 1, intensifier: RP_LAST }))
    expect(rows).toHaveLength(1)
    expect(activationReps(rows[0])).toBe(8)
  })

  it('never reshapes a logged row', () => {
    const done = { w: 60, r: 8, done: true }
    expect(applyIntensifierPlan([{ w: 60, r: 8, done: false }, done], cfg({ intensifier: RP_LAST }))[1]).toBe(done)
  })

  it('per side: each side keeps the set before it and takes half the bursts', () => {
    const rows = applyIntensifierPlan([makeSideSet({ w: 20, r: 16 }), makeSideSet({ w: 20, r: 16 })], cfg({ reps: 16, side: true, intensifier: RP_LAST }))
    expect(rows[0].type).toBeUndefined()
    const last = rows[1]
    expect(last.type).toBe('restpause')
    expect(last.sides.L).toMatchObject({ r: 8 + 3, act: true, type: 'restpause' })
    expect(last.sides.R).toMatchObject({ r: 8 + 3, act: true, type: 'restpause' })
    expect(last.r).toBe(22)
    expect(activationReps(last)).toBe(16)
  })

  it('a whole rest-pause still builds one row in place of the sets (#1252)', () => {
    const rows = applyIntensifierPlan([{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }], cfg({ intensifier: RP_WHOLE }))
    expect(work(rows)).toHaveLength(1)
    expect(rows[0]).toMatchObject({ r: 14, type: 'restpause', act: true })
  })

  it('a planned session: warm-ups first, the planned sets, the last one rest-pause', () => {
    const rows = planned(state(), cfg({ warmup: 'own', warmupRows: [{ wp: 50, r: 8 }], intensifier: RP_LAST })).sets
    expect(rows.filter(isWarmupRow)).toHaveLength(1)
    expect(work(rows).map(r => [r.w, r.r, !!r.type])).toEqual([[60, 8, false], [60, 8, false], [60, 14, true]])
  })
})

describe('reading the session back', () => {
  const session = (lastAct, extra = {}) => {
    const last = { w: 60, r: lastAct + 6, done: true, type: 'restpause', act: true, clusters: [{ r: 3, restSec: 15 }, { r: 2, restSec: 15 }, { r: 1, restSec: 15 }] }
    return { id: BENCH, target: cfg({ intensifier: RP_LAST }), sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: true }, last], ...extra }
  }

  it('the last set counts as its activation set, not its total', () => {
    const read = readSession(session(8))
    expect(read.reps).toEqual([8, 8, 8])
    expect(read.ok).toBe(true)
    const short = readSession(session(5))
    expect(short.reps).toEqual([8, 8, 5])
    expect(short.ok).toBe(false)
  })

  it('a session an older app trained as one long set reads as one', () => {
    const one = { id: BENCH, target: cfg({ intensifier: RP_LAST }), sets: [{ w: 60, r: 14, done: true, type: 'restpause', act: true, clusters: [{ r: 3, restSec: 15 }, { r: 2, restSec: 15 }, { r: 1, restSec: 15 }] }] }
    expect(readSession(one)).toMatchObject({ ok: true, count: 1 })
  })

  it('volume and the set list count the bursts once, on the last set only', () => {
    const w = { entries: [session(8)] }
    expect(workoutVolume(w)).toBe(60 * (8 + 8 + 14))
    const e = session(8)
    expect(setLabel(BENCH, e.sets[0], e.target)).not.toContain('+')
    expect(setLabel(BENCH, e.sets[2], e.target)).toContain('8+3+2+1')
  })

  it('saving the workout as a routine plans the activation reps, not the total', () => {
    const e = { ...session(8), sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 14, done: true, type: 'restpause', act: true, clusters: [{ r: 3, restSec: 15 }, { r: 2, restSec: 15 }, { r: 1, restSec: 15 }] }] }
    const ex = routineFromSession({ entries: [e] }).ex[0]
    expect(ex).toMatchObject({ reps: 8, sets: 2, intensifier: RP_LAST })
  })
})

describe('the routine, the sheet and older apps', () => {
  it('the sheet merge keeps on: last, and an older sheet that copies the intensifier keeps it too', () => {
    const slot = cfg({ intensifier: RP_LAST, futureField: 1 })
    // 1.3.9 to 1.4.7 save a rest-pause as { ...x, totalReps, restSec }: the whole object, on included.
    const olderSave = x => ({ ...x, totalReps: Math.max(1, Math.round(x.totalReps) || 0), restSec: Math.max(5, Number(x.restSec) || 0) })
    const merged = mergeSlotEdit(slot, { ...cfg({ reps: 10 }), intensifier: olderSave(slot.intensifier) })
    expect(merged).toMatchObject({ reps: 10, futureField: 1, intensifier: RP_LAST })
  })

  it('end of workout: the sets of a mixed slot are offered like any lift, a whole rest-pause row is not a set count', () => {
    const r = { id: 'r1', name: 'Push', ex: [cfg({ intensifier: RP_LAST })] }
    const mixed = { id: BENCH, rid: 'r1', target: cfg({ intensifier: RP_LAST }), planned: { sets: 3, reps: 8 }, plan: { policy: 'off', kind: 'off' },
      sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: true }, { w: 60, r: 8, done: true }, { w: 60, r: 14, done: true, type: 'restpause', act: true, clusters: [{ r: 6, restSec: 15 }] }] }
    const offer = routineOffers({ routineIds: ['r1'], entries: [mixed] }, [r], {})[0]
    expect(offer?.changes.find(c => c.kind === 'sets')).toMatchObject({ from: 3, to: 4 })
    const wr = { id: 'r1', name: 'Push', ex: [cfg({ intensifier: RP_WHOLE })] }
    const whole = { ...mixed, target: cfg({ intensifier: RP_WHOLE }), sets: [mixed.sets[3]] }
    const none = routineOffers({ routineIds: ['r1'], entries: [whole] }, [wr], {})[0]
    expect((none?.changes || []).find(c => c.kind === 'sets')).toBeUndefined()
  })
})

describe('the first part of a rest-pause row', () => {
  const rp = (r, over = {}) => ({ w: 60, r, done: true, type: 'restpause', clusters: [{ r: 5 }, { r: 5 }], ...over })
  it('is asked for where it is missing, and not in a row that never held it', () => {
    expect(restPauseParts(rp(10))).toBeNull()              // planned before 1.4.6: the bursts alone
    expect(restPauseParts(rp(10, { act: true }))).toMatchObject({ first: 0, short: true })
    expect(restPauseParts(rp(8))).toMatchObject({ short: true })
    expect(restPauseParts(rp(18))).toMatchObject({ first: 8, bursts: 10, short: false })
  })
})

describe('the watches', () => {
  const live = () => ({ unit: 'kg', restSec: 90, routines: [], workouts: [], active: {
    id: 'w-1', name: 'Push', cur: 0, d: '2026-12-13', start: 1,
    entries: [{ id: BENCH, target: cfg({ intensifier: RP_LAST }), sets: applyIntensifierPlan([{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }], cfg({ intensifier: RP_LAST })) }],
  } })

  it('get the mixed rows as plain sets, the last one at its total', () => {
    const e = buildSnapshot(live()).active.entries[0]
    expect(e.sets.map(s => [s.w, s.r, s.warmup])).toEqual([[60, 8, false], [60, 14, false]])
  })

  it('a tick from the wrist keeps the rest-pause row what it is', () => {
    const s = { active: null, workouts: [{ id: 'w-old', entries: live().active.entries }] }
    expect(patchSetIn(s, { wid: 'w-old', exId: BENCH, entryIdx: 0, setIdx: 1 }, { done: true, w: 60, r: 14, at: 5 }, () => {})).toBe(true)
    const row = s.workouts[0].entries[0].sets[1]
    expect(isRestPauseSet(row)).toBe(true)
    expect(row).toMatchObject({ done: true, r: 14, act: true })
    expect(activationReps(row)).toBe(8)
  })
})
