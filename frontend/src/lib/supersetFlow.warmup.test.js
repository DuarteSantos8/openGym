// Warm-ups in a superset (#2051): each member's ramp on its own, with its own rest, before the
// rounds. The watches walk the same steps (SetTypesTests.swift, SessionCoreTest.kt, watch-zepp
// session.test.js, garmin CoreTest.mc), so this table is theirs too.
import { describe, expect, it } from 'vitest'
import { supersetFlowStep, supersetGapRest } from './supersetFlow.js'
import { upcomingSets } from './live-activity.js'
import { nextSetAfter } from './spoken-cues.js'
import { restNextLine } from './rest-next.js'

const warm = (over = {}) => ({ w: 20, r: 10, done: false, phase: 'warmup', ...over })
const work = (over = {}) => ({ w: 60, r: 8, done: false, ...over })
const entry = (id, sets, target = {}) => ({ id, sg: 'g', target: { mode: 'reps', ...target }, sets })
const trio = () => [entry('0025', [warm(), warm(), work(), work()], { warmupRestSec: 30 }), entry('0043', [warm(), work(), work()]), entry('0001', [work(), work()])]
// entry, set, where next, a rest
const STEPS = [
  [0, 0, 0, true], [0, 1, 1, true], [1, 0, 0, true],
  [0, 2, 1, false], [1, 1, 2, false], [2, 0, 0, true],
  [0, 3, 1, false], [1, 2, 2, false],
]
const walk = (entries, unit, from) => {
  const out = []
  for (let at = from; at != null;) {
    const i = entries[at].sets.findIndex(s => !s.done)
    if (i < 0) break
    entries[at].sets[i].done = true
    out.push([at, i])
    at = supersetFlowStep(entries, unit, at, i).nextIdx
  }
  return out
}

describe('warm-ups in a superset', () => {
  it('run on their own with a rest each, then the rounds begin', () => {
    const entries = trio()
    for (const [idx, i, to, rest] of STEPS) {
      expect(entries[idx].sets.findIndex(s => !s.done)).toBe(i)
      entries[idx].sets[i].done = true
      const step = supersetFlowStep(entries, [0, 1, 2], idx, i)
      expect([step.nextIdx, !!(step.warmup || step.roundDone)]).toEqual([to, rest])
    }
  })
  it('a partner that warms up in the middle of the first round finishes that round', () => {
    expect(walk([entry('a', [work(), work()]), entry('b', [warm(), work(), work()])], [0, 1], 0)).toEqual([[0, 0], [1, 0], [1, 1], [0, 1], [1, 2]])
  })
  it('a warm-up added later leads into its own next set', () => {
    const entries = [entry('a', [warm({ done: true }), work({ done: true }), work()]), entry('b', [work({ done: true }), work()])]
    expect(supersetFlowStep(entries, [0, 1], 0, 0)).toMatchObject({ warmup: true, nextIdx: 0 })
  })
  it('a member of warm-ups only leads on to the one with work', () => {
    expect(walk([entry('a', [warm()]), entry('b', [work()])], [0, 1], 0)).toEqual([[0, 0], [1, 0]])
  })
  it('take their own rest, never the short one between members', () => {
    const entries = trio().map(e => ({ ...e, target: { ...e.target, sgGap: 15 } }))
    entries[0].sets[0].done = true
    expect(supersetGapRest(entries, [0, 1, 2], 0, 0)).toBe(0)
    expect(supersetGapRest(entries, [0, 1, 2], 0, 2)).toBe(15)
  })
  it('without the row, or without warm-ups, nothing is different', () => {
    const entries = [entry('a', [work({ done: true }), work()]), entry('b', [work(), work()])]
    expect(supersetFlowStep(entries, [0, 1], 0, 0)).toEqual({ unitDone: false, roundDone: false, nextIdx: 1 })
    expect(supersetFlowStep(entries, [0, 1], 0)).toEqual({ unitDone: false, roundDone: false, nextIdx: 1 })
  })
})

describe('what the phone says and shows on the way', () => {
  const S = entries => ({ unit: 'kg', restSec: 90, active: { id: 'w', cur: 0, entries } })
  it('the live widget lists the sets in that order with their rests', () => {
    const up = upcomingSets(S(trio()))
    expect(up.map(x => [x.entryIdx, x.setIdx])).toEqual([...STEPS.map(x => [x[0], x[1]]), [2, 1]])
    expect(up.map(x => x.restAfter)).toEqual([30, 90, 90, 0, 0, 90, 0, 0, 90])
  })
  it('the spoken cue and the notification name the next warm-up, not the partner', () => {
    const entries = trio()
    entries[0].sets[0].done = true
    const s = S(entries)
    expect(nextSetAfter(s.active, 0, 0)).toEqual({ idx: 0, i: 1 })
    expect(restNextLine(s, 0, 0)).toMatch(/Bench Press.*Warm-up/)
    // A rest that does not know its set: the partner, as before.
    expect(nextSetAfter(s.active, 0)).toEqual({ idx: 1, i: 0 })
  })
})

// The two rows of a timed per-side set are one set of the round: the partner waits for both.
describe('a timed per-side set in a superset', () => {
  const hold = side => ({ sec: 30, w: 0, side, done: false })
  const pair = () => [entry('1001', [hold('L'), hold('R'), hold('L'), hold('R')], { mode: 'time', side: true, sgGap: 15 }), entry('0043', [work(), work()], { sgGap: 15 })]
  it('holds both sides, then goes on', () => {
    expect(walk(pair(), [0, 1], 0)).toEqual([[0, 0], [0, 1], [1, 0], [0, 2], [0, 3], [1, 1]])
    const entries = pair()
    entries[0].sets[1].done = true   // the right side first
    expect(supersetFlowStep(entries, [0, 1], 0, 1)).toMatchObject({ side: true, nextIdx: 0, roundDone: false })
  })
  it('takes no between-members rest after the first side, and says the other side is next', () => {
    const entries = pair()
    entries[0].sets[0].done = true
    expect(supersetGapRest(entries, [0, 1], 0, 0)).toBe(0)
    entries[0].sets[1].done = true
    expect(supersetGapRest(entries, [0, 1], 0, 1)).toBe(15)
  })
})
