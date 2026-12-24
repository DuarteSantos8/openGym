import { describe, expect, test } from 'vitest'
import { mergeExercise, undoMerge, mergePreview, mergeBlocked, mergedInto, mergedAway, applyExerciseMerges } from './exercise-merge.js'
import { mergeStates, stampChange } from './sync-merge.ts'
import { allExercises, EXIDX, registerCustom } from './exercises.ts'

const BENCH = '0025'   // barbell bench press (catalogue)
const SQUAT = '0043'   // barbell squat (catalogue)
const CUSTOM = 'c_benchfn'
const clone = v => JSON.parse(JSON.stringify(v))
const custom = { id: CUSTOM, n: 'Bench Press (Barbell)', bp: 'chest', eq: 'barbell', custom: true, tg: 'pectorals', media: { hash: 'abc', kind: 'image' }, _ts: 1 }
const wk = (id, d, exId, sets, extra = {}) => ({ id, d, start: new Date(d + 'T10:00:00').getTime(), name: 'Push', prs: [], entries: [{ id: exId, target: { mode: 'reps' }, sets, n: 'Bench Press (Barbell)', muscleSnapshot: { n: 'Bench Press (Barbell)', bp: 'chest' } }], ...extra })
const set = (w, r) => ({ w, r, done: true })

function state() {
  return {
    unit: 'kg',
    customEx: [clone(custom)],
    workouts: [
      wk('w1', '2026-09-01', CUSTOM, [set(70, 8), set(70, 8)], { prs: [CUSTOM] }),
      wk('w2', '2026-09-05', CUSTOM, [set(72.5, 8)]),
      wk('w3', '2026-09-09', BENCH, [set(75, 5)]),
      wk('w4', '2026-09-10', SQUAT, [set(100, 5)]),
    ],
    routines: [
      { id: 'r1', name: 'Push', ex: [{ id: CUSTOM, sets: 3, reps: 8, warmupRows: [{ pct: 50, r: 8 }], subs: [BENCH, SQUAT] }] },
      { id: 'r2', name: 'Legs', ex: [{ id: SQUAT, sets: 3, reps: 5 }] },
    ],
    programmes: { p1: { id: 'p1', name: 'Block', weeks: [{ t: { [CUSTOM]: { pct: 80 }, ['r1:' + CUSTOM]: { rpe: 8 } } }] } },
    exWeights: { [CUSTOM]: { w: 72.5 }, [BENCH]: { w: 75 } },
    exNotes: { [CUSTOM]: 'Seat 4', [BENCH]: 'Grip 81' },
    exAliases: { [CUSTOM]: ['FN bench'] },
    favEx: [CUSTOM, SQUAT],
    barWeights: { [CUSTOM]: 20 },
    exUnit: { [CUSTOM]: { unit: 'lb', _ts: 5 } },
    balanceOverrides: { 'tpl:bench': { id: CUSTOM, _ts: 5 } },
    active: null,
  }
}

describe('merging an exercise into another (#656)', () => {
  test('the preview counts what moves', () => {
    expect(mergePreview(state(), CUSTOM, BENCH)).toMatchObject({ workouts: 2, sets: 3, routines: 1, programmes: 1, note: true, custom: true })
  })

  test('all history, plans and settings move to the target, and the custom source is gone', () => {
    const S = state()
    registerCustom(S.customEx)
    mergeExercise(S, CUSTOM, BENCH, { now: 1000 })
    const ids = S.workouts.flatMap(w => w.entries.map(e => e.id))
    expect(ids).toEqual([BENCH, BENCH, BENCH, SQUAT])
    // the custom snapshot goes, the catalogue answers for a catalogue target
    expect(S.workouts[0].entries[0].muscleSnapshot).toBeUndefined()
    expect(S.workouts[0].entries[0].n).toBeUndefined()
    expect(S.workouts[0].prs).toEqual([BENCH])
    // workouts it changed are stamped, the others are not
    expect(S.workouts[0]._ts).toBe(1000)
    expect(S.workouts[2]._ts).toBeUndefined()
    // the routine slot keeps its warm-ups; the backups lose the exercise itself
    expect(S.routines[0].ex[0]).toMatchObject({ id: BENCH, sets: 3, warmupRows: [{ pct: 50, r: 8 }], subs: [SQUAT] })
    expect(S.programmes.p1.weeks[0].t).toEqual({ [BENCH]: { pct: 80 }, ['r1:' + BENCH]: { rpe: 8 } })
    expect(S.exWeights).toEqual({ [BENCH]: { w: 75 } })
    expect(S.exNotes).toEqual({ [BENCH]: 'Grip 81\nSeat 4' })
    expect(S.exAliases[BENCH]).toEqual(expect.arrayContaining(['FN bench', 'Bench Press (Barbell)']))
    expect(S.favEx).toEqual([BENCH, SQUAT])
    expect(S.barWeights).toEqual({ [BENCH]: 20 })
    expect(S.exUnit[BENCH]).toMatchObject({ unit: 'lb' })
    expect(S.balanceOverrides['tpl:bench'].id).toBe(BENCH)
    expect(S.customEx).toEqual([])
    expect(S.exMerged[CUSTOM]).toEqual({ into: BENCH, _ts: 1000 })
    expect(mergedInto(S, CUSTOM)).toBe(BENCH)
  })

  test('a key lift on Stats moves with it, and its Undo puts it back', () => {
    const S = state()
    S.keyLifts = [CUSTOM, BENCH, SQUAT]
    const { undo } = mergeExercise(S, CUSTOM, BENCH, { now: 1000 })
    expect(S.keyLifts).toEqual([BENCH, SQUAT])
    undoMerge(S, undo, { now: 2000 })
    expect(S.keyLifts).toEqual([CUSTOM, BENCH, SQUAT])
  })

  test('the better kept weight wins, and a target keeps its own settings', () => {
    const S = state()
    S.exWeights[CUSTOM] = { w: 90 }
    S.barWeights[BENCH] = 15
    mergeExercise(S, CUSTOM, BENCH, { now: 1000 })
    expect(S.exWeights[BENCH].w).toBe(90)
    expect(S.barWeights[BENCH]).toBe(15)
  })

  test('a catalogue source is hidden from the lists instead of removed, and its name finds the target', () => {
    const S = state()
    mergeExercise(S, SQUAT, BENCH, { now: 1000 })
    expect(allExercises(S).some(e => e.id === SQUAT)).toBe(false)
    expect(allExercises(S).some(e => e.id === BENCH)).toBe(true)
    expect(S.exAliases[BENCH]).toEqual(expect.arrayContaining([EXIDX[SQUAT].n]))
    expect([...mergedAway(S)]).toEqual([SQUAT])
  })

  test('a custom target takes the source picture when it has none, and the history its name', () => {
    const S = state()
    S.customEx.push({ id: 'c_other', n: 'My bench', bp: 'chest', custom: true })
    registerCustom(S.customEx)
    mergeExercise(S, CUSTOM, 'c_other', { now: 1000 })
    expect(S.customEx).toEqual([expect.objectContaining({ id: 'c_other', media: custom.media })])
    expect(S.workouts[0].entries[0]).toMatchObject({ id: 'c_other', n: 'My bench' })
    expect(S.workouts[0].entries[0].muscleSnapshot.n).toBe('My bench')
  })

  test('what cannot be merged', () => {
    const S = state()
    expect(mergeBlocked(S, CUSTOM, CUSTOM)).toBeTruthy()
    expect(mergeBlocked(S, CUSTOM, 'nope')).toBeTruthy()
    expect(mergeBlocked({ ...S, active: { entries: [{ id: CUSTOM, sets: [] }] } }, CUSTOM, BENCH)).toBe('Finish your current workout first')
    expect(mergeBlocked(S, CUSTOM, BENCH)).toBe(null)
    expect(() => mergeExercise(S, CUSTOM, CUSTOM)).toThrow()
    // a merge back into what was merged away is refused
    mergeExercise(S, CUSTOM, BENCH, { now: 1 })
    expect(mergeBlocked(S, BENCH, CUSTOM)).toBeTruthy()
  })

  test('Undo puts everything back and clears the record with a stamp', () => {
    const S = state()
    const was = clone(S)
    const { undo } = mergeExercise(S, CUSTOM, BENCH, { now: 1000 })
    undoMerge(S, undo, { now: 2000 })
    const { exMerged, workouts, ...rest } = S
    const { workouts: w0, ...rest0 } = was
    expect(rest).toEqual(rest0)
    expect(workouts.map(w => w.entries[0].id)).toEqual(w0.map(w => w.entries[0].id))
    expect(workouts[0]._ts).toBe(2000)
    expect(exMerged[CUSTOM]).toEqual({ into: null, _ts: 2000 })
    expect(mergedAway(S)).toBe(null)
  })
})

describe('a merge on one device, a workout on another', () => {
  test('the other copy’s workout against the source moves over when the copies meet', () => {
    const base = state()
    const phone = clone(base)
    const prev = clone(phone)
    mergeExercise(phone, CUSTOM, BENCH, { now: 5000 })
    stampChange(prev, phone, 5000)
    phone._ts = 5000
    // the tablet logged against the custom exercise before it heard of the merge
    const tablet = clone(base)
    tablet.workouts.push(wk('w9', '2026-09-12', CUSTOM, [set(80, 6)]))
    tablet._ts = 4000
    const merged = mergeStates(phone, tablet)
    expect(merged.workouts.find(w => w.id === 'w9').entries[0].id).toBe(BENCH)
    expect(merged.workouts.flatMap(w => w.entries.map(e => e.id)).includes(CUSTOM)).toBe(false)
    expect(merged.customEx.some(c => c.id === CUSTOM)).toBe(false)
    expect(merged.exMerged[CUSTOM].into).toBe(BENCH)
  })

  test('a code the other copy linked to the source moves over too', () => {
    const base = state()
    const phone = clone(base)
    const prev = clone(phone)
    mergeExercise(phone, CUSTOM, BENCH, { now: 5000 })
    stampChange(prev, phone, 5000)
    phone._ts = 5000
    // the tablet linked a machine code to the custom exercise before it heard of the merge
    const tablet = clone(base)
    tablet.machineCodes = { [CUSTOM]: ['t:A'], [BENCH]: ['t:B'] }
    tablet._ts = 6000
    const merged = mergeStates(phone, tablet)
    expect(merged.machineCodes[CUSTOM]).toBeUndefined()
    expect(merged.machineCodes[BENCH]).toEqual(['t:B', 't:A'])
  })

  test('a code unlinked from the target after the merge stays unlinked, a new one on the source moves', () => {
    const base = { ...state(), machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]] } }
    const phone = clone(base)
    let prev = clone(phone)
    mergeExercise(phone, CUSTOM, BENCH, { now: 5000 })
    stampChange(prev, phone, 5000)
    phone._ts = 5000
    expect(phone.machineCodes).toEqual({ [BENCH]: ['t:A'] })
    // the phone then unlinks t:A from the bench
    prev = clone(phone)
    phone.machineCodes = {}
    stampChange(prev, phone, 7000)
    phone._ts = 7000
    // the tablet, before it heard of the merge, still lists t:A on the source and links t:Z to it
    const tablet = clone(base)
    prev = clone(tablet)
    tablet.machineCodes = { [CUSTOM]: ['t:A', 't:Z'] }
    stampChange(prev, tablet, 6000)
    tablet._ts = 8000
    for (const merged of [mergeStates(phone, tablet), mergeStates(tablet, phone)]) {
      expect(merged.machineCodes[CUSTOM]).toBeUndefined()
      expect(merged.machineCodes[BENCH]).toEqual(['t:Z'])
    }
  })

  test('a code the source linked again before the target unlinked it stays off the target', () => {
    const base = { ...state(), machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]] } }
    const phone = clone(base)
    let prev = clone(phone)
    mergeExercise(phone, CUSTOM, BENCH, { now: 5000 })
    stampChange(prev, phone, 5000)
    phone._ts = 5000
    // the tablet, before it heard of the merge, unlinks t:A from the source and links it again
    const tablet = clone(base)
    prev = clone(tablet)
    tablet.machineCodes = {}
    stampChange(prev, tablet, 5500)
    prev = clone(tablet)
    tablet.machineCodes = { [CUSTOM]: ['t:A'] }
    stampChange(prev, tablet, 6000)
    tablet._ts = 6000
    // the phone then unlinks t:A from the bench
    prev = clone(phone)
    phone.machineCodes = {}
    stampChange(prev, phone, 7000)
    phone._ts = 7000
    for (const merged of [mergeStates(phone, tablet), mergeStates(tablet, phone)]) {
      expect(merged.machineCodes[CUSTOM]).toBeUndefined()
      expect(merged.machineCodes[BENCH] || []).toEqual([])
      // and the decision travels on: a copy that still lists t:A on the source does not bring it back
      expect(mergeStates(merged, tablet).machineCodes[BENCH] || []).toEqual([])
    }
  })

  test('a code the source linked again after the target unlinked it moves', () => {
    const S = { ...state(), exMerged: { [CUSTOM]: { into: BENCH, _ts: 5000 } }, machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 8000]], [BENCH]: [['t:A', -7000]] } }
    applyExerciseMerges(S)
    expect(S.machineCodes).toEqual({ [BENCH]: ['t:A'] })
    expect(S.machineCodeAt).toEqual({ [BENCH]: [['t:A', 8000]] })
  })

  test('Undo brings back the source\'s unlink records, so a stale link does not return', () => {
    const S = { ...state(), _ts: 8000, machineCodes: { [CUSTOM]: ['t:B'] }, machineCodeAt: { [CUSTOM]: [['t:A', -8000], ['t:B', 7000]] } }
    let prev = clone(S)
    const { undo } = mergeExercise(S, CUSTOM, BENCH, { now: 9000 })
    stampChange(prev, S, 9000)
    prev = clone(S)
    undoMerge(S, undo, { now: 10000 })
    stampChange(prev, S, 10000)
    S._ts = 10000
    expect(S.machineCodes).toEqual({ [CUSTOM]: ['t:B'] })
    expect(S.machineCodeAt[CUSTOM]).toContainEqual(['t:A', -8000])
    const stale = { ...state(), _ts: 1000, machineCodes: { [CUSTOM]: ['t:A', 't:B'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000], ['t:B', 1000]] } }
    expect(mergeStates(S, stale).machineCodes[CUSTOM]).toEqual(['t:B'])
  })

  test('a code both exercises have stays on the target when another device meets the merge', () => {
    for (const at of [undefined, { [CUSTOM]: [['t:A', 1000]], [BENCH]: [['t:A', 900]] }, { [CUSTOM]: [['t:A', -2000]], [BENCH]: [['t:A', 900]] }]) {
      const base = { ...state(), _ts: 2000, machineCodes: { ...(at?.[CUSTOM][0][1] < 0 ? {} : { [CUSTOM]: ['t:A'] }), [BENCH]: ['t:A'] }, ...(at ? { machineCodeAt: at } : {}) }
      const phone = clone(base)
      const prev = clone(phone)
      mergeExercise(phone, CUSTOM, BENCH, { now: 5000 })
      stampChange(prev, phone, 5000)
      phone._ts = 5000
      for (const merged of [mergeStates(phone, base), mergeStates(base, phone)]) {
        expect(merged.machineCodes).toEqual({ [BENCH]: ['t:A'] })
        expect(mergeStates(merged, base).machineCodes).toEqual({ [BENCH]: ['t:A'] })
      }
    }
  })

  test('Undo leaves machine codes linked since the merge alone', () => {
    const S = { ...state(), machineCodes: { [CUSTOM]: ['t:A'], [BENCH]: ['t:B'] } }
    const { undo } = mergeExercise(S, CUSTOM, BENCH, { now: 1000 })
    S.machineCodes = { ...S.machineCodes, [BENCH]: [...S.machineCodes[BENCH], 't:NEW'], '0150': ['t:OTHER'] }
    S.machineCodeAt = { ...S.machineCodeAt, '0150': [['t:OTHER', 1500]] }
    const prev = clone(S)
    undoMerge(S, undo, { now: 2000 })
    stampChange(prev, S, 2000)
    expect(S.machineCodes).toEqual({ [CUSTOM]: ['t:A'], [BENCH]: ['t:B', 't:NEW'], '0150': ['t:OTHER'] })
    expect(S.machineCodeAt['0150']).toEqual([['t:OTHER', 1500]])
  })

  // A change on one device, stamped the way the store does.
  const change = (S, now, fn) => { const prev = clone(S); fn(S); stampChange(prev, S, now); S._ts = now }
  const both = (a, b, check) => { for (const m of [mergeStates(a, b), mergeStates(b, a)]) check(m) }
  const shared = () => ({ ...state(), _ts: 2000, machineCodes: { [CUSTOM]: ['t:A'], [BENCH]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]], [BENCH]: [['t:A', 900]] } })

  test('an unlink from the source on a device that missed the merge leaves the target its own link', () => {
    const phone = shared(), tablet = shared(), stale = shared()
    change(phone, 5000, S => { mergeExercise(S, CUSTOM, BENCH, { now: 5000 }) })
    change(tablet, 6000, S => { S.machineCodes = { [BENCH]: ['t:A'] } })
    both(phone, tablet, merged => {
      expect(merged.machineCodes).toEqual({ [BENCH]: ['t:A'] })
      expect(mergeStates(merged, stale).machineCodes).toEqual({ [BENCH]: ['t:A'] })
    })
  })

  test('a code unlinked from the source before the merge is not brought to the target by a stale copy', () => {
    const base = { ...state(), _ts: 2000, machineCodeAt: { [CUSTOM]: [['t:A', -2000]] } }
    const stale = { ...state(), _ts: 1000, machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]] } }
    change(base, 5000, S => { mergeExercise(S, CUSTOM, BENCH, { now: 5000 }) })
    both(base, stale, merged => expect(merged.machineCodes || {}).toEqual({}))
  })

  test('a merge moves a link with the stamp it has, and Undo gives it back with it', () => {
    const S = { ...state(), _ts: 2000, machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]] } }
    const was = clone(S)
    let undo
    change(S, 5000, s => { undo = mergeExercise(s, CUSTOM, BENCH, { now: 5000 }).undo })
    expect(S.machineCodeAt).toEqual({ [BENCH]: [['t:A', 1000]] })
    const synced = clone(S)
    change(S, 6000, s => undoMerge(s, undo, { now: 6000 }))
    expect(S.machineCodes).toEqual({ [CUSTOM]: ['t:A'] })
    expect(S.machineCodeAt[CUSTOM]).toEqual([['t:A', 1000]])
    // on a device that had the merge, and on one that never heard of it
    both(S, synced, merged => expect(merged.machineCodes).toEqual({ [CUSTOM]: ['t:A'] }))
    both(S, was, merged => expect(merged.machineCodes).toEqual({ [CUSTOM]: ['t:A'] }))
  })

  test('merged and undone over and over, the code goes along each time', () => {
    const S = { ...state(), _ts: 2000, machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]] } }
    const first = clone(S)
    for (let now = 5000; now < 11000; now += 2000) {
      let undo
      change(S, now, s => { undo = mergeExercise(s, CUSTOM, BENCH, { now }).undo })
      both(S, first, merged => expect(merged.machineCodes).toEqual({ [BENCH]: ['t:A'] }))
      change(S, now + 1000, s => undoMerge(s, undo, { now: now + 1000 }))
      both(S, first, merged => expect(merged.machineCodes).toEqual({ [CUSTOM]: ['t:A'] }))
    }
  })

  test('Undo leaves a link made on the target again since the merge', () => {
    const S = { ...state(), _ts: 2000, machineCodes: { [CUSTOM]: ['t:A'] }, machineCodeAt: { [CUSTOM]: [['t:A', 1000]] } }
    let undo
    change(S, 5000, s => { undo = mergeExercise(s, CUSTOM, BENCH, { now: 5000 }).undo })
    const tablet = clone(S)
    change(tablet, 6000, s => { s.machineCodes = {} })
    change(tablet, 7000, s => { s.machineCodes = { [BENCH]: ['t:A'] } })
    const phone = mergeStates(S, tablet)
    change(phone, 8000, s => undoMerge(s, undo, { now: 8000 }))
    both(phone, tablet, merged => expect(merged.machineCodes[BENCH]).toEqual(['t:A']))
  })

  test('after Undo an unlink from the source does not reach a link the target gets', () => {
    const base = { ...state(), _ts: 8000, machineCodeAt: { [CUSTOM]: [['t:A', -8000]] } }
    const phone = clone(base), offline = clone(base)
    let undo
    change(phone, 9000, s => { undo = mergeExercise(s, CUSTOM, BENCH, { now: 9000 }).undo })
    const synced = clone(phone)
    change(phone, 10000, s => undoMerge(s, undo, { now: 10000 }))
    offline.machineCodes = { [BENCH]: ['t:A'] }
    offline.machineCodeAt = { ...offline.machineCodeAt, [BENCH]: [['t:A', 7000]] }
    for (const mine of [phone, mergeStates(phone, synced)]) both(mine, offline, merged => {
      expect(merged.machineCodes).toEqual({ [BENCH]: ['t:A'] })
      expect(merged.machineCodeAt[CUSTOM]).toEqual([['t:A', -8000]])
    })
  })

  test('applyExerciseMerges leaves a copy without merges alone', () => {
    const S = state()
    expect(applyExerciseMerges(S)).toBe(0)
    expect(S).toEqual(state())
  })

  test('the source codes join the target, and Undo puts them back', () => {
    const S = { ...state(), machineCodes: { [CUSTOM]: ['t:A', 't:B'], [BENCH]: ['t:B', 't:C'] } }
    registerCustom(S.customEx)
    const { undo } = mergeExercise(S, CUSTOM, BENCH, { now: 1000 })
    expect(S.machineCodes).toEqual({ [BENCH]: ['t:B', 't:C', 't:A'] })
    undoMerge(S, undo, { now: 2000 })
    expect(S.machineCodes).toEqual({ [CUSTOM]: ['t:A', 't:B'], [BENCH]: ['t:B', 't:C'] })
  })
})
