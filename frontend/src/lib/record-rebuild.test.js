import { describe, it, expect } from 'vitest'
import { recomputeTrophies } from './record-rebuild.js'
import { sessionPrs } from './finish-workout.js'
import { workoutAt } from './history.js'

// 0160 is a cable row (kept per gym below); 0285 a dumbbell curl (one history for every gym).
const CABLE = '0160'
const CURL = '0285'
const set = (w, r = 5) => ({ w, r, done: true })
const workout = (id, d, gym, entries, extra = {}) => ({
  id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'),
  ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' } } : {}),
  entries, prs: [], _ts: 1, ...extra,
})
const cable = w => ({ id: CABLE, sets: [set(w)] })
const curl = w => ({ id: CURL, sets: [set(w, 10)] })
const profiles = { equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }] }
const SPLIT = { [CABLE]: { split: true, _ts: 1 } }

// The old gym (a) was heavier on the cable row (90 kg) than the new one (b, 70 then 80 kg).
// The dumbbell curl is not split: 20 kg at a, then 18 kg at b is no record.
const base = () => ({
  ...profiles, activeEquipId: 'b', exGym: SPLIT,
  workouts: [
    workout('a1', '2026-10-01', 'a', [cable(90)]),
    workout('a2', '2026-10-02', 'a', [curl(20)]),
    workout('b1', '2026-10-03', 'b', [cable(70)]),
    workout('b2', '2026-10-07', 'b', [cable(80)]),
    workout('b3', '2026-10-08', 'b', [curl(18)]),
  ],
})
const byId = (S, id) => S.workouts.find(w => w.id === id)

describe('recomputeTrophies: trophies per gym (#69)', () => {
  it('awards the cable trophy at the new gym, where the lower weight is a record for that gym', () => {
    const r = recomputeTrophies(base(), 42)
    expect(byId(r, 'b2').prs).toEqual([CABLE])
    expect(byId(r, 'b2')._ts).toBe(42)
    expect(r.added).toContainEqual({ date: '2026-10-07', id: CABLE })
  })

  it('does not award the curl trophy at gym b: the curl is one history for every gym, and 18 kg is no record', () => {
    const r = recomputeTrophies(base(), 42)
    expect(byId(r, 'b3').prs).not.toContain(CURL)
    expect(r.added.some(x => x.id === CURL && x.date === '2026-10-08')).toBe(false)
  })

  it('takes a trophy back when the workout no longer earns it, and says so', () => {
    const S = base()
    S.workouts = S.workouts.map(w => (w.id === 'b3' ? { ...w, prs: [CURL] } : w))
    const r = recomputeTrophies(S, 42)
    expect(byId(r, 'b3').prs).toEqual([])
    expect(r.removed).toEqual([{ date: '2026-10-08', id: CURL }])
  })

  it('reads every workout, ignoring a stored recordSince: the oldest session keeps its trophy and is untouched', () => {
    const S = base()
    S.recordSince = '2026-10-03'
    S.workouts = S.workouts.map(w => (w.id === 'a1' ? { ...w, prs: [CABLE] } : w))
    const r = recomputeTrophies(S, 42)
    expect(byId(r, 'a1').prs).toEqual([CABLE])
    const plain = recomputeTrophies({ ...base(), workouts: S.workouts }, 42)
    expect(r.workouts).toEqual(plain.workouts)
  })

  it('is idempotent: a second run on its own result changes nothing and stamps nothing', () => {
    const once = recomputeTrophies(base(), 42)
    const twice = recomputeTrophies({ ...base(), workouts: once.workouts }, 99)
    expect(twice.added).toEqual([])
    expect(twice.removed).toEqual([])
    expect(twice.workouts).toEqual(once.workouts)
    expect(twice.workouts.every((w, i) => w === once.workouts[i])).toBe(true)
  })

  it('does not change the profile it reads', () => {
    const S = base()
    const before = JSON.stringify(S)
    recomputeTrophies(S, 42)
    expect(JSON.stringify(S)).toBe(before)
  })

  it('agrees with the finish summary of each workout, read at that workout\'s own gym', () => {
    const S = base()
    const r = recomputeTrophies(S, 42)
    for (const w of S.workouts) {
      const at = workoutAt(w)
      const earlier = S.workouts.filter(x => x !== w && workoutAt(x) < at)
      // The summary reads the running gym: the workout's own gym is the place it was done at.
      const summary = sessionPrs({ ...S, workouts: earlier, activeEquipId: w.gym?.id ?? null }, w.entries, w).prs
      expect([...byId(r, w.id).prs].sort()).toEqual([...summary].sort())
    }
  })
})
