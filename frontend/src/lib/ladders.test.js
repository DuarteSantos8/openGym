import { describe, expect, it } from 'vitest'
import { LADDERS, allLadders, ladderOf, nextRung, prevRung, reachedRung, saveLadder, deleteLadder, ownLadders } from './ladders.js'
import { nextPrescription, applyPrescription, POLICIES_FOR, LADDER_TOP, LADDER_SEC_TOP, LADDER_SEC_BOTTOM, plannedOf } from './progression.ts'
import { EXIDX } from './exercises.ts'
import { buildPlannedEntry } from './session-start.js'

const done = (d, id, reps, sets = 3) => ({ d, entries: [{ id, target: { id, sets, reps, prog: 'ladder', weight: 0 }, sets: Array.from({ length: sets }, () => ({ w: 0, r: reps, done: true })) }] })

describe('ladders', () => {
  it('every built-in rung is a catalogue exercise, easiest first', () => {
    for (const l of LADDERS) {
      expect(l.steps.length).toBeGreaterThanOrEqual(4)
      for (const id of l.steps) expect(EXIDX[id], id).toBeTruthy()
    }
    expect(nextRung({}, '0662')).toBe('0283')   // push-up → diamond push-up
    expect(prevRung({}, '0662')).toBe('3211')
    expect(nextRung({}, '0725')).toBe(null)      // one-arm push-up: the top
    expect(nextRung({}, '0025')).toBe(null)      // a barbell lift is in no ladder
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
  it('is a reps rule, and a hold rule too', () => { expect(POLICIES_FOR.reps).toContain('ladder'); expect(POLICIES_FOR.time).toContain('ladder') })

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

// A hold on the same ladder (a lever, an L-sit): the seconds climb, then the next rung.
describe('the Skill ladder rule on holds', () => {
  const held = (d, id, sec, sets = 3) => ({ d, entries: [{ id, target: { id, sets, sec, mode: 'time', prog: 'ladder', weight: 0 }, sets: Array.from({ length: sets }, () => ({ w: 0, sec, done: true })) }] })
  const cfg = { id: '0662', sets: 3, sec: LADDER_SEC_BOTTOM, weight: 0, bodyweight: true, prog: 'ladder', mode: 'time', inc: 5 }
  const S = workouts => ({ workouts, ladders: [{ id: 'fl', name: 'Front lever', steps: ['0662', '0283'] }] })

  it('starts at the bottom, adds the step per clean session, repeats a short one', () => {
    expect(nextPrescription(S([]), cfg)).toMatchObject({ kind: 'first', sec: LADDER_SEC_BOTTOM })
    expect(nextPrescription(S([held('2026-11-01', '0662', 15)]), cfg)).toMatchObject({ kind: 'up', sec: 20 })
    const short = held('2026-11-01', '0662', 15)
    short.entries[0].sets[1].sec = 9
    expect(nextPrescription(S([short]), cfg)).toMatchObject({ kind: 'hold', sec: 15 })
  })

  it('never steps past the top, then names the next rung', () => {
    expect(nextPrescription(S([held('2026-11-01', '0662', LADDER_SEC_TOP - 2)]), cfg)).toMatchObject({ kind: 'up', sec: LADDER_SEC_TOP })
    expect(nextPrescription(S([held('2026-11-01', '0662', LADDER_SEC_TOP)]), cfg)).toMatchObject({ kind: 'ladder', next: '0283', sec: LADDER_SEC_TOP })
    const last = nextPrescription(S([held('2026-11-01', '0283', LADDER_SEC_TOP)]), { ...cfg, id: '0283' })
    expect(last.kind).toBe('hold')
    expect(last.next).toBeUndefined()
  })

  it('starts again from an edited plan before it climbs', () => {
    const edited = { ...cfg, sec: 20 }
    const w = held('2026-11-01', '0662', 10)
    w.entries[0].planned = plannedOf(cfg)
    const p = nextPrescription(S([w]), edited)
    expect(p.sec).toBe(20)
    expect(p.kind).toBe('hold')
  })

  // The target and the rows the first session opens with say the same seconds: a planned 60 s
  // hold starts at the ladder's top, a hold with no time planned at its bottom.
  it('opens a first session’s rows at the seconds its target names', () => {
    for (const [sec, want] of [[60, LADDER_SEC_TOP], [undefined, LADDER_SEC_BOTTOM]]) {
      const c = { ...cfg, sec }
      const p = nextPrescription(S([]), c)
      expect(p).toMatchObject({ kind: 'first', sec: want })
      const rows = applyPrescription([{ w: 0, sec: sec ?? 45 }, { w: 0, sec: sec ?? 45 }, { w: 0, sec: sec ?? 45, done: true }], p)
      expect(rows.map(r => r.sec)).toEqual([want, want, sec ?? 45])
    }
    // a first session of another rule still opens as planned
    expect(applyPrescription([{ w: 60, r: 5 }], { kind: 'first', policy: 'linear', weight: 70, reps: 8 })).toEqual([{ w: 60, r: 5 }])
  })
})
