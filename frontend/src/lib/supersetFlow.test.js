import { describe, expect, it } from 'vitest'
import { supersetGapFor, supersetGapRest, insertionIndexAfterCurrentUnit, nextUnfinishedUnit, setProgressHighWater, supersetFlowStep, restAfterSet, restOnRecheck, restSecFor, warmupRestSecFor, sideRestFor, ownSetRest, ownExerciseRest, stepUnitIndex, advanceAfterTimedRest, transitionRestFor } from './supersetFlow.js'

const entry = done => ({ sets: done.map(value => ({ done: value })) })

describe('restAfterSet', () => {
  it('rests between the sets of an exercise', () => {
    expect(restAfterSet({ unitDone: false, lastUnit: false })).toBe(true)
    expect(restAfterSet({ unitDone: false, lastUnit: true })).toBe(true)
  })

  // Issue #3: a two-set exercise timed one rest instead of two, because the closing set
  // "finished quietly". The next exercise still follows it, so the rest belongs there.
  it('rests after the closing set when another exercise follows', () => {
    expect(restAfterSet({ unitDone: true, lastUnit: false })).toBe(true)
  })

  it('stays quiet only on the very last set of the session', () => {
    expect(restAfterSet({ unitDone: true, lastUnit: true })).toBe(false)
  })
})

describe('supersetFlowStep', () => {
  it('does not create navigation or rest flow for a normal singleton exercise', () => {
    const entries = [entry([true]), entry([false])]
    expect(supersetFlowStep(entries, [0], 0)).toBeNull()
  })

  it('does not count an uncheck/re-check of previously completed work as new progress', () => {
    const finished = entry([true, true, true])
    expect(setProgressHighWater(finished, 3)).toEqual({ isNew: false, highWater: 3 })
    expect(setProgressHighWater(finished, 2)).toEqual({ isNew: true, highWater: 3 })
  })

  it('skips a spent short member and uses the last member with work as the round boundary', () => {
    // A has just completed set two of three; B's only set was completed last round.
    const entries = [entry([true, true, false]), entry([true])]
    expect(supersetFlowStep(entries, [0, 1], 0)).toEqual({
      unitDone: false,
      roundDone: true,
      nextIdx: 0
    })
  })

  it('wraps to the next member with work at a normal round boundary', () => {
    const entries = [entry([true, false, false]), entry([true])]
    expect(supersetFlowStep(entries, [0, 1], 1)).toEqual({
      unitDone: false,
      roundDone: true,
      nextIdx: 0
    })
  })
})

describe('active workout unit ordering', () => {
  it('inserts after the whole current unit', () => {
    expect(insertionIndexAfterCurrentUnit([[0, 1], [2]], 0, 3)).toBe(2)
    expect(insertionIndexAfterCurrentUnit([[0], [1]], 1, 2)).toBe(2)
    expect(insertionIndexAfterCurrentUnit([], 0, 0)).toBe(0)
  })

  it('finds the next unfinished unit, skips completed units, and wraps once', () => {
    const entries = [entry([false]), entry([true]), entry([false]), entry([true])]
    const units = [[0], [1], [2, 3]]
    expect(nextUnfinishedUnit(entries, units, 0)).toEqual([2, 3])
    expect(nextUnfinishedUnit(entries, units, 2)).toEqual([0])
  })

  it('returns null only when every unit is complete', () => {
    const entries = [entry([true]), entry([true])]
    expect(nextUnfinishedUnit(entries, [[0], [1]], 1)).toBeNull()
  })
})

// Issue #3 has two halves. restAfterSet covers "no break after the LAST set of an exercise";
// this covers "after the first set, sometimes a break doesn't appear" — the uncheck/re-check
// that the high-water rule swallows.
describe('rest on a re-check', () => {
  it('starts the rest a swallowed re-check would otherwise cost you', () => {
    expect(restOnRecheck({ timerRunning: false, unitDone: false, lastUnit: false })).toBe(true)
  })

  it('leaves a rest that is already counting alone', () => {
    expect(restOnRecheck({ timerRunning: true, unitDone: false, lastUnit: false })).toBe(false)
  })

  it('still stays quiet on the last set of the last exercise', () => {
    expect(restOnRecheck({ timerRunning: false, unitDone: true, lastUnit: true })).toBe(false)
  })

  it('rests after closing an exercise that is not the last one', () => {
    expect(restOnRecheck({ timerRunning: false, unitDone: true, lastUnit: false })).toBe(true)
  })

  // #1623 (@kurktchiev): a superset member ticked again mid-round started the round's rest.
  it('owes no rest for a superset member ticked again in the middle of a round', () => {
    expect(restOnRecheck({ timerRunning: false, unitDone: false, lastUnit: false, roundDone: false })).toBe(false)
  })

  it('rests after the round’s last member and when the superset is done', () => {
    expect(restOnRecheck({ timerRunning: false, unitDone: false, lastUnit: false, roundDone: true })).toBe(true)
    expect(restOnRecheck({ timerRunning: false, unitDone: true, lastUnit: false, roundDone: false })).toBe(true)
  })
})

// Issue #10: a routine can give an exercise its own rest, and the global timer stops being the
// only answer. The resolution is the whole feature — the UI just writes the number down.
describe('restSecFor', () => {
  // 0: no rest of its own, 1: 180 s, 2: 45 s — a heavy pull, a light accessory, a plain one.
  const entries = [
    { id: 'a', target: { mode: 'reps' } },
    { id: 'b', target: { mode: 'reps', restSec: 180 } },
    { id: 'c', target: { mode: 'reps', restSec: 45 } },
  ]

  it('prefers the exercise’s own rest over the global default', () => {
    expect(restSecFor(entries, [1], 90)).toBe(180)
    expect(restSecFor(entries, [2], 90)).toBe(45)
  })

  it('falls back to the global default when the exercise sets none', () => {
    expect(restSecFor(entries, [0], 90)).toBe(90)
  })

  it('gives a superset the longest rest its members asked for', () => {
    // Not the member that closed the round, and not the shortest: the group rests once, and
    // the 180 s exercise is the one still recovering when the 45 s one is ready to go again.
    expect(restSecFor(entries, [1, 2], 90)).toBe(180)
    // A member with no rest of its own pulls in the global, which can be the longest of all.
    expect(restSecFor(entries, [0, 2], 90)).toBe(90)
  })

  it('honours an explicit rest even with the global timer switched off', () => {
    expect(restSecFor(entries, [1], 0)).toBe(180)
    expect(restSecFor(entries, [0, 1], 0)).toBe(180)
  })

  it('stays off when the timer is off and nothing asked for a rest', () => {
    expect(restSecFor(entries, [0], 0)).toBe(0)
    expect(restSecFor(entries, [0, 0], 0)).toBe(0)
  })

  it('survives a missing unit or entry rather than timing NaN', () => {
    expect(restSecFor(entries, null, 90)).toBe(90)
    expect(restSecFor(entries, [], 90)).toBe(90)
    expect(restSecFor(entries, [7], 90)).toBe(90)
    expect(restSecFor(undefined, [0], undefined)).toBe(0)
  })
})

describe('set-specific rests (Discord: rest for warm-ups and between sides)', () => {
  const ramp = target => ({ target, sets: [{ phase: 'warmup', done: false }, { phase: 'warmup', done: false }, { done: false }] })
  it('"no timer" between ramp sets is 0; the last ramp set still rests the work rest', () => {
    expect(warmupRestSecFor(ramp({ warmupRestOff: true, warmupRestSec: 45 }), 0, 150)).toBe(0)
    expect(warmupRestSecFor(ramp({ warmupRestOff: true }), 1, 150)).toBe(150)
  })
  it('anything but true is not "no timer": the old behaviour', () => {
    for (const v of [false, 'true', 1, null]) expect(warmupRestSecFor(ramp({ warmupRestOff: v }), 0, 150), String(v)).toBe(150)
  })
  it('between sides: the exercise\'s own break, else what it always was', () => {
    expect(sideRestFor({ sideRestSec: 20 }, { timed: false })).toBe(20)
    expect(sideRestFor({ sideRestSec: 20 }, { timed: true, restAfter: 0, switchSec: 10 })).toBe(20)
    // without one: reps has no break, a hold the switch pause capped at its rest, none with rest off
    expect(sideRestFor({}, { timed: false })).toBeNull()
    expect(sideRestFor(undefined, { timed: true, restAfter: 90, switchSec: 10 })).toBe(10)
    expect(sideRestFor({}, { timed: true, restAfter: 5, switchSec: 10 })).toBe(5)
    expect(sideRestFor({ sideRestSec: 0 }, { timed: true, restAfter: 0, switchSec: 10 })).toBeNull()
  })
  it('a set\'s own rest: a number of 0 or more, anything else is none (#609)', () => {
    expect(ownSetRest({ restSec: 0 })).toBe(0)
    expect(ownSetRest({ restSec: 90.4 })).toBe(90)
    for (const v of [undefined, null, -5, '60', NaN]) expect(ownSetRest({ restSec: v }), String(v)).toBeNull()
    expect(ownSetRest(undefined)).toBeNull()
  })
  it('a set\'s own rest is its pause between sides too, before the exercise\'s (#853)', () => {
    expect(sideRestFor({ sideRestSec: 20 }, { timed: false, ownSec: 45 })).toBe(45)
    expect(sideRestFor({}, { timed: false, ownSec: 30 })).toBe(30)
    expect(sideRestFor({ sideRestOff: true }, { timed: false, ownSec: 30 })).toBe(30)
    expect(sideRestFor({ sideRestSec: 20 }, { timed: false, ownSec: 0 })).toBeNull()
    expect(sideRestFor({ sideRestSec: 20 }, { timed: false, ownSec: null })).toBe(20)
  })
  it('"no timer" between sides turns a hold\'s switch pause off, set rest or not (#636)', () => {
    expect(sideRestFor({ sideRestOff: true }, { timed: true, restAfter: 90, switchSec: 10 })).toBeNull()
    expect(sideRestFor({ sideRestOff: true, sideRestSec: 20 }, { timed: true, restAfter: 90, switchSec: 10 })).toBeNull()
    for (const v of [false, 'true', 1]) expect(sideRestFor({ sideRestOff: v }, { timed: true, restAfter: 90, switchSec: 10 })).toBe(10)
  })
})

describe('warmupRestSecFor', () => {
  const ramp = (warmupRestSec, done = [false, false, false, false]) => ({
    target: { restSec: 150, ...(warmupRestSec ? { warmupRestSec } : {}) },
    sets: [
      { phase: 'warmup', w: 60, r: 8, done: done[0] },
      { phase: 'warmup', w: 95, r: 5, done: done[1] },
      { phase: 'work', w: 125, r: 6, done: done[2] },
      { phase: 'work', w: 125, r: 6, done: done[3] },
    ],
  })

  it('rests the warm-up rest between ramp sets', () => {
    expect(warmupRestSecFor(ramp(45), 0, 150)).toBe(45)
  })

  it('rests the working rest after the last ramp set, into the first work set', () => {
    expect(warmupRestSecFor(ramp(45), 1, 150)).toBe(150)
  })

  it('rests the working rest after a work set', () => {
    expect(warmupRestSecFor(ramp(45), 2, 150)).toBe(150)
    expect(warmupRestSecFor(ramp(45), 3, 150)).toBe(150)
  })

  it('without the field a ramp set rests like a work set (the pre-field behaviour)', () => {
    expect(warmupRestSecFor(ramp(null), 0, 150)).toBe(150)
    expect(warmupRestSecFor({ target: { warmupRestSec: 0 }, sets: ramp(null).sets }, 0, 90)).toBe(90)
  })

  it('looks at the next UNFINISHED set: a ramp set re-checked after the work began rests the working rest', () => {
    expect(warmupRestSecFor(ramp(45, [true, true, false, false]), 0, 150)).toBe(150)
  })

  // Discord (seals187): one warm-up rest for the whole profile, S.warmupRestSec.
  it('without its own, a ramp set rests the profile\'s warm-up rest; 0 is no timer', () => {
    expect(warmupRestSecFor(ramp(null), 0, 150, 30)).toBe(30)
    expect(warmupRestSecFor(ramp(null), 0, 150, 0)).toBe(0)
    for (const v of [undefined, null, '30', NaN]) expect(warmupRestSecFor(ramp(null), 0, 150, v), String(v)).toBe(150)
  })

  it('the exercise\'s own wins over the profile\'s, its "no timer" too', () => {
    expect(warmupRestSecFor(ramp(45), 0, 150, 30)).toBe(45)
    expect(warmupRestSecFor({ target: { warmupRestOff: true }, sets: ramp(null).sets }, 0, 150, 30)).toBe(0)
  })

  it('the profile\'s never touches the last ramp set or a work set', () => {
    expect(warmupRestSecFor(ramp(null), 1, 150, 0)).toBe(150)
    expect(warmupRestSecFor(ramp(null), 2, 150, 30)).toBe(150)
  })

  it('is safe on a legacy warmup boolean and on missing entries', () => {
    const legacy = { target: { warmupRestSec: 45 }, sets: [{ warmup: true, done: false }, { warmup: true, done: false }, { done: false }] }
    expect(warmupRestSecFor(legacy, 0, 120)).toBe(45)
    expect(warmupRestSecFor(undefined, 0, 120)).toBe(120)
    expect(warmupRestSecFor({ target: {}, sets: [] }, 0, 120)).toBe(120)
  })
})

describe('restSecFor with a pyramid set’s own rest', () => {
  const entries = [{ target: { restSec: 90 } }, { target: { restSec: 60 } }]
  it('the set’s rest stands in for its exercise’s', () => {
    expect(restSecFor(entries, [0], 120, { idx: 0, sec: 180 })).toBe(180)
    expect(restSecFor(entries, [0], 120, { idx: 0, sec: 30 })).toBe(30)
  })
  it('0 falls back to the exercise’s rest', () => {
    expect(restSecFor(entries, [0], 120, { idx: 0, sec: 0 })).toBe(90)
  })
  it('a superset still takes the longest of the group', () => {
    expect(restSecFor(entries, [0, 1], 120, { idx: 1, sec: 30 })).toBe(90)
    expect(restSecFor(entries, [0, 1], 120, { idx: 1, sec: 200 })).toBe(200)
  })
})

describe('stepUnitIndex (#523 skip completed exercises)', () => {
  const ex = (...done) => ({ sets: done.map(d => ({ done: d })) })
  const entries = [ex(true), ex(true, true), ex(false), ex(true), ex(false, true)]
  const units = [[0], [1], [2], [3], [4]]
  it('without the setting, the neighbour, -1 past either end', () => {
    expect(stepUnitIndex(entries, units, 0, 1)).toBe(1)
    expect(stepUnitIndex(entries, units, 0, -1)).toBe(-1)
    expect(stepUnitIndex(entries, units, 4, 1)).toBe(-1)
  })
  it('with it, over finished exercises both ways', () => {
    expect(stepUnitIndex(entries, units, 0, 1, true)).toBe(2)
    expect(stepUnitIndex(entries, units, 2, 1, true)).toBe(4)
    expect(stepUnitIndex(entries, units, 4, -1, true)).toBe(2)
  })
  it('everything that way finished: the neighbour after all', () => {
    expect(stepUnitIndex(entries, units, 2, -1, true)).toBe(1)
  })
  it('a superset counts as finished only when every member is', () => {
    const e2 = [ex(true), ex(true), ex(false), ex(false)]
    expect(stepUnitIndex(e2, [[0], [1, 2], [3]], 0, 1, true)).toBe(1)
  })
})

describe('advanceAfterTimedRest (#532)', () => {
  const ex = (...done) => ({ sets: done.map(d => ({ done: d })) })
  const timed = set => idx => set.includes(idx)
  it('a finished timed exercise still on screen: the next with work left', () => {
    const entries = [ex(true, true), ex(true), ex(false)]
    expect(advanceAfterTimedRest(entries, [[0], [1], [2]], 0, 0, timed([0]))).toBe(2)
  })
  it('nothing for weighted work, an unfinished one, a screen already moved on, or no work left', () => {
    const entries = [ex(true, true), ex(false)]
    const units = [[0], [1]]
    expect(advanceAfterTimedRest(entries, units, 0, 0, timed([]))).toBeNull()
    expect(advanceAfterTimedRest([ex(true, false), ex(false)], units, 0, 0, timed([0]))).toBeNull()
    expect(advanceAfterTimedRest(entries, units, 0, 1, timed([0]))).toBeNull()
    expect(advanceAfterTimedRest([ex(true), ex(true)], units, 0, 0, timed([0]))).toBeNull()
    expect(advanceAfterTimedRest(entries, units, undefined, 0, timed([0]))).toBeNull()
  })
  it('a superset only when every member is timed and done', () => {
    const entries = [ex(true), ex(true), ex(false)]
    expect(advanceAfterTimedRest(entries, [[0, 1], [2]], 1, 0, timed([0, 1]))).toBe(2)
    expect(advanceAfterTimedRest(entries, [[0, 1], [2]], 1, 0, timed([1]))).toBeNull()
  })
  it('moves weighted work on too when every exercise counts as ready to leave (#1017), a superset only after its round', () => {
    const ex = sets => ({ id: 'x', sets: sets.map(done => ({ done, w: 50, r: 8 })) })
    const all = () => true
    expect(advanceAfterTimedRest([ex([true, true]), ex([false])], [[0], [1]], 0, 0, all)).toBe(1)
    // a superset: one member still has work, so the screen stays with the round
    expect(advanceAfterTimedRest([ex([true]), ex([false]), ex([false])], [[0, 1], [2]], 0, 0, all)).toBe(null)
    // the last exercise: the finish sheet owns that moment
    expect(advanceAfterTimedRest([ex([true]), ex([true])], [[0], [1]], 1, 1, all)).toBe(null)
    // already moved on by hand: not dragged back or forward
    expect(advanceAfterTimedRest([ex([true]), ex([false]), ex([false])], [[0], [1], [2]], 0, 2, all)).toBe(null)
  })
})


// Discord (lajawi): an exercise can say "No timer" for itself (`restOff`), where a 0 rest has
// always meant "the default".
describe('an exercise on "No timer"', () => {
  const ex = (target, sets = [{ done: true }, { done: false }]) => ({ target, sets })
  it('rests nothing after its sets, whatever the default is', () => {
    expect(restSecFor([ex({ restOff: true })], [0], 90)).toBe(0)
    expect(restSecFor([ex({ restSec: 0 })], [0], 90)).toBe(90)
    expect(restSecFor([ex({})], [0], 90)).toBe(90)
  })
  it('in a superset the other member’s rest still applies, the longest as always', () => {
    expect(restSecFor([ex({ restOff: true, sg: 'a' }), ex({ sg: 'a' })], [0, 1], 90)).toBe(90)
    expect(restSecFor([ex({ restOff: true, sg: 'a' }), ex({ restOff: true, sg: 'a' })], [0, 1], 90)).toBe(0)
  })
  it('a pyramid set’s own rest still stands in for it', () => {
    expect(restSecFor([ex({ restOff: true })], [0], 90, { idx: 0, sec: 45 })).toBe(45)
  })
  it('a time picked next to it on an older app wins, and garbage reads as the default', () => {
    expect(ownExerciseRest({ restOff: true, restSec: 120 })).toBe(120)
    expect(ownExerciseRest({ restOff: true })).toBe(0)
    expect(ownExerciseRest({ restOff: 'yes' })).toBeNull()
    expect(ownExerciseRest({ restSec: -5 })).toBeNull()
    expect(ownExerciseRest(undefined)).toBeNull()
  })
  it('its last warm-up goes into the first work set without a timer too', () => {
    const e = { target: { restOff: true }, sets: [{ phase: 'warmup', done: true }, { done: false }] }
    expect(warmupRestSecFor(e, 0, restSecFor([e], [0], 90), undefined)).toBe(0)
  })
})

// D#487: a rest of its own between two exercises, to change machines.
describe('transitionRestFor', () => {
  const e = target => ({ target })
  it('takes the exercise’s own, the longest across a superset, then the profile’s, else none', () => {
    expect(transitionRestFor([e({ nextRestSec: 180 })], [0], 60)).toBe(180)
    expect(transitionRestFor([e({ nextRestOff: true })], [0], 60)).toBe(0)
    expect(transitionRestFor([e({ nextRestSec: 90 }), e({ nextRestSec: 150 })], [0, 1], null)).toBe(150)
    expect(transitionRestFor([e({})], [0], 45)).toBe(45)
    expect(transitionRestFor([e({})], [0], 0)).toBe(0)
    expect(transitionRestFor([e({})], [0], undefined)).toBeNull()
  })
})

describe('restKindAfter (#165)', () => {
  it('names the rest a ticked set starts', async () => {
    const { restKindAfter } = await import('./supersetFlow.js')
    expect(restKindAfter({ row: { w: 60, r: 8 }, unitDone: true })).toBe('exercise')
    expect(restKindAfter({ row: { w: 60, r: 8 }, superset: true })).toBe('superset')
    expect(restKindAfter({ row: { w: 20, r: 8, phase: 'warmup' } })).toBe('warmup')
    expect(restKindAfter({ row: { w: 60, r: 8 } })).toBe('work')
    expect(restKindAfter({})).toBe('work')
  })
})

describe('a short rest between the members of a superset (#1656)', () => {
  const member = (done, target = {}) => ({ target, sets: done.map(value => ({ done: value })) })
  it('times the gap from one member to the next inside a round, not after the round', () => {
    const entries = [member([true, false], { sgGap: 15 }), member([false, false], { sgGap: 15 })]
    expect(supersetGapRest(entries, [0, 1], 0)).toBe(15)
    // B closes the round: that rest is the round's (restSecFor), not the gap.
    entries[1].sets[0].done = true
    expect(supersetGapRest(entries, [0, 1], 1)).toBe(0)
  })
  it('skips a spent member and gives no gap once the whole group is done', () => {
    const entries = [member([true, false], { sgGap: 20 }), member([true]), member([false, false])]
    expect(supersetGapRest(entries, [0, 1, 2], 0)).toBe(20)
    const done = [member([true], { sgGap: 20 }), member([true])]
    expect(supersetGapRest(done, [0, 1], 0)).toBe(0)
  })
  it('a gap of 0, none at all or junk behaves exactly as before: no rest between members', () => {
    for (const sgGap of [0, undefined, -5, 'x', null]) {
      const entries = [member([true, false], { sgGap }), member([false, false], { sgGap })]
      expect(supersetGapRest(entries, [0, 1], 0)).toBe(0)
      expect(supersetFlowStep(entries, [0, 1], 0)).toEqual({ unitDone: false, roundDone: false, nextIdx: 1 })
    }
  })
  it('means nothing on a lone exercise or in a circuit, which times its own stations', () => {
    expect(supersetGapFor([member([true, false], { sgGap: 15 })], [0])).toBe(0)
    const circuit = { mode: 'circuit', rounds: 3, gap: 10 }
    const entries = [member([true, false], { sgGap: 15, sgCircuit: circuit }), member([false, false], { sgGap: 15, sgCircuit: circuit })]
    expect(supersetGapRest(entries, [0, 1], 0)).toBe(0)
  })
  it('leaves the round rest as it was', () => {
    const entries = [member([true, false], { sgGap: 15, sgRest: 90 }), member([false, false], { sgGap: 15, sgRest: 90 })]
    expect(restSecFor(entries, [0, 1], 60)).toBe(90)
  })
})

describe('warm-up rests by load (S.warmupRestTiers)', () => {
  const ON = { on: true }
  // Squat: five ramp rows at 25/50/70/85/95 % of 100 kg, then the work sets, resting 180 s.
  const squat = (target = {}) => ({
    target: { restSec: 180, ...target },
    sets: [
      ...[25, 50, 70, 85, 95].map(wp => ({ phase: 'warmup', warmup: true, wp, w: wp, r: 3, done: false })),
      { phase: 'work', w: 100, r: 5, done: false },
      { phase: 'work', w: 100, r: 5, done: false },
    ],
  })
  const rests = (e, work = 180, flat, tiers = ON) => [0, 1, 2, 3, 4].map(i => warmupRestSecFor(e, i, work, flat, tiers))

  it('rests 45, 45, 60, 90 by load, then the full rest into the first work set', () => {
    expect(rests(squat())).toEqual([45, 45, 60, 90, 180])
  })

  it('takes the edited times, and never rests longer than the work sets', () => {
    expect(rests(squat(), 180, undefined, { on: true, light: 30, mid: 75, heavy: 120 })).toEqual([30, 30, 75, 120, 180])
    expect(rests(squat(), 60)).toEqual([45, 45, 60, 60, 60])
    expect(rests(squat(), 0)).toEqual([0, 0, 0, 0, 0])
  })

  it('an exercise with its own warm-up rest, or none, keeps it', () => {
    expect(rests(squat({ warmupRestSec: 30 }))).toEqual([30, 30, 30, 30, 180])
    expect(rests(squat({ warmupRestOff: true }))).toEqual([0, 0, 0, 0, 180])
  })

  it('wins over the flat profile rest while on; off, the flat rest is back', () => {
    expect(rests(squat(), 180, 75)).toEqual([45, 45, 60, 90, 180])
    expect(rests(squat(), 180, 75, { on: false, light: 30 })).toEqual([75, 75, 75, 75, 180])
    expect(rests(squat(), 180, undefined, null)).toEqual([180, 180, 180, 180, 180])
  })

  it('reads the bare bar as light and measures a row without a percent against the work weight', () => {
    const e = { target: { restSec: 180 }, sets: [
      { phase: 'warmup', wb: true, w: 20, r: 10 },
      { phase: 'warmup', w: 70, r: 3 },
      { phase: 'warmup', w: 85, r: 1 },
      { phase: 'work', w: 100, r: 5 },
    ] }
    expect([0, 1, 2].map(i => warmupRestSecFor(e, i, 180, undefined, ON))).toEqual([45, 60, 180])
  })

  it('a row nothing measures falls back to the flat rule', () => {
    const e = { target: { restSec: 180 }, sets: [{ phase: 'warmup', r: 10 }, { phase: 'warmup', r: 5 }, { phase: 'work', r: 5 }] }
    expect(warmupRestSecFor(e, 0, 180, 50, ON)).toBe(50)
    expect(warmupRestSecFor(e, 0, 180, undefined, ON)).toBe(180)
  })
})
