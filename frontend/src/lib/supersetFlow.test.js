import { describe, expect, it } from 'vitest'
import { insertionIndexAfterCurrentUnit, insertionIntoUnit, supersetOrder, nextUnfinishedUnit, setProgressHighWater, supersetFlowStep, restAfterSet, restOnRecheck, restSecFor, warmupRestSecFor, sideRestFor, ownSetRest, ownExerciseRest, stepUnitIndex, advanceAfterTimedRest, transitionRestFor } from './supersetFlow.js'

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
    expect(restKindAfter({ row: { w: 20, r: 8, phase: 'warmup' }, superset: true })).toBe('warmup')
    expect(restKindAfter({ row: { w: 60, r: 8 } })).toBe('work')
    expect(restKindAfter({})).toBe('work')
  })
})

describe('supersetOrder', () => {
  // A: 2 warm-ups + 2 work sets; B: 1 warm-up + 2 work sets; C: no warm-ups, 2 work sets.
  const row = (warm, done = false) => (warm ? { phase: 'warmup', done } : { done })
  const entries = [
    { sets: [row(true), row(true), row(false), row(false)] },
    { sets: [row(true), row(false), row(false)] },
    { sets: [row(false), row(false)] },
  ]
  const label = order => order.map(s => 'ABC'[s.entryIdx] + (s.warmup ? 'w' : '') + s.setIdx).join(' ')

  it('all first: every member warms up, then the work rounds', () => {
    expect(label(supersetOrder(entries, [0, 1, 2], 'all'))).toBe('Aw0 Aw1 Bw0 A2 B1 C0 A3 B2 C1')
  })
  it('is the default', () => {
    expect(supersetOrder(entries, [0, 1, 2])).toEqual(supersetOrder(entries, [0, 1, 2], 'all'))
  })
  it('per exercise: a member warms up just before its own first work set', () => {
    expect(label(supersetOrder(entries, [0, 1, 2], 'each'))).toBe('Aw0 Aw1 A2 Bw0 B1 C0 A3 B2 C1')
  })
  it('without warm-ups both modes are plain rounds', () => {
    const plain = [entry([false, false]), entry([false, false])]
    expect(label(supersetOrder(plain, [0, 1], 'all'))).toBe('A0 B0 A1 B1')
    expect(label(supersetOrder(plain, [0, 1], 'each'))).toBe('A0 B0 A1 B1')
  })
  it('keeps a member that is only warm-ups, in both modes', () => {
    const odd = [{ sets: [row(true)] }, { sets: [row(false)] }]
    expect(supersetOrder(odd, [0, 1], 'all')).toHaveLength(2)
    expect(supersetOrder(odd, [0, 1], 'each')).toHaveLength(2)
  })
  it('is empty for bad input', () => {
    expect(supersetOrder(null, [0, 1])).toEqual([])
    expect(supersetOrder([], undefined)).toEqual([])
  })
})

describe('supersetFlowStep with the set just ticked', () => {
  const row = (warm, done) => (warm ? { phase: 'warmup', done } : { done })
  const mk = (a, b) => [{ sets: a.map(([w, d]) => row(w, d)) }, { sets: b.map(([w, d]) => row(w, d)) }]
  it('all first: a warm-up stays on its exercise, and each ramp set rests', () => {
    // A: warm-up ticked, one more warm-up and a work set to go; B: a warm-up and a work set.
    const e = mk([[true, true], [true, false], [false, false]], [[true, false], [false, false]])
    expect(supersetFlowStep(e, [0, 1], 0, { setIdx: 0 })).toEqual({ unitDone: false, roundDone: true, nextIdx: 0 })
  })
  it('all first: the last warm-up of the last member goes back to the first member\'s work set', () => {
    const e = mk([[true, true], [false, false]], [[true, true], [false, false]])
    expect(supersetFlowStep(e, [0, 1], 1, { setIdx: 0 })).toEqual({ unitDone: false, roundDone: true, nextIdx: 0 })
  })
  it('per exercise: A\'s first work set leads to B\'s warm-up, and the round is not over yet', () => {
    const e = mk([[true, true], [false, true], [false, false]], [[true, false], [false, false]])
    expect(supersetFlowStep(e, [0, 1], 0, { setIdx: 1, warmups: 'each' })).toEqual({ unitDone: false, roundDone: false, nextIdx: 1 })
  })
  it('a work round ends on its last member and wraps to the first', () => {
    const e = mk([[false, true], [false, false]], [[false, true], [false, false]])
    expect(supersetFlowStep(e, [0, 1], 1, { setIdx: 0 })).toEqual({ unitDone: false, roundDone: true, nextIdx: 0 })
  })
  it('without setIdx the old member-by-member rule is used', () => {
    const e = mk([[false, true], [false, false]], [[false, false], [false, false]])
    expect(supersetFlowStep(e, [0, 1], 0)).toEqual({ unitDone: false, roundDone: false, nextIdx: 1 })
  })
})

describe('insertionIntoUnit', () => {
  const e = [{ sg: 'a' }, { sg: 'a' }, {}]
  it('lands after the last member with the group id', () => {
    expect(insertionIntoUnit(e, [0, 1])).toEqual({ index: 2, sg: 'a' })
  })
  it('is null for a lone exercise or members without a shared id', () => {
    expect(insertionIntoUnit(e, [2])).toBeNull()
    expect(insertionIntoUnit([{ sg: 'a' }, { sg: 'b' }], [0, 1])).toBeNull()
    expect(insertionIntoUnit(null, [0, 1])).toBeNull()
  })
})
