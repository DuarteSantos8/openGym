// What every rule builds, session by session, for a plan without the percentage fields (#2303,
// lib/load-basis.ts). Written against the engine from before those fields existed: a plan that does
// not use them must keep building exactly these sessions.
import { describe, it, expect } from 'vitest'
import { buildSessionEntries, plannedConfigOf } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { isWarmupRow } from './workout-model.ts'
import { loadsAtFor } from './progression.ts'

const BENCH = '0025'
const ASSISTED = '0017'   // assisted pull-up: the weight is the help
// c clean, m the last set two reps short, d the last set at double the reps
const SCRIPT = 'cccmcmmmcdcc'

function run(cfg, { script = SCRIPT, state = {} } = {}) {
  const st = { unit: 'kg', exWeights: {}, routines: [{ id: 'A', name: 'A', ex: [cfg] }], workouts: [], week: {}, dayPlan: {}, ...state }
  const seen = []
  ;[...script].forEach((how, i) => {
    const entries = buildSessionEntries(st, st.routines[0]).map(e => {
      const last = e.sets.filter(s => !isWarmupRow(s)).length - 1
      let k = -1
      const sets = e.sets.map(s => {
        if (isWarmupRow(s)) return { ...s, done: true }
        k++
        const r = k !== last || how === 'c' ? s.r : how === 'm' ? Math.max(1, s.r - 2) : s.r * 2
        return { ...s, r, done: true }
      })
      return { ...e, rid: 'A', sets }
    })
    const e = entries[0]
    const work = e.sets.filter(s => !isWarmupRow(s))
    seen.push(`${e.plan.kind} ${work[0].w}x${work.length}x${e.target.reps} ${(e.plan.why || []).join('|')}`)
    const d = `2026-08-${String(i + 1).padStart(2, '0')}`
    const active = { id: 'w' + i, d, start: Date.parse(d), routineIds: ['A'], name: 'x', entries }
    st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
  })
  return seen
}

const plan = (prog, more = {}) => ({ id: BENCH, sets: 3, reps: 8, weight: 60, prog, ...more })

describe('plans without percentage fields', () => {
  it.each([
    ['off', plan('off')],
    ['linear', plan('linear')],
    ['greyskull', plan('greyskull')],
    ['double', plan('double', { repsMin: 6 })],
    ['steady', plan('steady', { repsMin: 6 })],
    ['triple', plan('triple', { repsMin: 7, setsMax: 4 })],
    ['undulating', plan('undulating')],
    ['density', plan('density', { restSec: 75 })],
    ['wendler', plan('wendler', { tm: 100 })],
    ['accumulation', plan('accumulation', { tm: 100, repsMin: 7, intWins: 1 })],
    ['assisted', { ...plan('linear'), id: ASSISTED }],
    ['odd step', plan('linear', { weight: 61.3, inc: 1.25 })],
  ])('%s builds what it always did', (name, cfg) => {
    expect(run(cfg)).toMatchSnapshot()
  })

  it('walks the dumbbells it owns as it always did', () => {
    const state = { dumbbells: { kg: { weights: [16, 18, 20, 24, 28], _ts: 1 } } }
    expect(run({ ...plan('linear'), id: '0289', weight: 16 }, { state })).toMatchSnapshot()
  })
})

const REF = { w: 100, reps: 5, u: 'kg', d: '2026-07-01' }
const weights = seen => seen.map(l => Number(/^\w+ ([\d.]+)x/.exec(l)[1]))
const CLEAN = 'c'.repeat(16)

describe('target load', () => {
  it.each([
    ['linear', plan('linear')],
    ['greyskull', plan('greyskull')],
    ['double', plan('double', { repsMin: 7 })],
    ['steady', plan('steady', { repsMin: 7 })],
    ['triple', plan('triple', { repsMin: 7 })],
    ['density', plan('density', { restSec: 60 })],
    ['undulating', plan('undulating')],
  ])('%s climbs to the target and stays there', (name, cfg) => {
    const w = name === 'undulating' ? 61 : 63
    const free = weights(run(cfg, { script: CLEAN }))
    const held = run({ ...cfg, loadGoal: { w, u: 'kg' } }, { script: CLEAN })
    expect(Math.max(...free)).toBeGreaterThan(w)
    expect(Math.max(...weights(held))).toBe(w)
    if (name !== 'undulating') expect(held.at(-1)).toBe(`hold 63x3x8 You reached your target of {0} {1}, so the weight stays.|63|kg`)
  })

  it('says the step that was really taken to reach it', () => {
    expect(run(plan('linear', { loadGoal: { w: 61, u: 'kg' } }), { script: 'cc' })[1]).toBe('up 61x3x8 Every rep last time. {0} {1} more.|1|kg')
  })

  it('does not pull down a weight already above it', () => {
    expect(weights(run(plan('linear', { loadGoal: { w: 50, u: 'kg' } }), { script: 'ccc' }))).toEqual([60, 60, 60])
  })

  it('still deloads after misses at the target', () => {
    expect(run(plan('linear', { loadGoal: { w: 60, u: 'kg' } }), { script: 'cmmmc' })[4]).toMatch(/^deload /)
  })

  it('follows a share of the 1RM, and stops at the heaviest dumbbell under it', () => {
    expect(Math.max(...weights(run(plan('linear', { loadRef: REF, loadGoal: { pct: 60, rm: 1 } }), { script: CLEAN })))).toBe(70)
    const state = { dumbbells: { kg: { weights: [16, 18, 20, 24, 28], _ts: 1 } } }
    expect(Math.max(...weights(run({ ...plan('linear'), id: '0289', weight: 16, loadGoal: { w: 22, u: 'kg' } }, { state, script: CLEAN })))).toBe(20)
  })

  it('is the least help on an assistance machine', () => {
    expect(Math.min(...weights(run({ ...plan('linear'), id: ASSISTED, loadGoal: { w: 42, u: 'kg' } }, { script: CLEAN })))).toBe(42)
  })

  it('leaves 5/3/1 alone', () => {
    expect(run(plan('wendler', { tm: 100, loadGoal: { w: 50, u: 'kg' } }))).toEqual(run(plan('wendler', { tm: 100 })))
  })
})

describe('the reference a session used', () => {
  const start = (cfg, workouts = []) => buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [], workouts, week: {}, dayPlan: {} }, { id: 'A', name: 'A', ex: [cfg] })[0]
  const log = [{ id: 'w', d: '2026-07-01', entries: [{ id: BENCH, target: { mode: 'reps' }, sets: [{ w: 100, r: 1, done: true }] }] }]

  it('is stamped on the session, and a typed one on the plan it was built from', () => {
    const auto = start(plan('linear', { loadGoal: { pct: 80, rm: 1 } }), log)
    expect(auto.target.loadRef).toEqual({ w: 100, reps: 1, u: 'kg', d: '2026-07-01' })
    expect('loadRef' in auto.planned).toBe(false)
    expect(start(plan('linear', { loadRef: REF, loadGoal: { pct: 80, rm: 1 } }), log).planned.loadRef).toEqual(REF)
  })

  it.each([{ loadStart: { pct: 80, rm: 1 } }, { loadStep: { pct: 2, of: 'rm', rm: 1 } }])('is stamped for %o', more => {
    expect(start(plan('linear', more), log).target.loadRef).toMatchObject({ w: 100, reps: 1 })
  })

  it('is not stamped where nothing reads it', () => {
    expect('loadRef' in start(plan('linear', { loadGoal: { w: 80, u: 'kg' } }), log).target).toBe(false)
  })

  it('does not become a typed one when the running exercise is edited', () => {
    expect('loadRef' in plannedConfigOf(start(plan('linear', { loadGoal: { pct: 80, rm: 1 } }), log))).toBe(false)
    expect(plannedConfigOf(start(plan('linear', { loadRef: REF, loadGoal: { pct: 80, rm: 1 } }), log)).loadRef).toEqual(REF)
  })
})

describe('an exercise pinned to the other unit', () => {
  it('stops at a target typed in its unit, and stores it back as it was', () => {
    const goal = { w: 45.3592, u: 'kg' }   // 100 lb on a kg profile
    let st = { unit: 'kg', exUnit: { [BENCH]: { unit: 'lb', _ts: 1 } }, exWeights: {}, routines: [], workouts: [], week: {}, dayPlan: {} }
    const cfg = plan('linear', { weight: 43.0913, loadGoal: goal })   // 95 lb
    const rows = []
    for (let i = 0; i < 4; i++) {
      const [e] = buildSessionEntries(st, { id: 'A', name: 'A', ex: [cfg] })
      rows.push(e.sets.at(-1).w)
      expect(e.target.loadGoal).toEqual(goal)
      const d = `2026-08-0${i + 1}`
      const active = { id: 'w' + i, d, start: Date.parse(d), routineIds: ['A'], name: 'x', entries: [{ ...e, rid: 'A', sets: e.sets.map(s => ({ ...s, done: true })) }] }
      st = { ...st, workouts: [...st.workouts, buildCompletedWorkout(active, { end: active.start + 1 })] }   // exView caches by state
    }
    expect(rows).toEqual([43.0913, 45.3592, 45.3592, 45.3592])
  })
})

describe('initial load', () => {
  const start = { loadRef: REF, loadStart: { pct: 75, rm: 1 } }   // 75 % of 116.7 kg: 87.5
  const why = '{0}% of your {1}RM: {2} {3}.|75|1|87.5|kg'
  const other = [{ id: 'w', d: '2026-07-01', entries: [{ id: BENCH, rid: 'B', target: { mode: 'reps' }, planned: { sets: 3, reps: 8, weight: 60 }, sets: [1, 2, 3].map(() => ({ w: 100, r: 1, done: true })) }] }]

  it.each(['linear', 'greyskull', 'double', 'steady', 'triple', 'density', 'undulating', 'ladder'])('opens the first session of %s, and the rule goes on from there', prog => {
    const seen = run(plan(prog, { repsMin: 6, ...start }), { script: 'ccccc' })
    expect(seen[0]).toContain(' 87.5x3x')
    expect(seen[0]).toContain(why)
    expect(seen.slice(1).join()).not.toContain('% of your')
    expect(run(plan(prog, { repsMin: 6, weight: 87.5 }), { script: 'ccccc' }).slice(1)).toEqual(seen.slice(1))
  })

  it('opens every session when progression is off, following the reference', () => {
    expect(run(plan('off', start), { script: 'ccc' })).toEqual(Array(3).fill(`off 87.5x3x8 ${why}`))
    expect(weights(run(plan('off', { ...start, loadStart: { pct: 90, rm: 5 } }), { script: 'c' }))).toEqual([90])
  })

  it('opens an excluded routine too', () => {
    const st = { unit: 'kg', exWeights: {}, routines: [], workouts: [], week: {}, dayPlan: {} }
    const [e] = buildSessionEntries(st, { id: 'A', name: 'A', ex: [plan('linear', start)], excludeFromProgression: true })
    expect(e.sets.map(s => s.w)).toEqual([87.5, 87.5, 87.5])
  })

  it('opens a routine that never trained the exercise, from the log of another', () => {
    for (const settings of [{}, { lastFrom: 'any' }]) {
      const seen = run(plan('linear', { loadStart: { pct: 75, rm: 1 } }), { script: 'cc', state: { workouts: [...other], ...settings } })
      expect(weights(seen)).toEqual([75, 77.5])
    }
  })

  it('is the weight of the plan while there is no 1RM', () => {
    expect(run(plan('linear', { loadStart: { pct: 75, rm: 1 } }), { script: 'c' })[0]).toBe('first 60x3x8 Nothing logged yet, so this session sets the baseline.')
  })

  it('takes a dumbbell that is owned, and leaves an assistance machine, a pyramid and a hold alone', () => {
    const state = { dumbbells: { kg: { weights: [16, 18, 20, 24, 28], _ts: 1 } } }
    expect(weights(run({ ...plan('off'), id: '0289', loadRef: { ...REF, w: 30, reps: 1 }, loadStart: { pct: 75, rm: 1 } }, { state, script: 'c' }))).toEqual([24])
    for (const cfg of [{ ...plan('linear'), id: ASSISTED }, plan('off', { pyramid: [8, 6, 4] }), { id: '0463', mode: 'time', sets: 3, sec: 30, weight: 0 }]) {
      const st = { unit: 'kg', exWeights: {}, routines: [], workouts: [], week: {}, dayPlan: {} }
      const build = c => buildSessionEntries(st, { id: 'A', name: 'A', ex: [c] })[0].sets
      expect(build({ ...cfg, ...start })).toEqual(build(cfg))
    }
  })
})

describe('progression by a share', () => {
  const from100 = (more, prog = 'linear') => weights(run(plan(prog, { weight: 100, ...more }), { script: 'cccc' }))

  it('adds a share of the weight on the bar, rounded to what can be loaded', () => {
    expect(from100({ loadStep: { pct: 5, of: 'load' } })).toEqual([100, 105, 110, 115])
    expect(from100({ loadStep: { pct: 10, of: 'load' } })).toEqual([100, 110, 120, 132.5])
  })

  it('adds a share of the target or of a rep max', () => {
    expect(from100({ loadStep: { pct: 5, of: 'goal' }, loadGoal: { w: 150, u: 'kg' } })).toEqual([100, 107.5, 115, 122.5])
    expect(from100({ loadStep: { pct: 10, of: 'rm', rm: 5 }, loadRef: REF })).toEqual([100, 110, 120, 130])
  })

  it('shows the step of the routine’s own last weight, or of any under "Any workout"', () => {
    const did = (d, routineId, w) => ({ id: d, d, routineId, entries: [{ id: BENCH, rid: routineId, target: { mode: 'reps' }, sets: [{ w, r: 8, done: true }] }] })
    const st = { unit: 'kg', routines: [], workouts: [did('2026-08-01', 'A', 100), did('2026-08-02', 'B', 200)] }
    const cfg = plan('linear', { mode: 'reps', loadStep: { pct: 10, of: 'load' } })
    expect(loadsAtFor(st, cfg, { id: 'A' }).step).toBe(10)
    expect(loadsAtFor({ ...st, lastFrom: 'any' }, cfg, { id: 'A' }).step).toBe(20)
    expect(loadsAtFor(st, cfg).step).toBe(20)
  })

  it('shows the step in the slot’s dumbbell meaning, as the session is built', () => {
    const st = { unit: 'kg', routines: [], workouts: [{ id: 'w', d: '2026-08-01', entries: [{ id: '0289', target: { mode: 'reps', dbLoad: 'total' }, sets: [{ w: 40, r: 8, done: true }] }] }] }
    expect(loadsAtFor(st, plan('linear', { id: '0289', mode: 'reps', inc: 2.5, dbLoad: 'each', loadStep: { pct: 20, of: 'load' } })).step).toBe(5)
  })

  it('is one step at least, and the plain step while there is nothing to take the share of', () => {
    expect(from100({ loadStep: { pct: 0.5, of: 'load' } })).toEqual([100, 102.5, 105, 107.5])
    expect(from100({ loadStep: { pct: 5, of: 'goal' } })).toEqual([100, 102.5, 105, 107.5])
  })

  it('doubles on Greyskull’s big day, and says what it added', () => {
    const seen = run(plan('greyskull', { weight: 100, loadStep: { pct: 5, of: 'load' } }), { script: 'cd' + 'c' })
    expect(weights(seen)).toEqual([100, 105, 115])
    expect(seen[2]).toContain('|10|kg')
  })

  it('stops at the target', () => {
    expect(from100({ loadStep: { pct: 10, of: 'load' }, loadGoal: { w: 115, u: 'kg' } })).toEqual([100, 110, 115, 115])
  })

  it('goes to the nearest dumbbell owned, one up at least', () => {
    const state = { dumbbells: { kg: { weights: [16, 18, 20, 24, 28], _ts: 1 } } }
    const bells = pct => weights(run({ ...plan('linear'), id: '0289', weight: 16, loadStep: { pct, of: 'load' } }, { state, script: 'ccc' }))
    expect(bells(1)).toEqual([16, 18, 20])
    expect(bells(25)).toEqual([16, 20, 24])
  })

  it('takes a share of the help off an assistance machine', () => {
    expect(weights(run({ ...plan('linear', { weight: 60 }), id: ASSISTED, loadStep: { pct: 20, of: 'load' } }, { script: 'ccc' }))).toEqual([60, 50, 40])
  })

  it.each(['double', 'steady', 'triple', 'density'])('is the raise of %s too', prog => {
    const seen = run(plan(prog, { weight: 100, repsMin: 7, restSec: 60, loadStep: { pct: 10, of: 'load' } }), { script: CLEAN })
    expect(weights(seen).find(w => w > 100)).toBe(110)
    expect(seen.find(l => / 110x/.test(l))).toContain('|10|kg')
  })
})
