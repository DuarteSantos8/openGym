import { bestWeightForEntry } from './history.ts'
import { sessionPrs } from './finish-workout.ts'
import { describe, expect, it } from 'vitest'
import { buildCompletedWorkout, sessionEnd, deviceZone, FORGOTTEN_GAP_MS } from './finish-workout.ts'
import { cascadeWeight } from './history.ts'
import { buildSessionEntries } from './session-start.js'
import { makeSideSet, setSideField, toggleSide, WEIGHT_ORIGIN_MANUAL } from './workout-model.ts'

describe('completed workout boundary', () => {
  it('builds the same legacy-shaped record doFinishWorkout stores and keeps it visible', () => {
    const active = {
      id: 'active-1', d: '2026-08-08', start: 1000, routineIds: ['routine-1'], name: 'Push', bw: 80,
      entries: [{ id: '0025', sets: [{ done: true, w: 60, r: 8 }], topW: 60, target: { sets: 1, reps: 8 } }],
    }
    const completed = buildCompletedWorkout(active, { end: 2000, prs: [] })
    expect(completed).toEqual({
      id: 'active-1', d: '2026-08-08', start: 1000, end: 2000,
      routineIds: ['routine-1'], routineId: 'routine-1', name: 'Push', bw: 80,
      entries: [{ id: '0025', sets: [{ done: true, w: 60, r: 8 }], topW: 60, target: { sets: 1, reps: 8 } }],
      prs: []
    })
  })

  // A swapped entry carries what its slot was (active-exercise-swap.js) into the saved workout, so
  // the "didn't get to" offer (leftovers.js) can tell a replaced exercise from a skipped one.
  it('keeps what a swapped exercise replaced, and writes nothing for an unswapped one', () => {
    const active = {
      id: 'a', d: '2026-09-18', start: 1000,
      entries: [
        { id: 'incline', swapFrom: ['bench', 7], sets: [{ done: true, w: 30, r: 8 }] },
        { id: 'row', sets: [{ done: true, w: 50, r: 8 }] },
      ],
    }
    const [swapped, plain] = buildCompletedWorkout(active, { end: 2000 }).entries
    expect(swapped.swapFrom).toEqual(['bench', '7'])
    expect('swapFrom' in plain).toBe(false)
  })

  // planSec is live-session bookkeeping — the plan a hold displaced before it finished put aside
  // (Workout.startTimed). A finished session keeps only what was logged, so an unfinished row goes
  // back to recording its plan and the key never reaches S.workouts.
  it('never stores planSec: an unfinished row goes back to recording its plan', () => {
    const active = {
      id: 'a', d: '2026-09-18', start: 1000,
      entries: [{
        id: 'plank',
        sets: [
          { done: true, sec: 30, w: 0 },
          { done: false, sec: 3, planSec: 30, w: 0 },
          { done: true, sec: 28, planSec: 45, w: 0 },
        ],
      }],
    }
    const sets = buildCompletedWorkout(active, { end: 2000 }).entries[0].sets
    expect(sets).toEqual([
      { done: true, sec: 30, w: 0 },
      { done: false, sec: 30, w: 0 },      // the plan it was asking for, and what it held is gone
      { done: true, sec: 28, w: 0 },       // a logged row keeps its log
    ])
    expect(JSON.stringify(sets)).not.toContain('planSec')
  })

  // A set's own rest (#609) is picked for this session; the saved workout doesn't carry it, so
  // a next session started from it rests as the exercise does.
  it('never stores a set\'s own rest', () => {
    const active = { id: 'a', d: '2026-10-19', start: 1000, entries: [{ id: '0025', sets: [
      { done: true, w: 100, r: 5, restSec: 0 }, { done: true, w: 100, r: 5, restSec: 240 }, { done: true, w: 100, r: 5 },
    ] }] }
    const sets = buildCompletedWorkout(active, { end: 2000 }).entries[0].sets
    expect(sets).toEqual([{ done: true, w: 100, r: 5 }, { done: true, w: 100, r: 5 }, { done: true, w: 100, r: 5 }])
  })

  // weightOrigin marks a load typed by hand during the session so a later edit of an earlier set
  // does not cascade over it (#209). History has nothing left to cascade: the saved rows carry
  // only the loads, and the plan the session was built from (`planned`) is kept as it was.
  it('never stores weightOrigin, on a row or on either side, and keeps the plan stamps', () => {
    const planned = { sets: 3, reps: 5, weight: 100 }
    let rows = [{ w: 100, r: 5, done: true }, { w: 100, r: 5, done: false }, { w: 100, r: 5, done: false }]
    rows[2] = { ...rows[2], w: 95, weightOrigin: WEIGHT_ORIGIN_MANUAL }
    rows[1] = { ...rows[1], w: 105, weightOrigin: WEIGHT_ORIGIN_MANUAL }
    rows = cascadeWeight(rows, 1, 105)
    expect(rows[2]).toMatchObject({ w: 95, weightOrigin: WEIGHT_ORIGIN_MANUAL })   // a manual row stays put
    rows = rows.map(row => ({ ...row, done: true }))
    let side = setSideField(makeSideSet({ w: 20, r: 16 }), 'L', 'w', 22.5)
    side.sides.L.weightOrigin = WEIGHT_ORIGIN_MANUAL
    side = toggleSide(toggleSide(side, 'L'), 'R')

    const active = {
      id: 'a', d: '2026-09-18', start: 1000, routineIds: ['r'],
      entries: [
        { id: '0025', rid: 'r', target: { ...planned }, planned, sets: rows },
        { id: 'lunge', rid: 'r', target: { sets: 1, reps: 16, side: true }, sets: [side] },
      ],
    }
    const saved = buildCompletedWorkout(active, { end: 2000 })
    expect(JSON.stringify(saved)).not.toContain('weightOrigin')
    expect(saved.entries[0].sets.map(s => s.w)).toEqual([100, 105, 95])
    expect(saved.entries[0].planned).toEqual(planned)
    expect(saved.entries[1].sets[0].sides).toMatchObject({ L: { w: 22.5, done: true }, R: { w: 20, done: true } })
    // The live rows keep their marks until the session is over.
    expect(active.entries[0].sets[2].weightOrigin).toBe(WEIGHT_ORIGIN_MANUAL)

    // The next session of the plan reads the loads back and carries no mark of its own.
    const st = { unit: 'kg', exWeights: {}, routines: [{ id: 'r', ex: [{ id: '0025', ...planned }] }], workouts: [saved] }
    const next = buildSessionEntries(st, st.routines[0])[0]
    expect(JSON.stringify(next.sets)).not.toContain('weightOrigin')
  })

  it('leaves the rows it has nothing to strip exactly as they are', () => {
    const rows = [{ done: true, w: 60, r: 8 }]
    const active = { id: 'a', d: '2026-09-18', start: 1000, entries: [{ id: '0025', sets: rows }] }
    expect(buildCompletedWorkout(active, { end: 2000 }).entries[0].sets[0]).toBe(rows[0])
  })

  it('mirrors routineIds → routineId, and tolerates a legacy scalar active.routineId', () => {
    const base = {
      id: 'w', d: '2026-08-08', start: 1,
      entries: [{ id: '0025', sets: [{ done: true, w: 60, r: 8 }], target: { sets: 1, reps: 8 } }],
    }
    const combined = buildCompletedWorkout({ ...base, routineIds: ['a', 'b'] })
    expect(combined.routineIds).toEqual(['a', 'b'])
    expect(combined.routineId).toBe('a')

    const legacy = buildCompletedWorkout({ ...base, routineId: 'only' })
    expect(legacy.routineIds).toEqual(['only'])
    expect(legacy.routineId).toBe('only')

    const freestyle = buildCompletedWorkout(base)
    expect(freestyle.routineIds).toEqual([])
    expect(freestyle.routineId).toBe(null)
  })

  // "Finish the leftover exercises" (#985) starts today's routine with yesterday's leftovers on
  // top, each keeping its own routine's rid. Doing only the leftovers saved the workout under
  // today's routine and moved the rotation past a routine that was never done (#1648).
  describe('a session that started with leftovers (#1648)', () => {
    const set = [{ done: true, w: 60, r: 8 }]
    const names = { A: 'Push', B: 'Pull' }
    const nameFor = ids => ids.map(id => names[id]).join(' + ') || null
    const session = entries => ({ id: 'w', d: '2026-12-01', start: 1, routineIds: ['B'], name: 'Pull', entries })

    it('is saved under the leftovers\' routine when only they were done', () => {
      const w = buildCompletedWorkout(session([
        { id: '0025', rid: 'A', sets: set },
        { id: '0047', rid: 'B', sets: [{ done: false, w: 40, r: 10 }] },
      ]), { nameFor })
      expect(w.routineIds).toEqual(['A'])
      expect(w.routineId).toBe('A')
      expect(w.name).toBe('Push')
    })

    it('keeps today\'s routine too, after the leftovers, when some of it was done', () => {
      const w = buildCompletedWorkout(session([
        { id: '0025', rid: 'A', sets: set },
        { id: '0047', rid: 'B', sets: set },
      ]), { nameFor })
      expect(w.routineIds).toEqual(['A', 'B'])
      expect(w.routineId).toBe('A')
      expect(w.name).toBe('Push + Pull')
    })

    it('leaves a name the lifter gave the session alone', () => {
      const w = buildCompletedWorkout({ ...session([{ id: '0025', rid: 'A', sets: set }]), name: 'Evening', customName: true }, { nameFor })
      expect(w.routineIds).toEqual(['A'])
      expect(w.name).toBe('Evening')
    })

    it('names a leftovers-only session after the leftovers that were done', () => {
      // Started from leftovers alone: no routine of today's, named after both leftover routines.
      const w = buildCompletedWorkout({ ...session([
        { id: '0025', rid: 'A', sets: set },
        { id: '0047', rid: 'B', sets: [{ done: false, w: 40, r: 10 }] },
      ]), routineIds: [], name: 'Push + Pull' }, { nameFor })
      expect(w.routineIds).toEqual(['A'])
      expect(w.name).toBe('Push')
    })

    it('renames even when today\'s routine was renamed after the session started', () => {
      const w = buildCompletedWorkout(session([{ id: '0025', rid: 'A', sets: set }]), { nameFor: ids => ids.map(id => ({ A: 'Push', B: 'Back' })[id]).join(' + ') || null })
      expect(w.name).toBe('Push')
    })

    it('changes nothing for a session without leftovers', () => {
      const w = buildCompletedWorkout({ ...session([{ id: '0047', rid: 'B', sets: set }, { id: '9999', sets: set }]), routineIds: ['B', 'C'] }, { nameFor })
      expect(w.routineIds).toEqual(['B', 'C'])
      expect(w.name).toBe('Pull')
    })
  })

  it('carries per-entry rid and noProg onto the saved entry, written only when set', () => {
    const active = {
      id: 'w', d: '2026-08-08', start: 1, routineIds: ['strength', 'rehab'],
      entries: [
        { id: '0025', rid: 'strength', sets: [{ done: true, w: 60, r: 8 }], target: { sets: 1, reps: 8 } },
        { id: '0031', rid: 'rehab', noProg: true, sets: [{ done: true, w: 10, r: 12 }], target: { sets: 1, reps: 12 } },
      ],
    }
    const [a, b] = buildCompletedWorkout(active).entries
    expect(a.rid).toBe('strength')
    expect('noProg' in a).toBe(false)
    expect(b.rid).toBe('rehab')
    expect(b.noProg).toBe(true)
  })

  it('keeps the plan each entry was built from, next to the target the prescription moved', () => {
    const active = {
      id: 'w', d: '2026-08-08', start: 1, routineIds: ['strength'],
      entries: [
        { id: '0025', rid: 'strength', planned: { sets: 2, reps: 10, weight: 60 }, sets: [{ done: true, w: 62.5, r: 10 }], target: { sets: 2, reps: 10, weight: 62.5 } },
        { id: '0031', sets: [{ done: true, w: 10, r: 12 }], target: { sets: 1, reps: 12 } },
      ],
    }
    const [a, b] = buildCompletedWorkout(active).entries
    expect(a.planned).toEqual({ sets: 2, reps: 10, weight: 60 })
    expect('planned' in b).toBe(false)
  })

  it('derives topW from the highest completed non-warm-up work set, not stale entry data', () => {
    const active = {
      id: 'active-1', d: '2026-08-08', start: 1000,
      entries: [{
        id: '0025', topW: 80, target: { mode: 'reps', sets: 2, reps: 8 },
        sets: [
          { phase: 'warmup', done: true, w: 120, r: 8 },
          { done: true, w: 75, r: 8 },
          { done: true, w: 85, r: 7 },
          { done: false, w: 100, r: 8 },
        ],
      }],
    }

    expect(buildCompletedWorkout(active).entries[0].topW).toBe(85)
    expect(buildCompletedWorkout({
      ...active,
      entries: [{ ...active.entries[0], topW: 120 }],
    }).entries[0].topW).toBe(85)
  })

  it('keeps a legacy topW when old completed rows have no usable weight', () => {
    const active = {
      id: 'active-1', d: '2026-08-08', start: 1000,
      entries: [{ id: '0025', topW: 60, sets: [{ done: true, r: 8 }] }],
    }

    expect(buildCompletedWorkout(active).entries[0].topW).toBe(60)
  })

  it('writes the legacy excludeFromProgression mirror iff every completed entry is noProg', () => {
    const mk = entries => ({ id: 'w', d: '2026-08-08', start: 1, routineIds: ['x'], entries })
    const done = extra => ({ id: '0025', sets: [{ done: true, w: 30, r: 8 }], target: { sets: 1, reps: 8 }, ...extra })

    // rehab-only combined session → present
    expect(buildCompletedWorkout(mk([done({ noProg: true }), done({ id: '0031', noProg: true })])))
      .toHaveProperty('excludeFromProgression', true)
    // rehab + strength → absent
    expect(buildCompletedWorkout(mk([done({ noProg: true }), done({ id: '0031' })])))
      .not.toHaveProperty('excludeFromProgression')
    // all-normal → absent
    expect(buildCompletedWorkout(mk([done(), done({ id: '0031' })])))
      .not.toHaveProperty('excludeFromProgression')
  })

  it('persists a muscle snapshot only when the caller supplies one', () => {
    const active = {
      id: 'active-1', d: '2026-08-08', start: 1000,
      entries: [
        { id: 'catalogue', sets: [{ done: true }] },
        { id: 'custom', sets: [{ done: true }] },
      ],
    }
    const completed = buildCompletedWorkout(active, {
      end: 2000,
      snapshotFor: entry => entry.id === 'custom'
        ? { n: 'Custom lift', muscleWeights: { chest: 1 } }
        : null,
    })

    expect(completed.entries[0]).not.toHaveProperty('muscleSnapshot')
    expect(completed.entries[1].muscleSnapshot).toEqual({
      n: 'Custom lift', muscleWeights: { chest: 1 },
    })
  })

  it('clamps end to at least active.start so a completed workout never has negative duration', () => {
    const active = {
      id: 'active-1', d: '2026-08-08', start: 5000,
      entries: [{ id: '0025', sets: [{ done: true, w: 60, r: 8 }] }],
    }
    expect(buildCompletedWorkout(active, { end: 1000 }).end).toBe(5000)
    expect(buildCompletedWorkout({ ...active, pausedAt: 4000 }, { end: 6000 }).end).toBe(5000)
  })
})

// Notes written during a session have to survive it, or "write a note during your workout"
// means "write a note and lose it when you tap Finish".
describe('session notes', () => {
  const active = (entry) => ({
    id: 'w1', d: '2026-08-25', start: 1, routineId: 'r1', name: 'Push', bw: null,
    entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }], ...entry }],
  })

  it('keeps a per-exercise note and its pin', () => {
    const w = buildCompletedWorkout(active({ note: '  narrower grip next time  ', notePin: true }))
    expect(w.entries[0].note).toBe('narrower grip next time')
    expect(w.entries[0].notePin).toBe(true)
  })

  it('keeps an unpinned note without inventing a pin', () => {
    const w = buildCompletedWorkout(active({ note: 'shoulder twinged' }))
    expect(w.entries[0].note).toBe('shoulder twinged')
    expect('notePin' in w.entries[0]).toBe(false)
  })

  it('writes no note fields at all when nothing was typed', () => {
    const w = buildCompletedWorkout(active({ note: '   ', notePin: true }))
    expect('note' in w.entries[0]).toBe(false)
    expect('notePin' in w.entries[0]).toBe(false)
  })

  it('keeps a whole-session note on the workout', () => {
    const a = active({})
    expect(buildCompletedWorkout({ ...a, note: 'slept badly' }).note).toBe('slept badly')
    expect('note' in buildCompletedWorkout(a)).toBe(false)
  })
})

// Discord (rubik_97): supersets appeared nowhere once the workout was saved, because the finish
// whitelist dropped the group tag every other screen reads them from.
describe('superset groups', () => {
  const done = { w: 40, r: 10, done: true }
  const open = { w: 40, r: 10, done: false }
  const active = entries => ({ id: 'w', d: '2026-09-17', start: 1, routineIds: ['r1'], name: 'Arms', entries })

  it('keeps the group on every member that was trained', () => {
    const w = buildCompletedWorkout(active([
      { id: 'a', sg: 'sg1', sets: [done], target: {} },
      { id: 'b', sg: 'sg1', sets: [done], target: {} },
      { id: 'c', sets: [done], target: {} },
    ]))
    expect(w.entries.map(e => e.sg)).toEqual(['sg1', 'sg1', undefined])
    expect('sg' in w.entries[2]).toBe(false)
  })

  it('drops the tag of a member whose partner was never trained', () => {
    const entries = [
      { id: 'a', sg: 'sg1', sets: [done], target: {} },
      { id: 'b', sg: 'sg1', sets: [open], target: {} },
      { id: 'c', sets: [done], target: {} },
    ]
    const w = buildCompletedWorkout(active(entries))
    expect(w.entries.map(e => e.id)).toEqual(['a', 'c'])
    expect('sg' in w.entries[0]).toBe(false)
    // the running session is not the one tidied up
    expect(entries[0].sg).toBe('sg1')
  })
})

describe('sessionEnd: a workout finished long after its last set', () => {
  const MIN = 60 * 1000
  const T0 = 1_000_000_000_000
  const at = (...mins) => ({ entries: [{ id: 'x', sets: mins.map(m => ({ done: true, w: 50, r: 8, at: T0 + m * MIN })) }] })

  it('keeps the Finish tap when it comes right after the last set', () => {
    expect(sessionEnd(at(0, 15, 30, 45), T0 + 50 * MIN)).toBe(T0 + 50 * MIN)
  })

  it('ends at the last set when Finish is tapped the next day', () => {
    expect(sessionEnd(at(0, 15, 30, 45), T0 + 30 * 60 * MIN)).toBe(T0 + 45 * MIN)
  })

  it('does not let a set ticked after a long break stretch the session', () => {
    // 45 minutes of work, then one leftover set ticked the next morning just before Finish.
    expect(sessionEnd(at(0, 15, 30, 45, 24 * 60), T0 + 24 * 60 * MIN + 1)).toBe(T0 + 45 * MIN)
  })

  it('ignores unticked sets and sets from builds that did not stamp them', () => {
    const active = { entries: [{ id: 'x', sets: [
      { done: true, w: 50, r: 8, at: T0 },
      { done: false, w: 50, r: 8, at: T0 + 30 * MIN },
      { done: true, w: 50, r: 8 },
    ] }] }
    expect(sessionEnd(active, T0 + 5 * 60 * MIN)).toBe(T0)
    expect(sessionEnd({ entries: [{ id: 'x', sets: [{ done: true, w: 50, r: 8 }] }] }, 42)).toBe(42)
  })

  it('does not cut a long cardio finisher or hold off as a forgotten break', () => {
    // Bench 0 to 40 min, a 30-minute treadmill row ticked at 72, Finish at 73.
    const active = { entries: [
      { id: 'x', sets: [0, 20, 40].map(m => ({ done: true, w: 50, r: 8, at: T0 + m * MIN })) },
      { id: 'run', sets: [{ done: true, min: 30, speed: 10, at: T0 + 72 * MIN }] },
    ] }
    expect(sessionEnd(active, T0 + 73 * MIN)).toBe(T0 + 73 * MIN)
    // Its own length is all it is credited: the same row ticked the next morning still is a break.
    active.entries[1].sets[0].at = T0 + 24 * 60 * MIN
    expect(sessionEnd(active, T0 + 24 * 60 * MIN + 1)).toBe(T0 + 40 * MIN)
    // A long per-side hold counts both sides.
    const hold = { entries: [
      { id: 'x', sets: [{ done: true, w: 50, r: 8, at: T0 }] },
      { id: 'plank', sets: [{ done: true, at: T0 + 30 * MIN, sides: { L: { sec: 330, done: true }, R: { sec: 330, done: true } } }] },
    ] }
    expect(sessionEnd(hold, T0 + 31 * MIN)).toBe(T0 + 31 * MIN)
  })

  it('does not cut a cardio row ticked when it started and finished more than the gap later', () => {
    // Bench 0 and 20, a 30-minute run ticked at 25 when it began, Finish at 56 after it.
    const active = { entries: [
      { id: 'x', sets: [0, 20].map(m => ({ done: true, w: 50, r: 8, at: T0 + m * MIN })) },
      { id: 'run', sets: [{ done: true, min: 30, speed: 10, at: T0 + 25 * MIN }] },
    ] }
    expect(sessionEnd(active, T0 + 56 * MIN)).toBe(T0 + 56 * MIN)
    // The same session left open overnight ends where the run could have, not at its tick.
    expect(sessionEnd(active, T0 + 24 * 60 * MIN)).toBe(T0 + 55 * MIN)
    // A hold started and ticked before a 25-minute stretch is the same.
    const hold = { entries: [{ id: 'plank', sets: [{ done: true, sec: 300, at: T0 }] }] }
    expect(sessionEnd(hold, T0 + 25 * MIN)).toBe(T0 + 25 * MIN)
  })

  it('keeps the work after a long break in the middle (#1021)', () => {
    // 7 minutes of sets, 25 minutes on an unlogged bike, sets until 105, Finish at 107.
    const active = at(0, 3, 7, 32, 35, 40, 60, 80, 100, 105)
    expect(sessionEnd(active, T0 + 107 * MIN)).toBe(T0 + 107 * MIN)
    // Left open overnight, it ends at its last set, not after the first seven minutes.
    expect(sessionEnd(active, T0 + 20 * 60 * MIN)).toBe(T0 + 105 * MIN)
    // One more set after another 30-minute break still counts.
    expect(sessionEnd(at(0, 7, 40, 75), T0 + 76 * MIN)).toBe(T0 + 76 * MIN)
  })

  it('still lets a burst of catch-up ticks after the workout leave the clock alone', () => {
    // 45 minutes of work, then three sets ticked seconds apart an hour later, Finish right after.
    const active = at(0, 15, 30, 45)
    const s = active.entries[0].sets
    s.push(...[0, 5, 9].map(sec => ({ done: true, w: 50, r: 8, at: T0 + 105 * MIN + sec * 1000 })))
    expect(sessionEnd(active, T0 + 106 * MIN)).toBe(T0 + 45 * MIN)
  })

  it('does not read a pause as the workout being over (#976, #1021)', () => {
    // Sets at 0 and 5, paused from 10 to 50, sets at 52 and 60, Finish at 62.
    const active = { ...at(0, 5, 52, 60), pauses: [{ from: T0 + 10 * MIN, to: T0 + 50 * MIN }] }
    expect(sessionEnd(active, T0 + 62 * MIN)).toBe(T0 + 62 * MIN)
    // Without the pause on record, the same 47-minute gap is a break, and the work after it
    // still counts.
    expect(sessionEnd(at(0, 5, 52, 60), T0 + 62 * MIN)).toBe(T0 + 62 * MIN)
    // Paused right after the last set and finished an hour later: the pause is not a forgotten
    // session (Finish then ends it at the pause, lib/workout-pause.js stopAt).
    const paused = { ...at(0, 5), pausedAt: T0 + 6 * MIN }
    expect(sessionEnd(paused, T0 + 66 * MIN)).toBe(T0 + 66 * MIN)
    // A completed pause after the last set shifted active.start forward, so rolling back to
    // the last set adds that completed pause and keeps end >= start.
    const resumedLate = {
      id: 'w-pause', d: '2026-11-03',
      start: T0 + 30 * MIN,
      pauses: [{ from: T0 + 15 * MIN, to: T0 + 45 * MIN }],
      entries: [{ id: 'x', sets: [{ done: true, w: 50, r: 8, at: T0 + 10 * MIN }] }],
    }
    const end = sessionEnd(resumedLate, T0 + 90 * MIN)
    expect(end).toBe(T0 + 40 * MIN)
    const saved = buildCompletedWorkout(resumedLate, { end })
    expect(saved.start).toBe(T0 + 30 * MIN)
    expect(saved.end).toBe(T0 + 40 * MIN)
    // Only completed pauses shift the rolled-back end, not an active pausedAt after a long idle.
    const mixedPauses = {
      start: T0 + 50 * MIN,
      pauses: [
        { from: T0 + 10 * MIN, to: T0 + 40 * MIN },
        { from: T0 + 50 * MIN, to: T0 + 70 * MIN },
      ],
      pausedAt: T0 + 100 * MIN,
      entries: [{ id: 'x', sets: [{ done: true, w: 50, r: 8, at: T0 + 45 * MIN }] }],
    }
    expect(sessionEnd(mixedPauses, T0 + 120 * MIN)).toBe(T0 + 65 * MIN)
  })

  it('counts a per-side set once one side is done', () => {
    const active = { entries: [{ id: 'x', sets: [{
      w: 20, r: 8, done: false, at: T0,
      sides: { L: { w: 20, r: 8, done: true }, R: { w: 20, r: 8, done: false } },
    }] }] }
    expect(sessionEnd(active, T0 + FORGOTTEN_GAP_MS + 1)).toBe(T0)
  })
})

describe('the zone a workout was finished in (#1594)', () => {
  const active = { id: 'a', d: '2026-11-27', start: 1000, entries: [{ id: '0025', sets: [{ done: true, w: 60, r: 8 }] }] }
  it('keeps the zone it is given, and nothing when there is none', () => {
    expect(buildCompletedWorkout(active, { end: 2000, tz: 'Europe/Vilnius' }).tz).toBe('Europe/Vilnius')
    expect('tz' in buildCompletedWorkout(active, { end: 2000 })).toBe(false)
  })
  it('keeps the zone the session started in when the device moved on before Finish', () => {
    expect(buildCompletedWorkout({ ...active, tz: 'UTC' }, { end: 2000, tz: 'Europe/Vilnius' }).tz).toBe('UTC')
  })
  it('reads the device zone', () => {
    expect(deviceZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })
})

// Ticked with 0 reps is a set that was tried or skipped: it was a weight PR and the next kept weight.
describe('a set ticked with 0 reps', () => {
  const row = (w, r, over = {}) => ({ w, r, done: true, ...over })
  const past = { workouts: [{ id: 'w1', d: '2026-12-01', entries: [{ id: '0025', target: { reps: 8 }, sets: [row(40, 8)] }] }] }
  const prsOf = (sets, target = { reps: 8 }) => sessionPrs(past, [{ id: '0025', target, sets }]).prs
  it('is no record and no best weight', () => {
    expect(prsOf([row(40, 8), row(60, 0)])).toEqual([])
    expect(prsOf([row(60, 0)])).toEqual([])
    expect(bestWeightForEntry({ id: '0025', target: { reps: 8 }, sets: [row(40, 8), row(60, 0)] })).toBe(40)
    // Saved before this, the entry carries the 60 as its topW.
    expect(bestWeightForEntry({ id: '0025', target: { reps: 8 }, topW: 60, sets: [row(60, 0)] })).toBe(0)
  })
  it('takes nothing from a real rep, a side that was done, a hold, or an old row without reps', () => {
    expect(prsOf([row(60, 1)])).toEqual(['0025'])
    expect(prsOf([row(60, 5, { sides: { L: row(60, 5), R: row(70, 0) } })])).toEqual(['0025'])
    expect(bestWeightForEntry({ id: '0025', target: { reps: 8 }, sets: [row(60, 5, { sides: { L: row(60, 5), R: row(70, 0) } })] })).toBe(60)
    expect(bestWeightForEntry({ id: '0025', target: { mode: 'time', sec: 30 }, sets: [{ w: 60, r: 0, sec: 30, done: true }] })).toBe(60)
    expect(bestWeightForEntry({ id: '0025', target: { reps: 8 }, sets: [{ w: 60, done: true }] })).toBe(60)
  })
})
