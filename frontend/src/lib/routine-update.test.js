import { describe, expect, it } from 'vitest'
import { routineOffers, updatedRoutineEx, applyRoutineOffer, offersMoreThanAdditions, routineBase } from './routine-update.ts'

// #1705: what a finished session changes in the routine it was started from.
const clone = v => structuredClone(v)
const row = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const prog = { policy: 'linear', kind: 'up' }
const off = { policy: 'off', kind: 'off' }
const entry = (id, sets, extra = {}) => ({ id, rid: 'r1', target: { sets: 3, reps: 8 }, planned: { sets: 3, reps: 8 }, plan: prog, sets, ...extra })
const three = (w = 60, r = 8) => [row(w, r), row(w, r), row(w, r)]
const routine = (ex, extra = {}) => ({ id: 'r1', name: 'Push A', ex, ...extra })
const slot = (id, extra = {}) => ({ id, sets: 3, reps: 8, weight: 60, ...extra })
const session = (entries, extra = {}) => ({ routineIds: ['r1'], entries, ...extra })
const addedSlot = e => ({ id: e.id, sets: e.sets.length, reps: 12, ...(e.sg ? { sg: e.sg } : {}) })
const swapSlot = (s, id) => ({ ...s, id, weight: 0 })
const kinds = offer => offer.changes.map(c => c.kind)
const offerFor = (r, entries, ctx = {}, extra) => routineOffers(session(entries, extra), [r], { addedSlot, ...ctx })[0]

describe('routineOffers: what changed', () => {
  it('offers nothing when the session followed the routine', () => {
    const r = routine([slot('0025'), slot('0334')])
    expect(routineOffers(session([entry('0025', three()), entry('0334', three())]), [r], { addedSlot })).toEqual([])
  })

  it('an exercise taken out of the session is removed; one left unticked is a workout finished early', () => {
    const r = routine([slot('0025'), slot('0334'), slot('0291')])
    const left = { ...entry('0291', three()), sets: three().map(s => ({ ...s, done: false })) }
    const offer = offerFor(r, [entry('0025', three()), left])
    expect(offer.changes).toEqual([{ key: 'remove:1', kind: 'remove', at: 1, id: '0334' }])
  })

  it('reads an in-place swap as the slot changing exercise, and only once something was done', () => {
    const r = routine([slot('0025'), slot('0334')])
    const swapped = entry('0291', three(), { swapFrom: ['0334'] })
    expect(offerFor(r, [entry('0025', three()), swapped]).changes).toEqual([{ key: 'swap:1', kind: 'swap', at: 1, from: '0334', to: '0291' }])
    const idle = { ...swapped, sets: three().map(s => ({ ...s, done: false })) }
    expect(offerFor(r, [entry('0025', three()), idle])).toBeUndefined()
  })

  it('notices the order', () => {
    const r = routine([slot('0025'), slot('0334'), slot('0291')])
    expect(kinds(offerFor(r, [entry('0334', three()), entry('0025', three()), entry('0291', three())]))).toEqual(['order'])
  })

  it('lists an added exercise; one from Add exercise alone is left to "New in this workout"', () => {
    const r = routine([slot('0025')])
    const flagged = offerFor(r, [entry('0025', three()), entry('0334', three(), { addedInSession: true })])
    expect(flagged.changes).toMatchObject([{ kind: 'add', id: '0334', pos: 1, flagged: true }])
    expect(offersMoreThanAdditions(flagged)).toBe(false)
    // A replacement put in beside logged sets of the old exercise has no marker: it is an addition here.
    const beside = offerFor(r, [entry('0025', three()), entry('0291', three())])
    expect(beside.changes).toMatchObject([{ kind: 'add', id: '0291', flagged: false }])
    expect(offersMoreThanAdditions(beside)).toBe(true)
  })

  it('a custom exercise is added like any other', () => {
    const r = routine([slot('0025')])
    expect(offerFor(r, [entry('0025', three()), entry('cx-sled-1', three())]).changes).toMatchObject([{ kind: 'add', id: 'cx-sled-1' }])
  })

  it('reads twins by their place among twins', () => {
    const r = routine([slot('0025'), slot('0334'), slot('0025', { reps: 5 })])
    const offer = offerFor(r, [entry('0025', three()), entry('0334', three())])
    expect(offer.changes).toEqual([{ key: 'remove:2', kind: 'remove', at: 2, id: '0025' }])
  })

  it('a set added on the card goes on top of the plan, even under progression', () => {
    const r = routine([slot('0025')])
    const offer = offerFor(r, [entry('0025', [...three(), row(60, 8)], { target: { sets: 3, reps: 8 } })])
    expect(offer.changes).toEqual([{ key: 'sets:0', kind: 'sets', at: 0, id: '0025', from: 3, to: 4 }])
  })

  it('a deload week or triple progression changing the set count is the prescription, not the plan', () => {
    const r = routine([slot('0025')])
    const deload = entry('0025', [row(60, 8), row(60, 8)], { target: { sets: 2, reps: 8 }, planned: { sets: 3, reps: 8 }, noProg: true })
    expect(offerFor(r, [deload])).toBeUndefined()
    const triple = entry('0025', [...three(), row(60, 8)], { target: { sets: 4, reps: 8 }, planned: { sets: 3, reps: 8 } })
    expect(offerFor(r, [triple])).toBeUndefined()
  })

  it('a per-side timed hold counts its pairs as one set each', () => {
    const r = routine([{ id: '0464', mode: 'time', side: true, sets: 2, sec: 30 }])
    const hold = s => ({ sec: 30, done: true, side: s })
    const e = { id: '0464', rid: 'r1', target: { mode: 'time', side: true, sets: 2, sec: 30 }, planned: { sets: 2, sec: 30 }, plan: prog, sets: [hold('L'), hold('R'), hold('L'), hold('R')] }
    expect(offerFor(r, [e])).toBeUndefined()
  })

  it('reps changed on the settings sheet are offered under any rule, with the range', () => {
    const r = routine([slot('0025', { reps: 12, repsMin: 8 })])
    const e = entry('0025', three(), { planned: { sets: 3, reps: 10, repsMin: 6 } })
    expect(offerFor(r, [e]).changes).toEqual([{ key: 'reps:0', kind: 'reps', at: 0, id: '0025', from: { reps: 12, repsMin: 8 }, to: { reps: 10, repsMin: 6 } }])
  })

  it('reps typed into the rows count only where the routine fixes them', () => {
    const r = routine([slot('0025')])
    expect(offerFor(r, [entry('0025', three(60, 10), { plan: off })]).changes).toMatchObject([{ kind: 'reps', from: { reps: 8 }, to: { reps: 10 } }])
    // Under progression that is a good day, not a new plan.
    expect(offerFor(r, [entry('0025', three(60, 10))])).toBeUndefined()
    // Starting from the last session, the rows were last time's.
    expect(offerFor(r, [entry('0025', three(60, 10), { plan: off })], { fromLast: true })).toBeUndefined()
    // Sets that did not agree: a hard last set.
    expect(offerFor(r, [entry('0025', [row(60, 8), row(60, 8), row(60, 6)], { plan: off })])).toBeUndefined()
  })

  it('a weight typed in is offered only for a fixed plan, and only when every set agrees', () => {
    const r = routine([slot('0025')])
    const typed = [row(70, 8, { weightOrigin: 'manual' }), row(70, 8), row(70, 8)]
    expect(offerFor(r, [entry('0025', typed, { plan: off })]).changes).toEqual([{ key: 'weight:0', kind: 'weight', at: 0, id: '0025', from: 60, to: 70 }])
    expect(offerFor(r, [entry('0025', typed)])).toBeUndefined()
    expect(offerFor(r, [entry('0025', typed, { plan: { policy: 'off', kind: 'programme' } })])).toBeUndefined()
    // A deload or rehab routine keeps its own numbers even when sessions start from the last one.
    expect(offerFor(routine([slot('0025')], { excludeFromProgression: true }), [entry('0025', typed, { plan: off })], { fromLast: true }).changes).toMatchObject([{ kind: 'weight', to: 70 }])
    // Not typed: the rack rounded it.
    expect(offerFor(r, [entry('0025', three(57.5), { plan: off })])).toBeUndefined()
    expect(offerFor(r, [entry('0025', [row(70, 8, { weightOrigin: 'manual' }), row(60, 8), row(60, 8)], { plan: off })])).toBeUndefined()
  })

  it('a weight in the exercise’s own unit that came back unchanged is no change', () => {
    const r = routine([slot('0025', { weight: 45.36 })])
    const rows = [row(45.359237, 8, { weightOrigin: 'manual' }), row(45.359237, 8), row(45.359237, 8)]
    expect(offerFor(r, [entry('0025', rows, { plan: off })])).toBeUndefined()
  })

  it('leaves alone cardio, pyramids, circuits and a coach’s rows for the day', () => {
    const plus = [...three(), row(60, 8)]
    expect(offerFor(routine([slot('0025', { pyramid: [10, 8, 6] })]), [entry('0025', plus, { target: { sets: 3 } })])).toBeUndefined()
    expect(offerFor(routine([slot('0025', { sg: 'a', sgCircuit: { mode: 'amrap' } })]), [entry('0025', plus, { target: { sets: 3 } })])).toBeUndefined()
    expect(offerFor(routine([slot('0025')]), [entry('0025', plus, { target: { sets: 3 }, sessionTarget: { id: 't1' } })])).toBeUndefined()
  })

  it('only offers the routines the session was started from, and only ones trained today', () => {
    const r = routine([slot('0025'), slot('0334')])
    const other = { id: 'r2', name: 'Legs', ex: [slot('0043'), slot('0044')] }
    // A leftover from Legs rides in with its own routine's id; Legs was not today's plan.
    const leftover = { ...entry('0043', three()), rid: 'r2' }
    expect(routineOffers(session([entry('0025', three()), entry('0334', three()), leftover]), [r, other], { addedSlot })).toEqual([])
    // A combined day: Legs was planned but nothing of it was done.
    const idle = { ...entry('0043', three()), rid: 'r2', sets: three().map(s => ({ ...s, done: false })) }
    expect(routineOffers(session([entry('0025', three()), entry('0334', three()), idle], { routineIds: ['r1', 'r2'] }), [r, other], { addedSlot })).toEqual([])
  })

  it('an empty session offers nothing, and neither does one that would empty the routine', () => {
    const r = routine([slot('0025')])
    expect(routineOffers(session([]), [r], { addedSlot })).toEqual([])
    expect(routineOffers(session([{ ...entry('0025', three()), sets: [] }]), [r], { addedSlot })).toEqual([])
    expect(routineOffers(null, [r])).toEqual([])
    expect(routineOffers(session([entry('0025', three())]), [], { addedSlot })).toEqual([])
  })
})

// A % changed in the exercise's settings mid-workout rebuilds the target at the new load too.
describe('routineOffers: a percentage slot whose weight changed in the settings', () => {
  it('says the weight the routine has, not the rebuilt one', () => {
    const r = routine([slot('0025', { weight: 92.5, loadStart: { pct: 80, rm: 1 } })])
    const e = entry('0025', three(82.5), { plan: off, target: { sets: 3, reps: 8, weight: 82.5 }, planned: { sets: 3, reps: 8, weight: 82.5 } })
    expect(offerFor(r, [e]).changes).toEqual([{ key: 'weight:0', kind: 'weight', at: 0, id: '0025', from: 92.5, to: 82.5 }])
  })

  const pct = (share, extra = {}) => slot('0025', { weight: 92.5, loadStart: { pct: share, rm: 1 }, ...extra })
  // The session as the settings left it: the rows' config (target) and the plan's weight.
  const settings = (s, weight) => entry('0025', three(weight), { plan: off, target: { ...s, weight }, planned: { sets: 3, reps: 8, weight } })
  const kept = (before, after, weight) => {
    const r = routine([before])
    const offer = offerFor(r, [settings(after, weight)])
    return { change: offer.changes[0], slot: applyRoutineOffer(r, offer, ['weight:0'], { swapSlot }) && r.ex[0] }
  }

  it('saves the percentage changed in the settings, with what it comes to', () => {
    const out = kept(pct(80), pct(70), 82.5)
    expect(out.change).toMatchObject({ from: 92.5, to: 82.5, wasStart: { pct: 80, rm: 1 }, loadStart: { pct: 70, rm: 1 } })
    expect(out.slot).toMatchObject({ weight: 82.5, loadStart: { pct: 70, rm: 1 } })
  })

  it('offers a changed percentage even where it comes to the same weight', () => {
    expect(kept(pct(80), pct(79), 92.5).slot.loadStart).toEqual({ pct: 79, rm: 1 })
  })

  it('saves a kg slot switched to a percentage', () => {
    expect(kept(slot('0025', { weight: 92.5 }), pct(70), 82.5).slot.loadStart).toEqual({ pct: 70, rm: 1 })
  })

  it('a slot switched to kg keeps the weight and drops the percentage', () => {
    expect(kept(pct(80), slot('0025'), 82.5).slot.loadStart).toBeUndefined()
  })

  it('saves a 1RM set typed in the settings, but never over one taken from the log', () => {
    const typed = { w: 100, reps: 5, u: 'kg', d: '' }, logged = { w: 105, reps: 5, u: 'kg', d: '2026-09-01' }
    expect(kept(pct(80), pct(80, { loadRef: typed }), 95).slot).toMatchObject({ loadStart: { pct: 80, rm: 1 }, loadRef: typed })
    expect(kept(pct(80, { loadRef: logged }), pct(80, { loadRef: typed }), 95).slot.loadRef).toEqual(logged)
  })
})

describe('updatedRoutineEx: writing what was kept', () => {
  const base = () => routine([
    slot('0025', { restSec: 120, note: 'Pause at the chest', warmup: 'own', warmupRows: [{ pct: 50, r: 8 }], intensifier: { type: 'dropset', count: 2, pct: 20, on: 'last' } }),
    slot('0334', { sg: 'g1', side: true }),
    slot('0291', { sg: 'g1' }),
    slot('0043'),
  ])
  const entries = () => [
    entry('0043', three()),
    entry('0025', [...three(), row(60, 8)], { target: { sets: 3, reps: 8 } }),
    entry('0334', three()),
    entry('0700', three()),
  ]

  it('applies everything ticked and keeps what each slot had', () => {
    const r = base()
    const offer = offerFor(r, entries())
    expect(kinds(offer)).toEqual(['remove', 'add', 'order', 'sets'])
    const ex = updatedRoutineEx(r, offer, offer.changes.map(c => c.key), { swapSlot })
    expect(ex.map(x => x.id)).toEqual(['0043', '0025', '0334', '0700'])
    // Sets changed, and nothing else about the bench: rest, note, warm-ups, drop-set.
    expect(ex[1]).toEqual({ ...base().ex[0], sets: 4 })
    // Per side kept; its superset partner is gone, so the tag goes too.
    expect(ex[2].side).toBe(true)
    expect(ex[2].sg).toBeUndefined()
    // Only the result: the routine itself is untouched until applied.
    expect(r).toEqual(base())
  })

  it('applies only the parts left ticked', () => {
    const r = base()
    const offer = offerFor(r, entries())
    const ex = updatedRoutineEx(r, offer, ['sets:0'], { swapSlot })
    expect(ex.map(x => x.id)).toEqual(['0025', '0334', '0291', '0043'])
    expect(ex[0].sets).toBe(4)
    expect(ex[1].sg).toBe('g1')
    // The order without the removal: the slot the session never had stays after the one it followed.
    const ordered = updatedRoutineEx(r, offer, ['order'], { swapSlot })
    expect(ordered.map(x => x.id)).toEqual(['0043', '0025', '0334', '0291'])
    expect(ordered[2].sg).toBe('g1')
    expect(ordered[3].sg).toBe('g1')
    expect(updatedRoutineEx(r, offer, [], { swapSlot })).toBeNull()
  })

  it('puts an added exercise after the one it was done after, in the routine’s order too', () => {
    const r = routine([slot('0025'), slot('0334')])
    const offer = offerFor(r, [entry('0025', three()), entry('0700', three()), entry('0334', three())])
    expect(updatedRoutineEx(r, offer, ['add:0700'], { swapSlot }).map(x => x.id)).toEqual(['0025', '0700', '0334'])
  })

  it('an addition done inside a superset joins it; a tag split by the order becomes two groups', () => {
    const r = routine([slot('0025', { sg: 'g1' }), slot('0334', { sg: 'g1' })])
    const offer = offerFor(r, [entry('0025', three(), { sg: 'g1' }), entry('0700', three(), { sg: 'g1' }), entry('0334', three(), { sg: 'g1' })])
    const ex = updatedRoutineEx(r, offer, ['add:0700'], { swapSlot })
    expect(ex.map(x => x.sg)).toEqual(['g1', 'g1', 'g1'])
    const r2 = routine([slot('0025', { sg: 'g1' }), slot('0334', { sg: 'g1' }), slot('0291', { sg: 'g2' }), slot('0043', { sg: 'g2' })])
    const moved = offerFor(r2, [entry('0025', three()), entry('0291', three()), entry('0043', three()), entry('0334', three())])
    const split = updatedRoutineEx(r2, moved, ['order'], { swapSlot })
    expect(split.map(x => x.id)).toEqual(['0025', '0291', '0043', '0334'])
    expect(split[0].sg).toBeUndefined()
    expect(split[3].sg).toBeUndefined()
    expect(split[1].sg).toBe('g2')
  })

  it('a swap sets up the slot through the given helper', () => {
    const r = routine([slot('0025', { note: 'n' }), slot('0334')])
    const offer = offerFor(r, [entry('0025', three()), entry('0291', three(), { swapFrom: ['0334'] })])
    expect(updatedRoutineEx(r, offer, ['swap:1'], { swapSlot })[1]).toEqual({ id: '0291', sets: 3, reps: 8, weight: 0 })
  })

  it('a range change writes the new range, and a plain count drops the old bottom', () => {
    const r = routine([slot('0025', { reps: 12, repsMin: 8 })])
    const offer = offerFor(r, [entry('0025', three(), { planned: { sets: 3, reps: 10 } })])
    const ex = updatedRoutineEx(r, offer, ['reps:0'], { swapSlot })
    expect(ex[0].reps).toBe(10)
    expect('repsMin' in ex[0]).toBe(false)
  })

  it('refuses a routine edited since the offer was read, or deleted', () => {
    const r = routine([slot('0025')])
    const offer = offerFor(r, [entry('0025', [...three(), row(60, 8)], { target: { sets: 3, reps: 8 } })])
    expect(offer.base).toBe(routineBase(r))
    const edited = clone(r)
    edited.ex[0].note = 'from the tablet'
    expect(updatedRoutineEx(edited, offer, ['sets:0'], { swapSlot })).toBeNull()
    expect(applyRoutineOffer(null, offer, ['sets:0'], { swapSlot })).toBeNull()
    expect(applyRoutineOffer(edited, offer, ['sets:0'], { swapSlot })).toBeNull()
    expect(edited.ex[0].sets).toBe(3)
  })

  it('applyRoutineOffer writes the routine and says what it applied; twice is a no-op', () => {
    const r = routine([slot('0025')])
    const offer = offerFor(r, [entry('0025', [...three(), row(60, 8)], { target: { sets: 3, reps: 8 } })])
    expect(applyRoutineOffer(r, offer, ['sets:0'], { swapSlot })).toMatchObject([{ kind: 'sets', to: 4 }])
    expect(r.ex[0].sets).toBe(4)
    expect(applyRoutineOffer(r, offer, ['sets:0'], { swapSlot })).toBeNull()
  })
})

describe('routineOffers: a routine edited after the session started', () => {
  it('offers nothing, so a slot added mid-workout is never offered as "Remove"', () => {
    const r = routine([slot('0025'), slot('0334'), slot('0188')], { _f: { ex: 2000 } })
    expect(routineOffers(session([entry('0025', three()), entry('0334', three())], { start: 1000 }), [r], { addedSlot })).toEqual([])
  })
  it('still offers when the edit was before the session', () => {
    const r = routine([slot('0025'), slot('0334'), slot('0188')], { _f: { ex: 500 } })
    expect(kinds(routineOffers(session([entry('0025', three()), entry('0334', three())], { start: 1000 }), [r], { addedSlot })[0])).toContain('remove')
  })
})

// QA 1.4.7 (build 86): switched to rest-pause in the workout, the summary offered "3 → 1 sets", and
// keeping it wrote sets: 1 without the rest-pause. Rest-pause trains one work set by design.
describe('routineOffers: rest-pause', () => {
  const rp = { type: 'restpause', totalReps: 10, restSec: 15 }
  const rpRow = row(60, 20, { type: 'restpause', act: true, clusters: [5, 3, 2].map(r => ({ r, restSec: 15 })) })
  it('a switch to rest-pause in the workout offers no change of sets', () => {
    const r = routine([slot('0025')])
    const e = entry('0025', [rpRow], { target: { sets: 3, reps: 10, intensifier: rp }, planned: { sets: 3, reps: 10 } })
    const offer = offerFor(r, [e])
    expect(offer?.changes.filter(c => c.kind === 'sets') ?? []).toEqual([])
  })
  it('nor does a routine that plans rest-pause', () => {
    const r = routine([slot('0025', { reps: 10, intensifier: rp })])
    const e = entry('0025', [rpRow], { target: { sets: 3, reps: 10, intensifier: rp }, planned: { sets: 3, reps: 10 } })
    expect(offerFor(r, [e])).toBeUndefined()
  })
  it('a set count changed in the settings sheet is still offered', () => {
    const r = routine([slot('0025')])
    const e = entry('0025', [rpRow], { target: { sets: 2, reps: 8, intensifier: rp }, planned: { sets: 2, reps: 8 } })
    expect(offerFor(r, [e]).changes).toContainEqual({ key: 'sets:0', kind: 'sets', at: 0, id: '0025', from: 3, to: 2 })
  })
})
