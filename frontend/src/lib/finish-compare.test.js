import { describe, it, expect, vi, afterEach } from 'vitest'
import { finishCompare, trendOf, holdTrendOf } from './finish-compare.js'

const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const routine = { id: 'r1', name: 'A', prog: 'linear', ex: [{ id: 'bench', sets: 3, reps: 5, weight: 60, mode: 'reps' }] }
const workout = (id, d, sets, more = {}) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'),
  entries: [{ id: 'bench', rid: 'r1', target: { ...routine.ex[0] }, sets }], ...more })

describe('last time and next time on the finish summary (#324)', () => {
  it('compares by the heaviest set, then by reps', () => {
    expect(trendOf([set(62.5, 5)], [set(60, 6)])).toBe(1)
    expect(trendOf([set(60, 5), set(60, 5)], [set(60, 5), set(60, 6)])).toBe(-1)
    expect(trendOf([set(60, 5)], [set(60, 5)])).toBe(0)
    expect(trendOf([set(60, 5)], null)).toBeNull()
  })
  it('finds the previous session of the exercise and leaves warm-ups out', () => {
    const prev = workout('w1', '2026-10-01', [set(20, 5, { phase: 'warmup' }), set(60, 5), set(60, 5), set(60, 4)])
    const now = workout('w2', '2026-10-03', [set(60, 5), set(60, 5), set(60, 5)])
    const st = { unit: 'kg', routines: [routine], workouts: [prev, now], exWeights: {} }
    const [row] = finishCompare(st, now)
    expect(row.last).toEqual([{ w: 60, r: 5 }, { w: 60, r: 5 }, { w: 60, r: 4 }])
    expect(row.trend).toBe(1)
    expect(row.next).toBeTruthy()
    expect(row.next.w).toBeGreaterThanOrEqual(60)
  })
  it('a first time has no last, and a workout out of progression has no next', () => {
    const now = workout('w1', '2026-10-03', [set(60, 5)], { noProg: true })
    const [row] = finishCompare({ unit: 'kg', routines: [routine], workouts: [now] }, now)
    expect(row.last).toBeNull()
    expect(row.trend).toBeNull()
    expect(row.next).toBeNull()
  })
  // TestFlight 11-04: "Next time: 0 kg · a bit lighter" under every lift with pyramid sets and
  // auto-progression off. The target's weight (0 on a pyramid) was read as the next weight.
  it('pyramid sets: the heaviest set Start will build, never 0 kg lighter', () => {
    const cfg = { id: 'bench', sets: 4, reps: 10, weight: 0, mode: 'reps', pyramid: [12, 10, 8, 6] }
    const pyr = { id: 'r1', name: 'A', ex: [cfg] }
    const now = workout('w2', '2026-10-03', [set(40, 12), set(45, 10), set(50, 8), set(55, 6)])
    now.entries[0].target = { ...cfg }
    const [row] = finishCompare({ unit: 'kg', routines: [pyr], workouts: [now], exWeights: {} }, now)
    expect(row.next).toMatchObject({ w: 55, r: 6, kind: 'hold' })
  })
  it('progression off: the same again, not lighter', () => {
    const off = { id: 'r1', name: 'A', prog: 'off', ex: [{ id: 'bench', sets: 3, reps: 5, weight: 0, mode: 'reps' }] }
    const now = workout('w2', '2026-10-03', [set(60, 5), set(60, 5)])
    now.entries[0].target = { ...off.ex[0] }
    const [row] = finishCompare({ unit: 'kg', routines: [off], workouts: [now], exWeights: {} }, now)
    expect(row.next?.kind).not.toBe('down')
    expect(row.next?.w).not.toBe(0)
    if (row.next) expect(row.next).toMatchObject({ w: 60, kind: 'hold' })
  })
})

// A starter plan has no weights. A first session trained on a day edited to 60 kg said "Next time: 0 kg, lighter".
describe('next time after a first session on an edited day', () => {
  const next = (more, state = {}) => {
    const cfg = { id: '0025', sets: 2, reps: 8, weight: 0, mode: 'reps' }
    const r = { id: 'r1', name: 'A', prog: 'linear', ex: [{ ...cfg, ...more }] }
    const now = { id: 'w1', d: '2026-10-03', start: 1, end: 2, entries: [{ id: '0025', rid: 'r1', target: { ...cfg, weight: 60 }, sets: [set(60, 8), set(60, 8)], dayEdit: { apart: true } }] }
    return finishCompare({ unit: 'kg', routines: [r], workouts: [now], exWeights: {}, ...state }, now)[0].next
  }
  it('says nothing where the next session has no weight to open at', () => {
    expect(next({})).toBeNull()
  })
  it('gives the weight the plan has, or the one kept for the lift', () => {
    expect(next({ weight: 50 })).toMatchObject({ w: 50, r: 8, kind: 'down' })
    expect(next({}, { exWeights: { '0025': { w: 62.5 } } })).toMatchObject({ w: 62.5, r: 8, kind: 'up' })
  })
})

// Night QA 146: "Next time: 0 kg × 13 · same again" under a band curl and a dip.
describe('next time for lifts with no weight', () => {
  const BANDS = [{ id: 'r', name: 'Red', color: '#eb5757' }, { id: 'g', name: 'Green', color: '#27ae60' }]
  it('a dip that gets one rep more: no 0 kg, and it is a step up', () => {
    const cfg = { id: '0251', sets: 2, reps: 6, weight: 0, mode: 'reps' }
    const r = { id: 'r1', name: 'A', ex: [cfg] }
    const now = { id: 'w1', d: '2026-10-03', start: 1, end: 2, entries: [{ id: '0251', rid: 'r1', target: { ...cfg }, sets: [set(0, 6), set(0, 6)] }] }
    const [row] = finishCompare({ unit: 'kg', routines: [r], workouts: [now], exWeights: {} }, now)
    expect(row.next.w).toBeNull()
    if (row.next.r > 6) expect(row.next.kind).toBe('up')
  })
  it('reads the next reps against the plan, not against the best set', () => {
    const cfg = { id: '0251', sets: 3, reps: 8, weight: 0, mode: 'reps' }
    const next = (reps, prog = 'linear') => {
      const r = { id: 'r1', name: 'A', prog, ex: [cfg] }
      const now = { id: 'w1', d: '2026-10-03', start: 1, end: 2, entries: [{ id: '0251', rid: 'r1', target: { ...cfg }, sets: reps.map(n => set(0, n)) }] }
      return finishCompare({ unit: 'kg', routines: [r], workouts: [now], exWeights: {} }, now)[0].next
    }
    expect(next([7, 6, 5])).toMatchObject({ w: null, r: 8, kind: 'hold' })
    expect(next([8, 6, 5])).toMatchObject({ w: null, r: 8, kind: 'hold' })
    expect(next([7, 6, 5], 'off')).toMatchObject({ w: null, r: 8, kind: 'hold' })
    expect(next([8, 8, 8])).toMatchObject({ w: null, r: 9, kind: 'up' })
    // Past the plan's reps: not "a bit lighter" for the next step, nor for the same reps again.
    expect(next([10, 10, 10])).toMatchObject({ w: null, r: 9, kind: 'up' })
    expect(next([10, 6, 5])).toMatchObject({ w: null, r: 8, kind: 'hold' })
  })
  it('a band curl that climbs a band names the band and calls it a step up', () => {
    const cfg = { id: '0005', sets: 2, reps: 12, weight: 0, mode: 'reps', bands: ['r'] }
    const r = { id: 'r1', name: 'A', ex: [cfg] }
    const now = { id: 'w1', d: '2026-10-03', start: 1, end: 2, entries: [{ id: '0005', rid: 'r1', target: { ...cfg }, sets: [set(0, 12, { bands: ['r'] }), set(0, 12, { bands: ['r'] })] }] }
    const [row] = finishCompare({ unit: 'kg', bands: BANDS, routines: [r], workouts: [now], exWeights: {} }, now)
    expect(row.next).toMatchObject({ w: null, r: 12, bands: ['g'], kind: 'up' })
  })
})

// P2 (1.4.5 UX round): a plank appeared nowhere in the summary. Holds are rows like lifts.
describe('timed holds on the finish summary', () => {
  const hold = (sec, extra = {}) => ({ sec, w: 0, done: true, ...extra })
  const plankCfg = { id: 'plank-x', sets: 3, sec: 45, weight: 0, mode: 'time', bodyweight: true }
  const core = { id: 'r2', name: 'Core', prog: 'time', ex: [plankCfg] }
  const session = (id, d, sets, more = {}) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T10:20:00'),
    entries: [{ id: 'plank-x', rid: 'r2', target: { ...plankCfg }, sets }], ...more })

  it('a hold gets a row: today, last time, the arrow by time held, and what Start opens at next', () => {
    const prev = session('h1', '2026-10-01', [hold(45), hold(45), hold(40)])
    const now = session('h2', '2026-10-03', [hold(20, { phase: 'warmup' }), hold(45), hold(45), hold(45), { sec: 45, w: 0 }])
    const st = { unit: 'kg', routines: [core], workouts: [prev, now], exWeights: {} }
    const [row] = finishCompare(st, now)
    expect(row.id).toBe('plank-x')
    expect(row.today).toEqual([])
    expect(row.holds).toEqual([{ sec: 45, w: 0 }, { sec: 45, w: 0 }, { sec: 45, w: 0 }])
    expect(row.lastHolds).toEqual([{ sec: 45, w: 0 }, { sec: 45, w: 0 }, { sec: 40, w: 0 }])
    expect(row.trend).toBe(1)
    // every set held in full, "Add time" on: the target goes up, and the summary says so
    expect(row.nextHold.sec).toBeGreaterThan(45)
    expect(row.nextHold.kind).toBe('up')
    expect(row.nextHold.w).toBeNull()
    expect(row.next).toBeNull()
  })
  it('came up short: the same hold again; no routine or no progression: no promise', () => {
    const now = session('h2', '2026-10-03', [hold(45), hold(30), hold(25)])
    const [row] = finishCompare({ unit: 'kg', routines: [core], workouts: [now], exWeights: {} }, now)
    expect(row.trend).toBeNull()
    expect(row.lastHolds).toBeNull()
    expect(row.nextHold).toMatchObject({ sec: 45, kind: 'hold' })
    const free = { ...now, entries: [{ ...now.entries[0], rid: undefined }] }
    expect(finishCompare({ unit: 'kg', routines: [core], workouts: [free] }, free)[0].nextHold).toBeNull()
    const off = { ...now, noProg: true }
    expect(finishCompare({ unit: 'kg', routines: [core], workouts: [off] }, off)[0].nextHold).toBeNull()
  })
  it('a per-side hold keeps its sides, and added weight decides the arrow first', () => {
    const cfg = { ...plankCfg, side: true, sets: 1 }
    const r = { ...core, ex: [cfg] }
    const mk = (id, d, sets) => ({ ...session(id, d, sets), entries: [{ id: 'plank-x', rid: 'r2', target: cfg, sets }] })
    const prev = mk('s1', '2026-10-01', [hold(30, { side: 'L', w: 5 }), hold(30, { side: 'R', w: 5 })])
    const now = mk('s2', '2026-10-03', [hold(30, { side: 'L', w: 10 }), hold(20, { side: 'R', w: 10 })])
    const [row] = finishCompare({ unit: 'kg', routines: [r], workouts: [prev, now], exWeights: {} }, now)
    expect(row.holds).toEqual([{ sec: 30, w: 10, side: 'L' }, { sec: 20, w: 10, side: 'R' }])
    expect(row.trend).toBe(1)
    expect(holdTrendOf([{ sec: 30, w: 0 }], [{ sec: 45, w: 0 }])).toBe(-1)
    expect(holdTrendOf([{ sec: 30, w: 0 }], [{ sec: 30, w: 0 }])).toBe(0)
    expect(row.nextHold?.side).toBe(true)
  })
  it('reps and holds in one exercise share one row, and cardio still stays out', () => {
    const sets = [{ w: 0, r: 10, done: true }, { w: 0, r: 8, done: true }, hold(45), hold(40)]
    const now = { ...session('m1', '2026-10-03', sets), entries: [
      { id: 'plank-x', target: { id: 'plank-x', sets: 4, reps: 10, weight: 0, mode: 'reps' }, sets },
      { id: 'run-x', target: { mode: 'cardio', min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, done: true }] },
    ] }
    const rows = finishCompare({ unit: 'kg', routines: [], workouts: [now] }, now)
    expect(rows).toHaveLength(1)
    expect(rows[0].today).toEqual([{ w: 0, r: 10 }, { w: 0, r: 8 }])
    expect(rows[0].holds).toEqual([{ sec: 45, w: 0 }, { sec: 40, w: 0 }])
  })
  it('a lift row is exactly what it was: no hold fields on it', () => {
    const now = workout('w1', '2026-10-03', [set(60, 5)])
    const [row] = finishCompare({ unit: 'kg', routines: [routine], workouts: [now], exWeights: {} }, now)
    expect(Object.keys(row).sort()).toEqual(['id', 'last', 'next', 'today', 'trend'])
  })
})

// QA 1.4.7: "Next time: 50 kg × 9 · same again" after a clean 50 × 8 under accumulation. The rule
// climbs its rep range at the same weight; that is its step up.
describe('next time under accumulation', () => {
  it('more reps at the same weight, where the rule moved up, reads as a step up', async () => {
    const { buildSessionEntries } = await import('./session-start.js')
    const { buildCompletedWorkout } = await import('./finish-workout.ts')
    const cfg = { id: '0025', sets: 3, reps: 10, repsMin: 8, inc: 2.5, prog: 'accumulation', tm: 100 }
    const st = { unit: 'kg', exWeights: {}, routines: [{ id: 'A', name: 'Day A', ex: [cfg] }], workouts: [], week: {}, dayPlan: {} }
    const entries = buildSessionEntries(st, st.routines[0]).map(e => ({ ...e, rid: 'A', sets: e.sets.map(s => ({ ...s, done: true })) }))
    const w = buildCompletedWorkout({ id: 'w1', d: '2026-08-01', start: 1000, routineIds: ['A'], name: 'x', entries }, { end: 1001 })
    st.workouts.push(w)
    const [row] = finishCompare(st, w)
    expect(row.today.map(s => [s.w, s.r])).toEqual([[65, 8], [65, 8], [65, 8]])
    expect(row.next).toMatchObject({ w: 65, r: 9, kind: 'up' })
  })
})

// #1964: a heavier top set and back-offs, on purpose, off the routine's plan.
describe('next time after a session off the plan', () => {
  const hack = { id: 'r1', name: 'A', prog: 'linear', ex: [{ id: 'bench', sets: 3, reps: 10, weight: 120, mode: 'reps' }] }
  const mk = (id, d, sets) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'),
    entries: [{ id: 'bench', rid: 'r1', target: { ...hack.ex[0] }, sets }] })
  it('the same heavy weight for far more reps than you got there is a step up, not same again', () => {
    const prev = mk('w1', '2026-10-01', [set(120, 10), set(120, 10), set(120, 10)])
    const now = mk('w2', '2026-10-03', [set(140, 4), set(150, 3), set(150, 4)])
    const [row] = finishCompare({ unit: 'kg', routines: [hack], workouts: [prev, now], exWeights: {} }, now)
    expect(row.next).toMatchObject({ w: 150, r: 10, kind: 'up' })
  })
  it('a planned weight you fell short on is still the same again', () => {
    const plan = { ...hack, ex: [{ ...hack.ex[0], weight: 150 }] }
    const now = { ...mk('w2', '2026-10-03', [set(150, 8), set(150, 7), set(150, 6)]) }
    now.entries[0].target = { ...plan.ex[0] }
    const [row] = finishCompare({ unit: 'kg', routines: [plan], workouts: [now], exWeights: {} }, now)
    expect(row.next).toMatchObject({ w: 150, r: 10, kind: 'hold' })
  })
})

// QA 1.4.7 (build 86): after 5/3/1 week 2 the summary said "Next time: 70 kg × 5 · lighter", the
// first set of week 3 against today's top set. The heaviest week is the step up, its top set shown.
describe('next time under a training-max rule', () => {
  const run = async (prog, n) => {
    const { buildSessionEntries } = await import('./session-start.js')
    const { buildCompletedWorkout } = await import('./finish-workout.ts')
    const cfg = { id: '0025', sets: 3, reps: 10, repsMin: 8, inc: 2.5, prog, tm: 100 }
    const st = { unit: 'kg', exWeights: {}, routines: [{ id: 'A', name: 'Day A', ex: [cfg] }], workouts: [], week: {}, dayPlan: {} }
    let w = null
    for (let i = 0; i < n; i++) {
      const entries = buildSessionEntries(st, st.routines[0]).map(e => ({ ...e, rid: 'A', sets: e.sets.map(s => ({ ...s, done: true })) }))
      w = buildCompletedWorkout({ id: 'w' + i, d: `2026-08-0${i + 1}`, start: 1000 + i * 100000, routineIds: ['A'], name: 'x', entries }, { end: 1001 + i * 100000 })
      st.workouts.push(w)
    }
    return finishCompare(st, w)[0]
  }
  it('5/3/1: each heavier week is a step up, shown by its top set; week 4 is the deload', async () => {
    const wk2 = await run('wendler', 2)
    expect(Math.max(...wk2.today.map(s => s.w))).toBe(90)
    expect(wk2.next).toMatchObject({ w: 95, r: 1, kind: 'up', amrap: true })
    expect((await run('wendler', 1)).next).toMatchObject({ w: 90, kind: 'up' })
    expect((await run('wendler', 3)).next.kind).toBe('deload')
    // After the deload a new cycle on a higher TM: up again.
    expect((await run('wendler', 4)).next.kind).toBe('up')
  })
  it('accumulation: back from intensification on a higher TM is the step up, not "lighter"', async () => {
    const seen = []
    for (let n = 1; n <= 8; n++) seen.push((await run('accumulation', n)).next.kind)
    expect(seen).not.toContain('down')
  })
})

describe('bands with a resistance in the summary trend (#1852)', () => {
  const bands = [{ id: 'r', name: 'Red', kg: 10 }, { id: 'g', name: 'Green', kg: 15 }, { id: 'n', name: 'Plain' }]
  const s = (r, id, w = 0) => ({ w, r, bands: [id] })
  it('a heavier band for fewer reps is up', () => {
    expect(trendOf([s(10, 'g')], [s(15, 'r')], { bands })).toBe(1)
    expect(trendOf([s(15, 'r')], [s(10, 'g')], { bands })).toBe(-1)
  })
  it('where the band assists, more band is down', () => {
    expect(trendOf([s(8, 'g')], [s(8, 'r')], { bands, helps: true })).toBe(-1)
  })
  it('a band without a resistance leaves it to the reps', () => {
    expect(trendOf([s(10, 'n')], [s(15, 'r')], { bands })).toBe(-1)
  })
  it('the whole summary reads the profile bands', () => {
    const of = (n, id, r) => ({ id: 'w' + n, d: '2026-10-0' + n, start: n, end: n + 1, entries: [{ id: '0005', target: { mode: 'reps' }, sets: [set(0, r, { bands: [id] })] }] })
    const now = of(2, 'g', 10)
    const [row] = finishCompare({ unit: 'kg', bands, routines: [], workouts: [of(1, 'r', 15), now] }, now)
    expect(row.trend).toBe(1)
  })
})

// An assistance machine's kilos are help (#2066): 0017 is the assisted pull-up.
describe('assisted exercises', () => {
  const cfg = { id: '0017', sets: 1, reps: 10, weight: 30, inc: 5, mode: 'reps' }
  const r = { id: 'r1', name: 'A', prog: 'linear', ex: [cfg] }
  const mk = (id, d, sets) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), entries: [{ id: '0017', rid: 'r1', target: { ...cfg, weight: sets[0].w }, sets }] })
  it('less help is up, and the next step down in kilos is the step up', () => {
    const prev = mk('w1', '2026-10-01', [set(30, 10)]), now = mk('w2', '2026-10-03', [set(25, 10)])
    const st = { unit: 'kg', routines: [r], workouts: [prev, now], exWeights: {} }
    const [row] = finishCompare(st, now)
    expect(row.trend).toBe(1)
    expect(row.next).toMatchObject({ w: 20, r: 10, kind: 'up' })
    const back = mk('w3', '2026-10-05', [set(35, 10)])
    expect(finishCompare({ ...st, workouts: [prev, now, back] }, back)[0].trend).toBe(-1)
  })
  it('the least help stands for the session, and a 0 beside other weights is a row left empty', () => {
    expect(trendOf([set(30, 8), set(20, 8)], [set(25, 8), set(25, 8)], { assisted: true })).toBe(1)
    expect(trendOf([set(0, 8), set(30, 8)], [set(25, 8)], { assisted: true })).toBe(-1)
    expect(trendOf([set(25, 9)], [set(25, 8)], { assisted: true })).toBe(1)
  })
  it('bands on an assistance machine are more help, not turned round twice', () => {
    const bands = [{ id: 'r', name: 'Red', kg: 10 }]
    const opts = { bands, helps: true, assisted: true }
    expect(trendOf([set(20, 8, { bands: ['r'] })], [set(20, 8)], opts)).toBe(-1)
    expect(trendOf([set(20, 8)], [set(20, 8, { bands: ['r'] })], opts)).toBe(1)
  })
  it('a hold with help reads the same way', () => {
    expect(holdTrendOf([{ sec: 30, w: 10 }], [{ sec: 30, w: 20 }], { assisted: true })).toBe(1)
    expect(holdTrendOf([{ sec: 30, w: 10 }], [{ sec: 30, w: 20 }])).toBe(-1)
  })
})

describe('per-side lifts say what one side did (#2065)', () => {
  const cfg = { id: '0297', sets: 1, reps: 20, weight: 10, mode: 'reps', side: true, prog: 'off' }
  const r = { id: 'r1', name: 'A', ex: [cfg] }
  const pair = (l, rr) => ({ w: Math.max(l.w, rr.w), r: l.r + rr.r, done: l.done !== false && rr.done !== false, sides: { L: { done: true, ...l }, R: { done: true, ...rr } } })
  const mk = (id, d, sets) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), entries: [{ id: '0297', rid: 'r1', target: { ...cfg }, sets }] })
  const run = (...ws) => finishCompare({ unit: 'kg', routines: [r], workouts: ws, exWeights: {} }, ws.at(-1))[0]
  it('keeps both sides on today, last time and next time', () => {
    const row = run(mk('w1', '2026-10-01', [pair({ w: 10, r: 9 }, { w: 10, r: 8 })]), mk('w2', '2026-10-03', [pair({ w: 10, r: 10 }, { w: 10, r: 10 })]))
    expect(row.today[0]).toMatchObject({ w: 10, r: 20, sides: { L: { w: 10, r: 10 }, R: { w: 10, r: 10 } } })
    expect(row.last[0].sides.R.r).toBe(8)
    expect(row.trend).toBe(1)
    expect(row.next).toMatchObject({ w: 10, r: 20, kind: 'hold', sides: { L: { r: 10 }, R: { r: 10 } } })
  })
  it('counts one ticked side and not the draft in the other', () => {
    const row = run(mk('w1', '2026-10-03', [pair({ w: 10, r: 10 }, { w: 40, r: 12, done: false })]))
    expect(row.today[0]).toMatchObject({ w: 10, r: 10, sides: { R: { done: false, r: 0 } } })
  })
})

describe('which session is last time (#2095)', () => {
  const mk = (id, d, rid, sets, more = {}) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), entries: [{ id: 'bench', rid, target: { mode: 'reps' }, sets }], ...more })
  const ws = [mk('w1', '2026-10-01', 'A', [set(80, 8)]), mk('w2', '2026-10-02', 'B', [set(60, 8)]), mk('w3', '2026-10-03', 'A', [set(75, 8)])]
  const row = (over = {}, now = ws[2], list = ws) => finishCompare({ unit: 'kg', routines: [], workouts: list, exWeights: {}, ...over }, now)[0]
  it('this routine first, any workout when Settings says so', () => {
    expect(row()).toMatchObject({ last: [{ w: 80, r: 8 }], trend: -1 })
    expect(row({ lastFrom: 'any' })).toMatchObject({ last: [{ w: 60, r: 8 }], trend: 1 })
  })
  it('a routine that never had it falls back to the newest session', () => {
    const now = mk('w4', '2026-10-04', 'C', [set(70, 8)])
    expect(row({}, now, [...ws, now]).last).toEqual([{ w: 75, r: 8 }])
  })
  it('holds too', () => {
    const h = (id, d, rid, sec) => ({ ...mk(id, d, rid, [{ sec, w: 0, done: true }]), entries: [{ id: 'plank-x', rid, target: { mode: 'time' }, sets: [{ sec, w: 0, done: true }] }] })
    const list = [h('h1', '2026-10-01', 'A', 40), h('h2', '2026-10-02', 'B', 25), h('h3', '2026-10-03', 'A', 35)]
    expect(row({}, list[2], list)).toMatchObject({ lastHolds: [{ sec: 40 }], trend: -1 })
  })
  it('an exercise kept per gym is held against the gym it was done at (#2235)', () => {
    const at = (w, gym) => ({ ...w, gym: { id: gym, name: gym } })
    const list = [at(ws[0], 'a'), at(mk('w2', '2026-10-02', 'A', [set(60, 8)]), 'b'), at(ws[2], 'a')]
    const st = { exGym: { bench: { split: true, _ts: 1 } }, activeEquipId: 'b', equipProfiles: [{ id: 'a' }, { id: 'b' }] }
    expect(row(st, list[2], list)).toMatchObject({ last: [{ w: 80, r: 8 }], trend: -1 })
    expect(row({ ...st, exGym: {} }, list[2], list).last).toEqual([{ w: 60, r: 8 }])
  })
  it('a dumbbell weight that can be read two ways gives no arrow', () => {
    const db = (id, d, w, dbLoad) => ({ ...mk(id, d, 'A', []), entries: [{ id: '0289', rid: 'A', target: { mode: 'reps', ...(dbLoad ? { dbLoad } : {}) }, sets: [set(w, 8)] }] })
    const list = [db('d1', '2026-10-01', 30), db('d2', '2026-10-03', 15, 'each')]
    expect(row({}, list[1], list)).toMatchObject({ last: [{ w: 30, r: 8 }], trend: null })
    // Total last time, Each today: in today's terms, as the set arrows do (#1657)
    const known = [db('d1', '2026-10-01', 30, 'total'), list[1]]
    expect(row({}, known[1], known)).toMatchObject({ last: [{ w: 15, r: 8 }], trend: 0 })
  })
})

describe('next time on the day it is planned for', () => {
  afterEach(() => vi.useRealTimers())
  const cfg = { id: '0025', sets: 3, reps: 5, weight: 60, inc: 2.5, mode: 'reps' }
  const r = { id: 'A', name: 'A', prog: 'linear', ex: [cfg] }
  const w = { id: 'w1', d: '2026-11-22', start: Date.parse('2026-11-22T10:00:00'), end: Date.parse('2026-11-22T11:00:00'), entries: [{ id: '0025', rid: 'A', target: { ...cfg }, sets: [set(60, 5), set(60, 5), set(60, 5)] }] }
  const st = { unit: 'kg', weekStart: 1, routines: [r], workouts: [w], exWeights: {}, dayPlan: {}, week: { 1: ['A'] }, deloadCycle: { every: 4, from: '2026-11-02' } }
  it('says deload when that day is in a deload week, with its fewer sets (#2098)', () => {
    vi.useFakeTimers({ now: new Date('2026-11-22T18:00:00') })
    expect(finishCompare(st, w)[0].next).toMatchObject({ w: 60, r: 5, sets: 2, showSets: true, kind: 'deload' })
    // no deload week: the step up it always was, and no sets to point at
    const { next } = finishCompare({ ...st, deloadCycle: undefined }, w)[0]
    expect(next).toMatchObject({ w: 62.5, r: 5, kind: 'up' })
    expect(next.showSets).toBeUndefined()
    // no day planned: as of today
    expect(finishCompare({ ...st, week: {} }, w)[0].next).toMatchObject({ w: 62.5, kind: 'up' })
  })
  it('after the last session of a deload week, the normal week is back', () => {
    vi.useFakeTimers({ now: new Date('2026-11-29T18:00:00') })
    const light = { ...w, id: 'w2', d: '2026-11-29', deload: true, start: Date.parse('2026-11-29T10:00:00'), end: Date.parse('2026-11-29T11:00:00'), entries: [{ id: '0025', rid: 'A', target: { ...cfg, sets: 2 }, sets: [set(60, 5), set(60, 5)] }] }
    const { next } = finishCompare({ ...st, workouts: [w, light] }, light)[0]
    expect(next.kind).not.toBe('deload')
    expect(next.sets).toBe(3)
  })
  it('a set added is the step up, not lighter (#2099)', () => {
    const pull = { id: '0652', sets: 2, reps: 8, repsMax: 9, weight: 0, mode: 'reps', bodyweight: true }
    const mk = (id, d, n) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), entries: [{ id: '0652', rid: 'A', target: { ...pull, reps: n }, planned: { sets: 2, reps: 8 }, sets: [set(0, n), set(0, n)] }] })
    const ws = [mk('p1', '2026-11-18', 8), mk('p2', '2026-11-20', 9)]
    const [row] = finishCompare({ unit: 'kg', routines: [{ ...r, ex: [pull] }], workouts: ws, exWeights: {} }, ws[1])
    expect(row.next).toMatchObject({ w: null, r: 8, sets: 3, showSets: true, kind: 'up' })
  })
})
