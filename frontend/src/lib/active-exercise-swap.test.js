import { describe, expect, it } from 'vitest'
import { swapActiveExercise, setsCarryTo, relabelActiveExercise } from './active-exercise-swap.js'

const entry = (id, { sg, done = false, target, sets } = {}) => ({
  id,
  ...(sg ? { sg } : {}),
  target: target || { mode: 'reps', sets: 1, reps: 5, weight: 40 },
  sets: sets || [{ w: 40, r: 5, done }]
})

const replacement = () => entry('incline', {
  target: { mode: 'reps', sets: 2, reps: 8, weight: 32.5, note: 'Keep elbows tucked.', intensifier: { type: 'dropset', count: 1, pct: 20 } },
  sets: [{ w: 32.5, r: 8, done: false }, { w: 32.5, r: 8, done: false }]
})

describe('safe active exercise swap', () => {
  it('replaces only the selected duplicate occurrence and preserves its group and replacement metadata', () => {
    const first = entry('bench', { sg: 'pair' })
    const selected = entry('bench', { sg: 'pair' })
    selected.occurrenceId = 'bench#2'
    selected.provenance = { routineIndex: 4 }
    const unrelated = entry('row')
    const active = { cur: 1, entries: [first, selected, unrelated] }
    const next = replacement()

    expect(swapActiveExercise(active, 1, next)).toEqual({ inserted: false, index: 1 })
    expect(active.entries.map(value => value.id)).toEqual(['bench', 'incline', 'row'])
    expect(active.entries[0]).toBe(first)
    expect(active.entries[2]).toBe(unrelated)
    expect(active.entries[1]).toEqual({
      ...next,
      occurrenceId: 'bench#2',
      provenance: { routineIndex: 4 },
      sg: 'pair',
      swapFrom: ['bench']
    })
    expect(active.cur).toBe(1)
  })

  it('fails closed before a logged standalone occurrence is explicitly confirmed', () => {
    const logged = entry('bench', { sets: [{ w: 42.5, r: 7, done: true, rir: 1 }] })
    const active = { cur: 0, entries: [logged, entry('row')] }

    expect(swapActiveExercise(active, 0, replacement())).toEqual({ needsConfirmation: true, grouped: false, index: 0 })
    expect(active.entries).toEqual([logged, active.entries[1]])
    expect(active.cur).toBe(0)
  })

  it('preserves a confirmed logged occurrence and inserts the replacement after it', () => {
    const logged = entry('bench', { sets: [{ w: 42.5, r: 7, done: true, rir: 1 }] })
    const unrelated = entry('row')
    const active = { cur: 0, entries: [logged, unrelated] }

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })).toEqual({ inserted: true, index: 1 })
    expect(active.entries[0]).toBe(logged)
    expect(active.entries[0].sets[0]).toEqual({ w: 42.5, r: 7, done: true, rir: 1 })
    expect(active.entries[1].id).toBe('incline')
    expect(active.entries[2]).toBe(unrelated)
    expect(active.cur).toBe(1)
  })

  it('requires an explicit grouped disposition before changing a logged group member', () => {
    const active = { cur: 0, entries: [entry('bench', { sg: 'pair', done: true }), entry('row', { sg: 'pair' }), entry('curl')] }
    const before = [...active.entries]

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true }))
      .toEqual({ needsConfirmation: true, grouped: true, index: 0 })
    expect(active.entries).toEqual(before)
  })

  it.each([
    ['keep', ['bench', 'incline', 'row', 'curl'], ['pair', 'pair', 'pair', undefined], 1],
    ['detach', ['bench', 'row', 'incline', 'curl'], ['pair', 'pair', undefined, undefined], 2]
  ])('%s confirmation preserves logged group data and unrelated entries', (groupDisposition, ids, groups, cursor) => {
    const logged = entry('bench', { sg: 'pair', sets: [{ w: 45, r: 6, done: true }] })
    const partner = entry('row', { sg: 'pair' })
    const unrelated = entry('curl')
    const active = { cur: 0, entries: [logged, partner, unrelated] }

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true, groupDisposition }))
      .toEqual({ inserted: true, index: cursor })
    expect(active.entries.map(value => value.id)).toEqual(ids)
    expect(active.entries.map(value => value.sg)).toEqual(groups)
    expect(active.entries[0]).toBe(logged)
    expect(active.entries.includes(partner)).toBe(true)
    expect(active.entries.at(-1)).toBe(unrelated)
    expect(active.cur).toBe(cursor)
  })

  it('treats a half-finished unilateral set (L done, R open) as logged work', () => {
    const halfDone = entry('lunge', {
      target: { mode: 'reps', sets: 2, reps: 16, weight: 20, side: true },
      sets: [{
        w: 20, r: 16, done: false,
        sides: { L: { w: 20, r: 8, done: true }, R: { w: 20, r: 8, done: false } },
      }],
    })
    const active = { cur: 0, entries: [halfDone, entry('row')] }

    expect(swapActiveExercise(active, 0, replacement())).toEqual({ needsConfirmation: true, grouped: false, index: 0 })
    expect(active.entries[0]).toBe(halfDone)

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })).toEqual({ inserted: true, index: 1 })
    expect(active.entries[0]).toBe(halfDone)
    expect(active.entries[0].sets[0].sides.L.done).toBe(true)
    expect(active.entries[1].id).toBe('incline')
    expect(active.cur).toBe(1)
  })

  it('remembers what the slot was, across a chain of swaps', () => {
    const active = { cur: 0, entries: [entry('bench')] }
    swapActiveExercise(active, 0, entry('incline'))
    expect(active.entries[0].swapFrom).toEqual(['bench'])
    swapActiveExercise(active, 0, entry('fly'))
    expect(active.entries[0].swapFrom).toEqual(['bench', 'incline'])
  })

  it('does not mark the inserted replacement as replacing a logged original, which stays in the workout', () => {
    const active = { cur: 0, entries: [entry('bench', { sets: [{ w: 40, r: 5, done: true }] })] }
    swapActiveExercise(active, 0, entry('incline'), { loggedConfirmed: true })
    expect(active.entries.map(e => e.id)).toEqual(['bench', 'incline'])
    expect(active.entries[1].swapFrom).toBeUndefined()
  })
})

// Logged on the wrong exercise: deadlift first, RDL second, each with the other's numbers.
describe('moving logged sets to the exercise that was actually done', () => {
  const DEADLIFT = '0032', RDL = '0085', PULLUP = '0652', ASSISTED = '0017', PULLDOWN = '0198'
  const lift = (id, target = {}) => ({ id, target: { mode: 'reps', sets: 3, reps: 5, weight: 100, ...target } })

  it('carries rows between exercises that read them the same way', () => {
    expect(setsCarryTo(lift(DEADLIFT), lift(RDL))).toBe(true)
    expect(setsCarryTo(lift(PULLUP), lift(PULLUP, { bodyweight: true }))).toBe(true)
  })

  it.each([
    ['reps to a timed hold', lift(DEADLIFT), lift(RDL, { mode: 'time', sec: 30 })],
    ['total load to added weight', lift(PULLDOWN), lift(PULLUP)],
    ['load to assistance', lift(PULLDOWN), lift(ASSISTED)],
    ['both sides to per side', lift(RDL), lift(RDL, { side: true })],
  ])('refuses %s', (_, from, to) => {
    expect(setsCarryTo(from, to)).toBe(false)
  })

  it('relabels the occurrence in place and keeps every row exactly as logged', () => {
    const rows = [
      { w: 60, r: 5, done: true, phase: 'warmup' },
      { w: 140, r: 5, done: true, rir: 1, sid: 'w1', media: [{ id: 'v1' }], note: 'grip slipped', tag: 'pr' },
      { w: 140, r: 5, done: true, sid: 'w2' },
      { w: 140, r: 5, done: false },
    ]
    const wrong = {
      ...lift(RDL, { sets: 4, reps: 12, weight: 80 }),
      sets: rows,
      sg: 'pair', rid: 'legs', note: 'felt strong', notePin: true, noProg: true, occurrenceId: 'rdl#1',
      sessionTarget: { id: 'coach-1', by: 'Coach' },
      plan: { kind: 'progress', policy: 'double' },
      planned: { sets: 4, reps: 12 }, carried: true, muscleSnapshot: { hams: 1 }, n: 'Old name',
      brand: 'gym-a', topW: 80,
    }
    const other = lift(DEADLIFT)
    const active = { cur: 1, entries: [other, wrong] }
    const actual = { id: DEADLIFT, target: { mode: 'reps', sets: 5, reps: 5, weight: 140 }, plan: { kind: 'progress', policy: 'linear' }, sets: [] }

    expect(relabelActiveExercise(active, 1, actual)).toEqual({ relabelled: true, index: 1 })
    const fixed = active.entries[1]
    expect(active.entries[0]).toBe(other)
    expect(fixed.id).toBe(DEADLIFT)
    expect(fixed.sets).toBe(rows)
    // The deadlift's own prescription, set count included: progression reads the rows against it.
    expect(fixed.target).toEqual({ mode: 'reps', sets: 5, reps: 5, weight: 140 })
    expect(fixed.plan).toEqual({ kind: 'progress', policy: 'linear' })
    // What was done and written today stays with it.
    expect(fixed).toMatchObject({ sg: 'pair', rid: 'legs', note: 'felt strong', notePin: true, noProg: true, occurrenceId: 'rdl#1', sessionTarget: { id: 'coach-1', by: 'Coach' } })
    // What described the Romanian deadlift goes.
    for (const key of ['planned', 'carried', 'muscleSnapshot', 'n', 'brand', 'topW']) {
      expect(fixed, key).not.toHaveProperty(key)
    }
    expect(active.cur).toBe(1)
  })

  it('takes what the replacement says about itself: its plan stamp, muscles and gym brand', () => {
    const wrong = { ...lift(RDL), sets: [{ w: 140, r: 5, done: true }], planned: { sets: 3, reps: 12 }, brand: 'old', muscleSnapshot: { hams: 1 } }
    const active = { cur: 0, entries: [wrong] }
    const actual = {
      id: DEADLIFT, target: { mode: 'reps', sets: 3, reps: 5, weight: 140 }, sets: [],
      planned: { sets: 3, reps: 5, weight: 140 }, brand: 'Eleiko', muscleSnapshot: { glutes: 1 },
    }
    relabelActiveExercise(active, 0, actual)
    expect(active.entries[0]).toMatchObject({ planned: { sets: 3, reps: 5, weight: 140 }, brand: 'Eleiko', muscleSnapshot: { glutes: 1 } })
  })

  it('refuses rows with bands when the bands would change from help to resistance', () => {
    const BAND_PULLUP = '0970' // band assisted pull-up: the band helps, though no machine
    const banded = id => ({ ...lift(id, { weight: 0 }), sets: [{ w: 0, r: 8, done: true, bands: ['b-red'] }] })
    const plain = id => ({ ...lift(id, { weight: 0 }), sets: [{ w: 0, r: 8, done: true }] })
    expect(setsCarryTo(banded(BAND_PULLUP), lift(PULLUP, { weight: 0 }))).toBe(false)
    expect(setsCarryTo(banded(PULLUP), lift(BAND_PULLUP, { weight: 0 }))).toBe(false)
    // no band in the rows: nothing to read differently
    expect(setsCarryTo(plain(BAND_PULLUP), lift(PULLUP, { weight: 0 }))).toBe(true)
    // the same meaning on both sides still carries
    expect(setsCarryTo(banded(PULLUP), lift(PULLUP, { weight: 0, bodyweight: true }))).toBe(true)
  })

  it('refuses a dumbbell weight whose meaning would change', () => {
    const each = { ...lift(RDL, { dbLoad: 'each' }), sets: [{ w: 30, r: 10, done: true }] }
    expect(setsCarryTo(each, lift(DEADLIFT))).toBe(false)
    expect(setsCarryTo(each, lift(DEADLIFT, { dbLoad: 'total' }))).toBe(false)
    expect(setsCarryTo(each, lift(DEADLIFT, { dbLoad: 'each' }))).toBe(true)
  })

  it('changes nothing when the rows would not carry over', () => {
    const logged = { ...lift(PULLDOWN), sets: [{ w: 50, r: 8, done: true }] }
    const active = { cur: 0, entries: [logged] }
    expect(relabelActiveExercise(active, 0, { ...lift(ASSISTED), sets: [] })).toBeNull()
    expect(active.entries[0]).toBe(logged)
  })
})
