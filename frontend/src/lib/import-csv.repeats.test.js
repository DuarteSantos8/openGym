import { describe, expect, it } from 'vitest'
import { workoutsCSV } from './export-csv.js'
import { parseWorkoutCSV } from './import-csv.js'

// #1689: the same exercise done again later in a workout (in another superset, or on its own
// after something else) was folded into its first entry, sets, notes and superset and all.
const HEAD = '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"'
const row = (ex, ss, note, no, w, r) => `"Upper","3 Feb 2026, 18:00","3 Feb 2026, 19:10","","${ex}",${ss},"${note}",${no},"normal",${w},${r},,,`

describe('a Hevy export repeating an exercise', () => {
  it('keeps the lift of two supersets as two entries, each in its own superset', () => {
    const csv = [HEAD,
      row('Bench Press (Barbell)', 0, 'heavy', 0, 80, 5), row('Bent Over Row (Barbell)', 0, '', 0, 60, 8),
      row('Bench Press (Barbell)', 0, 'heavy', 1, 80, 5), row('Bent Over Row (Barbell)', 0, '', 1, 60, 8),
      row('Bench Press (Barbell)', 1, 'light', 0, 50, 12), row('Lateral Raise (Dumbbell)', 1, '', 0, 10, 15),
      row('Bench Press (Barbell)', 1, 'light', 1, 50, 12), row('Lateral Raise (Dumbbell)', 1, '', 1, 10, 15),
    ].join('\n')
    const [w] = parseWorkoutCSV(csv, { unit: 'kg' }).workouts
    expect(w.entries).toHaveLength(4)
    const [b1, row1, b2, raise] = w.entries
    expect(b1.id).toBe(b2.id)
    expect(b1.sets.map(s => s.w)).toEqual([80, 80])
    expect(b2.sets.map(s => s.w)).toEqual([50, 50])
    expect(b1.note).toBe('heavy')
    expect(b2.note).toBe('light')
    expect(row1.sg).toBe(b1.sg)
    expect(raise.sg).toBe(b2.sg)
    expect(b1.sg).not.toBe(b2.sg)
    expect(w.vol).toBe(2 * 80 * 5 + 2 * 60 * 8 + 2 * 50 * 12 + 2 * 10 * 15)
  })

  it('starts a new entry when the set index starts over, without a superset', () => {
    const csv = [HEAD,
      row('Bench Press (Barbell)', '', '', 0, 80, 5), row('Bench Press (Barbell)', '', '', 1, 80, 5),
      row('Bent Over Row (Barbell)', '', '', 0, 60, 8),
      row('Bench Press (Barbell)', '', '', 0, 60, 10),
    ].join('\n')
    const [w] = parseWorkoutCSV(csv, { unit: 'kg' }).workouts
    expect(w.entries.map(e => e.sets.length)).toEqual([2, 1, 1])
    expect(w.entries[2].sets[0].w).toBe(60)
  })

  it('still keeps one entry for a lift done once', () => {
    const csv = [HEAD, row('Bench Press (Barbell)', '', '', 0, 80, 5), row('Bench Press (Barbell)', '', '', 1, 80, 5), row('Bench Press (Barbell)', '', '', 2, 80, 4)].join('\n')
    const [w] = parseWorkoutCSV(csv, { unit: 'kg' }).workouts
    expect(w.entries).toHaveLength(1)
    expect(w.entries[0].sets).toHaveLength(3)
  })
})

describe('our own CSV with a repeated exercise', () => {
  const S = { unit: 'kg', workouts: [{ id: 'w', d: '2026-11-01', start: 0, end: 0, name: 'Push', entries: [
    { id: '0025', sg: 'a', note: 'heavy', sets: [{ w: 80, r: 5, done: true }] },
    { id: '0027', sg: 'a', sets: [{ w: 60, r: 8, done: true }] },
    { id: '0025', note: 'back-off', sets: [{ w: 60, r: 10, done: true }, { w: 60, r: 10, done: true }] },
    { id: '0336', target: { mode: 'reps', side: true }, sets: [
      { w: 12, r: 20, done: true, sides: { L: { w: 12, r: 10, done: true }, R: { w: 12, r: 10, done: true } } },
    ] },
    { id: '0025', sets: [{ w: 40, r: 15, done: true, type: 'dropset', drops: [{ w: 30, r: 10 }] }] },
  ] }] }

  it('comes back as the same entries after a round trip', () => {
    const [w] = parseWorkoutCSV(workoutsCSV(S), { unit: 'kg' }).workouts
    expect(w.entries.map(e => [e.id, e.sets.length])).toEqual([['0025', 1], ['0027', 1], ['0025', 2], ['0336', 1], ['0025', 1]])
    expect(w.entries[0].note).toBe('heavy')
    expect(w.entries[2].note).toBe('back-off')
    expect(w.entries[0].sg).toBe(w.entries[1].sg)
    expect(w.entries[2].sg).toBeUndefined()
    expect(w.entries[3].sets[0].sides.R.r).toBe(10)
    expect(w.entries[4].sets[0].drops).toEqual([{ w: 30, r: 10 }])
  })
})
