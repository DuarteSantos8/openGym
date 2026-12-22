// @vitest-environment happy-dom
/* A running session taken to another gym (lib/gym-move.ts): an exercise kept per gym (#988) opens
   again at that gym's numbers, and what you did or typed stays. */
import { describe, it, expect } from 'vitest'
import { moveSessionToGym } from './gym-move.ts'
import { applyAutoGym } from './gym-auto.js'
import { buildCombinedEntries } from './session-merge.js'
import { buildSessionEntry } from './session-start.js'
import { freestyleConfig, pickedExerciseConfig } from './history.ts'
import { goLighter } from './daily-form.js'
import { syncGymInventory } from './gym-inventory.ts'
import { ensureSetIds } from './watch-sync.ts'
import { isWarmupRow } from './workout-model.ts'
import { useStore } from '../store/useStore.js'

const ROW = '0160'     // a cable row
const BENCH = '0025'   // a barbell bench press
const clone = v => JSON.parse(JSON.stringify(v))
const cfg = (id, weight) => ({ id, sets: 3, reps: 10, weight, prog: 'linear', inc: 2.5 })
const routine = { id: 'r1', name: 'Monday', ex: [cfg(ROW, 15), cfg(BENCH, 60)] }
const did = (id, w) => ({ id, rid: 'r1', topW: w, sets: [0, 1, 2].map(() => ({ w, r: 10, done: true })), target: cfg(id, w), planned: { sets: 3, reps: 10, weight: id === ROW ? 15 : 60 } })
const workout = (id, d, gym, row, bench) => ({
  id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), routineIds: ['r1'],
  gym: { id: gym, name: gym }, entries: [did(ROW, row), did(BENCH, bench)],
})
const state = over => ({
  unit: 'kg', routines: [clone(routine)], customEx: [], exWeights: { [ROW]: { w: 30, d: '2026-12-14' } },
  equipProfiles: ['a', 'b', 'new'].map(id => ({ id, name: 'Gym ' + id, equipment: [] })), activeEquipId: 'b', invGym: 'b',
  exGym: { [ROW]: { split: true, _ts: 1 } },
  workouts: [workout('w1', '2026-12-07', 'a', 20, 60), workout('w2', '2026-12-14', 'b', 30, 62.5)], ...over,
})
// Started at S's gym, the way beginWorkout starts it, with the ids the store then gives the sets.
const started = (S = state()) => {
  S.active = { id: 'now', d: '2026-12-21', start: Date.parse('2026-12-21T10:00:00Z'), routineIds: ['r1'], cur: 0, gym: { id: S.activeEquipId, name: 'Gym ' + S.activeEquipId }, entries: buildCombinedEntries(S, ['r1']).entries }
  ensureSetIds(S.active)
  return S
}
const weights = (S, i = 0) => S.active.entries[i].sets.map(s => s.w)
const startedAt = gym => started(state({ activeEquipId: gym, invGym: gym })).active.entries
const startedWith = S => buildCombinedEntries({ ...S, active: null }, ['r1']).entries[0].sets.map(s => s.w)
const ids = (S, i = 0) => S.active.entries[i].sets.map(s => s.sid)
const noIds = e => ({ ...e, sets: e.sets.map(({ sid: _sid, ...s }) => s) })

describe('a session moved to another gym', () => {
  it('a split exercise opens as a session started there would, plan and all', () => {
    const S = started()
    expect(weights(S)).toEqual([32.5, 32.5, 32.5])
    expect(moveSessionToGym(S, 'a')).toBe(true)
    expect(S.active.gym).toEqual({ id: 'a', name: 'Gym a' })
    expect(weights(S)).toEqual([22.5, 22.5, 22.5])
    expect(noIds(S.active.entries[0])).toEqual(noIds(startedAt('a')[0]))
  })

  it('a set keeps the id the watch ticks it by', () => {
    const S = started()
    const were = ids(S)
    expect(new Set(were).size).toBe(3)
    moveSessionToGym(S, 'a')
    expect(ids(S)).toEqual(were)
    S.active.entries[0].sets[0].done = true
    moveSessionToGym(S, 'b')
    expect(weights(S)).toEqual([22.5, 32.5, 32.5])
    expect(ids(S)).toEqual(were)
  })

  it('a set keeps its id when the new gym has another number of warm-ups', () => {
    const ramped = gym => {
      const S = started(state({ activeEquipId: gym, invGym: gym, warmupAuto: 'all', workouts: [workout('w1', '2026-12-07', 'a', 10, 60), workout('w2', '2026-12-14', 'b', 80, 62.5)] }))
      const [warm, work] = [true, false].map(w => S.active.entries[0].sets.filter(s => isWarmupRow(s) === w))
      return { S, warm, work }
    }
    const kept = (S, w) => S.active.entries[0].sets.filter(s => isWarmupRow(s) === w).map(s => s.sid)
    for (const [from, to] of [['b', 'a'], ['a', 'b']]) {
      const { S, warm, work } = ramped(from)
      const there = ramped(to)
      expect(there.warm.length).not.toBe(warm.length)
      moveSessionToGym(S, to)
      expect(kept(S, false)).toEqual(work.map(s => s.sid))
      const n = Math.min(warm.length, there.warm.length)
      expect(kept(S, true)).toHaveLength(there.warm.length)
      expect(kept(S, true).slice(0, n)).toEqual(warm.slice(0, n).map(s => s.sid))
      // One the new gym adds is new: it takes no id another set had.
      expect(kept(S, true).slice(n).every(sid => sid == null)).toBe(true)
    }
  })

  it('an exercise every gym shares keeps its weight', () => {
    const S = started()
    const bench = clone(S.active.entries[1])
    moveSessionToGym(S, 'a')
    expect(S.active.entries[1]).toEqual(bench)
  })

  it('there and back is where it was', () => {
    const S = started()
    const before = clone(S.active.entries)
    moveSessionToGym(S, 'a')
    moveSessionToGym(S, 'b')
    expect(S.active.entries).toEqual(before)
  })

  it('there and back where the stack rounded the weights', () => {
    const gyms = state().equipProfiles
    gyms[0].stackWeights = { [ROW]: { unit: 'kg', weights: [5, 12, 19, 26], _ts: 5 } }
    const S = started(syncGymInventory(state({ equipProfiles: gyms }), null, 10))
    const before = clone(S.active.entries[0])
    moveSessionToGym(S, 'a')
    expect(weights(S).every(w => [12, 19, 26].includes(w))).toBe(true)
    moveSessionToGym(S, 'b')
    expect(S.active.entries[0]).toEqual(before)
  })

  it('a first visit starts from the plan, not from another gym’s working weight', () => {
    const S = started()
    moveSessionToGym(S, 'new')
    expect(weights(S)).toEqual([15, 15, 15])
  })

  it('a set done stays as logged, the rest move', () => {
    const S = started()
    S.active.entries[0].sets[0] = { ...S.active.entries[0].sets[0], done: true, at: 1 }
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([32.5, 22.5, 22.5])
    expect(S.active.entries[0].sets[0].done).toBe(true)
    expect(S.active.entries[0].target.weight).toBe(22.5)
  })

  it('a weight you typed stays, and so does a set you added', () => {
    const S = started()
    S.active.entries[0].sets[1] = { ...S.active.entries[0].sets[1], w: 27.5, weightOrigin: 'manual' }
    S.active.entries[0].sets.push({ ...S.active.entries[0].sets[2] })
    ensureSetIds(S.active)
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([22.5, 27.5, 22.5, 22.5])
  })

  it('a weight you typed goes to one the new gym can load, as for every lift', () => {
    const gyms = state().equipProfiles
    gyms[0].stackWeights = { [ROW]: { unit: 'kg', weights: [5, 12, 19, 26], _ts: 5 } }
    const S = started(syncGymInventory(state({ equipProfiles: gyms }), null, 10))
    S.active.entries[0].sets[1] = { ...S.active.entries[0].sets[1], w: 27.5, weightOrigin: 'manual' }
    moveSessionToGym(S, 'a')
    expect(weights(S)[1]).toBe(26)
    expect(S.active.entries[0].sets[1].weightOrigin).toBe('manual')
  })

  it('the set a hold is running on stays, and so does every row, whatever this gym opens with', () => {
    const plank = '1001'
    const held = (id, d, gym, sets, sec) => ({ ...workout(id, d, gym, 1, 1), entries: [{ id: plank, target: { mode: 'time', sets, sec }, sets: Array.from({ length: sets }, () => ({ sec, w: 0, done: true })) }] })
    const S = { ...state(), exGym: { [plank]: { split: true, _ts: 1 } }, workouts: [held('p1', '2026-12-07', 'a', 1, 20), held('p2', '2026-12-14', 'b', 3, 40)] }
    const config = freestyleConfig(S, { id: plank, ...pickedExerciseConfig(plank, undefined, S) })
    S.active = { id: 'h', d: '2026-12-21', start: 1, routineIds: [], cur: 0, gym: { id: 'b', name: 'Gym b' }, entries: [{ id: plank, ...buildSessionEntry(S, plank, config, null, null) }] }
    const secs = s => s.active.entries[0].sets.map(x => x.sec)
    const T = clone(S), T0 = clone(S)
    expect(secs(S)).toEqual([40, 40, 40])
    moveSessionToGym(S, 'a')
    expect(secs(S)).toEqual([20])
    moveSessionToGym(T, 'a', { holding: { idx: 0, i: 2 } })
    expect(secs(T)).toEqual([20, 20, 40])
    // Nothing but the held set left open: nothing moves, so what it is held against does not either.
    const U = clone(T0)
    U.active.entries[0].sets.slice(0, 2).forEach(s => { s.done = true })
    const { target } = U.active.entries[0]
    moveSessionToGym(U, 'a', { holding: { idx: 0, i: 2 } })
    expect(secs(U)).toEqual([40, 40, 40])
    expect(U.active.entries[0].target).toEqual(target)
  })

  it('a per-side hold keeps its left and its right rows', () => {
    const plank = '1001'
    const sides = (sets, sec) => Array.from({ length: sets }, () => ['L', 'R'].map(side => ({ sec, w: 0, side, done: true }))).flat()
    const held = (id, d, gym, sets, sec) => ({ ...workout(id, d, gym, 1, 1), entries: [{ id: plank, target: { mode: 'time', sets, sec, side: true }, sets: sides(sets, sec) }] })
    const S = { ...state(), exGym: { [plank]: { split: true, _ts: 1 } }, workouts: [held('p1', '2026-12-07', 'a', 1, 20), held('p2', '2026-12-14', 'b', 2, 40)] }
    const config = freestyleConfig(S, { id: plank, ...pickedExerciseConfig(plank, undefined, S) })
    S.active = { id: 'h', d: '2026-12-21', start: 1, routineIds: [], cur: 0, gym: { id: 'b', name: 'Gym b' }, entries: [{ id: plank, ...buildSessionEntry(S, plank, config, null, null) }] }
    const rows = () => S.active.entries[0].sets.map(x => x.side + x.sec)
    expect(rows()).toEqual(['L40', 'R40', 'L40', 'R40'])
    moveSessionToGym(S, 'a', { holding: { idx: 0, i: 3 } })
    expect(rows()).toEqual(['L20', 'R20', 'L20', 'R40'])
  })

  it('an exercise whose sets are all done, or set by a planner, is left alone', () => {
    const S = started()
    S.active.entries[0].sets = S.active.entries[0].sets.map(s => ({ ...s, done: true }))
    const done = clone(S.active.entries[0])
    moveSessionToGym(S, 'a')
    expect(S.active.entries[0]).toEqual(done)

    const P = started()
    P.active.entries[0].sessionTarget = 't1'
    moveSessionToGym(P, 'a')
    expect(weights(P)).toEqual([32.5, 32.5, 32.5])
  })

  it('a setting changed for today is kept', () => {
    const S = started()
    S.active.entries[0].target.restSec = 200
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([22.5, 22.5, 22.5])
    expect(S.active.entries[0].target.restSec).toBe(200)
  })

  // Another device corrects last time while the session runs: the plan there is 37.5 now, not the 32.5 on screen.
  it('moves too when the history it was opened from was corrected since', () => {
    const corrected = () => {
      const S = started()
      S.workouts = clone(S.workouts)
      S.workouts[1].entries[0] = did(ROW, 35)
      return S
    }
    const S = corrected()
    expect(startedWith(S)).toEqual([37.5, 37.5, 37.5])
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([22.5, 22.5, 22.5])
    // What you did, typed or set for today still stays.
    const T = corrected()
    T.active.entries[0].sets[0].done = true
    T.active.entries[0].sets[1].w = 27.5
    moveSessionToGym(T, 'a')
    expect(weights(T)).toEqual([32.5, 27.5, 22.5])
    const U = corrected()
    U.active.entries[0].target.restSec = 200
    moveSessionToGym(U, 'a')
    expect(weights(U)).toEqual([22.5, 22.5, 22.5])
    expect(U.active.entries[0].target.restSec).toBe(200)
  })

  it('notes, supersets and the routine stay with the exercise', () => {
    const S = started()
    Object.assign(S.active.entries[0], { note: 'left shoulder', sg: 'x' })
    moveSessionToGym(S, 'a')
    expect(S.active.entries[0]).toMatchObject({ id: ROW, rid: 'r1', note: 'left shoulder', sg: 'x' })
  })

  it('a lighter day is lighter there too', () => {
    const S = started()
    expect(goLighter(S, 'load')).toBeGreaterThan(0)
    expect(weights(S)[0]).toBeLessThan(32.5)
    const T = started(state({ activeEquipId: 'a', invGym: 'a' }))
    goLighter(T, 'load')
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual(weights(T))
    expect(S.active.entries[0].noProg).toBe(true)
  })

  it('and when the history it was opened from was corrected since', () => {
    for (const kind of ['load', 'sets']) {
      const lighter = gym => { const S = started(state({ activeEquipId: gym, invGym: gym })); goLighter(S, kind); return S }
      const corrected = () => {
        const S = lighter('b')
        S.workouts = clone(S.workouts)
        S.workouts[1].entries[0] = did(ROW, 35)
        return S
      }
      const S = corrected()
      moveSessionToGym(S, 'a')
      expect(weights(S), kind).toEqual(weights(lighter('a')))
      expect(S.active.entries[0].noProg).toBe(true)
      // What you did or typed still stays.
      const T = corrected()
      T.active.entries[0].sets[0].done = true
      T.active.entries[0].sets[1].w = 25
      const [first] = weights(T)
      moveSessionToGym(T, 'a')
      expect(weights(T), kind).toEqual([first, 25, ...weights(lighter('a')).slice(2)])
    }
  })

  it('a set put back to the full weight, and those after it, do not speak for the one left alone', () => {
    for (const corrected of [false, true]) {
      const lighter = gym => { const S = started(state({ activeEquipId: gym, invGym: gym })); goLighter(S, 'load'); return S }
      const S = lighter('b')
      const sets = S.active.entries[0].sets
      sets[1].w = sets[2].w = 32.5
      if (corrected) { S.workouts = clone(S.workouts); S.workouts[1].entries[0] = did(ROW, 35) }
      moveSessionToGym(S, 'a')
      expect(weights(S), String(corrected)).toEqual([weights(lighter('a'))[0], 32.5, 32.5])
    }
  })

  it('a session made lighter before each exercise said so moves as one that does', () => {
    const lighter = gym => { const S = started(state({ activeEquipId: gym, invGym: gym })); goLighter(S, 'load'); return S }
    const S = lighter('b')
    // As the app kept it until then: said on the session alone.
    delete S.active.lighterEach
    for (const e of S.active.entries) delete e.lighter
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual(weights(lighter('a')))
    moveSessionToGym(S, 'b')
    expect(weights(S)).toEqual(weights(lighter('b')))
  })

  it('an exercise with no weight yet at the first gym is lighter at the next one', () => {
    const unloaded = gym => {
      const S = started(state({ activeEquipId: gym, invGym: gym, routines: [{ ...clone(routine), ex: [cfg(ROW, 0), cfg(BENCH, 60)] }], exWeights: {}, workouts: [workout('w1', '2026-12-07', 'a', 20, 60)] }))
      const full = weights(S)
      goLighter(S, 'load')
      return { S, full }
    }
    const { S, full } = unloaded('b')
    expect(full).toEqual([0, 0, 0])
    const there = unloaded('a')
    expect(weights(there.S)[0]).toBeLessThan(there.full[0])
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual(weights(there.S))
  })

  it('a freestyle exercise opens at last time there', () => {
    const S = state()
    const config = freestyleConfig(S, { id: ROW, ...pickedExerciseConfig(ROW, undefined, S) })
    S.active = { id: 'f', d: '2026-12-21', start: 1, routineIds: [], cur: 0, gym: { id: 'b', name: 'Gym b' }, entries: [{ id: ROW, ...buildSessionEntry(S, ROW, config, null, null) }] }
    expect(weights(S)).toEqual([30, 30, 30])
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([20, 20, 20])
  })

  it('a saved workout being corrected and one logged into the past stay as they are', () => {
    for (const mark of [{ editingWorkoutId: 'w2' }, { backfill: { durationMin: 60 } }]) {
      const S = started()
      Object.assign(S.active, mark)
      moveSessionToGym(S, 'a')
      expect(S.activeEquipId).toBe('a')
      expect(weights(S)).toEqual([32.5, 32.5, 32.5])
    }
  })

  it('no such gym, or the one you are at: nothing happens', () => {
    const S = started()
    const before = clone(S)
    expect(moveSessionToGym(S, 'gone')).toBe(false)
    expect(moveSessionToGym(S, 'b')).toBe(false)
    expect(S).toEqual(before)
  })

  it('through the store, by the phone’s own place', () => {
    const { S: was } = useStore.getState()
    try {
      useStore.setState({ S: { ...clone(was), ...started() } })
      expect(applyAutoGym('a', { toast: () => {} })).toBe(true)
      expect(weights(useStore.getState().S)).toEqual([22.5, 22.5, 22.5])
    } finally { useStore.setState({ S: was }) }
  })
})

describe('an exercise that came into the session later', () => {
  // Put into a routine that has none of it, the way the workout's add and swap do.
  const added = (S, weight, reps = 10) => {
    const r = S.routines[0]
    r.ex = r.ex.filter(c => c.id !== ROW)
    S.active.entries = [{ id: ROW, ...buildSessionEntry(S, ROW, { ...cfg(ROW, weight), reps }, r, null), rid: 'r1', addedInSession: true }]
    ensureSetIds(S.active)
    return S
  }

  it('opens at the new gym’s numbers, not at the weight it was put in with', () => {
    const S = added(started(), 30)
    const before = weights(S)
    moveSessionToGym(S, 'a')
    expect(before[0]).toBeGreaterThanOrEqual(30)
    expect(weights(S)).toEqual([22.5, 22.5, 22.5])
  })

  it('and when its reps are not the ones of last time there, which starts it from the plan', () => {
    const S = started()
    added(S, 30, 12)
    expect(weights(S)).toEqual([30, 30, 30])
    moveSessionToGym(S, 'a')
    // Last time here: planned at 15, lifted 20.
    expect(weights(S)[0]).toBeLessThanOrEqual(20)
    expect(S.active.entries[0].target.weight).toBe(weights(S)[0])
  })

  it('moves too when it was added after “Go lighter”', () => {
    const S = started()
    goLighter(S, 'load')
    added(S, 15)
    expect(weights(S)).toEqual([32.5, 32.5, 32.5])
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([22.5, 22.5, 22.5])
  })

  it('a set typed at the lighter weight does not speak for the ones left alone', () => {
    for (const corrected of [false, true]) {
      const S = started()
      goLighter(S, 'load')
      const [typed] = weights(S)
      added(S, 15)
      S.active.entries[0].sets[0].w = typed
      if (corrected) { S.workouts = clone(S.workouts); S.workouts[1].entries[0] = did(ROW, 35) }
      moveSessionToGym(S, 'a')
      expect(weights(S), String(corrected)).toEqual([typed, 22.5, 22.5])
    }
  })

  it('and with the history corrected after that', () => {
    const S = started()
    goLighter(S, 'load')
    added(S, 15)
    S.workouts = clone(S.workouts)
    S.workouts[1].entries[0] = did(ROW, 35)
    moveSessionToGym(S, 'a')
    expect(weights(S)).toEqual([22.5, 22.5, 22.5])
  })
})
