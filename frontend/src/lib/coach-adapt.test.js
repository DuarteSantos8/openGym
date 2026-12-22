// "Ask the Coach" mid-workout: the changes the Coach proposes for the unfinished part of the
// session, applied to S.active (lib/coach-adapt.js), and what a review may now do to a plan
// (warm-ups, programmes) applied and undone with the ordinary engine (lib/coach.js).
import { describe, it, expect } from 'vitest'
import { applyAdapt, markAdaptStale, resolveEntry, adaptFor, adaptLogEntry } from './coach-adapt.js'
import { applyChangeSet, markStale, revertLast, changeMeaning, changeValues, changeTitle } from './coach.js'
import { isWarmupRow, isSideSet, syncSideAggregate } from './workout-model.ts'
import { programmeById, programmesOf } from './programmes.js'

const BENCH = '0025', CURL = '0294', SQUAT = '0043', DBPRESS = '0289', ROW = '0027', PLANK = '0463', PUSHUP = '0662', PULLUP = '0652', ASSISTED = '0015', PULLDOWN = '0150', LUNGE = '0292', CARRY = '2917'
const row = (w, r, done = false, extra = {}) => ({ w, r, done, ...extra })
const sideRow = (w, r, doneL = false, doneR = false) => syncSideAggregate({
  w, r, done: false,
  sides: { L: { w, r: r / 2, done: doneL }, R: { w, r: r / 2, done: doneR } },
})
const warm = (w, r, done = false) => ({ w, r, done, phase: 'warmup', warmup: true })
const session = () => ({
  unit: 'kg', exWeights: {}, workouts: [], week: {}, dayPlan: {},
  routines: [{ id: 'push', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 80 }, { id: CURL, sets: 3, reps: 10, weight: 14 }, { id: SQUAT, sets: 3, reps: 5, weight: 100 }] }],
  active: {
    id: 'act-1', d: '2026-10-29', cur: 0, entries: [
      { id: BENCH, rid: 'push', target: { sets: 3, reps: 5, weight: 80 }, sets: [warm(40, 5, true), row(80, 5, true), row(80, 5), row(80, 5)] },
      { id: CURL, rid: 'push', target: { sets: 3, reps: 10, weight: 14 }, sets: [row(14, 10), row(14, 10), row(14, 10)] },
      { id: SQUAT, rid: 'push', target: { sets: 3, reps: 5, weight: 100 }, sets: [row(100, 5), row(100, 5), row(100, 5)] },
    ],
  },
  coach: { consent: { agreedAt: 1, version: 2 }, log: [], snapshots: [] },
})
const proposal = changes => ({ id: 'p1', kind: 'adapt', activeId: 'act-1', summary: 'For today.', changes: changes.map((c, i) => ({ id: 'a' + i, why: 'because', ...c })) })
const ids = p => p.changes.map(c => c.id)

describe('applying the Coach’s changes to the workout in progress', () => {
  it('belongs to the session it was asked in, and only that one', () => {
    const S = session()
    expect(adaptFor(S, proposal([]))).toBe(true)
    expect(adaptFor({ ...S, active: { ...S.active, id: 'other' } }, proposal([]))).toBe(false)
    expect(adaptFor({ ...S, active: null }, proposal([]))).toBe(false)
    const p = proposal([{ type: 'sets', entry: 1, exId: CURL, sets: 2 }])
    expect(applyAdapt({ ...S, active: { ...S.active, id: 'other' } }, p, ids(p)).applied).toEqual([])
  })

  it('a weight cut lands on the open sets only, rounded down to the step, warm-ups re-aimed', () => {
    const S = session()
    S.active.entries[0].sets.splice(1, 0, warm(60, 3))   // an open warm-up after a logged one
    const p = proposal([{ type: 'weight', entry: 0, exId: BENCH, pct: -20 }])
    expect(applyAdapt(S, p, ids(p)).applied).toEqual(['a0'])
    const sets = S.active.entries[0].sets
    expect(sets.filter(r => !isWarmupRow(r)).map(r => r.w)).toEqual([80, 62.5, 62.5])   // 64 → 62.5; the logged 80 stays
    expect(sets[0].w).toBe(40)
    expect(sets[1].w).toBeLessThan(62.5)
  })

  it('on an assistance machine lighter is more help and harder is less (#2048)', () => {
    const run = (pct, w, extra) => {
      const S = session()
      S.active.entries[2] = { id: ASSISTED, target: { sets: 2, reps: 8, weight: w }, sets: [row(w, 8, true), ...(extra || [row(w, 8)])] }
      const p = proposal([{ type: 'weight', entry: 2, exId: ASSISTED, pct }])
      expect(applyAdapt(S, p, ids(p)).applied).toEqual(['a0'])
      return S.active.entries[2].sets
    }
    expect(run(-10, 50).map(r => r.w)).toEqual([50, 55])
    expect(run(-10, 47.5)[1].w).toBe(55)            // 52.25, up to the machine's next 5 kg
    expect(run(10, 50).map(r => r.w)).toEqual([50, 45])
    expect(run(10, 5)[1].w).toBe(5)                 // 4.5 rounds back up: no change rather than the wrong way
    expect(run(-10, 0)[1].w).toBe(0)
    const sides = run(-10, 50, [sideRow(50, 16)])[1]
    expect([sides.w, sides.sides.L.w, sides.sides.R.w]).toEqual([55, 55, 55])
  })

  it('sets: fewer drops the trailing open sets, more copies the last one fresh', () => {
    const S = session()
    const p = proposal([{ type: 'sets', entry: 0, exId: BENCH, sets: 1 }, { type: 'sets', entry: 1, exId: CURL, sets: 4 }])
    applyAdapt(S, p, ids(p))
    expect(S.active.entries[0].sets.filter(r => !isWarmupRow(r)).map(r => r.done)).toEqual([true, false])
    expect(S.active.entries[1].sets).toHaveLength(4)
    expect(S.active.entries[1].sets[3]).toEqual({ w: 14, r: 10, done: false })
  })

  it('reps and rest are today’s numbers only; the routine keeps its own', () => {
    const S = session()
    const p = proposal([{ type: 'reps', entry: 1, exId: CURL, reps: 8 }, { type: 'rest', entry: 2, exId: SQUAT, rest: 180 }])
    applyAdapt(S, p, ids(p))
    expect(S.active.entries[1].sets.map(r => r.r)).toEqual([8, 8, 8])
    expect(S.active.entries[2].target.restSec).toBe(180)
    expect(S.routines[0].ex.map(e => e.reps)).toEqual([5, 10, 5])
    expect(S.routines[0].ex[2].restSec).toBeUndefined()
  })

  it('a swap of an exercise under way keeps its logged sets and moves the open ones over', () => {
    const S = session()
    const p = proposal([{ type: 'swap', entry: 0, exId: BENCH, to: DBPRESS }])
    applyAdapt(S, p, ids(p))
    const [bench, next] = S.active.entries
    expect(bench.id).toBe(BENCH)
    expect(bench.sets.every(r => r.done)).toBe(true)
    expect(next.id).toBe(DBPRESS)
    expect(next.sets.filter(r => !isWarmupRow(r))).toHaveLength(2)
    expect(next.rid).toBe('push')
  })

  it('a swap of an exercise not started replaces it in place', () => {
    const S = session()
    const p = proposal([{ type: 'swap', entry: 2, exId: SQUAT, to: ROW, reps: 8 }])
    applyAdapt(S, p, ids(p))
    expect(S.active.entries.map(e => e.id)).toEqual([BENCH, CURL, ROW])
    expect(S.active.entries[2].sets.filter(r => !isWarmupRow(r)).map(r => r.r)).toEqual([8, 8, 8])
    expect(S.active.cur).toBe(0)
  })

  it('a swap keeps a half-finished unilateral set (L done, R open) and clears side on a bilateral replacement', () => {
    const S = session()
    S.routines[0].ex[1] = { id: LUNGE, mode: 'reps', sets: 3, reps: 16, weight: 20, side: true }
    S.active.entries[1] = {
      id: LUNGE, rid: 'push',
      target: { mode: 'reps', sets: 3, reps: 16, weight: 20, side: true },
      sets: [sideRow(20, 16, true, false), sideRow(20, 16), sideRow(20, 16)],
    }
    const p = proposal([{ type: 'swap', entry: 1, exId: LUNGE, to: ROW, reps: 10 }])
    applyAdapt(S, p, ids(p))
    const [, lunge, next] = S.active.entries
    expect(lunge.id).toBe(LUNGE)
    expect(lunge.sets).toHaveLength(1)
    expect(lunge.sets[0].sides.L.done).toBe(true)
    expect(lunge.sets[0].sides.R.done).toBe(false)
    expect(next.id).toBe(ROW)
    expect(next.target.side).toBeUndefined()
    expect(next.sets.filter(r => !isWarmupRow(r))).toHaveLength(2)
    expect(next.sets.some(isSideSet)).toBe(false)
    expect(next.sets.filter(r => !isWarmupRow(r)).map(r => r.r)).toEqual([10, 10])
  })

  it('a swap does not leak timed, bodyweight, assisted, dbLoad, pyramid, intensifier, or custom warmup config onto the replacement', () => {
    const S = session()
    S.routines[0].ex[1] = {
      id: PLANK, mode: 'time', sets: 3, sec: 45, weight: 0, bodyweight: true, inc: 10, side: true,
      warmup: 'own', warmupRows: [{ wb: true, r: 10 }],
    }
    S.active.entries[1] = {
      id: PLANK, rid: 'push',
      target: { mode: 'time', sets: 3, sec: 45, weight: 0, bodyweight: true, inc: 10, side: true, warmup: 'own', warmupRows: [{ wb: true, r: 10 }] },
      sets: Array.from({ length: 6 }, (_, i) => ({ sec: 45, w: 0, side: i % 2 === 0 ? 'L' : 'R', done: false })),
    }
    S.routines[0].ex[2] = {
      id: ASSISTED, mode: 'reps', sets: 3, reps: 8, weight: 40, dbLoad: 'each',
      pyramid: [12, 10, 8], pyramidRest: [60, 90, 120], pyramidWeight: [40, 35, 30],
      intensifier: { type: 'dropset', count: 1, pct: 20 },
      warmup: 'own', warmupRows: [{ wb: true, r: 10 }],
    }
    S.active.entries[2] = {
      id: ASSISTED, rid: 'push',
      target: { ...S.routines[0].ex[2] },
      sets: [row(40, 12), row(35, 10), row(30, 8)],
    }
    const p = proposal([
      { type: 'swap', entry: 1, exId: PLANK, to: ROW, reps: 10 },
      { type: 'swap', entry: 2, exId: ASSISTED, to: PULLDOWN, reps: 10 },
    ])
    applyAdapt(S, p, ids(p))

    const swappedFromPlank = S.active.entries[1]
    expect(swappedFromPlank.id).toBe(ROW)
    expect(swappedFromPlank.target).toMatchObject({ mode: 'reps', sets: 3, reps: 10 })
    expect(swappedFromPlank.target.sec).toBeUndefined()
    expect(swappedFromPlank.target.side).toBeUndefined()
    expect(swappedFromPlank.target.bodyweight).toBeUndefined()
    expect(swappedFromPlank.target.inc).toBeUndefined()
    expect(swappedFromPlank.target.warmup).toBeUndefined()
    expect(swappedFromPlank.target.warmupRows).toBeUndefined()
    expect(swappedFromPlank.sets.filter(isWarmupRow)).toHaveLength(0)
    expect(swappedFromPlank.sets).toHaveLength(3)
    expect(swappedFromPlank.sets.map(r => r.r)).toEqual([10, 10, 10])
    expect(swappedFromPlank.sets.every(r => r.sec == null && r.side == null)).toBe(true)

    const swappedFromAssisted = S.active.entries[2]
    expect(swappedFromAssisted.id).toBe(PULLDOWN)
    expect(swappedFromAssisted.target.dbLoad).toBeUndefined()
    expect(swappedFromAssisted.target.pyramid).toBeUndefined()
    expect(swappedFromAssisted.target.pyramidRest).toBeUndefined()
    expect(swappedFromAssisted.target.pyramidWeight).toBeUndefined()
    expect(swappedFromAssisted.target.intensifier).toBeUndefined()
    expect(swappedFromAssisted.target.warmup).toBeUndefined()
    expect(swappedFromAssisted.target.warmupRows).toBeUndefined()
    expect(swappedFromAssisted.target.weight).toBe(0)
    expect(swappedFromAssisted.sets.filter(isWarmupRow)).toHaveLength(0)
    expect(swappedFromAssisted.sets.map(r => [r.w, r.r, r.drops])).toEqual([
      [0, 10, undefined],
      [0, 10, undefined],
      [0, 10, undefined],
    ])
  })

  it('a swap does not carry the sets to failure, a training max or % back-off onto the replacement', () => {
    const S = session()
    const tmSlot = {
      id: SQUAT, sets: 3, reps: 5, weight: 100, prog: 'wendler', tm: 140, tmU: 'kg', tmInc: 5,
      failureSets: 'all', backoff: true, backoffPct: 85, backoffReps: 8,
    }
    S.routines[0].ex[2] = tmSlot
    S.active.entries[2] = {
      id: SQUAT, rid: 'push',
      target: { ...tmSlot, wk: 2, ph: 'acc', rowWeights: [105, 120, 133] },
      sets: [row(105, 5), row(120, 3), row(133, 1, false, { failure: true })],
    }
    const p = proposal([{ type: 'swap', entry: 2, exId: SQUAT, to: ROW, reps: 8 }])
    applyAdapt(S, p, ids(p))
    const target = S.active.entries[2].target
    expect(S.active.entries[2].id).toBe(ROW)
    for (const k of ['failureSets', 'tm', 'tmU', 'tmInc', 'wk', 'ph', 'backoffPct', 'backoffReps', 'rowWeights']) expect(target[k]).toBeUndefined()
    expect(S.active.entries[2].sets.some(r => r.failure)).toBe(false)
  })

  it('a swap onto a bodyweight lift drops the barbell load unless the Coach sets one', () => {
    const S = session()
    const p = proposal([{ type: 'swap', entry: 2, exId: SQUAT, to: PUSHUP, reps: 12 }])
    applyAdapt(S, p, ids(p))
    const pushup = S.active.entries[2]
    expect(pushup.id).toBe(PUSHUP)
    expect(pushup.target.weight).toBe(0)
    expect(pushup.sets.map(r => [r.w, r.r])).toEqual([[0, 12], [0, 12], [0, 12]])
  })

  it('a swap honours an explicit weight of 0 and clears leaked protocol, band, backup and repsMax fields', () => {
    const S = session()
    S.bands = [{ id: 'r', name: 'Red', color: '#e11' }]
    S.active.entries[1] = {
      id: CURL,
      target: {
        mode: 'reps', sets: 3, reps: 10, weight: 20,
        bands: ['r'], lastToFailure: true,
        subs: [ROW, DBPRESS], subCfg: { [ROW]: { sets: 4, reps: 12 } },
        rowReps: [10, 10, 8], dup: 1, backoff: true, backoffStep: 2.5,
      },
      sets: [row(20, 10), row(20, 10), row(20, 8)],
    }
    S.routines[0].ex[2] = { id: SQUAT, mode: 'reps', sets: 3, reps: 5, weight: 100, lastToFailure: true, backoff: true }
    S.active.entries[2] = {
      id: SQUAT, rid: 'push',
      target: { ...S.routines[0].ex[2], backoffStep: 2.5 },
      sets: [row(100, 5), row(97.5, 5), row(95, 5)],
    }
    const p = proposal([
      { type: 'swap', entry: 1, exId: CURL, to: ROW, reps: 10, weight: 0 },
      { type: 'swap', entry: 2, exId: SQUAT, to: CARRY },
    ])
    applyAdapt(S, p, ids(p))

    const swappedRow = S.active.entries[1]
    expect(swappedRow.id).toBe(ROW)
    expect(swappedRow.target.weight).toBe(0)
    expect(swappedRow.target.bands).toBeUndefined()
    expect(swappedRow.target.lastToFailure).toBeUndefined()
    expect(swappedRow.target.subs).toBeUndefined()
    expect(swappedRow.target.subCfg).toBeUndefined()
    expect(swappedRow.target.rowReps).toBeUndefined()
    expect(swappedRow.target.dup).toBeUndefined()
    expect(swappedRow.target.backoff).toBeUndefined()
    expect(swappedRow.target.backoffStep).toBeUndefined()
    expect(swappedRow.sets.map(r => [r.w, r.r, r.bands, r.failure])).toEqual([
      [0, 10, undefined, undefined],
      [0, 10, undefined, undefined],
      [0, 10, undefined, undefined],
    ])

    const swappedCarry = S.active.entries[2]
    expect(swappedCarry.id).toBe(CARRY)
    expect(swappedCarry.target.lastToFailure).toBeUndefined()
    expect(swappedCarry.sets.every(r => r.failure == null)).toBe(true)

    const S2 = session()
    S2.routines[0].ex[1] = { id: PULLUP, mode: 'reps', sets: 3, reps: 8, repsMax: 12, weight: 0, bodyweight: true }
    S2.active.entries[1] = {
      id: PULLUP, rid: 'push',
      target: { ...S2.routines[0].ex[1] },
      sets: [row(0, 8), row(0, 8), row(0, 8)],
    }
    const p2 = proposal([{ type: 'swap', entry: 1, exId: PULLUP, to: PUSHUP, reps: 15 }])
    applyAdapt(S2, p2, ids(p2))
    const pushup = S2.active.entries[1]
    expect(pushup.id).toBe(PUSHUP)
    expect(pushup.target.reps).toBe(15)
    expect(pushup.target.repsMax).toBeUndefined()
    expect(pushup.target.weight).toBe(0)
  })

  it('skip, move and add, found by exercise, never by a shifted index', () => {
    const S = session()
    const p = proposal([
      { type: 'skip', entry: 1, exId: CURL },
      { type: 'move', entry: 2, exId: SQUAT, place: 'next' },
      { type: 'add', to: ROW, sets: 2, reps: 12 },
    ])
    applyAdapt(S, p, ids(p))
    expect(S.active.entries.map(e => e.id)).toEqual([BENCH, ROW, SQUAT])
    expect(S.active.entries[1].sets.filter(r => !isWarmupRow(r)).map(r => r.r)).toEqual([12, 12])
    expect(S.active.entries[1].addedInSession).toBe(true)
    expect(S.active.cur).toBe(0)
  })

  it('an add after an exercise follows that exercise, not the index it had when the question was asked', () => {
    const S = session()
    S.active.entries[2].rid = 'legs'                                  // a combined day: squat belongs to another routine
    const p = proposal([{ type: 'add', to: ROW, sets: 2, reps: 12, entry: 1, exId: CURL }])
    S.active.entries.splice(0, 1)                                      // bench removed on the watch: curl is now at 0
    expect(markAdaptStale(S, p)[0].stale).toBe(false)
    expect(applyAdapt(S, p, ids(p)).applied).toEqual(['a0'])
    expect(S.active.entries.map(e => e.id)).toEqual([CURL, ROW, SQUAT])
    expect(S.active.entries[1].rid).toBe('push')                       // the curl's routine, not the squat's
  })

  it('an add goes stale when the exercise it follows is gone, or has no id to check', () => {
    const S = session()
    const p = proposal([{ type: 'add', to: ROW, sets: 2, reps: 12, entry: 1, exId: CURL }, { type: 'add', to: DBPRESS, entry: 1 }])
    S.active.entries.splice(1, 1)                                      // curl removed: index 1 is now the squat
    expect(markAdaptStale(S, p).map(c => c.stale)).toEqual([true, true])
    expect(applyAdapt(S, p, ids(p)).applied).toEqual([])
    expect(S.active.entries.map(e => e.id)).toEqual([BENCH, SQUAT])
  })

  it('an add with an index but no id is stale even when the index is past the end', () => {
    const S = session()
    const p = proposal([{ type: 'add', to: DBPRESS, entry: 2 }])
    S.active.entries.splice(2, 1)                                      // index 2 no longer exists
    expect(resolveEntry(S.active, p.changes[0])).toBe(-1)
    expect(markAdaptStale(S, p).map(c => c.stale)).toEqual([true])
    expect(applyAdapt(S, p, ids(p)).applied).toEqual([])
  })

  it('goes stale instead of landing on the wrong exercise when the session moved on', () => {
    const S = session()
    const p = proposal([{ type: 'reps', entry: 1, exId: CURL, reps: 6 }, { type: 'skip', entry: 2, exId: SQUAT }])
    S.active.entries.splice(0, 1)                                    // bench removed on the watch
    expect(resolveEntry(S.active, p.changes[0])).toBe(0)             // found again by id
    S.active.entries[1].sets.forEach(r => { r.done = true })          // squats finished meanwhile
    expect(markAdaptStale(S, p).map(c => c.stale)).toEqual([false, true])
    expect(applyAdapt(S, p, ids(p)).applied).toEqual(['a0'])
    expect(S.active.entries[1].sets.every(r => r.done && r.r === 5)).toBe(true)
  })

  it('only what was ticked', () => {
    const S = session()
    const p = proposal([{ type: 'reps', entry: 1, exId: CURL, reps: 6 }, { type: 'skip', entry: 2, exId: SQUAT }])
    applyAdapt(S, p, ['a1'])
    expect(S.active.entries[1].sets.map(r => r.r)).toEqual([10, 10, 10])
    expect(S.active.entries.map(e => e.id)).toEqual([BENCH, CURL])
  })

  it('leaves a history line with each change as it was shown', () => {
    const p = proposal([{ type: 'sets', entry: 1, exId: CURL, sets: 2, before: 3 }, { type: 'skip', entry: 2, exId: SQUAT }])
    const log = adaptLogEntry({ ...p, focus: { exId: CURL, reason: 'short', entry: 1 } }, ['a0'])
    expect(log.kind).toBe('adapt')
    expect(log.focus).toEqual({ exId: CURL, reason: 'short' })
    expect(log.decisions.map(d => [d.type, d.status, d.sets ?? null])).toEqual([['sets', 'accepted', 2], ['skip', 'rejected', null]])
  })
})

describe('a review that sets warm-ups or writes a programme', () => {
  const S0 = () => ({ ...session(), active: null, week: { 1: ['push'] } })
  const review = changes => ({ id: 'r1', kind: 'review', summary: 's', changes: changes.map((c, i) => ({ id: 'c' + i, why: 'w', ...c })) })

  it('warm-ups: auto, own rows or none, the older count gone, undone by a revert', () => {
    const S = S0()
    S.routines[0].ex[1].warmupSets = 2
    const p = markStale(review([
      { type: 'warmup', target: { routineId: 'push', exId: CURL }, before: null, after: { mode: 'own', rows: [{ wp: 50, r: 10 }] } },
      { type: 'warmup', target: { routineId: 'push', exId: SQUAT }, before: null, after: { mode: 'auto' } },
    ]), S)
    applyChangeSet(S, p, ['c0', 'c1'])
    expect(S.routines[0].ex[1]).toMatchObject({ warmup: 'own', warmupRows: [{ wp: 50, r: 10 }] })
    expect(S.routines[0].ex[1].warmupSets).toBeUndefined()
    expect(S.routines[0].ex[2].warmup).toBe('auto')
    expect(changeValues(p.changes[0], S)).toEqual({ before: 'Default', after: '50% × 10' })
    expect(changeMeaning(p.changes[1])).toMatch(/ramps up/)
    revertLast(S)
    expect(S.routines[0].ex[1].warmupSets).toBe(2)
    expect(S.routines[0].ex[2].warmup).toBeUndefined()
  })

  it('a warm-up change goes stale once the slot was changed by hand', () => {
    const S = S0()
    S.routines[0].ex[0].warmup = 'none'
    const p = markStale(review([{ type: 'warmup', target: { routineId: 'push', exId: BENCH }, before: 'auto', after: { mode: 'own', rows: [{ wb: true, r: 10 }] } }]), S)
    expect(p.changes[0].status).toBe('stale')
  })

  it('a new programme over the schedule you have, not started; a revert takes it away', () => {
    const S = S0()
    const p = markStale(review([{ type: 'programme', target: {}, before: null, after: { name: 'Bench 3 weeks', weeks: [{ t: { [BENCH]: { pct: 75 } } }, { t: { [BENCH]: { pct: 80 } } }, { deload: true }] } }]), S)
    expect(p.changes[0].status).not.toBe('stale')
    expect(changeTitle(p.changes[0], S)).toBe('New programme “Bench 3 weeks”')
    applyChangeSet(S, p, ['c0'])
    const [prog] = programmesOf(S)
    expect(prog.name).toBe('Bench 3 weeks')
    expect(prog.weeks).toHaveLength(3)
    expect(prog.days).toEqual({ 1: ['push'] })
    expect(S.programme).toBeUndefined()
    expect(changeMeaning(p.changes[0])).toMatch(/Week 1: 75%.*Week 3: deload/)
    revertLast(S)
    expect(programmesOf(S)).toEqual([])
  })

  it('a revised programme keeps its id and schedule; the revert brings its weeks back', () => {
    const S = S0()
    S.programmes = { p1: { id: 'p1', name: 'Old', at: 1, weeks: [{ t: { [BENCH]: { pct: 70 } } }], days: { 1: ['push'] } } }
    const p = markStale(review([{ type: 'programme', target: { programmeId: 'p1' }, before: { name: 'Old', weeks: 1 }, after: { name: 'Old', weeks: [{ t: { [BENCH]: { pct: 72.5 } } }, { deload: true }] } }]), S)
    applyChangeSet(S, p, ['c0'])
    expect(programmeById(S, 'p1').weeks).toEqual([{ t: { [BENCH]: { pct: 72.5 } } }, { deload: true }])
    revertLast(S)
    expect(programmeById(S, 'p1').weeks).toEqual([{ t: { [BENCH]: { pct: 70 } } }])
    // Gone meanwhile: the revision is stale rather than writing a new programme under an old id.
    delete S.programmes.p1
    expect(markStale(p, S).changes[0].status).toBe('stale')
  })

  it('a progression change says what it means at the gym', () => {
    expect(changeMeaning({ type: 'exercise-prog', after: 'double' })).toMatch(/^Double progression: Work up through a rep range/)
    expect(changeMeaning({ type: 'sets', after: 4 })).toBeNull()
  })
})

describe('more sets after a rest-pause set', () => {
  it('ask for the reps before its bursts', () => {
    const S = session()
    S.active.entries[1].sets = [{ w: 14, r: 16, done: false, type: 'restpause', act: true, clusters: [{ r: 6 }] }]
    applyAdapt(S, { id: 'p', kind: 'adapt', activeId: 'act-1', changes: [{ id: 'a0', type: 'sets', entry: 1, exId: CURL, sets: 2 }] }, ['a0'])
    expect(S.active.entries[1].sets[1]).toEqual({ w: 14, r: 10, done: false })
  })
})

// #1930: "swap this exercise", asked in the Coach chat with a workout running, changed the plan only.
describe('a swap in the plan reaches the workout running from it', () => {
  const swap = (after = {}, extra = []) => ({
    id: 'r1', kind: 'review', summary: 'x', notes: [],
    changes: [{ id: 'c1', type: 'swap-exercise', target: { routineId: 'push', exId: CURL }, before: { id: CURL }, after: { id: ROW, ...after }, why: 'y' }, ...extra],
  })
  it('swaps what has nothing logged, with the plan’s sets, and Undo takes it back', () => {
    const S = session()
    const was = JSON.parse(JSON.stringify(S.active))
    const res = applyChangeSet(S, swap({ sets: 4, reps: 8 }), ['c1'])
    expect(res.today).toBe(true)
    const e = S.active.entries[1]
    expect([e.id, e.rid, e.swapFrom]).toEqual([ROW, 'push', [CURL]])
    expect(e.sets.filter(r => !isWarmupRow(r))).toHaveLength(4)
    expect(e.sets.every(r => !r.done)).toBe(true)
    expect(S.active.cur).toBe(0)
    expect([S.active.entries[0], S.active.entries[2]]).toEqual([was.entries[0], was.entries[2]])
    expect(revertLast(S)).toBe(true)
    expect(S.active).toEqual(was)
    expect(S.routines[0].ex[1].id).toBe(CURL)
  })
  it('takes none of the old exercise’s load along, in the plan or in the workout', () => {
    const S = session()
    Object.assign(S.routines[0].ex[1], { weight: 100, inc: 2.5, tm: 120, tmU: 'kg', dbLoad: 'each', warmup: 'own', warmupRows: [{ w: 60, r: 5 }] })
    applyChangeSet(S, swap(), ['c1'])
    const slot = S.routines[0].ex[1]
    expect(slot.weight || 0).toBe(0)
    for (const k of ['inc', 'tm', 'tmU', 'dbLoad', 'warmup', 'warmupRows']) expect(slot[k]).toBeUndefined()
    expect(slot.sets).toBe(3)
    expect(S.active.entries[1].sets.every(r => !(r.w > 0))).toBe(true)
    // A weight the Coach did name stands.
    const T = session()
    applyChangeSet(T, swap({ weight: 32.5 }), ['c1'])
    expect(T.routines[0].ex[1].weight).toBe(32.5)
    expect(T.active.entries[1].sets.filter(r => !isWarmupRow(r)).every(r => r.w === 32.5)).toBe(true)
  })
  it('opens the new exercise where its own history left it', () => {
    const S = session()
    S.workouts = [...(S.workouts || []), { id: 'old', d: '2026-10-20', start: 1, end: 2, entries: [{ id: ROW, target: { mode: 'reps', sets: 3, reps: 10, weight: 55 }, sets: [{ w: 55, r: 10, done: true }, { w: 55, r: 10, done: true }, { w: 55, r: 10, done: true }] }] }]
    S.routines[0].ex[1].weight = 14
    applyChangeSet(S, swap(), ['c1'])
    expect(S.routines[0].ex[1].weight).toBe(55)
  })
  it('leaves one under way, another routine’s entry and a past workout as they are', () => {
    for (const change of [S => { S.active.entries[1].sets[0].done = true }, S => { S.active.entries[1].rid = 'legs' }, S => { S.active.backfill = true }, S => { S.active.editingWorkoutId = 'w1' }, S => { S.active = null }]) {
      const S = session()
      change(S)
      const was = JSON.parse(JSON.stringify(S.active))
      expect(applyChangeSet(S, swap(), ['c1']).today).toBe(false)
      expect(S.active).toEqual(was)
      expect(S.routines[0].ex[1].id).toBe(ROW)
    }
  })
  it('Undo keeps the new exercise once a set of it is logged', () => {
    const S = session()
    applyChangeSet(S, swap(), ['c1'])
    S.active.entries[1].sets[0].done = true
    revertLast(S)
    expect(S.active.entries[1].id).toBe(ROW)
    expect(S.routines[0].ex[1].id).toBe(CURL)
  })
})
