import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { EXIDX } from './exercises.ts'
import { bodyKgFor } from './active-energy.js'
import { exerciseType, goneIds, healthRecords, planSync, plannedType, recordKey, sessionRecord, sessionType, SESSION_TYPES, TEXT_MAX, weightRecord, writtenIds } from './health-connect.js'

// #200: what the Android app writes to Health Connect, worked out from the state alone.
const nameOf = e => ({ '0025': 'barbell bench press', '3666': 'walking on incline treadmill', '2138': 'stationary bike run v. 3' })[e.id] || e.id
const at = (h, m = 0) => new Date(2026, 8, 17, h, m).getTime()
const strength = { id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: true }] }
const treadmill = { id: '3666', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 5, done: true }] }
const bike = { id: '2138', target: { mode: 'cardio' }, sets: [{ min: 15, speed: 20, done: true }] }
const workout = (entries, extra = {}) => ({ id: 'w1', d: '2026-09-17', start: at(18), end: at(19), name: 'Push', entries, ...extra })

describe('sessionType', () => {
  it('is strength training as soon as one exercise is not cardio', () => {
    expect(sessionType(workout([treadmill, strength]))).toBe('strength_training')
  })
  it('takes the machine of an all-cardio workout from the catalogue', () => {
    expect(sessionType(workout([treadmill]))).toBe('walking')
    expect(sessionType(workout([bike]))).toBe('biking_stationary')
  })
  it('is mixed cardio for cardio on two machines, "other" for one the catalogue does not place', () => {
    expect(sessionType(workout([treadmill, bike]))).toBe('mixed_cardio')
    expect(sessionType(workout([{ ...treadmill, id: 'custom-rower' }]))).toBe('other_workout')
    expect(sessionType(workout([treadmill, { ...treadmill, id: 'custom-rower' }]))).toBe('other_workout')
  })
  it('ignores exercises with no set done', () => {
    const skipped = { ...strength, sets: [{ w: 60, r: 8, done: false }] }
    expect(sessionType(workout([treadmill, skipped]))).toBe('walking')
  })
  // #799: a running-only session went to Apple Health as strength training.
  const cardio = (id, extra = {}) => ({ id, target: { mode: 'cardio' }, sets: [{ min: 20, speed: 8, done: true }], ...extra })
  const reps = id => ({ id, target: { mode: 'reps' }, sets: [{ r: 20, done: true }] })
  it.each([
    ['5216', 'running'],            // sprint
    ['4004', 'running'],            // place jog
    ['2197', 'running'],            // run on treadmill (filed with the stationary bike)
    ['2259', 'walking'],            // walking on treadmill
    ['2258', 'walking'],
    ['1161', 'rowing'],             // rowing (with rowing machine)
    ['3893', 'biking_stationary'],  // assault bike run
    ['5214', 'biking'],             // riding outdoor bicycle
    ['2192', 'elliptical'],
    ['2612', 'jump_rope'],
    ['6100', 'jump_rope'],          // bodyweight skipping
    ['3384', 'hiit'],               // battling ropes power slam
    ['3037', 'mixed_cardio'],       // butt kicks: cardio, no machine, no name to go by
  ])('files cardio %s as %s', (id, type) => {
    expect(sessionType(workout([cardio(id)]))).toBe(type)
  })
  it('counts burpees and jacks as HIIT also when they are logged as reps', () => {
    expect(sessionType(workout([reps('1160'), reps('3094')]))).toBe('hiit')
    expect(exerciseType(reps('0630'))).toBe('hiit') // mountain climber
  })
  it('keeps a strength move named like cardio strength (bent over row)', () => {
    expect(exerciseType(reps('0027'))).toBe('strength_training')
    expect(sessionType(workout([reps('0027'), cardio('0685')]))).toBe('strength_training')
  })
  it('files yoga and stretching, and leaves a run with a stretch after it a run', () => {
    const yoga = Object.values(EXIDX).find(e => e.cat === 'yoga').id
    const stretch = Object.values(EXIDX).find(e => e.cat === 'stretching').id
    expect(sessionType(workout([reps(yoga)]))).toBe('yoga')
    expect(sessionType(workout([reps(stretch)]))).toBe('flexibility')
    expect(sessionType(workout([reps(stretch), reps(yoga)]))).toBe('yoga')
    expect(sessionType(workout([cardio('0685'), reps(stretch)]))).toBe('running')
    expect(sessionType(workout([strength, reps(stretch)]))).toBe('strength_training')
  })
  it('still files a strength move logged as minutes as "other"', () => {
    expect(sessionType(workout([cardio('0025')]))).toBe('other_workout')
  })
  it('only ever answers a type the native side knows', () => {
    for (const w of [workout([]), workout([strength]), workout([treadmill]), workout([bike, treadmill])]) {
      expect(SESSION_TYPES).toContain(sessionType(w))
    }
  })
})

// Each name has its own type on the native side; a name it does not know is filed as "other".
describe('the native tables', () => {
  const src = f => readFileSync(new URL(f, import.meta.url), 'utf8')
  it.each([['../../ios/App/App/AppleHealthPlugin.swift'], ['../../ios/App/Watch/WorkoutManager.swift']])('%s knows every type', f => {
    const s = src(f)
    for (const name of SESSION_TYPES) expect(s).toContain(`"${name}": .`)
  })
  it('Health Connect knows every type it has a constant for', () => {
    const s = src('../../android/app/src/main/java/ch/duartesantos/opengym/HealthWrite.java')
    for (const name of SESSION_TYPES.filter(n => !['jump_rope', 'mixed_cardio', 'other_workout'].includes(n))) {
      expect(s).toContain(`case "${name}": return`)
    }
  })
})

describe('plannedType', () => {
  it('types a planned session before any set is done, for the watch (#799)', () => {
    const plan = id => ({ id, target: { mode: 'cardio', min: 30 }, sets: [{ min: 30, speed: 10, done: false }] })
    expect(plannedType([plan('0685')])).toBe('running')
    expect(plannedType([plan('0685'), { id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8 }] }])).toBe('strength_training')
    expect(plannedType([])).toBeNull()
    expect(plannedType(undefined)).toBeNull()
  })
})

describe('sessionRecord', () => {
  it('carries the workout id, its times, the name and the sets as text', () => {
    const rec = sessionRecord(workout([strength], { note: 'Felt strong.' }), { unit: 'kg', nameOf })
    expect(rec).toEqual({
      id: 'opengym-w-w1', start: at(18), end: at(19), type: 'strength_training', title: 'Push',
      notes: 'Barbell Bench Press\n60 kg × 8, 60 kg × 8\n\nFelt strong.',
    })
  })
  it('writes the calories a watch measured, less the resting burn, only when calories are allowed (#724)', () => {
    // 330 kcal total in an hour at 80 kg: 80 of them the body burns at rest anyway
    expect(sessionRecord(workout([strength], { kcal: 330 }), { unit: 'kg', nameOf, kg: 80 }).kcal).toBe(250)
    expect(sessionRecord(workout([strength], { kcal: 330 }), { unit: 'kg', nameOf }).kcal).toBeUndefined()
    // nothing left over the resting burn: the estimate, never 0 or less
    const estimate = sessionRecord(workout([strength]), { unit: 'kg', nameOf, kg: 80 }).kcal
    expect(estimate).toBeGreaterThan(0)
    expect(sessionRecord(workout([strength], { kcal: 60 }), { unit: 'kg', nameOf, kg: 80 }).kcal).toBe(estimate)
    expect(sessionRecord(workout([strength], { kcal: 30000 }), { unit: 'kg', nameOf, kg: 80 }).kcal).toBeUndefined()
    expect(sessionRecord(workout([strength], { end: at(18) + 2 * 86400e3, kcal: 312 }), { unit: 'kg', nameOf, kg: 80 })?.kcal).toBeUndefined()
  })
  it('removes a stale total-calorie companion alone once the interval moves and no total is written', () => {
    const rec = (over = {}) => ({ id: 'opengym-w-a', title: 'A', start: at(17), end: at(18), ...over })
    const first = planSync({ sessions: [rec({ totalKcal: 300 })], weights: [] }, {})
    expect(first.written['opengym-w-a']).toMatchObject({ totalKcal: true, tkSpan: `${at(17)}-${at(18)}` })
    // Title-only edit keeps the companion.
    const title = planSync({ sessions: [rec({ title: 'B' })], weights: [] }, first.written)
    expect(title.remove.totalKcal).toBeUndefined()
    expect(title.written['opengym-w-a'].totalKcal).toBe(true)
    // Moved interval without a total: companion-only cleanup.
    const moved = planSync({ sessions: [rec({ end: at(19) })], weights: [] }, first.written)
    expect(moved.remove.totalKcal).toEqual(['opengym-w-a'])
    expect(moved.written['opengym-w-a'].totalKcal).toBeUndefined()
  })

  it('writes totalKcal using the watch total or active estimate plus resting only when totalKcal is allowed', () => {
    expect(sessionRecord(workout([strength], { kcal: 330 }), { unit: 'kg', nameOf, kg: 80 }).totalKcal).toBeUndefined()
    expect(sessionRecord(workout([strength], { kcal: 330 }), { unit: 'kg', nameOf, kg: 80, totalKcal: true })).toMatchObject({ kcal: 250, totalKcal: 330 })
    const est = sessionRecord(workout([strength]), { unit: 'kg', nameOf, kg: 80, totalKcal: true })
    expect(est.kcal).toBe(320)
    expect(est.totalKcal).toBe(400)
    // watch kcal below resting burn falls back to active estimate + resting
    expect(sessionRecord(workout([strength], { kcal: 60 }), { unit: 'kg', nameOf, kg: 80, totalKcal: true })).toMatchObject({ kcal: 320, totalKcal: 400 })
    // absurd watch kcal or forgotten workout (>24 h) omits both
    const absurd = sessionRecord(workout([strength], { kcal: 30000 }), { unit: 'kg', nameOf, kg: 80, totalKcal: true })
    expect(absurd.kcal).toBeUndefined()
    expect(absurd.totalKcal).toBeUndefined()
    expect(sessionRecord(workout([strength], { end: at(18) + 2 * 86400e3, kcal: 312 }), { unit: 'kg', nameOf, kg: 80, totalKcal: true })?.totalKcal).toBeUndefined()
    // totalKcal alone without active kcal permission
    const totalOnly = sessionRecord(workout([strength], { kcal: 330 }), { unit: 'kg', nameOf, kg: 80, kcal: false, totalKcal: true })
    expect(totalOnly.kcal).toBeUndefined()
    expect(totalOnly.totalKcal).toBe(330)
  })
  it('leaves out a workout without real times instead of inventing them', () => {
    expect(sessionRecord(workout([strength], { start: undefined }), { unit: 'kg', nameOf })).toBeNull()
    expect(sessionRecord(workout([strength], { end: at(18) }), { unit: 'kg', nameOf })).toBeNull()
    expect(sessionRecord(workout([strength], { id: undefined }), { unit: 'kg', nameOf })).toBeNull()
  })
  it('keeps title and notes within what Health Connect accepts', () => {
    const long = 'x'.repeat(3000)
    const rec = sessionRecord(workout([strength], { name: long, note: long }), { unit: 'kg', nameOf })
    expect(rec.title.length).toBe(TEXT_MAX)
    expect(rec.notes.length).toBe(TEXT_MAX)
  })
})

describe('weightRecord', () => {
  it('is in kilograms whatever the profile unit', () => {
    expect(weightRecord({ d: '2026-09-17', w: 80, t: at(7) }, 'kg').kg).toBe(80)
    expect(weightRecord({ d: '2026-09-17', w: 176.4, t: at(7) }, 'lb').kg).toBeCloseTo(80.014, 3)
  })
  it('is at the time it was typed when that was on its own day', () => {
    expect(weightRecord({ d: '2026-09-17', w: 80, t: at(7, 12) }, 'kg')).toEqual({ id: 'opengym-bw-2026-09-17', time: at(7, 12), kg: 80 })
  })
  it('is at 08:00 on its day when it was added to that day later, or carries no time', () => {
    const morning = new Date(2026, 8, 10, 8).getTime()
    expect(weightRecord({ d: '2026-09-10', w: 80, t: at(7) }, 'kg').time).toBe(morning)
    expect(weightRecord({ d: '2026-09-10', w: 80 }, 'kg').time).toBe(morning)
  })
  it('skips a weigh-in with no day or no weight', () => {
    expect(weightRecord({ w: 80 }, 'kg')).toBeNull()
    expect(weightRecord({ d: '2026-09-17', w: 0 }, 'kg')).toBeNull()
  })
})

describe('healthRecords', () => {
  it('turns the state into sessions and weights, dropping what cannot be written', () => {
    const S = {
      unit: 'kg',
      workouts: [workout([strength]), workout([strength], { id: 'w2', start: undefined })],
      bodyweight: [{ d: '2026-09-17', w: 80, t: at(7) }, { d: '2026-09-18', w: null }],
    }
    const r = healthRecords(S, { nameOf })
    expect(r.sessions.map(s => s.id)).toEqual(['opengym-w-w1'])
    expect(r.weights.map(s => s.id)).toEqual(['opengym-bw-2026-09-17'])
  })
  it('copes with a state that has neither', () => {
    expect(healthRecords({}, { nameOf })).toEqual({ sessions: [], weights: [] })
  })
})

describe('planSync', () => {
  const S = { unit: 'kg', workouts: [workout([strength])], bodyweight: [{ d: '2026-09-17', w: 80, t: at(7) }] }
  const records = () => healthRecords(S, { nameOf })

  it('writes everything the first time', () => {
    const plan = planSync(records(), {})
    expect(plan.sessions).toHaveLength(1)
    expect(plan.weights).toHaveLength(1)
    expect(plan.remove).toEqual({ sessions: [], weights: [] })
    expect(Object.keys(plan.written)).toEqual(['opengym-w-w1', 'opengym-bw-2026-09-17'])
  })
  it('writes nothing again when nothing changed', () => {
    const { written } = planSync(records(), {})
    const again = planSync(records(), written)
    expect(again.sessions).toEqual([])
    expect(again.weights).toEqual([])
    expect(again.written).toEqual(written)
  })
  it('writes a record again when it was edited', () => {
    const { written } = planSync(records(), {})
    const edited = healthRecords({ ...S, bodyweight: [{ d: '2026-09-17', w: 79.5, t: at(7) }] }, { nameOf })
    const plan = planSync(edited, written)
    expect(plan.weights.map(w => w.kg)).toEqual([79.5])
    expect(plan.sessions).toEqual([])
  })
  it('removes what was deleted from openGym, and only what this phone wrote', () => {
    const { written } = planSync(records(), {})
    const plan = planSync({ sessions: [], weights: [] }, written)
    expect(plan.remove).toEqual({ sessions: ['opengym-w-w1'], weights: ['opengym-bw-2026-09-17'] })
    expect(plan.written).toEqual({})
  })
  it('with the deletions on record, removes only those and keeps the merely missing as written', () => {
    const { written } = planSync(records(), {})
    const plan = planSync({ sessions: [], weights: [] }, written, new Set(['opengym-bw-2026-09-17']))
    expect(plan.remove).toEqual({ sessions: [], weights: ['opengym-bw-2026-09-17'] })
    expect(Object.keys(plan.written)).toEqual(['opengym-w-w1'])
  })
  it('goneIds reads removals, add-backs and a reset', () => {
    const ids = goneIds({
      deleted: { workouts: { a: 5, b: -6 }, bodyweight: { '2026-09-01': 7 }, routines: { r: 9 } },
      resetIds: { workouts: ['c'], bodyweight: ['2026-09-02|123', '2026-09-03|'] },
    })
    expect([...ids].sort()).toEqual(['opengym-bw-2026-09-01', 'opengym-bw-2026-09-01-*', 'opengym-bw-2026-09-02', 'opengym-bw-2026-09-02-*', 'opengym-bw-2026-09-03', 'opengym-bw-2026-09-03-*', 'opengym-w-a', 'opengym-w-c'])
    expect(goneIds(null).size).toBe(0)
  })

  // #859: each weigh-in of a day is its own record, at its own time.
  describe('several weigh-ins a day', () => {
    const S = {
      unit: 'kg',
      bodyweight: [
        { d: '2026-09-17', w: 80, t: 3, ins: [{ id: '0', at: '07:10', w: 80, t: 1 }, { id: 'ab', at: '21:30', w: 81, t: 2 }, { id: 'hx', at: '12:00', w: 80.5, t: 3, src: 'health' }], gone: { cd: 3 } },
        { d: '2026-09-18', w: 79, t: 1 },
      ],
      deleted: { bodyweight: { '2026-09-10': 9 } },
    }
    it('writes every typed weigh-in at its time, the old day keeping its id', () => {
      const w = healthRecords(S, { nameOf: x => x }).weights
      expect(w.map(r => r.id)).toEqual(['opengym-bw-2026-09-17', 'opengym-bw-2026-09-17-ab', 'opengym-bw-2026-09-18'])
      expect(new Date(w[1].time).getHours()).toBe(21)
      expect(new Date(w[1].time).getMinutes()).toBe(30)
    })
    it('takes out a removed weigh-in, and every weigh-in of a removed day', () => {
      const gone = goneIds(S)
      expect(gone.has('opengym-bw-2026-09-17-cd')).toBe(true)
      const written = { 'opengym-bw-2026-09-17-cd': { k: 'weight', h: 'x' }, 'opengym-bw-2026-09-10-zz': { k: 'weight', h: 'y' }, 'opengym-bw-2026-09-11-zz': { k: 'weight', h: 'z' } }
      const plan = planSync({ sessions: [], weights: [] }, written, gone)
      expect(plan.remove.weights.sort()).toEqual(['opengym-bw-2026-09-10-zz', 'opengym-bw-2026-09-17-cd'])
      expect(plan.written['opengym-bw-2026-09-11-zz']).toBeTruthy()
    })
  })
  it('writes one record for two workouts that share an id', () => {
    const twice = { sessions: [...records().sessions, { ...records().sessions[0], title: 'Copy' }], weights: [] }
    expect(planSync(twice, {}).sessions.map(s => s.title)).toEqual(['Push'])
  })

  it('plans removals for deleted and stale-bound sessions found only in pendingCompanions without removing merely-missing entries', () => {
    const span = `${at(18)}-${at(19)}`
    const movedSpan = `${at(18)}-${at(20)}`
    const pendingCompanions = {
      'opengym-w-del': { hr: true, span, totalKcal: true, tkSpan: span },
      'opengym-w-miss': { hr: true, span },
      'opengym-w-both': { totalKcal: true, tkSpan: span },
      'opengym-w-moved': { hr: true, span, totalKcal: true, tkSpan: span },
    }
    const written = { 'opengym-w-both': { k: 'session', h: 'x', totalKcal: true } }
    const movedRec = { id: 'opengym-w-moved', start: at(18), end: at(20), type: 'strength_training', title: 'Push', notes: '' }
    const plan = planSync(
      { sessions: [movedRec], weights: [] },
      written,
      new Set(['opengym-w-del', 'opengym-w-both']),
      pendingCompanions,
    )
    expect(plan.remove.sessions).toEqual(['opengym-w-both', 'opengym-w-del'])
    expect(plan.remove.hr).toEqual(['opengym-w-moved'])
    expect(plan.remove.totalKcal).toEqual(['opengym-w-moved'])
    expect(movedSpan).not.toBe(span)
  })

  it('reconciles measured-HR provenance from pendingCompanions at the same span before sending fallback HR', () => {
    const w = workout([strength], { hr: { avg: 132, max: 158, src: 'watch', n: 600 } })
    const S = { unit: 'kg', workouts: [w], bodyweight: [] }
    const span = `${w.start}-${w.end}`
    const recs = healthRecords(S, { nameOf, heartRate: true, hrSamples: {} })
    expect(recs.sessions[0].hr.length).toBeGreaterThan(0)

    // Pending checkpoint with hrReal: true at the same span suppresses fallback HR and preserves hrReal.
    const withPendReal = planSync(recs, {}, null, { 'opengym-w-w1': { hr: true, hrReal: true, span } })
    expect(withPendReal.sessions).toHaveLength(1)
    expect(withPendReal.sessions[0]).not.toHaveProperty('hr')
    expect(withPendReal.written['opengym-w-w1']).toMatchObject({ hr: true, hrReal: true, span })

    // Pending checkpoint without hrReal (or absent) preserves fallback HR export.
    const withPendFallback = planSync(recs, {}, null, { 'opengym-w-w1': { hr: true, span } })
    expect(withPendFallback.sessions).toHaveLength(1)
    expect(withPendFallback.sessions[0].hr.length).toBeGreaterThan(0)
    expect(withPendFallback.written['opengym-w-w1'].hrReal).toBeUndefined()

    // Older confirmed interval A in written + pending measured HR at current interval B still preserves measured B.
    const oldSpan = `${w.start - 3600e3}-${w.end - 3600e3}`
    const writtenOldA = { 'opengym-w-w1': { k: 'session', h: 'old-h', hr: true, hrReal: true, b: 'old-b', span: oldSpan } }
    const withOldAAndPendB = planSync(recs, writtenOldA, null, { 'opengym-w-w1': { hr: true, hrReal: true, span } })
    expect(withOldAAndPendB.sessions).toHaveLength(1)
    expect(withOldAAndPendB.sessions[0]).not.toHaveProperty('hr')
    expect(withOldAAndPendB.written['opengym-w-w1']).toMatchObject({ hr: true, hrReal: true, span })

    // Neither confirmed A nor pending fallback B has measured evidence for B: fallback HR exports.
    const withOldAAndFallbackB = planSync(recs, writtenOldA, null, { 'opengym-w-w1': { hr: true, span } })
    expect(withOldAAndFallbackB.sessions).toHaveLength(1)
    expect(withOldAAndFallbackB.sessions[0].hr.length).toBeGreaterThan(0)
    expect(withOldAAndFallbackB.written['opengym-w-w1'].hrReal).toBeUndefined()
  })

  it('reconciles conflicting pendingCompanions intervals against written even when written matches current span', () => {
    const span = `${at(18)}-${at(19)}`
    const otherSpan = `${at(19)}-${at(20)}`
    const recBase = { id: 'opengym-w-w1', start: at(18), end: at(19), type: 'strength_training', title: 'Push', notes: '' }
    const first = planSync({ sessions: [{ ...recBase, totalKcal: 300, hr: [[at(18), 130]] }], weights: [] }, {})
    const written = first.written

    // Title-only edit without conflicting checkpoint preserves companions.
    const titleOnly = planSync({ sessions: [{ ...recBase, title: 'Pull' }], weights: [] }, written, null, {
      'opengym-w-w1': { hr: true, span, totalKcal: true, tkSpan: span },
    })
    expect(titleOnly.remove.hr).toBeUndefined()
    expect(titleOnly.remove.totalKcal).toBeUndefined()
    expect(titleOnly.written['opengym-w-w1']).toMatchObject({ hr: true, totalKcal: true })

    // Conflicting pending checkpoint (e.g. a prior failed-ledger write at otherSpan) schedules removal when companions are absent.
    const conflictAbsent = planSync({ sessions: [recBase], weights: [] }, written, null, {
      'opengym-w-w1': { hr: true, span: otherSpan, totalKcal: true, tkSpan: otherSpan },
    })
    expect(conflictAbsent.remove.hr).toEqual(['opengym-w-w1'])
    expect(conflictAbsent.remove.totalKcal).toEqual(['opengym-w-w1'])
    expect(conflictAbsent.written['opengym-w-w1'].hr).toBeUndefined()
    expect(conflictAbsent.written['opengym-w-w1'].totalKcal).toBeUndefined()

    // Conflicting pending checkpoint when companions ARE present still queues a rewrite even if written.h matches.
    const conflictPresent = planSync({ sessions: [{ ...recBase, totalKcal: 300, hr: [[at(18), 130]] }], weights: [] }, written, null, {
      'opengym-w-w1': { hr: true, span: otherSpan, totalKcal: true, tkSpan: otherSpan },
    })
    expect(conflictPresent.sessions).toHaveLength(1)
  })
})

describe('recordKey', () => {
  it('is the same for the same record and differs for a changed one', () => {
    const rec = { id: 'opengym-bw-2026-09-17', time: at(7), kg: 80 }
    expect(recordKey({ ...rec })).toBe(recordKey(rec))
    expect(recordKey({ ...rec, kg: 80.1 })).not.toBe(recordKey(rec))
  })
})

describe('writtenIds', () => {
  it('lists what this phone wrote, by type', () => {
    expect(writtenIds({ a: { k: 'session', h: '1' }, b: { k: 'weight', h: '2' }, c: { k: 'other' } }))
      .toEqual({ sessions: ['a'], weights: ['b'] })
  })
})

// #881: Hevy history imported on the iPhone was written to Apple Health again, beside Hevy's own.
describe('imported workouts and the health hub (#881)', async () => {
  const { isImportedWorkout } = await import('./health-connect.js')
  const { parseImport, mergeImport } = await import('./import-csv.js')
  const opts = { nameOf: () => 'x' }
  const mine = { id: 'mh2k3j4abcd', d: '2026-10-01', start: Date.UTC(2026, 9, 1, 8), end: Date.UTC(2026, 9, 1, 9), entries: [] }
  it('a workout from another app\'s export is never written; one done here is', () => {
    const imported = { id: 'iw3k2j1h0g', d: '2026-09-01', start: 1000, end: 4000000, entries: [] }
    expect(isImportedWorkout(imported)).toBe(true)
    expect(isImportedWorkout(mine)).toBe(false)
    expect(healthRecords({ workouts: [imported, mine] }, opts).sessions.map(s => s.id)).toEqual(['opengym-w-' + mine.id])
  })
  it('what an import really brings carries the mark', () => {
    const S = { workouts: [], customEx: [], exWeights: {}, bodyweight: [] }
    const csv = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n2026-09-01 18:00:00,Push,1h,Bench Press (Barbell),1,60,8,0,0,,,'
    const parsed = parseImport(csv, {})
    expect(parsed.kind).toBe('workouts')
    mergeImport(S, parsed)
    expect(S.workouts.length).toBe(1)
    expect(S.workouts.every(isImportedWorkout)).toBe(true)
    expect(healthRecords(S, opts).sessions).toEqual([])
  })
  it('a copy written before is taken out, and only openGym\'s own', () => {
    const imported = { id: 'iwabc', d: '2026-09-01', start: 1000, end: 4000000, entries: [] }
    const S = { workouts: [imported, mine] }
    const written = { 'opengym-w-iwabc': { k: 'session', h: 'x' }, ['opengym-w-' + mine.id]: { k: 'session', h: 'y' } }
    const plan = planSync(healthRecords(S, opts), written, goneIds(S))
    expect(plan.remove.sessions).toEqual(['opengym-w-iwabc'])
  })
})

describe('heart rate beside workouts (#1370)', () => {
  it('attaches 5-second averaged hr samples only when heartRate is allowed and the workout has HR', () => {
    const w = workout([strength], { hr: { avg: 132, max: 158, src: 'hc', n: 60 } })
    const raw = [[at(18, 0), 115], [at(18, 0) + 5e3, 134], [at(18, 0) + 10e3, 148]]
    expect(sessionRecord(w, { unit: 'kg', nameOf, heartRate: false, hrSamples: raw })).not.toHaveProperty('hr')
    expect(sessionRecord(w, { unit: 'kg', nameOf, heartRate: true, hrSamples: { src: 'watch', samples: raw } }).hrSrc).toBe('watch')
    expect(sessionRecord(w, { unit: 'kg', nameOf, heartRate: true, hrSamples: { src: 'hc', samples: raw } }).hrSrc).toBeUndefined()
    expect(sessionRecord(w, { unit: 'kg', nameOf, heartRate: true }).hrSrc).toBeUndefined()
    expect(sessionRecord(workout([strength]), { unit: 'kg', nameOf, heartRate: true })).not.toHaveProperty('hr')
    const rec = sessionRecord(w, { unit: 'kg', nameOf, heartRate: true, hrSamples: raw })
    expect(rec.hr).toEqual(raw)
    expect(recordKey(rec)).not.toBe(recordKey(sessionRecord(w, { unit: 'kg', nameOf, heartRate: false })))
  })

  it('healthRecords maps per-workout cached hrSamples and triggers rewrite when HR arrives', () => {
    const S = { unit: 'kg', workouts: [workout([strength])], bodyweight: [] }
    const first = healthRecords(S, { nameOf, heartRate: true })
    expect(first.sessions[0]).not.toHaveProperty('hr')
    const p1 = planSync(first, {})
    const hrSamples = { w1: { src: 'watch', samples: [[at(18, 0), 120], [at(18, 1), 140]] } }
    const second = healthRecords(S, { nameOf, heartRate: true, hrSamples })
    expect(second.sessions[0].hr).toEqual([[at(18, 0), 120], [at(18, 1), 140]])
    expect(planSync(second, p1.written).sessions.map(s => s.id)).toEqual(['opengym-w-w1'])
  })

  it('evicting cached hrSamples does not rewrite unchanged workouts or overwrite real HR on non-HR edits', () => {
    const w = workout([strength], { hr: { avg: 132, max: 158, src: 'watch', n: 600 } })
    const S = { unit: 'kg', workouts: [w], bodyweight: [] }
    const real = [[at(18, 0), 118], [at(18, 0) + 5e3, 146], [at(18, 0) + 10e3, 158]]
    const first = healthRecords(S, { nameOf, heartRate: true, hrSamples: { w1: { src: 'watch', samples: real } } })
    const p1 = planSync(first, {})
    expect(p1.sessions[0].hr).toEqual(real)
    expect(p1.written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true, hrReal: true })

    // Cache entry evicted: sessionRecord falls back to synthetic averages, but planSync skips rewriting.
    const afterEvict = healthRecords(S, { nameOf, heartRate: true, hrSamples: {} })
    expect(afterEvict.sessions[0].hr).not.toEqual(real)
    const p2 = planSync(afterEvict, p1.written)
    expect(p2.sessions).toEqual([])
    expect(p2.written['opengym-w-w1']).toEqual(p1.written['opengym-w-w1'])

    // Editing a non-HR field after eviction syncs the updated session WITHOUT synthetic hr.
    const edited = { unit: 'kg', workouts: [{ ...w, name: 'Push (edited)' }], bodyweight: [] }
    const p3 = planSync(healthRecords(edited, { nameOf, heartRate: true, hrSamples: {} }), p2.written)
    expect(p3.sessions).toHaveLength(1)
    expect(p3.sessions[0].title).toBe('Push (edited)')
    expect(p3.sessions[0]).not.toHaveProperty('hr')
    expect(p3.written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true, hrReal: true })

    // Next sync with unchanged edited workout is a no-op.
    const p4 = planSync(healthRecords(edited, { nameOf, heartRate: true, hrSamples: {} }), p3.written)
    expect(p4.sessions).toEqual([])

    // Restoring the original title alongside the original real samples still queues a write.
    const p5 = planSync(healthRecords(S, { nameOf, heartRate: true, hrSamples: { w1: { src: 'watch', samples: real } } }), p4.written)
    expect(p5.sessions).toHaveLength(1)
    expect(p5.sessions[0].title).toBe('Push')
    expect(p5.sessions[0].hr).toEqual(real)
  })

  it('reconciles stale -hr companion when workout bounds change after sample eviction', () => {
    const start = at(18, 0)
    const end60 = at(19, 0)
    const end30 = start + 30 * 60e3
    const real = [[start, 120], [start + 45 * 60e3, 145]]
    const w60 = { ...workout([strength]), start, end: end60 }
    const p1 = planSync(healthRecords({ unit: 'kg', workouts: [w60], bodyweight: [] }, { nameOf, heartRate: true, hrSamples: { w1: { src: 'watch', samples: real } } }), {})
    expect(p1.written['opengym-w-w1'].span).toBe(`${start}-${end60}`)

    // Shortening a workout from 60 to 30 min after sample cache eviction with fallback HR replaces `-hr`.
    const w30WithFallback = { ...workout([strength], { hr: { avg: 132, max: 158, src: 'watch', n: 600 } }), start, end: end30 }
    const pWithFallback = planSync(healthRecords({ unit: 'kg', workouts: [w30WithFallback], bodyweight: [] }, { nameOf, heartRate: true, hrSamples: {} }), p1.written)
    expect(pWithFallback.sessions).toHaveLength(1)
    expect(pWithFallback.sessions[0].hr.length).toBeGreaterThan(0)
    expect(pWithFallback.sessions[0].hr.every(([t]) => t <= end30)).toBe(true)
    expect(pWithFallback.remove).toEqual({ sessions: [], weights: [] })
    expect(pWithFallback.written['opengym-w-w1'].span).toBe(`${start}-${end30}`)
    expect(pWithFallback.written['opengym-w-w1'].hrReal).toBeUndefined()

    // Shortening after cache eviction with no replacement HR (e.g. WRITE_HEART_RATE off or no fallback)
    // updates the session AND schedules companion `-hr` removal without touching live real HR on name-only edits.
    const w30NoHr = { ...workout([strength]), start, end: end30 }
    const pNoHr = planSync(healthRecords({ unit: 'kg', workouts: [w30NoHr], bodyweight: [] }, { nameOf, heartRate: false, hrSamples: {} }), p1.written)
    expect(pNoHr.sessions).toHaveLength(1)
    expect(pNoHr.sessions[0]).not.toHaveProperty('hr')
    expect(pNoHr.remove).toEqual({ sessions: [], weights: [], hr: ['opengym-w-w1'] })
    expect(pNoHr.written['opengym-w-w1'].hr).toBeUndefined()
    expect(pNoHr.written['opengym-w-w1'].span).toBeUndefined()
  })

  it('AndroidManifest declares WRITE_HEART_RATE and WRITE_TOTAL_CALORIES_BURNED', () => {
    const manifest = readFileSync(new URL('../../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
    expect(manifest).toMatch(/android\.permission\.health\.WRITE_HEART_RATE/)
    expect(manifest).toMatch(/android\.permission\.health\.WRITE_TOTAL_CALORIES_BURNED/)
  })

  it('toggling segments off after real-HR eviction rewrites the session without segments or synthetic HR', () => {
    const stamped = { id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true, at: at(18, 5) }] }
    const w = workout([stamped], { hr: { avg: 132, max: 158, src: 'watch', n: 600 } })
    const S = { unit: 'kg', workouts: [w], bodyweight: [] }
    const real = [[at(18, 0), 118], [at(18, 0) + 5e3, 146]]
    const p1 = planSync(healthRecords(S, { nameOf, segments: true, heartRate: true, hrSamples: { w1: { src: 'watch', samples: real } } }), {})
    expect(p1.sessions[0].segments).toHaveLength(1)
    expect(p1.sessions[0].hr).toEqual(real)

    const p2 = planSync(healthRecords(S, { nameOf, segments: false, heartRate: true, hrSamples: {} }), p1.written)
    expect(p2.sessions).toHaveLength(1)
    expect(p2.sessions[0]).not.toHaveProperty('segments')
    expect(p2.sessions[0]).not.toHaveProperty('hr')
    expect(p2.written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true, hrReal: true })
  })
})

// A set tick changes S.active only; every finished workout stays the same object (store/useStore.js
// draftOf), so its record is kept and rebuilt only once something it is made from changes.
describe('the record of a finished workout is kept between saves', async () => {
  const { _setLangState } = await import('./i18n-core.ts')
  const opts = { nameOf, speedUnit: 'km', kcal: true, segments: true }
  const S = { unit: 'kg', workouts: [workout([strength])], bodyweight: [{ d: '2026-09-17', w: 80, t: at(7) }] }
  const first = () => healthRecords(S, opts).sessions[0]

  it('a set tick reuses it', () => {
    const was = first()
    const ticked = { ...S, active: { id: 'a1', start: at(20), entries: [strength] } }
    expect(healthRecords(ticked, opts).sessions[0]).toBe(was)
  })
  it('a changed workout is built again', () => {
    const was = first()
    const rec = healthRecords({ ...S, workouts: [{ ...S.workouts[0], name: 'Pull' }] }, opts).sessions[0]
    expect(rec).not.toBe(was)
    expect(rec.title).toBe('Pull')
  })
  it('changing totalKcal or segments builds the session again', () => {
    const stamped = { id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true, at: at(18, 5) }] }
    const S2 = { ...S, workouts: [workout([stamped])] }
    const base = healthRecords(S2, opts).sessions[0]
    expect(base.segments).toHaveLength(1)
    expect(base.totalKcal).toBeUndefined()

    const withTotal = healthRecords(S2, { ...opts, totalKcal: true }).sessions[0]
    expect(withTotal).not.toBe(base)
    expect(withTotal.totalKcal).toBeGreaterThan(withTotal.kcal)

    const noSegs = healthRecords(S2, { ...opts, totalKcal: true, segments: false }).sessions[0]
    expect(noSegs).not.toBe(withTotal)
    expect(noSegs.segments).toBeUndefined()
    expect(noSegs.totalKcal).toBe(withTotal.totalKcal)
  })
  it('new cached hrSamples for a workout builds it again, reusing it once unchanged', () => {
    const hrSamples = { w1: { src: 'watch', samples: [[at(18, 0), 125], [at(18, 1), 140]] } }
    const withHr = healthRecords(S, { ...opts, heartRate: true, hrSamples }).sessions[0]
    expect(withHr.hr).toEqual([[at(18, 0), 125], [at(18, 1), 140]])
    expect(healthRecords({ ...S, active: {} }, { ...opts, heartRate: true, hrSamples }).sessions[0]).toBe(withHr)
    const fuller = { w1: { src: 'watch', samples: [[at(18, 0), 125], [at(18, 1), 140], [at(18, 2), 150]] } }
    const rebuilt = healthRecords(S, { ...opts, heartRate: true, hrSamples: fuller }).sessions[0]
    expect(rebuilt).not.toBe(withHr)
    expect(rebuilt.hr).toHaveLength(3)
  })
  it('a language switch builds it again', () => {
    const was = first()
    try {
      _setLangState('de', { Superset: 'Supersatz' })
      expect(first()).not.toBe(was)
    } finally { _setLangState('en') }
    expect(first()).toEqual(was)
  })
  it('a switch to two weight decimals builds it again', async () => {
    const { setWeightDecimals } = await import('./format.ts')
    const S2 = { ...S, workouts: [workout([{ ...strength, sets: [{ w: 60.25, r: 8, done: true }] }])] }
    expect(healthRecords(S2, opts).sessions[0].notes).toContain('60.3')
    try {
      setWeightDecimals(2)
      expect(healthRecords(S2, opts).sessions[0].notes).toContain('60.25')
    } finally { setWeightDecimals(1) }
  })
  it('a unit switch builds it again', () => {
    const lb = healthRecords({ ...S, unit: 'lb' }, opts).sessions[0]
    expect(lb).not.toBe(first())
    expect(lb.kcal).toBeLessThan(first().kcal)   // the 80 on the scale is pounds now
  })
  it('a weigh-in that changes the body weight builds it again, with the new calories', () => {
    const was = first()
    const rec = healthRecords({ ...S, bodyweight: [{ d: '2026-09-17', w: 120, t: at(7) }] }, opts).sessions[0]
    expect(rec).not.toBe(was)
    expect(rec.kcal).toBeGreaterThan(was.kcal)
  })
  it('one left out for being ahead of the clock is written once its time comes', () => {
    const w = workout([strength])
    const early = at(18) - 3 * 24 * 3600e3
    expect(healthRecords({ workouts: [w] }, { ...opts, now: early }).sessions).toEqual([])
    expect(healthRecords({ workouts: [w] }, { ...opts, now: at(20) }).sessions).toHaveLength(1)
  })
  it('gives what building every record afresh gives, on a big history', () => {
    const ids = ['0025', '0027', '0043', '0293', '0017', '0032', '3666', '2138']
    const day = 24 * 3600e3, t0 = at(18) - 450 * day
    const big = {
      unit: 'kg',
      bodyweight: Array.from({ length: 450 }, (_, i) => ({ d: new Date(t0 + i * day).toISOString().slice(0, 10), w: 80 + (i % 7), t: t0 + i * day })),
      workouts: Array.from({ length: 450 }, (_, i) => ({
        id: 'w' + i, start: t0 + i * day, end: t0 + i * day + 3600e3, name: 'Day ' + (i % 4), ...(i % 3 ? { bw: 82 } : {}),
        entries: ids.slice(i % 4, (i % 4) + 4).map(id => id === '3666' || id === '2138' ? { ...treadmill, id } : { ...strength, id }),
      })),
    }
    const fresh = () => ({
      sessions: big.workouts.map(w => sessionRecord(w, { unit: 'kg', nameOf, speedUnit: 'km', kg: bodyKgFor(big, w), segments: true, customEx: big.customEx })).filter(Boolean),
      weights: healthRecords({ ...big, workouts: [] }, opts).weights,
    })
    const want = planSync(fresh(), {})
    healthRecords(big, opts)
    const got = planSync(healthRecords({ ...big, active: {} }, opts), {})
    expect(got).toEqual(want)
    expect(planSync(healthRecords(big, opts), want.written).sessions).toEqual([])
  })
})
