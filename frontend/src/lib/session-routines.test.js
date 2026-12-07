import { describe, expect, it } from 'vitest'
import { routineFromSession, routineSources, saveSessionAsRoutine } from './session-routines.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { buildSessionEntries } from './session-start.js'
import { makeSideSet, setSideField, toggleSide, isWarmupRow } from './workout-model.js'
import { parseWorkoutCSV } from './import-csv.js'

const row = (patch = {}) => ({ w: 40, r: 8, done: true, ...patch })
const entry = (id, target, sets, extra = {}) => ({ id, target, sets, ...extra })
const completeSides = set => toggleSide(toggleSide(set, 'L'), 'R')
const rebuild = cfg => buildSessionEntries(
  { unit: 'kg', workouts: [], exWeights: {}, routines: [] },
  { id: 'copied-routine', prog: 'off', ex: [cfg] },
)[0]

describe('routineFromSession', () => {
  it('saves a per-side timed hold with its planned sets, not one per side row (#322)', () => {
    const hold = side => ({ sec: 40, w: 0, side, done: true })
    const w = { id: 'w-hold', entries: [entry('plank', { mode: 'time', side: true, sets: 2, sec: 30 }, [hold('L'), hold('R'), hold('L'), hold('R')])] }
    const cfg = routineFromSession(w, 'Core').ex[0]
    expect(cfg).toMatchObject({ mode: 'time', side: true, sets: 2, sec: 40 })
    expect(rebuild(cfg).sets).toHaveLength(4)
  })

  it('copies the saved setup and derives current reps, weight, warm-ups, and per-side state', () => {
    const session = {
      name: 'Evening push',
      entries: [entry('bench', {
        id: 'stale', mode: 'reps', sets: 9, reps: 6, weight: 35, side: true,
        bodyweight: true, inc: 2.5, note: 'controlled', sg: 'source-group'
      }, [
        row({ phase: 'warmup', w: 20, r: 8 }),
        row({ w: 40, r: 8 }),
        row({ w: 45, r: 10 })
      ])]
    }

    const routine = routineFromSession(session)
    expect(routine.name).toBe('Evening push')
    expect(routine.ex).toEqual([expect.objectContaining({
      id: 'bench', sets: 2, warmupSets: 1, reps: 10, weight: 45,
      mode: 'reps', side: true, bodyweight: true, inc: 2.5, note: 'controlled'
    })])
    expect(routine.ex[0].id).toBe('bench')
    expect(routine.ex[0].sg).toBeUndefined() // one item is not a superset
  })

  it('keeps repeated occurrences and remaps adjacent groups within the new copy', () => {
    const session = {
      name: 'Repeated work',
      entries: [
        entry('a', { reps: 5, sg: 'target-group' }, [row({ r: 5 })]),
        entry('a', { reps: 7, sg: 'target-group' }, [row({ r: 7 })]),
        entry('b', { reps: 9 }, [row({ r: 9 })]),
        entry('c', { reps: 11, sg: 'target-group' }, [row({ r: 11 })]),
        entry('d', { reps: 12, sg: 'target-group' }, [row({ r: 12 })]),
        entry('e', { reps: 13 }, [row({ r: 13 })], { sg: 'entry-group' }),
      ]
    }

    const ex = routineFromSession(session).ex
    expect(ex.map(e => e.id)).toEqual(['a', 'a', 'b', 'c', 'd', 'e'])
    expect(ex[0].sg).toBeTruthy()
    expect(ex[0].sg).toBe(ex[1].sg)
    expect(ex[0].sg).not.toBe('target-group')
    expect(ex[3].sg).toBeTruthy()
    expect(ex[3].sg).toBe(ex[4].sg)
    expect(ex[3].sg).not.toBe(ex[0].sg)
    expect(ex[5].sg).toBeUndefined()
  })

  it('uses entry scalar group ids when present and supports timed and cardio targets', () => {
    const session = {
      entries: [
        entry('hold', { mode: 'time', sec: 20, weight: 5, sg: 'target-group' }, [
          row({ phase: 'warmup', sec: 10, w: 0 }),
          row({ sec: 35, w: 7 })
        ], { sg: 'entry-group' }),
        entry('run', { mode: 'cardio', min: 15, speed: 7, sg: 'target-group' }, [row({ min: 22, speed: 9 })], { sg: 'entry-group' }),
        entry('rower', { mode: 'cardio', cal: 21 }, [row({ cal: 21 })]),
      ]
    }

    const [hold, run, rower] = routineFromSession(session).ex
    expect(hold).toMatchObject({ mode: 'time', sec: 35, weight: 7, sets: 1, warmupSets: 1 })
    expect(run).toMatchObject({ mode: 'cardio', min: 22, speed: 9, sets: 1, warmupSets: 0 })
    expect(rower).toMatchObject({ mode: 'cardio', cal: 21, sets: 1 })
    expect(rower.min).toBeUndefined()
    expect(rower.speed).toBeUndefined()
    expect(hold.sg).toBe(run.sg)
    expect(hold.sg).not.toBe('entry-group')
  })

  it('copies a calorie target that carries no mode as a calorie station (#1847)', () => {
    // The routine editor stores { sets, cal } with no mode, and a calorie-only row has none either.
    const session = { entries: [entry('rower', { sets: 3, cal: 21 }, [row({ cal: 21 })])] }
    const copied = routineFromSession(session).ex[0]
    expect(copied).toMatchObject({ cal: 21, sets: 1 })
    expect(copied.min).toBeUndefined()
    expect(copied.speed).toBeUndefined()
  })

  it('round-trips a real bilateral per-side row as a flat total, not 16 per side', () => {
    const logged = completeSides(makeSideSet({ w: 20, r: 16 })) // 8 + 8, aggregate r is 16
    const saved = buildCompletedWorkout({
      id: 'workout-1', d: '2026-09-14', start: 1,
      entries: [entry('0025', { id: '0025', mode: 'reps', side: true, reps: 16, weight: 20 }, [logged])],
    })

    expect(saved.entries[0].sets[0]).toMatchObject({ r: 16, done: true })
    expect(saved.entries[0].sets[0].sides).toMatchObject({ L: { r: 8, done: true }, R: { r: 8, done: true } })

    const cfg = routineFromSession(saved).ex[0]
    expect(cfg).toMatchObject({ side: true, reps: 16, weight: 20 })
    const rebuilt = rebuild(cfg)
    expect(rebuilt.sets[0].sides.L.r).toBe(8)
    expect(rebuilt.sets[0].sides.R.r).toBe(8)
  })

  it('uses only fully completed work for values and makes asymmetric sides representable', () => {
    let asymmetric = setSideField(makeSideSet({ w: 20, r: 16 }), 'R', 'r', 7)
    asymmetric = setSideField(asymmetric, 'R', 'w', 22.5)
    asymmetric = completeSides(asymmetric) // logged 8 + 7; a flat routine cannot encode that split
    const savedAsymmetric = buildCompletedWorkout({
      id: 'workout-2', entries: [entry('0025', { mode: 'reps', side: true, reps: 16, weight: 20 }, [asymmetric])],
    })
    const cfg = routineFromSession(savedAsymmetric).ex[0]
    expect(cfg).toMatchObject({ reps: 16, weight: 22.5 }) // nearest even total; exact 8/7 and 20/22.5 are not claimed
    expect(rebuild(cfg).sets[0].sides).toMatchObject({ L: { w: 22.5, r: 8 }, R: { w: 22.5, r: 8 } })

    const complete = completeSides(makeSideSet({ w: 20, r: 16 }))
    let partial = makeSideSet({ w: 30, r: 12 })
    partial = toggleSide(partial, 'L') // retained in the saved boundary, but not a completed row
    const savedPartial = buildCompletedWorkout({
      id: 'workout-3', entries: [entry('0025', { mode: 'reps', side: true, reps: 16, weight: 20 }, [complete, partial])],
    })
    const partialCfg = routineFromSession(savedPartial).ex[0]
    expect(partialCfg).toMatchObject({ sets: 2, reps: 16, weight: 20 })
    expect(rebuild(partialCfg).sets.map(set => [set.sides.L.w, set.sides.L.r])).toEqual([[20, 8], [20, 8]])
  })

  it('rejects a saved session with no exercise setup', () => {
    expect(() => routineFromSession({ name: 'Empty', entries: [] })).toThrow('no exercises')
  })
})

describe('a routine saved from a session nobody planned', () => {
  // An imported history, read the way the importer reads it: rows with no target, drops under
  // their set, per-side rows as L and R halves.
  const imported = lines => {
    const head = 'date,start_time,workout,exercise,exercise_id,set,set_type,side,weight,unit,reps'
    const parsed = parseWorkoutCSV([head, ...lines.map(l => '2026-11-11,2026-11-11 11:49,Shoulders,' + l)].join('\n'))
    return parsed.workouts[0]
  }
  const curl = 'Hammer Curl (Dumbbell),0312'
  const fly = 'Lever Side Seated Single Arm Rear Delt Fly,8990'

  it('plans a drop-set on the last set when only the last set dropped', () => {
    const w = imported([
      `${curl},1,normal,,32,kg,8`, `${curl},2,normal,,32,kg,8`,
      `${curl},3,normal,,32,kg,8`, `${curl},3,drop,,24,kg,6`,
    ])
    expect(w.entries[0].target).toBeUndefined()
    const cfg = routineFromSession(w).ex[0]
    expect(cfg).toMatchObject({ sets: 3, reps: 8, weight: 32, intensifier: { type: 'dropset', count: 1, pct: 25, on: 'last' } })
    // The routine drops the last set only, onto the gym's grid (25 here, 24 was logged).
    const drops = rebuild(cfg).sets.map(s => s.drops || [])
    expect(drops.map(d => d.length)).toEqual([0, 0, 1])
    expect(drops[2][0].w).toBeLessThan(32)
  })

  it('plans a drop-set on every set when every set dropped, with the average step on the 5 % grid', () => {
    const w = imported([
      `${curl},1,normal,,40,kg,8`, `${curl},1,drop,,36,kg,6`,
      `${curl},2,normal,,40,kg,8`, `${curl},2,drop,,30,kg,6`, `${curl},2,drop,,27,kg,6`,
    ])
    // 40 → 30 is 25 %, 30 → 27 is 10 %: 17.5 on average, 20 on the editor's grid.
    expect(routineFromSession(w).ex[0].intensifier).toEqual({ type: 'dropset', count: 2, pct: 20 })
  })

  it('rounds a step halfway between two grid points up, float noise or not', () => {
    const dropped = row({ w: 100, r: 8, type: 'dropset', drops: [{ w: 92.5, r: 6 }] })
    const cfg = routineFromSession({ entries: [entry('bench', { reps: 8 }, [dropped])] }).ex[0]
    expect(cfg.intensifier.pct).toBe(10)
  })

  it('plans nothing for drops that skipped the last set', () => {
    const w = imported([`${curl},1,normal,,32,kg,8`, `${curl},1,drop,,24,kg,6`, `${curl},2,normal,,32,kg,8`])
    expect(routineFromSession(w).ex[0].intensifier).toBeUndefined()
  })

  it('keeps an imported per-side lift per side, its drops dropping per limb', () => {
    const w = imported([
      `${fly},1,normal,R,107,kg,8`, `${fly},1,normal,L,107,kg,8`,
      `${fly},2,normal,R,107,kg,8`, `${fly},2,normal,L,107,kg,8`,
      `${fly},2,drop,R,93,kg,6`, `${fly},2,drop,L,93,kg,6`,
    ])
    const cfg = routineFromSession(w).ex[0]
    expect(cfg).toMatchObject({ side: true, sets: 2, reps: 16, weight: 107, intensifier: { type: 'dropset', count: 1, pct: 15, on: 'last' } })
    const last = rebuild(cfg).sets.at(-1)
    expect(last.sides.L.r).toBe(8)
    expect(last.sides.L.drops).toHaveLength(1)
    expect(last.sides.R.drops).toHaveLength(1)
  })

  it('leaves a lift switched off per side off, whatever its rows were (#736)', () => {
    const logged = completeSides(makeSideSet({ w: 20, r: 16 }))
    const cfg = routineFromSession({ entries: [entry('0025', { mode: 'reps', reps: 16, weight: 20 }, [logged])] }).ex[0]
    expect(cfg.side).toBeUndefined()
  })

  it('keeps a drop-set a freestyle session logged, and lets a planned one keep its plan', () => {
    const dropped = row({ w: 40, r: 8, type: 'dropset', drops: [{ w: 30, r: 6 }] })
    const freestyle = routineFromSession({ entries: [entry('bench', { reps: 8 }, [row(), dropped])] }).ex[0]
    expect(freestyle.intensifier).toEqual({ type: 'dropset', count: 1, pct: 25, on: 'last' })

    const planned = routineFromSession({ entries: [entry('bench', { reps: 8 }, [row(), dropped], { planned: { sets: 2, reps: 8 } })] }).ex[0]
    expect(planned.intensifier).toBeUndefined()

    const own = { type: 'dropset', count: 2, pct: 10 }
    const kept = routineFromSession({ entries: [entry('bench', { reps: 8, intensifier: own }, [row(), dropped])] }).ex[0]
    expect(kept.intensifier).toEqual(own)
  })
})

describe('saveSessionAsRoutine', () => {
  it('adds an independent routine without mutating the saved workout', () => {
    const session = { id: 'w', name: 'Push', entries: [entry('bench', { reps: 5 }, [row({ r: 5 })])] }
    const before = structuredClone(session)
    const state = { routines: [] }
    const id = saveSessionAsRoutine(state, session)

    expect(id).toBe(state.routines[0].id)
    expect(state.routines[0].name).toBe('Push')
    state.routines[0].ex[0].reps = 99
    expect(session).toEqual(before)
  })
})

// A copy made from a planned session is a routine like any other: the plan owns its sets and reps
// (#275), and its first session continues from the logged one rather than restarting as an
// edited plan. Each case trains the source routine the way the app does (buildSessionEntries →
// buildCompletedWorkout), copies the saved workout and opens the copy.
describe('a routine saved from a planned session', () => {
  const BENCH = '0025'   // barbell bench press — loaded, 2.5 kg step
  const PUSHUP = '0662'  // push-up — body weight
  const work = e => e.sets.filter(s => !isWarmupRow(s))
  const stateOf = routines => ({ unit: 'kg', exWeights: {}, routines: structuredClone(routines), workouts: [], week: {}, dayPlan: {} })
  const train = (st, routine, typed = {}) => {
    const entries = buildSessionEntries(st, routine).map(e => ({ ...e, rid: routine.id,
      sets: e.sets.map(s => ({ ...s, ...(isWarmupRow(s) ? {} : typed), done: true })) }))
    const n = st.workouts.length + 1
    const saved = buildCompletedWorkout({ id: 'w' + n, d: `2026-09-${String(n).padStart(2, '0')}`, start: n * 1000, routineIds: [routine.id], name: routine.name, entries }, { end: n * 1000 + 1 })
    st.workouts.push(saved)
    return saved
  }
  const open = (st, routine) => buildSessionEntries(st, routine)[0]

  it('keeps a double-progression range and its rule, not the reps of the day', () => {
    const source = { id: 'A', name: 'Push', prog: 'double', ex: [{ id: BENCH, sets: 3, reps: 12, repsMin: 8, weight: 60 }] }
    const st = stateOf([source])
    const saved = train(st, source, { r: 9 })
    const id = saveSessionAsRoutine(st, saved)
    const copy = st.routines.find(r => r.id === id)
    expect(copy.ex[0]).toMatchObject({ sets: 3, reps: 12, repsMin: 8, weight: 60, prog: 'double' })
    // The copy picks up where the source stands: the same aim the source itself opens at next.
    const next = open(st, copy)
    expect(next.plan.why[0]).not.toBe('Plan changed, so starting from your new target.')
    expect(work(next).map(s => [s.w, s.r])).toEqual(work(open(st, source)).map(s => [s.w, s.r]))
  })

  it('takes the planned set count, not a set the bodyweight ceiling added or a bonus set', () => {
    const source = { id: 'B', name: 'Body', ex: [{ id: PUSHUP, sets: 2, reps: 10, repsMax: 10, weight: 0, bodyweight: true }] }
    const st = stateOf([source])
    train(st, source, { r: 10 })
    const saved = train(st, source, { r: 10 })   // the ceiling added a third set
    expect(work(saved.entries[0])).toHaveLength(3)
    const copy = routineFromSession(saved, 'Copy', st.routines)
    expect(copy.ex[0]).toMatchObject({ sets: 2, reps: 10 })

    const bonus = { ...saved, entries: [{ ...saved.entries[0], sets: [...saved.entries[0].sets, { w: 0, r: 12, done: true }] }] }
    expect(routineFromSession(bonus, 'Copy', st.routines).ex[0].sets).toBe(2)
  })

  it('takes the planned reps when the session started from last time\'s', () => {
    const source = { id: 'C', name: 'Legs', ex: [{ id: BENCH, sets: 2, reps: 5, weight: 100 }] }
    const st = { ...stateOf([source]), startFrom: 'last' }
    train(st, source, { r: 8 })
    const saved = train(st, source)   // opened at last time's 8, not the plan's 5
    expect(work(saved.entries[0]).map(s => s.r)).toEqual([8, 8])
    expect(routineFromSession(saved, 'Copy', st.routines).ex[0].reps).toBe(5)
  })

  it('carries none of the session\'s own stamps into the plan', () => {
    const source = { id: 'D', name: 'Pull', ex: [{ id: BENCH, sets: 2, reps: 8, weight: 50 }] }
    const st = stateOf([source])
    const saved = train(st, source)
    saved.entries[0].noProg = true
    saved.entries[0].target = { ...saved.entries[0].target, planned: { sets: 9 }, rid: 'D', carried: true }
    const cfg = routineFromSession(saved, 'Copy', st.routines).ex[0]
    for (const key of ['planned', 'plan', 'carried', 'rid', 'noProg', 'muscleSnapshot']) expect(cfg).not.toHaveProperty(key)
    expect(cfg).toMatchObject({ id: BENCH, sets: 2, reps: 8 })
  })

  it('leaves the rule to the default when the source routine is gone', () => {
    const source = { id: 'E', name: 'Gone', prog: 'double', ex: [{ id: BENCH, sets: 3, reps: 12, repsMin: 8, weight: 60 }] }
    const st = stateOf([source])
    const saved = train(st, source, { r: 9 })
    expect(routineFromSession(saved, 'Copy', []).ex[0]).not.toHaveProperty('prog')
  })
})

describe('routineSources (#1010)', () => {
  const w = (id, name, d, n = 1, start) => ({ id, name, d, ...(start ? { start } : {}), entries: Array.from({ length: n }, (_, i) => ({ id: 'ex' + i, sets: [{ w: 50, r: 8, done: true }] })) })
  it('offers the newest workout of each name, newest first', () => {
    const got = routineSources([w('a', 'Push', '2026-10-01'), w('b', 'Pull', '2026-10-02', 3), w('c', 'push ', '2026-10-05', 2), w('d', 'Legs', '2026-09-01')])
    expect(got.map(x => x.w.id)).toEqual(['c', 'b', 'd'])
    expect(got.map(x => x.exercises)).toEqual([2, 3, 1])
  })
  it('keeps unnamed workouts apart, leaves out the empty ones and stops at the limit', () => {
    const empty = { id: 'e', name: 'Empty', d: '2026-10-09', entries: [{ id: 'x', sets: [] }] }
    const got = routineSources([w('a', '', '2026-10-01'), w('b', '', '2026-10-02'), empty, null, { id: 'z' }])
    expect(got.map(x => x.w.id)).toEqual(['b', 'a'])
    expect(routineSources([w('a', 'A', '2026-10-01'), w('b', 'B', '2026-10-02'), w('c', 'C', '2026-10-03')], 2).map(x => x.w.id)).toEqual(['c', 'b'])
    expect(routineSources(undefined)).toEqual([])
  })
})
