import { describe, expect, it } from 'vitest'
import { bestWeightForEntry, metricRowsForEntry, metricEntriesForExercise, completedRepsOf, bestWeights, bestWeightFor } from './history.ts'
import { phaseForSet, modeForSet, hasCompletedWork, isWarmupRow, isSideSet } from './workout-model.ts'
import { anchorsByWorkout } from './recovery.ts'
import { exerciseCurrents } from './exercise-current.ts'
import { currentDbLoad, currentDbLoads, workoutAs } from './dumbbells.ts'
import { betterWeight, isAssisted } from './exercises.ts'
import { toSpeed } from './speed.js'

/* Lists, Stats and the effort card ask these for every set of the whole history, so they were made
   to walk it once (1.4.9). Each is checked against the plain way of working it out, on made-up logs
   with every kind of odd row in them. */
let seed = 1
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const pick = list => list[Math.floor(rnd() * list.length)]
const maybe = (p, o) => (rnd() < p ? o : {})
const row = () => ({
  w: pick([0, 20, 40.5, 60, 80, '70', null, undefined, '', -5]), r: pick([0, 1, 5, 8, 12, '10', null]), done: pick([true, true, true, false, undefined]),
  ...maybe(.15, { sec: 30 }), ...maybe(.1, { m: 100, r: undefined }), ...maybe(.1, { min: 20, speed: pick([8, 12]) }),
  ...maybe(.15, { phase: pick(['work', 'warmup', ' Warmup ', '', 'odd']) }), ...maybe(.1, { warmup: true }),
  ...maybe(.15, { mode: pick(['reps', 'time', ' Cardio', 'amrap', 'nope', '']) }), ...maybe(.1, { unit: pick(['reps', 'SEC', 'min', 'kg']) }),
  ...maybe(.15, { sides: { L: { w: pick([10, 20]), r: 8, done: pick([true, false]) }, R: { w: pick([12, 0]), r: 7, done: pick([true, false]) } } }),
})
const IDS = ['0025', '0017', '0662', '0294', '2138', 'mine']   // 0017 is an assistance machine, 0294 a dumbbell curl
const entry = () => ({
  id: pick(IDS), sets: Array.from({ length: Math.floor(rnd() * 5) }, row),
  target: pick([undefined, { reps: 8 }, { mode: 'time', sec: 30 }, { mode: 'cardio', min: 20 }, { unit: 'sec' }, { reps: 8, dbLoad: 'each' }, { reps: 8, dbLoad: 'total' }]),
  ...maybe(.3, { topW: pick([50, 0, '45']) }),
})
const DAY = 86400000, T0 = Date.UTC(2025, 0, 1)
const log = n => { let t = T0; return Array.from({ length: n }, (_, i) => {
  t += Math.floor(rnd() * 25) * DAY
  return { id: 'w' + i, d: new Date(t).toISOString().slice(0, 10), start: t, end: t + 3600000, entries: Array.from({ length: Math.floor(rnd() * 4) }, entry) }
}) }

// How the best weight was read before: the reps rows if there are any, else every completed work row.
function bestOfRows(e) {
  const reps = metricRowsForEntry(e, 'reps')
  const rows = reps.length ? reps : e.sets.filter(s => phaseForSet(s) === 'work' && hasCompletedWork(s) && !isWarmupRow(s))
  const loads = rows.flatMap(s => (isSideSet(s) ? [s.sides.L, s.sides.R].filter(x => x.done === true) : [s]))
    .filter(s => !(reps.length && s.r != null && Number(s.r) === 0)).map(s => Number(s.w))   // 0 reps: nothing lifted
    .filter(w => Number.isFinite(w) && (!isAssisted({ id: e.id }) || w > 0))
  return loads.length ? loads.reduce((a, b) => betterWeight(e.id, a, b)) : null
}

describe('readers of the whole history, against the plain way', () => {
  it('the best weight of an entry', () => {
    let seen = 0
    for (let i = 0; i < 3000; i++) {
      const e = entry(), want = bestOfRows(e)
      if (want != null) { seen++; expect(bestWeightForEntry(e), JSON.stringify(e)).toBe(want) }
    }
    expect(seen).toBeGreaterThan(1000)
  })

  it('phase and mode take every spelling they took', () => {
    expect([{ phase: 'work' }, { phase: ' WarmUp ' }, { phase: 'odd' }, { phase: '', warmup: true }, { warmup: true }, { phase: 'work', warmup: true }, null].map(s => phaseForSet(s)))
      .toEqual(['work', 'warmup', 'work', 'warmup', 'warmup', 'work', 'work'])
    expect([{ mode: 'time' }, { mode: ' Time ' }, { mode: 'AMRAP' }, { unit: ' Seconds' }, { unit: 'min' }, { mode: 'nope', unit: 'reps' }, { sec: 5 }, { m: 5 }, { mode: 3, unit: 7 }, {}].map(s => modeForSet(s, {})))
      .toEqual(['time', 'time', 'reps', 'time', 'cardio', 'reps', 'time', 'distance', 'reps', 'reps'])
  })

  it("the heaviest estimate of an exercise's last 90 days, at every workout", () => {
    for (let k = 0; k < 40; k++) {
      const ws = log(40), got = anchorsByWorkout(ws)
      const alone = new Map(ws.map(w => [w, anchorsByWorkout([w]).get(w)]))
      ws.forEach((w, i) => {
        for (const id of new Set(w.entries.map(e => e.id))) {
          const inReach = ws.slice(0, i + 1).filter(x => x.start > w.start - 90 * DAY).map(x => alone.get(x).get(id)).filter(v => v != null)
          expect(got.get(w).get(id)).toBe(inReach.length ? Math.max(...inReach) : undefined)
        }
      })
    }
  })

  it('the current value of every exercise, and its oldest entry', () => {
    for (let k = 0; k < 40; k++) {
      const S = { unit: 'kg', workouts: log(12), dbLoad: pick([undefined, { '0294': { mode: 'total', _ts: 1 } }, { '0294': 'each' }]) }
      const { first, current } = exerciseCurrents(S, 'mph')
      const ids = [...new Set(S.workouts.flatMap(w => w.entries.map(e => e.id)))]
      expect([...first.keys()]).toEqual(ids)
      for (const id of ids) {
        expect(first.get(id)).toBe(S.workouts.flatMap(w => w.entries).find(e => e.id === id))
        expect(currentDbLoads(S).get(id) ?? currentDbLoad({ workouts: [] }, id)).toBe(currentDbLoad(S, id))
        // Newest workout first, the first that has a value: what Stats did for one exercise at a time.
        let want
        for (const w of [...S.workouts].reverse()) {
          const all = metricEntriesForExercise(workoutAs(w, id, currentDbLoad(S, id)), id), mode = all.at(-1)?.mode
          if (!mode) continue
          const same = all.filter(x => x.mode === mode), rows = same.flatMap(x => x.rows)
          const loads = same.map(x => bestWeightForEntry(x.entry)).filter(v => v > 0)
          const mx = mode === 'reps' ? (loads.length ? loads.reduce((a, b) => betterWeight(id, a, b)) : 0)
            : Math.max(0, ...rows.map(s => (mode === 'cardio' ? toSpeed(s.speed || 0, 'mph') : mode === 'time' ? s.sec || 0 : s.m || 0)))
          if (mx > 0) { want = { mx, of: mode === 'reps' ? 'load' : mode }; break }
          const reps = mode === 'reps' ? Math.max(0, ...rows.map(completedRepsOf)) : 0
          if (reps > 0) { want = { mx: reps, of: 'reps' }; break }
        }
        expect(current.get(id)).toEqual(want)
      }
    }
  })
})

describe('bestWeights is kept until the log or your own exercises change', () => {
  const done = w => ({ id: '0025', sets: [{ w, r: 5, done: true }] })
  const S = { workouts: [{ d: '2026-01-01', entries: [done(60)] }], customEx: [], unit: 'kg' }
  it('is the same map for the same log', () => {
    expect(bestWeights({ ...S, unit: 'lb' })).toBe(bestWeights(S))
  })
  it('follows a new workout, a deleted one and your own exercises', () => {
    expect(bestWeights(S).get('0025')).toBe(60)
    const more = { ...S, workouts: [...S.workouts, { d: '2026-01-02', entries: [done(80)] }] }
    expect(bestWeights(more).get('0025')).toBe(80)
    expect(bestWeights(more).get('0025')).toBe(bestWeightFor(more, '0025'))
    expect(bestWeights({ ...S, workouts: [] }).size).toBe(0)
    const before = bestWeights(S)
    expect(bestWeights({ ...S, customEx: [{ id: 'mine' }] })).not.toBe(before)
  })
})
