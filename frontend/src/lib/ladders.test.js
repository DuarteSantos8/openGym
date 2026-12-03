import { describe, expect, it } from 'vitest'
import { LADDERS, allLadders, ladderOf, nextRung, prevRung, reachedRung, saveLadder, deleteLadder, ownLadders } from './ladders.js'
import { nextPrescription, POLICIES_FOR, LADDER_TOP, LADDER_HOLD_TOP, LADDER_HOLD_BOTTOM } from './progression.js'
import { EXIDX, isHold } from './exercises.js'
import { buildPlannedEntry } from './session-start.js'

const done = (d, id, reps, sets = 3) => ({ d, entries: [{ id, target: { id, sets, reps, prog: 'ladder', weight: 0 }, sets: Array.from({ length: sets }, () => ({ w: 0, r: reps, done: true })) }] })

describe('ladders', () => {
  it('every built-in rung is a catalogue exercise, easiest first', () => {
    for (const l of LADDERS) {
      expect(l.steps.length).toBeGreaterThanOrEqual(3)
      for (const id of l.steps) expect(EXIDX[id], id).toBeTruthy()
    }
    expect(nextRung({}, '0662')).toBe('0283')   // push-up → diamond push-up
    expect(prevRung({}, '0662')).toBe('3211')
    expect(nextRung({}, '0725')).toBe(null)      // one-arm push-up: the top
    expect(nextRung({}, '0025')).toBe(null)      // a barbell lift is in no ladder
  })

  it('the lever and planche chains are all holds, the muscle-up chain all reps', () => {
    for (const id of ['front-lever', 'planche']) for (const r of LADDERS.find(l => l.id === id).steps) expect(isHold(r), r).toBe(true)
    expect(LADDERS.find(l => l.id === 'muscle-up').steps.some(isHold)).toBe(false)
    expect(nextRung({}, '9043')).toBe('9044')    // tuck front lever → advanced tuck
    expect(nextRung({}, '3298')).toBe('3299')    // straddle planche → full planche
    expect(nextRung({}, '0631')).toBe('3286')    // muscle-up → weighted muscle-up
  })

  it('your own chain wins for its exercises and can be edited and deleted', () => {
    const s = {}
    const l = saveLadder(s, { name: '  My  push ', steps: ['0662', '0725', '0662'] })
    expect(l.steps).toEqual(['0662', '0725'])
    expect(ownLadders(s)[0].name).toBe('My push')
    expect(nextRung(s, '0662')).toBe('0725')
    expect(allLadders(s)[0].own).toBe(true)
    expect(saveLadder(s, { name: 'x', steps: ['0662'] })).toBe(null)
    saveLadder(s, { id: l.id, name: 'Renamed', steps: ['0493', '0662'] })
    expect(ownLadders(s)).toHaveLength(1)
    expect(ladderOf(s, '0493').ladder.name).toBe('Renamed')
    deleteLadder(s, l.id)
    expect('ladders' in s).toBe(false)
  })

  it('knows the highest rung you logged', () => {
    const push = LADDERS.find(l => l.id === 'push-up')
    expect(reachedRung({ workouts: [] }, push)).toBe(-1)
    expect(reachedRung({ workouts: [done('2026-11-01', '0662', 8)] }, push)).toBe(3)
  })
})

describe('the Skill ladder rule', () => {
  const cfg = { id: '0662', sets: 3, reps: 12, repsMin: 5, weight: 0, bodyweight: true, prog: 'ladder', mode: 'reps' }
  it('is a rule for reps and for holds', () => { expect(POLICIES_FOR.reps).toContain('ladder'); expect(POLICIES_FOR.time).toContain('ladder'); expect(POLICIES_FOR.cardio).not.toContain('ladder') })

  it('starts at the bottom, climbs a rep per clean session, repeats a miss', () => {
    expect(nextPrescription({ workouts: [] }, cfg)).toMatchObject({ kind: 'first', reps: 5 })
    expect(nextPrescription({ workouts: [done('2026-11-01', '0662', 8)] }, cfg)).toMatchObject({ kind: 'up', reps: 9 })
    const miss = done('2026-11-01', '0662', 8)
    miss.entries[0].sets[2].r = 6
    expect(nextPrescription({ workouts: [miss] }, cfg)).toMatchObject({ kind: 'hold', reps: 8 })
  })

  it('at the top names the next rung, and at the last rung holds', () => {
    const p = nextPrescription({ workouts: [done('2026-11-01', '0662', LADDER_TOP)] }, cfg)
    expect(p).toMatchObject({ kind: 'ladder', next: '0283', reps: 12 })
    const last = nextPrescription({ workouts: [done('2026-11-01', '0725', 12)] }, { ...cfg, id: '0725' })
    expect(last.kind).toBe('hold')
    expect(last.next).toBeUndefined()
  })

  it('the first session opens at the bottom, so the second climbs from it and not from half the top', () => {
    const first = buildPlannedEntry({ workouts: [] }, cfg, null)
    expect(first.sets.map(x => x.r)).toEqual([5, 5, 5])
    expect(first.target.reps).toBe(5)
    const S = { workouts: [{ d: '2026-11-01', entries: [{ id: '0662', target: first.target, sets: first.sets.map(x => ({ ...x, done: true })) }] }] }
    const second = buildPlannedEntry(S, cfg, null)
    expect(second.plan).toMatchObject({ kind: 'up', reps: 6 })
    expect(second.sets.map(x => x.r)).toEqual([6, 6, 6])
    expect(second.target.rowReps).toBeUndefined()
  })

  it('steps a per-side rung by two, so no side is asked for half a rep', () => {
    const side = { ...cfg, id: '1759', side: true }
    expect(nextPrescription({ workouts: [] }, side)).toMatchObject({ kind: 'first', reps: 6 })
    expect(nextPrescription({ workouts: [done('2026-11-01', '1759', 6)] }, side)).toMatchObject({ kind: 'up', reps: 8 })
    // an odd goal an earlier session stamped is rounded down to a pair, for a climb and a hold
    expect(nextPrescription({ workouts: [done('2026-11-01', '1759', 7)] }, side)).toMatchObject({ kind: 'up', reps: 8 })
    const miss = done('2026-11-01', '1759', 7)
    miss.entries[0].sets[2].r = 4
    expect(nextPrescription({ workouts: [miss] }, side)).toMatchObject({ kind: 'hold', reps: 6 })
    // a plain range still climbs a rep at a time
    expect(nextPrescription({ workouts: [done('2026-11-01', '0662', 6)] }, cfg)).toMatchObject({ kind: 'up', reps: 7 })
  })

  it('writes whole reps into each side of the next session', () => {
    const side = { ...cfg, id: '1759', side: true }
    const S = { workouts: [done('2026-11-01', '1759', 6)] }
    const plan = buildPlannedEntry(S, side, null)
    expect(plan.sets).toHaveLength(3)
    for (const s of plan.sets) for (const k of ['L', 'R']) expect(s.sides[k].r).toBe(4)
  })
})

describe('the Skill ladder rule on a timed hold', () => {
  const cfg = { id: '9043', sets: 3, sec: LADDER_HOLD_TOP, weight: 0, bodyweight: true, prog: 'ladder', mode: 'time' }
  const held = (d, id, goal, got = goal, sets = 3) => ({ d, entries: [{ id, target: { id, sets, sec: goal, mode: 'time', prog: 'ladder', weight: 0 }, sets: Array.from({ length: sets }, () => ({ w: 0, sec: got, done: true })) }] })

  it('starts at the bottom, adds the step per clean session, repeats a short hold', () => {
    expect(nextPrescription({ workouts: [] }, cfg)).toMatchObject({ kind: 'first', sec: LADDER_HOLD_BOTTOM })
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', 10)] }, cfg)).toMatchObject({ kind: 'up', sec: 15 })
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', 20, 17)] }, cfg)).toMatchObject({ kind: 'hold', sec: 20 })
    // the exercise's own step (a notch of 10 s) is the one used
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', 10)] }, { ...cfg, inc: 10 })).toMatchObject({ kind: 'up', sec: 20 })
  })

  it('never climbs past the top, and names the next rung once every set holds it', () => {
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', 25)] }, { ...cfg, inc: 10 })).toMatchObject({ kind: 'up', sec: LADDER_HOLD_TOP })
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', LADDER_HOLD_TOP)] }, cfg)).toMatchObject({ kind: 'ladder', next: '9044', sec: LADDER_HOLD_TOP })
    const last = nextPrescription({ workouts: [held('2026-11-01', '3296', LADDER_HOLD_TOP)] }, { ...cfg, id: '3296' })
    expect(last.kind).toBe('hold')
    expect(last.next).toBeUndefined()
  })

  it('takes the seconds of the plan as the top, and a missed top repeats instead of moving on', () => {
    const goal = { ...cfg, sec: 20 }
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', 20)] }, goal)).toMatchObject({ kind: 'ladder', next: '9044', sec: 20 })
    expect(nextPrescription({ workouts: [held('2026-11-01', '9043', 20, 15)] }, goal)).toMatchObject({ kind: 'hold', sec: 20 })
  })

  it('a weighted hold keeps its weight', () => {
    const w = held('2026-11-01', '3299', 10)
    w.entries[0].sets.forEach(x => { x.w = 5 })
    expect(nextPrescription({ workouts: [w] }, { ...cfg, id: '3299' })).toMatchObject({ kind: 'up', sec: 15, weight: 5 })
  })

  it('writes the seconds into the next session', () => {
    const first = buildPlannedEntry({ workouts: [] }, cfg, null)
    expect(first.target.sec).toBe(LADDER_HOLD_BOTTOM)
    const second = buildPlannedEntry({ workouts: [held('2026-11-01', '9043', 10)] }, cfg, null)
    expect(second.plan).toMatchObject({ kind: 'up', sec: 15 })
    expect(second.sets.map(x => x.sec)).toEqual([15, 15, 15])
  })
})
