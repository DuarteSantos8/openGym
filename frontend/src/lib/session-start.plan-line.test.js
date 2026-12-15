// The weight on a routine's exercise line (Plan → a routine, the Today widget). The slot keeps the
// weight it was created with, and once the exercise has history the progression decides what the
// session opens at, so the line read the first session's 70 kg while Start loaded 80. It now reads
// what Start would open at (planLineTarget). Every session here is started the way beginWorkout
// does and logged the way the finish path does, so the history has the exact shape the app saves.
import { describe, it, expect } from 'vitest'
import { buildCombinedEntries } from './session-merge.js'
import { planLineTarget } from './session-start.js'
import { todayISO } from './format.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { exLine } from './history.js'
import { isWarmupRow } from './workout-model.js'
import { planPrintHTML } from './plan-share.js'
import { PLACEHOLDER_PICTURE } from './print-pictures.js'

const SQUAT = '0043' // barbell squat, 2.5 kg step
const clone = v => JSON.parse(JSON.stringify(v))
const state = (routines, extra = {}) => ({ unit: 'kg', exWeights: {}, routines: clone(routines), workouts: [], week: {}, dayPlan: {}, ...extra })
const routineOf = (st, rid) => st.routines.find(r => r.id === rid)
const start = (st, rids) => buildCombinedEntries(st, rids).entries
const opensAt = (st, rid) => start(st, [rid])[0].sets.filter(s => !isWarmupRow(s))[0].w
const line = (st, rid, i = 0, from) => {
  const r = routineOf(st, rid)
  return exLine(planLineTarget(st, r.ex[i], r, from), st.unit)
}

// Start the routine, type `typed` into its work rows (an object, or a function of the row index),
// tick everything and finish.
let day = 1
function train(st, rid, typed) {
  const entries = start(st, [rid]).map(e => {
    let i = -1
    return { ...e, sets: e.sets.map(s => {
      if (isWarmupRow(s)) return { ...s, done: true }
      i++
      return { ...s, ...(typeof typed === 'function' ? typed(i) : typed || {}), done: true }
    }) }
  })
  const d = `2026-09-${String(day).padStart(2, '0')}`
  const active = { id: 'w' + day, d, start: day * 1000, routineIds: [rid], name: 'x', entries }
  day++
  st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
}

describe('a routine\'s exercise line shows the weight you are working at now', () => {
  it('reads the slot as it is before anything is logged', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }])
    const r = routineOf(st, 'A')
    expect(planLineTarget(st, r.ex[0], r)).toBe(r.ex[0])
    expect(line(st, 'A')).toMatch(/3 × 5 · 70 kg/)
  })

  it('follows the progression after sessions, with the number Start opens at', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }])
    train(st, 'A')
    train(st, 'A')
    train(st, 'A')
    // The slot still says 70: the progression never writes it back.
    expect(routineOf(st, 'A').ex[0].weight).toBe(70)
    const w = opensAt(st, 'A')
    expect(w).toBeGreaterThan(70)
    expect(line(st, 'A')).toMatch(new RegExp(`3 × 5 · ${String(w).replace('.', '\\.')} kg`))
  })

  it('shows the weight you logged when you typed a heavier one in', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 6, repsMin: 4, weight: 70, prog: 'off' }] }])
    train(st, 'A', { w: 80 })
    // Progression off opens at the plan's own weight, so that is what the line says...
    expect(line(st, 'A')).toMatch(/· 70 kg/)
    // ...and asked for the last session instead, it says what was lifted.
    expect(line(st, 'A', 0, 'last')).toMatch(/3 × 4–6 · 80 kg/)
  })

  it('with "Your last session", a lift without progression reads last time\'s weight, as Start does', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70, prog: 'off' }] }], { startFrom: 'last' })
    train(st, 'A', { w: 80 })
    expect(opensAt(st, 'A')).toBe(80)
    expect(line(st, 'A')).toMatch(/3 × 5 · 80 kg/)
  })

  it('keeps the plan\'s sets and reps; only the weight moves', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 4, reps: 8, repsMin: 6, weight: 60, prog: 'double' }] }])
    train(st, 'A', { r: 8 })
    const r = routineOf(st, 'A')
    const shown = planLineTarget(st, r.ex[0], r)
    expect(shown).toMatchObject({ sets: 4, reps: 8, repsMin: 6 })
    expect(shown.weight).toBe(opensAt(st, 'A'))
    expect(line(st, 'A')).toMatch(/^4 × 6–8 · /)
  })

  it('leaves a deload routine at its own numbers, the ones it opens at', () => {
    const st = state([
      { id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] },
      { id: 'D', name: 'Deload', excludeFromProgression: true, ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 50 }] },
    ])
    train(st, 'A', { w: 90 })
    expect(line(st, 'D')).toMatch(/3 × 5 · 50 kg/)
  })

  it('leaves a pyramid, a timed hold and a lift without a load as they were', () => {
    const st = state([{ id: 'A', name: 'Mixed', ex: [
      { id: SQUAT, sets: 3, reps: 10, weight: 40, pyramid: [12, 10, 8], pyramidWeight: [40, 45, 50] },
      { id: 'c1', name: 'Plank', mode: 'time', sets: 3, sec: 45 },
    ] }])
    const r = routineOf(st, 'A')
    for (const cfg of r.ex) expect(planLineTarget(st, cfg, r)).toBe(cfg)
  })

  it('"plan" keeps the slot\'s own weight', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }])
    train(st, 'A', { w: 80 })
    expect(line(st, 'A', 0, 'plan')).toMatch(/3 × 5 · 70 kg/)
  })

  it('a slot the builder cannot read keeps its line', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }])
    const r = routineOf(st, 'A')
    const broken = { ...st, workouts: null }
    expect(planLineTarget(broken, r.ex[0], r)).toBe(r.ex[0])
  })
})

// Plan → a routine → Print / Save as PDF, and the whole plan's printout: the same line as the
// screen, so the sheet taken to the gym reads the weight Start loads (planPrintHTML).
describe('the printed plan reads the weight you are working at now', () => {
  const text = html => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const trainedSquat = () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }], { week: { 1: ['A'] } })
    train(st, 'A')
    train(st, 'A')
    train(st, 'A')
    return st
  }

  it('one routine, as a list', () => {
    const st = trainedSquat()
    const w = opensAt(st, 'A')
    expect(w).toBeGreaterThan(70)
    const body = text(planPrintHTML(st, '', { routineId: 'A' }))
    expect(body).toContain(`3 × 5 · ${w} kg`)
    expect(body).not.toContain('3 × 5 · 70 kg')
  })

  it('the whole plan, and the grid with pictures', () => {
    const st = trainedSquat()
    const w = opensAt(st, 'A')
    expect(text(planPrintHTML(st, ''))).toContain(`3 × 5 · ${w} kg`)
    const grid = planPrintHTML(st, '', { routineId: 'A', pictures: { [SQUAT]: PLACEHOLDER_PICTURE } })
    expect(grid).toContain('class="gc"')
    expect(text(grid)).toContain(`3 × 5 · ${w} kg`)
  })

  it('a routine with nothing logged prints as it did', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }])
    expect(text(planPrintHTML(st, '', { routineId: 'A' }))).toContain('3 × 5 · 70 kg')
  })
})

// Review points on #1963: the line must read what Start opens at in every case Start covers.
describe('the line agrees with Start in the edge cases', () => {
  it('shows today\'s session target when a coach or planner set one', () => {
    const st = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }])
    train(st, 'A')
    st.sessionTargets = { t1: { rid: 'A', d: todayISO(), unit: 'kg', ex: [{ id: SQUAT, rows: [{ w: 90, r: 5 }, { w: 90, r: 5 }] }], _ts: 1 } }
    expect(opensAt(st, 'A')).toBe(90)
    expect(line(st, 'A')).toMatch(/· 90 kg/)
    // a target for another day changes nothing
    st.sessionTargets.t1.d = '2001-01-01'
    expect(line(st, 'A')).not.toMatch(/· 90 kg/)
  })

  it('an assistance machine taken down to no help shows no load, not the old assistance', () => {
    const ASSISTED = '0017'
    const st = state([{ id: 'A', name: 'Back', ex: [{ id: ASSISTED, sets: 1, reps: 8, weight: 5, prog: 'linear', inc: 5 }] }])
    train(st, 'A')
    expect(opensAt(st, 'A')).toBe(0)
    const r = routineOf(st, 'A')
    expect(planLineTarget(st, r.ex[0], r).weight).toBe(0)
    expect(line(st, 'A')).not.toMatch(/5 kg/)
  })

  it('with "Your last session", a row left without a weight is not an assistance machine\'s "no help"', () => {
    const ASSISTED = '0017'
    const st = state([{ id: 'A', name: 'Back', ex: [{ id: ASSISTED, sets: 2, reps: 8, weight: 25, prog: 'off' }] }])
    st.workouts.push({ id: 'w', d: '2026-09-01', start: 1, end: 2, routineIds: ['A'], entries: [
      { id: ASSISTED, rid: 'A', target: { id: ASSISTED, sets: 2, reps: 8, weight: 25 }, sets: [{ w: 20, r: 8, done: true }, { w: null, r: 8, done: true }] }] })
    const r = routineOf(st, 'A')
    expect(planLineTarget(st, r.ex[0], r, 'last').weight).toBe(20)
    // and what Start opens with from your last session: 20 and an empty row, so 20
    st.startFrom = 'last'
    expect(start(st, ['A'])[0].sets.map(s => s.w)).toEqual([20, null])
    expect(planLineTarget(st, r.ex[0], r).weight).toBe(20)
    // a real 0 (no help at all) still counts
    st.workouts[0].entries[0].sets[1].w = 0
    expect(planLineTarget(st, r.ex[0], r, 'last').weight).toBe(0)
  })

  it('a dip that carried a belt and is done without one now reads no load, as Start opens it', () => {
    const DIP = '0251' // chest dip, body weight
    const st = state([{ id: 'A', name: 'Push', ex: [{ id: DIP, sets: 3, reps: 8, weight: 10 }] }])
    st.workouts.push({ id: 'w', d: '2026-09-01', start: 1, end: 2, routineIds: ['A'], entries: [
      { id: DIP, rid: 'A', target: { id: DIP, sets: 3, reps: 8, weight: 10 }, sets: [{ w: 0, r: 8, done: true }, { w: 0, r: 8, done: true }, { w: 0, r: 8, done: true }] }] })
    expect(opensAt(st, 'A')).toBe(0)
    const r = routineOf(st, 'A')
    expect(planLineTarget(st, r.ex[0], r).weight).toBe(0)
    expect(planLineTarget(st, r.ex[0], r, 'last').weight).toBe(0)
    expect(line(st, 'A')).not.toMatch(/10 kg/)
    // a barbell lift logged at 0 is a weight nobody typed in: the slot's stays
    const sq = state([{ id: 'A', name: 'Legs', ex: [{ id: SQUAT, sets: 1, reps: 5, weight: 60, prog: 'off' }] }])
    sq.workouts.push({ id: 'w', d: '2026-09-01', start: 1, end: 2, routineIds: ['A'], entries: [
      { id: SQUAT, rid: 'A', target: { id: SQUAT, sets: 1, reps: 5, weight: 60 }, sets: [{ w: 0, r: 5, done: true }] }] })
    const q = routineOf(sq, 'A')
    expect(planLineTarget(sq, q.ex[0], q, 'last').weight).toBe(60)
  })

  it('with "Your last session", reads a dumbbell lift in the meaning the slot uses', () => {
    const BENCH = '0289' // dumbbell bench press, two bells
    const st = state([{ id: 'A', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 20, dbLoad: 'each', prog: 'off' }] }])
    // logged as the total of both bells
    st.workouts.push({ id: 'w', d: '2026-09-01', start: 1, end: 2, routineIds: ['A'], entries: [
      { id: BENCH, rid: 'A', target: { id: BENCH, sets: 3, reps: 8, weight: 60, dbLoad: 'total' }, sets: [{ w: 60, r: 8, done: true }] }] })
    const r = routineOf(st, 'A')
    expect(planLineTarget(st, r.ex[0], r, 'last').weight).toBe(30)
  })
})
