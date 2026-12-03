import { describe, it, expect } from 'vitest'
import { routineChangesFromEntry, updateRoutineFromEntry, ownWarmupsChange, replaceSlotExercise } from './routines.js'
import { buildPlanBundle, parsePlan } from './plan-share.js'
import { withWarmupBlock, rungRows, ownRowsFromSession, ownRowsOf } from './warmup-ramp.js'
import { rungWeight } from './warmup-snap.js'
import { patchSetIn } from './watch-sync.js'
import { liveReramp, copyRowAt, insertWarmupRow } from './history.js'
import { isWarmupRow, markWarmupEdited, markWarmupTyped, makeSideSet, setSideField } from './workout-model.js'
import { convertStateUnit } from './units.js'

const BENCH = '0025'
const warm = (w, r, extra = {}) => ({ w, r, done: true, phase: 'warmup', warmup: true, ...extra })
const work = (w = 60, r = 5) => ({ w, r, done: true })
const routineWith = slot => ({ id: 'R', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 60, ...slot }] })
const entryWith = sets => [{ id: BENCH, rid: 'R', target: { sets: 3, reps: 5, weight: 60 }, sets }]

describe('keeping a session’s warm-ups in the routine (#525)', () => {
  it('an older ramp-set slot still counts its warm-ups', () => {
    const r = routineWith({ warmupSets: 1 })
    const found = routineChangesFromEntry(r, entryWith([warm(30, 5), warm(45, 5), work()]), 0, 20)
    expect(found.changes).toEqual([{ key: 'warmupSets', from: 1, to: 2 }])
  })
  it('a generated block you left alone offers nothing', () => {
    const r = routineWith({ warmup: 'auto' })
    expect(routineChangesFromEntry(r, entryWith([warm(20, 10, { wb: true }), warm(35, 3, { wp: 60 }), work()]), 0, 20)).toBeNull()
  })
  it('a generated block you changed is offered as your own, and saved as one', () => {
    const r = routineWith({ warmup: 'auto' })
    const entries = entryWith([warm(20, 12, { wb: true, edited: true }), warm(30, 8, { wp: 50 }), warm(40, 5, { edited: true }), work()])
    const found = routineChangesFromEntry(r, entries, 0, 20)
    expect(found.changes[0]).toEqual({ key: 'warmupRows', from: null, to: [{ wb: true, r: 12 }, { wp: 50, r: 8 }, { wp: 67, r: 5 }] })
    updateRoutineFromEntry(r, entries, 0, 20)
    expect(r.ex[0].warmup).toBe('own')
    expect(r.ex[0].warmupRows).toHaveLength(3)
    expect(r.ex[0].warmupSets).toBeUndefined()
    expect(routineChangesFromEntry(r, entries, 0, 20)).toBeNull()
  })
  it('a generated block you typed out of order is saved lightest first, the order an older app builds every row in', () => {
    const r = routineWith({ warmup: 'auto' })
    const entries = entryWith([warm(20, 12, { wb: true }), warm(50, 5, { wp: 50, edited: true }), warm(40, 3, { wp: 67 }), work()])
    expect(routineChangesFromEntry(r, entries, 0, 20).changes[0].to).toEqual([{ wb: true, r: 12 }, { wp: 67, r: 3 }, { wp: 83, r: 5 }])
  })
  it('“Keep these warm-ups” keeps them even untouched', () => {
    const slot = { id: BENCH }
    expect(ownWarmupsChange(slot, entryWith([warm(20, 10), warm(40, 5), work()])[0], 20, { force: true })).toEqual([{ wb: true, r: 10 }, { wp: 67, r: 5 }])
  })
})

describe('a shared routine carries its warm-ups', () => {
  it('the choice and the rows travel, junk does not', () => {
    const S = { unit: 'kg', routines: [routineWith({ warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 140, r: 3 }, { nope: 1 }] })], week: {} }
    const file = buildPlanBundle(S, 'Push')
    const ex = file.routines[0].ex[0]
    expect(ex.warmup).toBe('own')
    expect(ex.warmupRows).toEqual([{ wb: true, r: 10 }, { wp: 95, r: 3 }])
    const back = parsePlan(JSON.stringify(file), 'kg')
    expect(back.routines[0].ex[0].warmupRows).toEqual([{ wb: true, r: 10 }, { wp: 95, r: 3 }])
  })
})

describe('a block of your own in fixed weights', () => {
  it('a session that did the fixed rows as planned offers nothing', () => {
    const r = routineWith({ warmup: 'own', warmupRows: [{ wf: 40, r: 8 }] })
    expect(routineChangesFromEntry(r, entryWith([warm(40, 8, { wf: 40 }), work()]), 0, 20)).toBeNull()
  })
  it('a fixed row you changed in the session is kept at its new weight', () => {
    const r = routineWith({ warmup: 'own', warmupRows: [{ wf: 40, r: 8 }] })
    const found = routineChangesFromEntry(r, entryWith([warm(42.5, 8, { wf: 40, edited: true, weightOrigin: 'manual' }), work()]), 0, 20)
    expect(found.changes).toEqual([{ key: 'warmupRows', from: [{ wf: 40, r: 8 }], to: [{ wf: 42.5, wp: 71, r: 8 }] }])
  })
  it('a light day that left a fixed row out offers nothing', () => {
    const r = routineWith({ weight: 75, warmup: 'own', warmupRows: [{ wp: 50, r: 10 }, { wf: 80, r: 12 }] })
    expect(routineChangesFromEntry(r, entryWith([warm(35, 10, { wp: 50 }), work(75, 12)]), 0, 20)).toBeNull()
  })
  const LEGEXT = '0585'
  const legSlot = (weight, warmupRows) => ({ id: LEGEXT, sets: 2, reps: 12, weight, prog: 'off', mode: 'reps', warmup: 'own', warmupRows })
  const legEntry = (slot, sets) => [{ id: LEGEXT, rid: 'R', target: { sets: 2, reps: 12, weight: slot.weight }, planned: { sets: 2, reps: 12, weight: slot.weight }, sets }]
  const S0 = { unit: 'kg', exWeights: {}, routines: [], workouts: [], week: {}, dayPlan: {} }
  it('raising the work weight past a fixed row the session left out offers nothing', () => {
    const slot = legSlot(75, [{ wp: 50, r: 10 }, { wf: 80, wp: 95, r: 12 }])
    let sets = withWarmupBlock(S0, slot, [{ w: 75, r: 12, done: false }, { w: 75, r: 12, done: false }], { grid: 2.5 })
    sets = liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w: 85 })), 2.5).map(x => ({ ...x, done: true }))
    expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [slot] }, legEntry(slot, sets), 0, 0, 2.5)).toBeNull()
  })
  it('lowering the work weight under a fixed row mid-session offers nothing', () => {
    const slot = legSlot(140, [{ wf: 80, wp: 57, r: 10 }, { wp: 75, r: 5 }, { wf: 100, wp: 71, r: 2 }])
    let sets = withWarmupBlock(S0, slot, [{ w: 140, r: 12, done: false }, { w: 140, r: 12, done: false }], { grid: 2.5 })
    expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([80, 100, 105])
    sets = liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w: 90 })), 2.5)
    expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [slot] }, legEntry(slot, sets), 0, 0, 2.5)).toBeNull()
  })
  it('a session that opened at last time’s weight offers nothing when its first set moves', () => {
    const slot = legSlot(140, [{ wp: 70, r: 5 }, { wf: 100, wp: 69, r: 2 }])
    let sets = withWarmupBlock(S0, slot, [{ w: 145, r: 12, done: false }, { w: 145, r: 12, done: false }], { grid: 2.5 })
    expect(sets.filter(isWarmupRow).map(x => [x.w, x.r])).toEqual([[100, 2]])
    sets = liveReramp(sets.map((x, i) => (i === 1 ? { ...x, w: 142.5 } : x)), 2.5)
    expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [slot] }, legEntry(slot, sets), 0, 0, 2.5)).toBeNull()
  })
  it('a session that says how many warm-ups its block built reads back by that, however the sets moved', () => {
    const slot = legSlot(140, [{ wp: 70, r: 5 }, { wf: 100, wp: 69, r: 2 }])
    let sets = withWarmupBlock(S0, slot, [{ w: 145, r: 12, done: false }, { w: 145, r: 12, done: false }], { grid: 2.5 })
    sets = liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w: 142.5 })), 2.5)
    const [e] = legEntry(slot, sets)
    expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [slot] }, [{ ...e, target: { ...e.target, warmupCount: 1 } }], 0, 0, 2.5)).toBeNull()
  })
  it('a unit switch mid-session cannot make an untouched block look changed', () => {
    // Three rows built in lb; read back in kg two of them would land on one weight.
    const slot = { id: BENCH, sets: 3, reps: 5, weight: 54.5, warmup: 'own', warmupRows: [{ wp: 30, r: 5 }, { wf: 25, wp: 46, r: 5 }, { wp: 50, r: 5 }] }
    const sets = [warm(20.5, 5, { wp: 30 }), warm(25, 5, { wf: 25 }), warm(27.25, 5, { wp: 50 }), work(54.5), work(54.5)]
    const e = { id: BENCH, rid: 'R', target: { sets: 3, reps: 5, weight: 54.5, warmupCount: 3 }, sets }
    expect(routineChangesFromEntry({ id: 'R', name: 'Push', ex: [slot] }, [e], 0, 20, 2.5)).toBeNull()
  })
  it('a warm-up you removed is offered even when a work set went lighter', () => {
    const slot = { id: BENCH, sets: 3, reps: 5, weight: 60, warmup: 'own', warmupRows: [{ wp: 40, r: 10 }, { wp: 60, r: 5 }, { wp: 80, r: 3 }] }
    const sets = [warm(35, 5, { wp: 60 }), warm(47.5, 3, { wp: 80 }), work(60), work(60), work(30)]
    const found = routineChangesFromEntry({ id: 'R', name: 'Push', ex: [slot] }, [{ id: BENCH, rid: 'R', target: { sets: 3, reps: 5, weight: 60, warmupCount: 3 }, sets }], 0, 20, 2.5)
    expect(found.changes[0].key).toBe('warmupRows')
  })
  it('in an exercise’s own unit the count uses its grid', () => {
    const slot = legSlot(65.7709, [{ wf: 45.3592, wp: 69, r: 10 }, { wp: 70, r: 5 }])
    const lbGrid = x => Math.round(Math.floor(x / 0.45359237 / 10 + 1e-9) * 10 * 0.45359237 * 10000) / 10000
    const sets = withWarmupBlock(S0, slot, [{ w: 65.7709, r: 12, done: true }, { w: 65.7709, r: 12, done: true }], { grid: lbGrid })
    expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([45.3592])
    expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [slot] }, legEntry(slot, sets), 0, 0, lbGrid)).toBeNull()
  })
  describe('a row the block left out today stays in the routine', () => {
    const slot = legSlot(75, [{ wp: 50, r: 10 }, { wf: 80, wp: 95, r: 12 }])
    const counted = (s, sets) => legEntry(s, sets).map(e => ({ ...e, target: { ...e.target, warmupCount: sets.filter(isWarmupRow).length } }))
    const build = s => withWarmupBlock(S0, s, [{ w: s.weight, r: 12, done: false }, { w: s.weight, r: 12, done: false }], { grid: 2.5 })
    const olderApp = (rows, work, grid = 2.5, floor = 0) => rows.reduce((out, x) => { const w = rungWeight({ wp: x.wp }, work, grid, floor); return w > (out.at(-1) ?? 0) && w < work ? [...out, w] : out }, [])
    it('"Keep these warm-ups" on an untouched light day has nothing to keep', () => {
      const sets = build(slot)
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([37.5])
      expect(ownWarmupsChange(slot, counted(slot, sets)[0], 0, { force: true, grid: 2.5 })).toBeNull()
    })
    it('a reps edit on the other row keeps the fixed row it left out', () => {
      const sets = build(slot).map(x => (isWarmupRow(x) ? { ...x, r: 8, edited: true, done: true } : x))
      const r = { id: 'R', name: 'Legs', ex: [structuredClone(slot)] }
      updateRoutineFromEntry(r, counted(slot, sets), 0, 0, 2.5)
      expect(r.ex[0].warmupRows).toEqual([{ wp: 50, r: 8 }, { wf: 80, wp: 95, r: 12 }])
    })
    it('a share that landed on a fixed row stays too', () => {
      const s2 = legSlot(117.5, [{ wf: 80, wp: 69, r: 12 }, { wp: 70, r: 8 }])
      const sets = build(s2).map(x => (isWarmupRow(x) ? { ...x, r: 10, edited: true } : x))
      const r = { id: 'R', name: 'Legs', ex: [structuredClone(s2)] }
      updateRoutineFromEntry(r, counted(s2, sets), 0, 0, 2.5)
      expect(r.ex[0].warmupRows).toEqual([{ wf: 80, wp: 69, r: 10 }, { wp: 70, r: 8 }])
    })
    it('a fixed weight changed on the watch is read back at the new weight, one side of a per-side row too', () => {
      const s4 = legSlot(100, [{ wf: 40, r: 8 }])
      const r = { id: 'R', name: 'Legs', ex: [s4] }
      const S = { ...S0, active: { id: 'a1', entries: counted(s4, build(s4)) } }
      patchSetIn(S, { wid: 'a1', exId: LEGEXT, entryIdx: 0, setIdx: 0 }, { w: 45, r: 8, done: true }, null)
      expect(routineChangesFromEntry(r, S.active.entries, 0, 0, 2.5).changes[0].to[0].wf).toBe(45)
      const sides = [...rungRows(s4.warmupRows, { work: 100, grid: 2.5, perSide: true }), { w: 100, r: 12, done: false }]
      const T = { ...S0, active: { id: 'a1', entries: counted(s4, sides) } }
      patchSetIn(T, { wid: 'a1', exId: LEGEXT, entryIdx: 0, setIdx: 0, side: 'L' }, { w: 45, r: 8 }, null)
      expect(routineChangesFromEntry(r, T.active.entries, 0, 0, 2.5).changes[0].to[0].wf).toBe(45)
    })
    it('a fixed row done while a lighter work set held it down keeps its own weight', () => {
      const setWork = (sets, w) => liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w })), 2.5)
      const s6 = legSlot(100, [{ wf: 80, r: 10 }])
      let sets = setWork(build(s6), 75)
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([75])
      sets = setWork(sets.map(x => (isWarmupRow(x) ? { ...x, done: true } : x)), 100)
      expect(ownWarmupsChange(s6, counted(s6, sets)[0], 0, { force: true, grid: 2.5 })).toBeNull()
      const s7 = legSlot(100, [{ wp: 50, r: 10 }, { wf: 80, r: 10 }])
      let more = setWork(build(s7), 75)
      more = setWork(more.map(x => (isWarmupRow(x) ? { ...x, done: true } : x)), 100)
      const S = { ...S0, active: { id: 'a1', entries: counted(s7, more) } }
      patchSetIn(S, { wid: 'a1', exId: LEGEXT, entryIdx: 0, setIdx: 0 }, { r: 8 }, null)
      const to = routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [s7] }, S.active.entries, 0, 0, 2.5).changes[0].to
      expect(to.find(x => x.wf).wf).toBe(80)
    })
    it('a fixed row a lighter work set held down keeps its own weight after only its reps were changed on the watch', () => {
      const setWork = (sets, w) => liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w })), 2.5)
      const s8 = legSlot(100, [{ wf: 80, r: 12 }])
      const S = { ...S0, active: { id: 'a1', entries: counted(s8, setWork(build(s8), 75)) } }
      patchSetIn(S, { wid: 'a1', exId: LEGEXT, entryIdx: 0, setIdx: 0 }, { r: 10 }, null)
      const entries = S.active.entries.map(e => ({ ...e, sets: setWork(e.sets, 100) }))
      expect(entries[0].sets.filter(isWarmupRow).map(x => [x.w, x.edited])).toEqual([[75, true]])
      expect(ownWarmupsChange(s8, entries[0], 0, { force: true, grid: 2.5 }).map(x => [x.wf, x.r])).toEqual([[80, 10]])
      expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [s8] }, entries, 0, 0, 2.5).changes[0].to.map(x => [x.wf, x.r])).toEqual([[80, 10]])
    })
    it('a fixed row the watch only ticked keeps its own weight where a lighter work set held it down', () => {
      const setWork = (sets, w) => liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w })), 2.5)
      const s10 = legSlot(100, [{ wf: 80, r: 12 }])
      const S = { ...S0, active: { id: 'a1', entries: counted(s10, setWork(build(s10), 75)) } }
      patchSetIn(S, { wid: 'a1', exId: LEGEXT, entryIdx: 0, setIdx: 0 }, { w: 75, r: 12, done: true }, null)
      const entries = S.active.entries.map(e => ({ ...e, sets: setWork(e.sets, 100) }))
      expect(entries[0].sets.filter(isWarmupRow).map(x => [x.w, x.done])).toEqual([[75, true]])
      expect(ownWarmupsChange(s10, entries[0], 0, { force: true, grid: 2.5 })).toBeNull()
    })
    it('a fixed row typed from 40 to 45 and copied is kept as two rows at 45', () => {
      const s11 = legSlot(100, [{ wf: 40, r: 8 }])
      let sets = build(s11)
      const count = sets.filter(isWarmupRow).length
      sets[0] = markWarmupEdited({ ...sets[0], w: 45, weightOrigin: 'manual' }, 'w')
      sets = copyRowAt(sets, 0)
      const e = legEntry(s11, sets).map(x => ({ ...x, target: { ...x.target, warmupCount: count } }))
      const r = { id: 'R', name: 'Legs', ex: [structuredClone(s11)] }
      updateRoutineFromEntry(r, e, 0, 0, 2.5)
      expect(r.ex[0].warmupRows.map(x => [x.wf, x.r])).toEqual([[45, 8], [45, 8]])
    })
    it('on a light day a fixed row is kept with the share it is of the day\'s plan, on a slot with no weight of its own too, one typed that day too', () => {
      const setWork = (sets, w) => liveReramp(sets.map(x => (isWarmupRow(x) ? x : { ...x, w })), 2.5)
      for (const saved of [60, 0]) {
        const s12 = legSlot(saved, [{ wf: 40, wp: 67, r: 5 }, { wf: 50, wp: 84, r: 3 }])
        const sets = setWork(build({ ...s12, weight: 60 }), 45)
        expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([40, 45])
        sets[0] = markWarmupEdited({ ...sets[0], w: 42.5, weightOrigin: 'manual' }, 'w')
        const r = { id: 'R', name: 'Legs', ex: [structuredClone(s12)] }
        updateRoutineFromEntry(r, counted(s12, sets).map(e => ({ ...e, target: { ...e.target, warmupWork: 60 } })), 0, 0, 2.5)
        expect(r.ex[0].warmupRows).toEqual([{ wf: 42.5, wp: 71, r: 5 }, { wf: 50, wp: 84, r: 3 }])
      }
    })
    it('a fixed row is kept as the share an older app builds it from at the weight the session opened at, whatever the slot or the target says', () => {
      const s = legSlot(110, [{ wf: 80, wp: 73, r: 12 }])
      const sets = build({ ...s, weight: 117.5 })
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([80])
      sets[0] = markWarmupEdited({ ...sets[0], r: 10 }, 'r')
      for (const [weight, warmupWork] of [[117.5, 117.5], [110, 117.5], [130, 117.5], [130, undefined]]) {
        const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, weight, warmupWork } }))
        const rows = ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })
        expect(rows).toEqual([{ wf: 80, wp: 69, r: 10 }])
        expect(rungWeight({ wp: rows[0].wp }, 117.5, 2.5, 0)).toBe(80)
      }
    })
    it('on a light day, a fixed row left out at or over the weight the session opened at keeps the share it was saved with, for an older app and a swapped exercise too', () => {
      const s = legSlot(100, [{ wp: 50, r: 10 }, { wf: 70, wp: 70, r: 6 }, { wf: 80, wp: 80, r: 8 }])
      const built = build({ ...s, weight: 70 })
      expect(built.filter(isWarmupRow).map(x => x.w)).toEqual([35])
      const sets = liveReramp(built.map(x => (isWarmupRow(x) ? x : { ...x, w: 65 })), 2.5)
      sets[0] = markWarmupEdited({ ...sets[0], r: 8 }, 'r')
      const r = { id: 'R', name: 'Legs', ex: [structuredClone(s)] }
      updateRoutineFromEntry(r, counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 70 } })), 0, 0, 2.5)
      expect(r.ex[0].warmupRows).toEqual([{ wp: 50, r: 8 }, { wf: 70, wp: 70, r: 6 }, { wf: 80, wp: 80, r: 8 }])
      expect(rungRows(r.ex[0].warmupRows.map(x => ({ wp: x.wp, r: x.r })), { work: 100, grid: 2.5 }).map(x => x.w)).toEqual([50, 70, 80])
      expect(replaceSlotExercise(r.ex[0], BENCH, null).warmupRows).toEqual([{ wp: 50, r: 8 }, { wp: 70, r: 6 }, { wp: 80, r: 8 }])
    })
    it('on a light day a fixed row the light work set held down gets the share it has on a day as planned, not the capped 95', () => {
      const s = legSlot(25, [{ wf: 10, wp: 40, r: 10 }, { wf: 22.5, wp: 90, r: 2 }])
      const built = build(s)
      expect(built.filter(isWarmupRow).map(x => x.w)).toEqual([10, 22.5])
      const keep = w => {
        const sets = liveReramp(built.map(x => (isWarmupRow(x) ? x : { ...x, w })), 2.5)
        sets[0] = markWarmupEdited({ ...sets[0], r: 8 }, 'r')
        const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 25 } }))
        return ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })
      }
      expect(keep(25)).toEqual([{ wf: 10, wp: 40, r: 8 }, { wf: 22.5, wp: 90, r: 2 }])
      expect(keep(20)).toEqual(keep(25))
    })
    it('on a 5 kg rack a light day keeps every fixed row at the share a day as planned gives it, for a swapped exercise and an older app too', () => {
      const grid = x => Math.floor(x / 5 + 1e-9) * 5
      const s = legSlot(30, [{ wf: 15, wp: 50, r: 10 }, { wf: 25, wp: 84, r: 3 }])
      const built = withWarmupBlock(S0, s, [{ w: 30, r: 12, done: false }, { w: 30, r: 12, done: false }], { grid })
      expect(built.filter(isWarmupRow).map(x => x.w)).toEqual([15, 25])
      const keep = w => {
        const sets = liveReramp(built.map(x => (isWarmupRow(x) ? x : { ...x, w })), grid)
        sets[0] = markWarmupEdited({ ...sets[0], r: 8 }, 'r')
        const r = { id: 'R', name: 'Legs', ex: [structuredClone(s)] }
        updateRoutineFromEntry(r, counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 30 } })), 0, 0, grid)
        return r.ex[0]
      }
      expect(keep(25).warmupRows).toEqual(keep(30).warmupRows)
      expect(replaceSlotExercise(keep(25), BENCH, null).warmupRows.map(x => x.wp)).toEqual([50, 84])
      expect(rungRows(keep(25).warmupRows.map(x => ({ wp: x.wp, r: x.r })), { work: 35, grid }).map(x => x.w)).toEqual([15, 25])
    })
    it('on a day as planned, a fixed row merged into its twin keeps the share it was saved with', () => {
      const s = legSlot(70, [{ wf: 50, wp: 74, r: 5 }, { wf: 50, wp: 74, r: 3 }])
      const sets = build(s)
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([50])
      sets[0] = markWarmupEdited({ ...sets[0], r: 6 }, 'r')
      const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 70 } }))
      expect(ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })).toEqual([{ wf: 50, wp: 72, r: 6 }, { wf: 50, wp: 74, r: 3 }])
    })
    it('on a light day a fixed row merged into its twin, or with the bar row, keeps the share it was saved with, as on a day as planned', () => {
      const keepAt = (s, w, floor = 0) => {
        const built = withWarmupBlock(S0, s, [{ w: s.weight, r: 12, done: false }, { w: s.weight, r: 12, done: false }], { grid: 2.5, floor })
        const sets = liveReramp(built.map(x => (isWarmupRow(x) ? x : { ...x, w })), 2.5, floor)
        sets[0] = markWarmupEdited({ ...sets[0], r: sets[0].r + 1 }, 'r')
        const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: s.weight } }))
        return ownWarmupsChange(s, e, floor, { force: true, grid: 2.5 })
      }
      const twins = legSlot(70, [{ wf: 50, wp: 74, r: 5 }, { wf: 50, wp: 74, r: 3 }])
      expect(keepAt(twins, 65)).toEqual([{ wf: 50, wp: 72, r: 6 }, { wf: 50, wp: 74, r: 3 }])
      const bar = { id: BENCH, sets: 2, reps: 12, weight: 105, prog: 'off', mode: 'reps', warmup: 'own', warmupRows: [{ wf: 10, wp: 52, r: 3 }, { wf: 12.5, wp: 57, r: 7 }] }
      expect(keepAt(bar, 75, 20)).toEqual(keepAt(bar, 105, 20))
      expect(keepAt(bar, 75, 20)[1]).toEqual({ wf: 12.5, wp: 57, r: 7 })
    })
    it('a light day with a warm-up removed keeps the block in the order a day as planned gives, which an older app builds from', () => {
      const slot = legSlot(120, [{ wp: 30, r: 8 }, { wf: 56.5, wp: 48, r: 5 }, { wp: 57, r: 11 }])
      const built = build(slot)
      expect(built.filter(isWarmupRow).map(x => x.w)).toEqual([35, 56.5, 67.5])
      const keep = sets => ownWarmupsChange(slot, counted(slot, built).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: 120 } }))[0], 0, { force: true, grid: 2.5 })
      const light = liveReramp(built.map(x => (isWarmupRow(x) ? x : { ...x, w: 75 })), 2.5)
      expect(light.filter(isWarmupRow).map(x => x.w)).toEqual([22.5, 42.5, 56.5])
      const planned = keep(built.filter(x => x.w !== 35))
      expect(planned).toEqual([{ wf: 56.5, wp: 48, r: 5 }, { wp: 57, r: 11 }])
      expect(keep(light.filter(x => x.w !== 22.5))).toEqual(planned)
      expect(olderApp(keep(light.filter(x => x.w !== 22.5)), 120)).toEqual([57.5, 67.5])
    })
    it('one side of a per-side fixed warm-up a light day held down, typed lower, leaves the row at its own weight, as on a day as planned', () => {
      const slot = { id: '0294', sets: 2, reps: 12, weight: 20, prog: 'off', mode: 'reps', side: true, warmup: 'own', warmupRows: [{ wf: 17.5, wp: 88, r: 5 }] }
      const opened = withWarmupBlock(S0, slot, [makeSideSet({ w: 20, r: 12, done: false }), makeSideSet({ w: 20, r: 12, done: false })], { grid: 2.5 })
      expect(opened.filter(isWarmupRow).map(x => [x.sides.L.w, x.sides.R.w])).toEqual([[17.5, 17.5]])
      const typeL = sets => sets.map(x => (isWarmupRow(x) ? markWarmupTyped(setSideField(x, 'L', 'w', 12.5), 'w', 'L') : x))
      const keep = sets => ownWarmupsChange(slot, { id: '0294', rid: 'R', target: { sets: 2, reps: 12, weight: 20, side: true, warmupCount: 1, warmupWork: 20 }, sets }, 0, { force: true, grid: 2.5 })
      const light = liveReramp(opened.map(x => (isWarmupRow(x) ? x : makeSideSet({ w: 15, r: 12, done: false }))), 2.5)
      expect(light.filter(isWarmupRow).map(x => [x.sides.L.w, x.sides.R.w])).toEqual([[15, 15]])
      expect(keep(typeL(opened))).toBeNull()
      expect(keep(typeL(light))).toBeNull()
    })
    it('on a day heavier than the session opened at, a fixed row is kept as the share it is of the day\'s weight', () => {
      const s = legSlot(110, [{ wf: 80, wp: 73, r: 12 }])
      const sets = liveReramp(build({ ...s, weight: 117.5 }).map(x => (isWarmupRow(x) ? x : { ...x, w: 125 })), 2.5)
      sets[0] = markWarmupEdited({ ...sets[0], r: 10 }, 'r')
      const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 117.5 } }))
      expect(ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })).toEqual([{ wf: 80, wp: 64, r: 10 }])
    })
    it('past the weight where a share and a fixed row cross, a kept block has them in the order an older app builds both from', () => {
      const s = legSlot(100, [{ wp: 45, r: 5 }, { wf: 50, wp: 50, r: 8 }])
      const sets = build({ ...s, weight: 120 })
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([50, 52.5])
      const i = sets.findIndex(x => x.wp === 45)
      sets[i] = markWarmupEdited({ ...sets[i], r: 6 }, 'r')
      const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 120 } }))
      const kept = ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })
      expect(kept).toEqual([{ wf: 50, wp: 42, r: 8 }, { wp: 45, r: 6 }])
      expect(olderApp(kept, 120)).toEqual([50, 52.5])
    })
    it('past the weight where a share and a fixed row cross, or with a block saved out of order, an untouched day has nothing to keep', () => {
      const keep = (s, weight) => {
        const [e] = counted(s, build({ ...s, weight })).map(x => ({ ...x, target: { ...x.target, warmupWork: weight } }))
        return ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })
      }
      expect(keep(legSlot(100, [{ wp: 45, r: 5 }, { wf: 50, wp: 50, r: 8 }]), 120)).toBeNull()
      expect(keep(legSlot(100, [{ wp: 60, r: 3 }, { wp: 40, r: 5 }]), 100)).toBeNull()
    })
    it('a warm-up copied and typed between two others is kept in its place, where an older app builds it', () => {
      for (const top of [{ wp: 60, r: 3 }, { wf: 60, wp: 60, r: 3 }]) {
        const s = legSlot(100, [{ wp: 40, r: 5 }, top])
        const sets = copyRowAt(build(s), 0)
        sets[1] = markWarmupTyped({ ...sets[1], w: 50 }, 'w')
        expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([40, 50, 60])
        const [e] = counted(s, build(s)).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: 100 } }))
        const kept = ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })
        expect(kept.map(x => x.wf ?? x.wp)).toEqual([40, 50, 60])
        expect(olderApp(kept, 100)).toEqual([40, 50, 60])
      }
    })
    it('a warm-up added after the rows the block built goes before a fixed row the session left out, where an older app builds it', () => {
      const sets = insertWarmupRow(build(slot), 'reps', { id: LEGEXT, reps: 12, weight: 75 }, 2.5, 0)
      const k = sets.findIndex(x => !isWarmupRow(x)) - 1
      sets[k] = markWarmupEdited(sets[k])
      const [e] = counted(slot, build(slot)).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: 75 } }))
      const kept = ownWarmupsChange(slot, e, 0, { force: true, grid: 2.5 })
      expect(kept.map(x => x.wf ?? 'share')).toEqual(['share', 'share', 80])
      expect(olderApp(kept, 75)).toEqual([37.5, 55, 70])
    })
    it('a warm-up copied and typed today goes in by weight with the rows put back, where an older app builds them all', () => {
      const keepCopy = (s, grid, at) => {
        const built = withWarmupBlock(S0, s, [{ w: s.weight, r: 12, done: false }, { w: s.weight, r: 12, done: false }], { grid })
        const sets = copyRowAt(built, at)
        sets[at + 1] = markWarmupTyped({ ...sets[at + 1], w: 70 }, 'w')
        const [e] = counted(s, built).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: s.weight } }))
        return ownWarmupsChange(s, e, 0, { force: true, grid }).map(x => x.wf ?? x.wp)
      }
      const fixed = legSlot(75, [{ wp: 40, r: 5 }, { wf: 80, wp: 80, r: 3 }, { wp: 90, r: 3 }])
      for (const at of [0, 1]) expect(keepCopy(fixed, 2.5, at)).toEqual([40, 80, 90, 94])
      expect(olderApp([{ wp: 40 }, { wp: 80 }, { wp: 90 }, { wp: 94 }], 100)).toEqual([40, 80, 90, 92.5])
      const shares = legSlot(75, [{ wp: 40, r: 5 }, { wp: 45, r: 5 }, { wp: 90, r: 3 }])
      for (const at of [0, 1]) expect(keepCopy(shares, 5, at)).toEqual([40, 45, 90, 94])
    })
    it('over five rows, a row put back gives way to a warm-up added today, a twin first, then the heaviest', () => {
      const keepAdded = s => {
        const built = build(s)
        const sets = insertWarmupRow(built, 'reps', { id: LEGEXT, reps: 12, weight: s.weight }, 2.5, 0)
        const k = sets.findIndex(x => !isWarmupRow(x)) - 1
        sets[k] = markWarmupEdited(sets[k])
        const [e] = counted(s, built).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: s.weight } }))
        return ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })
      }
      const twin = keepAdded(legSlot(80, [{ wp: 40, r: 5 }, { wp: 40, r: 8 }, { wp: 55, r: 3 }, { wp: 70, r: 2 }, { wf: 90, wp: 95, r: 1 }]))
      expect(twin.map(x => [x.wf ?? x.wp, x.r])).toEqual([[40, 5], [55, 3], [70, 2], [85, 12], [90, 1]])
      const heavy = [{ wf: 90, wp: 90, r: 2 }, { wf: 100, wp: 95, r: 1 }]
      for (const rows of [[{ wp: 40, r: 5 }, { wp: 55, r: 3 }, { wp: 70, r: 2 }, ...heavy], [heavy[1], { wp: 40, r: 5 }, { wp: 55, r: 3 }, { wp: 70, r: 2 }, heavy[0]]]) {
        expect(keepAdded(legSlot(80, rows)).map(x => x.wf ?? x.wp)).toEqual([40, 55, 70, 85, 90])
      }
    })
    it('two rows an older app builds on one weight today go by their share, the order it builds both in at a heavier weight', () => {
      const s = legSlot(30, [{ wp: 45, r: 5 }, { wf: 12, r: 8 }])
      const built = withWarmupBlock(S0, s, [{ w: 30, r: 12, done: false }, { w: 30, r: 12, done: false }], { grid: 5 })
      const sets = built.map(x => (x.wp === 45 ? markWarmupEdited({ ...x, r: 6 }, 'r') : x))
      const [e] = counted(s, built).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: 30 } }))
      const kept = ownWarmupsChange(s, e, 0, { force: true, grid: 5 })
      expect(kept).toEqual([{ wf: 12, r: 8, wp: 40 }, { wp: 45, r: 6 }])
      expect(olderApp(kept, 60, 5)).toEqual([20, 25])
    })
    it('the next session builds a warm-up you changed as you did it, when a saved row on its weight was left out', () => {
      const cases = [
        [[{ wp: 42, r: 8 }, { wp: 40, r: 5 }, { wp: 60, r: 3 }], 100, 5, 10],
        [[{ wp: 15, r: 8 }, { wb: true, r: 10 }, { wp: 50, r: 5 }], 100, 2.5, 12],
        [[{ wf: 60, wp: 60, r: 5 }, { wf: 60, wp: 60, r: 3 }, { wp: 80, r: 2 }], 90, 2.5, 6],
      ]
      const shown = (rows, w, grid) => rungRows(rows, { work: w, grid, floor: 20 }).map(x => x.w + 'x' + x.r)
      for (const [warmupRows, w, grid, reps] of cases) {
        const slot = { id: BENCH, sets: 2, reps: 8, weight: w, warmup: 'own', warmupRows }
        const block = rungRows(ownRowsOf(slot), { work: w, grid, floor: 20 })
        const sets = [markWarmupEdited({ ...block[0], r: reps }, 'r'), ...block.slice(1), { w, r: 8, done: false }, { w, r: 8, done: false }]
        const e = { id: BENCH, rid: 'R', target: { sets: 2, reps: 8, weight: w, warmupCount: block.length, warmupWork: w }, sets }
        for (const force of [true, false]) {
          const kept = ownWarmupsChange(slot, e, 20, { force, grid })
          expect(shown(kept, w, grid)).toEqual(sets.filter(isWarmupRow).map(x => x.w + 'x' + x.r))
          if (w === 100 && grid === 5) expect(shown(kept, 120, 5)).toEqual(['45x5', '50x10', '70x3'])
        }
      }
    })
    it('a row put back on the weight of a row read back goes no earlier than its own share, where an older app still builds every row done today', () => {
      const slot = { id: BENCH, sets: 2, reps: 8, weight: 60, warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 60, r: 5 }, { wf: 40, wp: 67, r: 3 }, { wf: 40, wp: 67, r: 3 }] }
      const block = rungRows(ownRowsOf(slot), { work: 100, grid: 2.5, floor: 20 })
      expect(block.map(x => x.w)).toEqual([20, 40, 60])
      const sets = [...block.slice(0, 2), markWarmupEdited({ ...block[2], r: 6 }, 'r'), { w: 100, r: 8, done: false }, { w: 100, r: 8, done: false }]
      const e = { id: BENCH, rid: 'R', target: { sets: 2, reps: 8, weight: 100, warmupCount: 3, warmupWork: 100 }, sets }
      for (const force of [true, false]) {
        const kept = ownWarmupsChange(slot, e, 20, { force, grid: 2.5 })
        expect(rungRows(kept, { work: 100, grid: 2.5, floor: 20 }).map(x => x.w + 'x' + x.r)).toEqual(['20x10', '40x3', '60x6'])
        expect(olderApp(kept, 100, 2.5, 20)).toEqual([40, 60, 65])
      }
      const leg = legSlot(30, [{ wf: 15, wp: 50, r: 8 }, { wp: 60, r: 5 }, { wf: 17, wp: 57, r: 6 }])
      const rows = rungRows(ownRowsOf(leg), { work: 30, grid: 5, floor: 0 })
      expect(rows.map(x => x.w)).toEqual([15, 17])
      const legSets = [rows[0], markWarmupEdited({ ...rows[1], r: 8 }, 'r'), { w: 30, r: 12, done: false }, { w: 30, r: 12, done: false }]
      const kept = ownWarmupsChange(leg, { id: LEGEXT, rid: 'R', target: { sets: 2, reps: 12, weight: 30, warmupCount: 2, warmupWork: 30 }, sets: legSets }, 0, { force: true, grid: 5 })
      expect(kept).toEqual([{ wf: 15, wp: 50, r: 8 }, { wf: 17, wp: 57, r: 8 }, { wp: 60, r: 5 }])
      expect(olderApp(kept, 100, 5)).toEqual([50, 55, 60])
    })
    it('fixed twins put back with an old share go after the row the session built, and a share lighter than both keeps its place, where an older app builds it', () => {
      const s = legSlot(40, [{ wf: 16, wp: 15, r: 11 }, { wf: 16, wp: 15, r: 6 }, { wp: 25, r: 8 }])
      const rows = rungRows(ownRowsOf(s), { work: 40, grid: 2.5, floor: 0 })
      expect(rows.map(x => x.w)).toEqual([10, 16])
      const sets = [rows[0], markWarmupEdited({ ...rows[1], r: 12 }, 'r'), { w: 40, r: 12, done: false }, { w: 40, r: 12, done: false }]
      const kept = ownWarmupsChange(s, { id: LEGEXT, rid: 'R', target: { sets: 2, reps: 12, weight: 40, warmupCount: 2, warmupWork: 40 }, sets }, 0, { force: true, grid: 2.5 })
      expect(kept).toEqual([{ wp: 25, r: 8 }, { wf: 16, wp: 40, r: 12 }, { wf: 16, wp: 15, r: 6 }])
      expect(olderApp(kept, 100)).toEqual([25, 40])
    })
    it('a fixed row over the work weight goes by its own share, next to a row the session built just under the work weight', () => {
      const s = legSlot(42.5, [{ wf: 42, r: 9 }, { wf: 46, wp: 74, r: 2 }])
      const rows = rungRows(ownRowsOf(s), { work: 42.5, grid: 2.5, floor: 0 })
      expect(rows.map(x => x.w)).toEqual([42])
      const sets = [markWarmupEdited({ ...rows[0], r: 10 }, 'r'), { w: 42.5, r: 12, done: false }, { w: 42.5, r: 12, done: false }]
      const kept = ownWarmupsChange(s, { id: LEGEXT, rid: 'R', target: { sets: 2, reps: 12, weight: 42.5, warmupCount: 1, warmupWork: 42.5 }, sets }, 0, { force: true, grid: 2.5 })
      expect(kept).toEqual([{ wf: 46, wp: 74, r: 2 }, { wf: 42, wp: 95, r: 10 }])
      expect(olderApp(kept, 42.5)).toEqual([30, 40])
    })
    it('two rows an older app builds on one weight go lighter first, and on one weight the row the session built goes first, on a light day with a warm-up removed as on a day as planned', () => {
      const s = legSlot(57.5, [{ wp: 27, r: 3 }, { wf: 14.5, r: 6 }, { wf: 33, r: 3 }])
      const built = build(s)
      const keep = sets => ownWarmupsChange(s, counted(s, built).map(x => ({ ...x, sets, target: { ...x.target, warmupWork: 57.5 } }))[0], 0, { force: true, grid: 2.5 })
      const light = liveReramp(built.map(x => (isWarmupRow(x) ? x : { ...x, w: 52.5 })), 2.5)
      expect(light.filter(isWarmupRow).map(x => x.w)).toEqual([12.5, 14.5, 33])
      const planned = keep(built.filter(x => x.w !== 33))
      expect(planned).toEqual([{ wf: 14.5, wp: 27, r: 6 }, { wp: 27, r: 3 }])
      expect(keep(light.filter(x => x.w !== 33))).toEqual(planned)
      const s15 = legSlot(57.5, [{ wp: 27, r: 3 }, { wf: 15, r: 6 }])
      const b15 = build(s15)
      b15[0] = markWarmupEdited({ ...b15[0], r: 5 }, 'r')
      const [e15] = counted(s15, b15).map(x => ({ ...x, target: { ...x.target, warmupWork: 57.5 } }))
      expect(b15.filter(isWarmupRow).map(x => x.w)).toEqual([15])
      expect(ownWarmupsChange(s15, e15, 0, { force: true, grid: 2.5 })).toEqual([{ wf: 15, wp: 27, r: 5 }, { wp: 27, r: 3 }])
      const s155 = legSlot(57.5, [{ wp: 27, r: 3 }, { wf: 15.5, r: 6 }])
      const b155 = build(s155)
      b155[0] = markWarmupEdited({ ...b155[0], r: 5 }, 'r')
      const [e155] = counted(s155, b155).map(x => ({ ...x, target: { ...x.target, warmupWork: 57.5 } }))
      expect(b155.filter(isWarmupRow).map(x => x.w)).toEqual([15, 15.5])
      expect(ownWarmupsChange(s155, e155, 0, { force: true, grid: 2.5 })).toEqual([{ wp: 27, r: 5 }, { wf: 15.5, wp: 27, r: 6 }])
    })
    it('on a day as planned, a fixed row left out over the work weight keeps the share it was saved with', () => {
      const s = legSlot(70, [{ wp: 50, r: 10 }, { wf: 80, wp: 80, r: 8 }])
      const sets = build(s)
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([35])
      sets[0] = markWarmupEdited({ ...sets[0], r: 8 }, 'r')
      const [e] = counted(s, sets).map(x => ({ ...x, target: { ...x.target, warmupWork: 70 } }))
      expect(ownWarmupsChange(s, e, 0, { force: true, grid: 2.5 })).toEqual([{ wp: 50, r: 8 }, { wf: 80, wp: 80, r: 8 }])
    })
    it('a fixed row left out today goes back in its own place, not in the place of another fixed row', () => {
      const s9 = legSlot(70, [{ wf: 80, r: 12 }, { wf: 60, r: 10 }])
      const sets = build(s9)
      expect(sets.filter(isWarmupRow).map(x => x.w)).toEqual([60])
      const S = { ...S0, active: { id: 'a1', entries: counted(s9, sets) } }
      patchSetIn(S, { wid: 'a1', exId: LEGEXT, entryIdx: 0, setIdx: 0 }, { r: 8 }, null)
      const to = routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [s9] }, S.active.entries, 0, 0, 2.5).changes[0].to
      expect(to.map(x => [x.wf, x.r])).toEqual([[80, 12], [60, 8]])
    })
    it('at five rows, a row put back gives way to a warm-up you added', () => {
      const s5 = legSlot(75, [{ wp: 20, r: 10 }, { wp: 40, r: 8 }, { wp: 60, r: 6 }, { wp: 80, r: 4 }, { wf: 80, r: 2 }])
      const built = build(s5)
      const count = built.filter(isWarmupRow).length
      const sets = [...built.filter(isWarmupRow), markWarmupEdited({ w: 65, r: 3, done: false, phase: 'warmup', warmup: true }), ...built.filter(x => !isWarmupRow(x))]
      const e = legEntry(s5, sets).map(x => ({ ...x, target: { ...x.target, warmupCount: count } }))
      const to = routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [s5] }, e, 0, 0, 2.5).changes[0].to
      expect(to).toHaveLength(5)
      expect(to.some(x => x.wf === 80)).toBe(false)
    })
    it('once you removed a row it built, the routine takes the session as it is', () => {
      const s3 = legSlot(140, [{ wp: 50, r: 10 }, { wf: 80, wp: 57, r: 8 }, { wf: 150, r: 3 }])
      const built = build(s3)
      expect(built.filter(isWarmupRow).map(x => x.w)).toEqual([70, 80])
      const sets = built.filter(x => !(isWarmupRow(x) && x.wp === 50))
      const e = legEntry(s3, sets).map(x => ({ ...x, target: { ...x.target, warmupCount: 2 } }))
      expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [s3] }, e, 0, 0, 2.5).changes[0].to.map(x => x.wf)).toEqual([80])
    })
  })
  it('a warm-up typed at 80 under 117.5 is kept as the share that builds 80 on the grid, not the plain ratio', () => {
    const rows = [warm(80, 12, { weightOrigin: 'manual', edited: true }), work(117.5, 12)]
    expect(ownRowsFromSession(rows, 0, 2.5)).toEqual([{ wp: 69, r: 12 }])
  })
  it('on an assistance machine, a day with more help than planned keeps a fixed row the share it is of the plan', () => {
    const ASSIST = '0017'
    const slot = { id: ASSIST, sets: 2, reps: 8, weight: 40, prog: 'off', mode: 'reps', warmup: 'own', warmupRows: [{ wf: 30, wp: 75, r: 8 }] }
    const e = { id: ASSIST, rid: 'R', target: { sets: 2, reps: 8, weight: 40, warmupWork: 40 }, sets: [warm(30, 6, { wf: 30, edited: true }), work(50, 8), work(50, 8)] }
    expect(ownWarmupsChange(slot, e, 0, { force: true, grid: 2.5 })).toEqual([{ wf: 30, wp: 75, r: 6 }])
    const { warmupWork: _, ...before } = e.target
    expect(ownWarmupsChange(slot, { ...e, target: before }, 0, { force: true, grid: 2.5 })).toEqual([{ wf: 30, wp: 60, r: 6 }])
  })
  it('on an assistance machine, a block read back after a warm-up was removed keeps its order', () => {
    const slot = { id: '0017', sets: 2, reps: 8, weight: 50, prog: 'off', mode: 'reps', warmup: 'own', warmupRows: [{ wp: 50, r: 8 }, { wf: 40, wp: 80, r: 5 }, { wp: 70, r: 3 }] }
    const e = { id: '0017', rid: 'R', target: { sets: 2, reps: 8, weight: 50, warmupCount: 3, warmupWork: 50 }, sets: [warm(75, 8, { wp: 50 }), warm(40, 4, { wf: 40, edited: true }), work(50, 8)] }
    expect(ownWarmupsChange(slot, e, 0, { force: true, grid: 2.5 }).map(x => x.wf ?? 'share')).toEqual(['share', 40])
  })
  it('on an assistance machine, a warm-up copied in the session is kept right after the row it copies', () => {
    const slot = { id: '0017', sets: 2, reps: 8, weight: 50, prog: 'off', mode: 'reps', warmup: 'own', warmupRows: [{ wp: 50, r: 8 }, { wf: 40, wp: 80, r: 5 }] }
    const sets = copyRowAt([warm(75, 8, { wp: 50 }), warm(40, 5, { wf: 40 }), work(50, 8)], 0)
    sets[1] = markWarmupEdited({ ...sets[1], r: 6 }, 'r')
    const e = { id: '0017', rid: 'R', target: { sets: 2, reps: 8, weight: 50, warmupCount: 2, warmupWork: 50 }, sets }
    expect(ownWarmupsChange(slot, e, 0, { force: true, grid: 2.5 }).map(x => [x.wf ?? 'share', x.r])).toEqual([['share', 8], ['share', 6], [40, 5]])
  })
  it('a per-side fixed warm-up the watch changed as a whole is read back at its new weight', () => {
    const row = { ...makeSideSet({ w: 20, r: 10, done: true, phase: 'warmup', warmup: true, wf: 17.5 }), weightOrigin: 'manual', edited: true }
    expect(ownRowsFromSession([row, work(25, 12)], 0, 2.5)).toMatchObject([{ wf: 20 }])
  })
  it('a share that lands on a fixed row today offers nothing', () => {
    const slot = legSlot(117.5, [{ wf: 80, wp: 69, r: 12 }, { wp: 70, r: 8 }])
    const sets = withWarmupBlock(S0, slot, [work(117.5, 12), work(117.5, 12)], { grid: 2.5 }).map(x => ({ ...x, done: true }))
    expect(sets.filter(isWarmupRow).map(x => [x.w, x.r])).toEqual([[80, 12]])
    expect(routineChangesFromEntry({ id: 'R', name: 'Legs', ex: [slot] }, legEntry(slot, sets), 0, 0, 2.5)).toBeNull()
  })
  it('a stray non-number wf is no fixed weight, through a unit switch too', () => {
    const S = { unit: 'kg', routines: [{ id: 'r', ex: [legSlot(100, [{ wp: 50, wf: true, r: 10 }])] }], workouts: [] }
    expect(convertStateUnit(S, 'lb').routines[0].ex[0].warmupRows).toEqual([{ wp: 50, wf: true, r: 10 }])
  })
  it('a running session’s backup plan converts with the profile', () => {
    const S = { unit: 'kg', routines: [], workouts: [], active: { id: 'a', entries: [{ id: LEGEXT, target: { sets: 2, reps: 12, weight: 110, subs: [BENCH], subCfg: { [BENCH]: { sets: 3, reps: 5, weight: 60, warmup: 'own', warmupRows: [{ wf: 40, r: 8 }] } } }, sets: [work(110, 12)] }] } }
    expect(convertStateUnit(S, 'lb').active.entries[0].target.subCfg[BENCH]).toMatchObject({ weight: 132.5, warmupRows: [{ wf: 88, r: 8 }] })
  })
  it('the work weight a running session built its own warm-ups on converts with the profile', () => {
    const S = { unit: 'kg', routines: [], workouts: [], active: { id: 'a', entries: [{ id: LEGEXT, target: { sets: 2, reps: 12, weight: 110, warmupWork: 117.5 }, sets: [work(117.5, 12)] }] } }
    const e = convertStateUnit(S, 'lb').active.entries[0]
    expect(e.target.warmupWork).toBe(e.sets[0].w)
  })
  it('a fixed row goes back to its share when the slot takes another exercise', () => {
    const slot = { id: '0585', sets: 2, mode: 'reps', reps: 12, weight: 110, warmup: 'own', warmupRows: [{ wf: 80, wp: 73, r: 12 }, { wb: true, r: 5 }] }
    expect(replaceSlotExercise(slot, BENCH, null).warmupRows).toEqual([{ wp: 73, r: 12 }, { wb: true, r: 5 }])
    const bare = replaceSlotExercise({ ...slot, warmupRows: [{ wf: 80, r: 12 }] }, BENCH, null)
    expect(bare.warmup).toBeUndefined()
    expect(bare.warmupRows).toBeUndefined()
  })
  it('a plan file in lb brings the fixed weight over in kg', () => {
    const S = { unit: 'lb', routines: [routineWith({ weight: 135, warmup: 'own', warmupRows: [{ wf: 95, r: 8 }, { wp: 80, r: 3 }] })], week: {} }
    const back = parsePlan(JSON.stringify(buildPlanBundle(S, 'Push')), 'kg')
    expect(back.routines[0].ex[0].warmupRows).toEqual([{ wf: 43, r: 8 }, { wp: 80, r: 3 }])
  })
})
