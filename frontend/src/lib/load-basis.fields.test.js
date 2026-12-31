// Where a slot's percentage loads (lib/load-basis.ts, #2303) have to follow it, and where a new
// weight, step or exercise has to take them away.
import { describe, expect, it } from 'vitest'
import { mergeSlotEdit } from './slot-edit.ts'
import { replaceSlotExercise } from './routines.ts'
import { applyAdapt } from './coach-adapt.js'
import { applyChangeSet } from './coach.js'
import { updateRoutine } from './routine-write.ts'
import { routineOffers, updatedRoutineEx } from './routine-update.ts'
import { buildPlanBundle, parsePlan, planPrintHTML } from './plan-share.js'
import { betterRef, cleanLoads, loadsToSave, logRef } from './load-basis.ts'
import { exLine } from './history.ts'
import { loadsAtFor, tmAtFor } from './progression.ts'
import { buildWidgetSnapshot } from './widgets.js'

const BENCH = '0025', DB_BENCH = '0289', ASSISTED = '0017'
const LOADS = {
  loadGoal: { pct: 90, rm: 1 }, loadStart: { pct: 75, rm: 1 }, loadStep: { pct: 2.5, of: 'load' },
  loadRef: { w: 100, reps: 5, u: 'kg', d: '2026-08-01' },
}
const slot = (more = {}) => ({ id: BENCH, sets: 3, reps: 5, mode: 'reps', weight: 60, inc: 2.5, ...LOADS, ...more })
const state = (ex = [slot()], more = {}) => ({ unit: 'kg', exWeights: {}, workouts: [], week: {}, dayPlan: {}, customEx: [], routines: [{ id: 'A', name: 'A', ex }], ...more })

describe('a slot edited or moved to another exercise', () => {
  it('loses what the sheet cleared', () => {
    expect(mergeSlotEdit(slot(), { sets: 3, reps: 5, weight: 60 })).toEqual({ id: BENCH, sets: 3, reps: 5, weight: 60 })
  })

  it('drops the target and the reference with the exercise, and keeps the shares', () => {
    const next = replaceSlotExercise(slot(), DB_BENCH)
    expect(next).toMatchObject({ id: DB_BENCH, loadStart: LOADS.loadStart, loadStep: LOADS.loadStep })
    expect(next).not.toHaveProperty('loadGoal')
    expect(next).not.toHaveProperty('loadRef')
  })
})

describe('the Coach', () => {
  const apply = change => { const s = state(); applyChangeSet(s, { id: 'p', kind: 'review', summary: '', changes: [{ id: 'c', why: '', target: { routineId: 'A', exId: BENCH }, ...change }] }, ['c']); return s.routines[0].ex[0] }

  it('replaces the percentage step with its own', () => {
    const e = apply({ type: 'inc', before: 2.5, after: 5 })
    expect(e.inc).toBe(5)
    expect(e).not.toHaveProperty('loadStep')
    expect(e.loadGoal).toEqual(LOADS.loadGoal)
  })

  it('swaps without the target and the reference, and its weight replaces the initial %', () => {
    const kept = apply({ type: 'swap-exercise', after: { id: DB_BENCH } })
    expect(kept).toMatchObject({ id: DB_BENCH, loadStart: LOADS.loadStart })
    expect(kept).not.toHaveProperty('loadGoal')
    expect(kept).not.toHaveProperty('loadRef')
    expect(apply({ type: 'swap-exercise', after: { id: DB_BENCH, weight: 24 } })).not.toHaveProperty('loadStart')
  })

  it('swaps in a running workout the same way', () => {
    const swapped = more => {
      const S = state()
      S.active = { id: 'act', d: '2026-10-29', cur: 0, entries: [{ id: BENCH, rid: 'A', target: slot(), planned: { sets: 3, reps: 5, weight: 60, loadRef: LOADS.loadRef }, sets: [1, 2, 3].map(() => ({ w: 60, r: 5, done: false })) }] }
      S.coach = { consent: { agreedAt: 1, version: 2 }, log: [], snapshots: [] }
      applyAdapt(S, { id: 'p', kind: 'adapt', activeId: 'act', summary: '', changes: [{ id: 'a', why: '', type: 'swap', entry: 0, exId: BENCH, to: DB_BENCH, ...more }] }, ['a'])
      return S.active.entries[0]
    }
    expect(swapped({}).id).toBe(DB_BENCH)
    expect(swapped({}).target).not.toHaveProperty('loadGoal')
    expect(swapped({}).target).not.toHaveProperty('loadRef')
    expect(swapped({ weight: 20 }).sets.at(-1).w).toBe(20)
    expect(swapped({ weight: 20 }).target).not.toHaveProperty('loadStart')
  })
})

describe('a routine written over MCP', () => {
  const write = ex => { const S = state(); const r = updateRoutine(S, 'A', { exercises: [{ exercise: BENCH, ...ex }] }); expect(r.problems).toBeUndefined(); return S.routines[0].ex[0] }

  it('replaces the matching percentage, as an empty value older servers do not put back', () => {
    expect(write({ weight: 80 })).toMatchObject({ weight: 80, loadStart: null, loadStep: LOADS.loadStep, loadGoal: LOADS.loadGoal })
    expect(write({ increment: 5 })).toMatchObject({ inc: 5, loadStep: null, loadStart: LOADS.loadStart })
  })

  it('keeps them when the slot comes back with the weight and step it was read with', () => {
    expect(write({ weight: 60, increment: 2.5, sets: 4 })).toMatchObject({ sets: 4, weight: 60, inc: 2.5, ...LOADS })
  })

  it('leaves them alone otherwise, and adds nothing to a slot without them', () => {
    expect(write({ sets: 4 })).toMatchObject({ sets: 4, ...LOADS })
    const S = state([{ id: BENCH, sets: 3, reps: 5, mode: 'reps', weight: 60 }])
    updateRoutine(S, 'A', { exercises: [{ exercise: BENCH, weight: 80, increment: 5 }] })
    expect(Object.keys(S.routines[0].ex[0]).filter(k => k.startsWith('load'))).toEqual([])
  })
})

describe('Update routine after a workout', () => {
  const routine = { id: 'A', name: 'A', ex: [slot({ prog: 'off' })] }
  const offer = (w, typed) => routineOffers({ routineIds: ['A'], entries: [{ id: BENCH, rid: 'A', plan: { policy: 'off', kind: 'off' }, target: { ...slot({ prog: 'off' }), weight: 87.5 }, planned: { sets: 3, reps: 5, weight: 60, loadRef: LOADS.loadRef },
    sets: [1, 2, 3].map(() => ({ w, r: 5, done: true, ...(typed ? { weightOrigin: 'manual' } : {}) })) }] }, [routine], {})[0]

  it('offers nothing for the weight the percentage opened at', () => {
    expect(offer(87.5, false)).toBeUndefined()
    expect(offer(87.5, true)).toBeUndefined()
  })

  it('a weight typed instead replaces the percentage', () => {
    const o = offer(90, true)
    expect(o.changes).toMatchObject([{ kind: 'weight', from: 87.5, to: 90 }])
    const [ex] = updatedRoutineEx(routine, o, ['weight:0'], { swapSlot: s => s })
    expect(ex.weight).toBe(90)
    expect(ex).not.toHaveProperty('loadStart')
    expect(ex.loadStep).toEqual(LOADS.loadStep)
  })
})

describe('sharing', () => {
  const trip = (ex, { unit = 'kg', to = unit } = {}) => parsePlan(JSON.stringify(buildPlanBundle(state([slot(ex)], { unit }), 'P')), to).routines[0].ex[0]
  const loads = e => Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith('load')))

  it('takes the percentages along and leaves your own strength at home', () => {
    const { loadRef: _ref, ...shares } = LOADS
    expect(loads(trip())).toEqual(shares)
  })

  it('converts a target weight to the other unit, whichever unit it was kept in', () => {
    expect(trip({ loadGoal: { w: 100, u: 'kg' } }, { to: 'lb' }).loadGoal).toEqual({ w: 220.5, u: 'lb' })
    expect(trip({ loadGoal: { w: 100, u: 'kg' } }, { unit: 'lb' }).loadGoal).toEqual({ w: 220.5, u: 'lb' })
  })

  it('reads only what it understands out of a file', () => {
    const file = JSON.parse(JSON.stringify(buildPlanBundle(state(), 'P')))
    const read = more => { Object.assign(file.routines[0].ex[0], more); return loads(parsePlan(JSON.stringify(file), 'kg').routines[0].ex[0]) }
    expect(read({ loadGoal: 'x', loadStart: { pct: -3 }, loadStep: { pct: 'a', of: 'load' }, loadRef: { w: 500, reps: 1 } })).toEqual({})
    expect(read({ loadGoal: { pct: 9000, rm: 77, evil: 1 }, loadStart: null, loadStep: { pct: 5, of: 'moon' } })).toEqual({ loadGoal: { pct: 200, rm: 1 }, loadStep: { pct: 5, of: 'load' } })
  })
})

describe('cleanLoads', () => {
  it('keeps what an assistance machine can use: a weight, and a share of the load or target', () => {
    const cfg = { id: ASSISTED, mode: 'reps', ...LOADS }
    expect(cleanLoads(cfg, 'kg')).toEqual({ loadStep: LOADS.loadStep })
    expect(cleanLoads({ ...cfg, loadGoal: { w: 20, u: 'kg' }, loadStep: { pct: 5, of: 'goal' } }, 'kg')).toEqual({ loadGoal: { w: 20, u: 'kg' }, loadStep: { pct: 5, of: 'goal' } })
    expect(cleanLoads({ ...cfg, loadStep: { pct: 5, of: 'rm', rm: 1 } }, 'kg')).toEqual({})
  })

  it('is empty for a hold and a pyramid', () => {
    expect(cleanLoads({ id: BENCH, mode: 'time', ...LOADS }, 'kg')).toEqual({})
    expect(cleanLoads({ id: BENCH, pyramid: [8, 6], ...LOADS }, 'kg')).toEqual({})
  })
})

describe('the routine line', () => {
  it('reads the share with the weight it comes to, and the target', () => {
    const S = state()
    expect(loadsAtFor(S, slot())).toEqual({ start: 87.5, goal: 105, step: 2.5 })
    expect(exLine(slot(), 'kg', null, tmAtFor(S, slot()))).toMatch(/^.?3 × 5.? · .?75% 1RM \(87\.5 kg\).? · .?Target 90% 1RM \(105 kg\)/)
    expect(exLine(slot({ loadStart: undefined, loadGoal: { w: 100, u: 'kg' } }), 'kg')).toMatch(/60 kg.* · .?Target 100 kg/)
  })

  it('reads the share alone while there is no 1RM, and in a shared plan', () => {
    expect(exLine(slot({ loadRef: undefined }), 'kg', null, tmAtFor(state([slot({ loadRef: undefined })]), slot({ loadRef: undefined })))).toMatch(/75% 1RM.? · .?Target 90% 1RM/)
    expect(exLine(slot({ loadStart: { pct: 80, rm: 5 } }), 'kg')).toMatch(/80% 5RM/)
  })

  it('has no target where the rule has no use for one: progression off, for the routine, the profile or the slot', () => {
    const S = state(), off = { ...S, progDefault: 'off' }
    const line = (s, routine, e = slot()) => exLine(e, 'kg', null, tmAtFor(s, e, routine))
    for (const s of [line(S, { prog: 'off' }), line(S, { excludeFromProgression: true }), line(off, {}), line(S, {}, slot({ prog: 'off' }))]) {
      expect(s).toContain('75% 1RM (87.5 kg)')
      expect(s).not.toContain('Target')
    }
    for (const s of [line(S, {}), line(S, { prog: 'double' }), line(S, { prog: 'off' }, slot({ prog: 'linear' }))]) expect(s).toContain('Target')
  })

  it('says the same on paper and in the widget', () => {
    const today = '2026-12-29'
    const S = more => state([slot()], { week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, ['A']])), routines: [{ id: 'A', name: 'A', ex: [slot()], ...more }] })
    const texts = s => [planPrintHTML(s, 'me'), JSON.stringify(buildWidgetSnapshot(s, { today }))]
    for (const text of texts(S({}))) expect(text).toContain('Target 90% 1RM (105 kg)')
    for (const text of texts(S({ prog: 'off' }))) { expect(text).toContain('75% 1RM (87.5 kg)'); expect(text).not.toContain('Target 90%') }
  })

  it('is on the printout', () => {
    expect(planPrintHTML(state([slot()]), 'me')).toContain('75% 1RM (87.5 kg)')
  })

  it('is in the unit the exercise is pinned to', () => {
    const S = state([slot({ loadStart: undefined, loadGoal: { w: 45.3592, u: 'kg' } })], { exUnit: { [BENCH]: { unit: 'lb', _ts: 1 } } })
    expect(planPrintHTML(S, 'me')).toContain('Target 100 lb')
  })
})

describe('what the exercise sheet saves', () => {
  const kept = (policy, more = {}) => Object.keys(loadsToSave(slot(more), policy, 'kg'))

  it('is what the rule reads', () => {
    for (const p of ['linear', 'greyskull', 'double', 'steady', 'triple', 'density']) expect(kept(p), p).toEqual(['loadGoal', 'loadStart', 'loadStep', 'loadRef'])
    expect(kept('undulating')).toEqual(['loadGoal', 'loadStart', 'loadRef'])
    expect(kept('off')).toEqual(['loadStart', 'loadRef'])
    expect(kept('ladder')).toEqual(['loadStart', 'loadRef'])
    expect(kept('wendler')).toEqual([])
    expect(kept('linear', { bodyweight: true, weight: 0, loadStart: undefined })).toEqual([])
  })

  it('keeps the typed set only while something is a share of it', () => {
    expect(kept('linear', { loadGoal: { w: 100, u: 'kg' }, loadStart: undefined })).toEqual(['loadGoal', 'loadStep'])
    expect(kept('linear', { loadGoal: undefined, loadStart: undefined, loadStep: { pct: 2, of: 'rm', rm: 1 } })).toEqual(['loadStep', 'loadRef'])
  })
})

describe('the offer to update the reference', () => {
  const at = (d, w, r) => ({ id: d, d, entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w, r, done: true }] }] })
  const S = (...workouts) => ({ unit: 'kg', workouts })
  const cfg = { id: '0025', mode: 'reps', sets: 3, reps: 5, weight: 60, loadStart: { pct: 80, rm: 1 }, loadRef: { w: 100, reps: 5, u: 'kg', d: '2026-08-01' } }

  it('is the best set logged after it that beats it', () => {
    expect(betterRef(S(at('2026-08-10', 105, 5), at('2026-08-20', 110, 5), at('2026-08-30', 90, 5)), cfg)).toEqual({ w: 110, reps: 5, u: 'kg', d: '2026-08-20' })
  })
  it('is not an older record, one of the same day, or a set that says the same (#1630)', () => {
    for (const w of [at('2026-07-01', 140, 5), at('2026-08-01', 140, 5), at('2026-08-10', 100, 5)]) expect(betterRef(S(w), cfg)).toBeNull()
  })
  it('counts every logged set against one that was typed in, which has no day', () => {
    const typed = { ...cfg, loadRef: { w: 100, reps: 5, u: 'kg', d: '' } }
    expect(betterRef(S(at('2026-07-01', 110, 5)), typed)).toEqual({ w: 110, reps: 5, u: 'kg', d: '2026-07-01' })
    expect(betterRef(S(at('2026-07-01', 90, 5)), typed)).toBeNull()
  })
  it('knows the best set of the log, whatever the slot runs on, or that there is none', () => {
    expect(logRef(S(at('2026-07-01', 90, 5), at('2026-08-10', 80, 5)), cfg)).toEqual({ w: 90, reps: 5, u: 'kg', d: '2026-07-01' })
    expect(logRef(S(at('2026-07-01', 40, 20)), cfg)).toBeNull()
    expect(logRef(S(), cfg)).toBeNull()
  })
  it('is not made where nothing is a share of a rep max', () => {
    expect(betterRef(S(at('2026-08-10', 110, 5)), { ...cfg, loadStart: undefined })).toBeNull()
  })
})
