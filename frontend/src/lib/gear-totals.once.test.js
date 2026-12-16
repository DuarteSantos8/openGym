import { describe, expect, it } from 'vitest'
import { gearTotals, gearSummary } from './gear-totals.js'
import { withActivity, overlapsWorkout } from './activities.js'

// Gear life, each session once. A run the watch saved and the same run logged as a workout are one
// session: the sums count it once. It is the same session when at least half of the activity lies
// inside the workout, which is narrower than the any-overlap rule that keeps a health import out and
// the period goals honest (lib/activities.js overlapsWorkout, left as it is). Distance and time stay
// two separate counts, and neither is ever worked out from the other.
const at = (d, h = 7, m = 0) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()
const done = o => ({ ...o, done: true })
const DAY = '2026-11-06'
// A workout from 07:00 for `mins` minutes, linked to `gear` when given.
const wo = (id, entries, mins, gear, h = 7, m = 0, d = DAY) => ({ id, d, start: at(d, h, m), end: at(d, h, m) + mins * 60000, entries, ...(gear ? { gear } : {}) })
const act = (min, km, gear, h = 7, m = 0, extra = {}) => ({ d: DAY, sport: 'run', min, ...(km ? { km } : {}), at: at(DAY, h, m), ...(gear ? { gear } : {}), src: 'hc', _ts: 1, ...extra })
const treadmill = (min, km) => [{ id: '0685', sets: [done({ min, km })] }]
const lift = () => [{ id: '0025', sets: [done({ w: 100, r: 5 })] }]
const profile = (activities, workouts, extra = {}) => ({
  unit: 'kg',
  gear: { road: { name: 'Road shoes', kind: 'shoes', startKm: 100, lifeKm: 700, startMin: 600, lifeMin: 6000, _ts: 1 }, bike: { name: 'Road bike', kind: 'bike', _ts: 1 }, ...(extra.gear || {}) },
  activities, workouts,
})

describe('one session recorded twice', () => {
  it('a watch run over the same run logged as a workout, in the same shoes, counts once', () => {
    const S = profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 4, min: 35, n: 1 })
    expect(gearSummary(S)[0]).toMatchObject({ id: 'road', km: 104, min: 635, n: 1 })
  })
  it('the same when the activity is the one that started first or lasted longer', () => {
    const S = profile({ a1: act(60, 5, 'road', 6, 50) }, [wo('w1', treadmill(30, 4.5), 30, 'road', 7, 5)])
    expect(gearTotals(S).road).toEqual({ km: 4.5, min: 30, n: 1 })
  })
  it('several activities over one workout add nothing for what the workout already counts', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 0), a2: act(15, 2, 'road', 7, 20) }, [wo('w1', treadmill(35, 5), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 5, min: 35, n: 1 })
  })
  it('only what the workout leaves out comes from the activity: a lift has no distance, the run beside it does', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 0) }, [wo('w1', lift(), 60, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 3, min: 60, n: 1 })
  })
  it('a timer left running adds no time, so the activity keeps its minutes; the distance is counted once', () => {
    const S = profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 600, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 4, min: 35, n: 1 })
  })
  it('counts the minutes once even when neither record has a distance', () => {
    const S = profile({ a1: act(30, 0, 'road', 7, 0, { sport: 'yoga' }) }, [wo('w1', lift(), 45, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 0, min: 45, n: 1 })
  })
})

describe('what is not the same session', () => {
  it('an activity next to a workout, ending as it starts, is its own session', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 35) }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 7, min: 55, n: 2 })
  })
  it('an activity over a workout that is linked to other gear, or to none, counts in full for its own gear', () => {
    const over = (gear) => profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 35, gear)])
    expect(gearTotals(over('bike')).road).toEqual({ km: 4.1, min: 35, n: 1 })
    expect(gearTotals(over('bike')).bike).toEqual({ km: 4, min: 35, n: 1 })
    expect(gearTotals(over(null)).road).toEqual({ km: 4.1, min: 35, n: 1 })
    expect(gearTotals(over(null)).bike).toBeUndefined()
  })
  it('an activity with no start time cannot be placed over a workout, so it counts as it always did', () => {
    const noStart = { d: DAY, sport: 'run', min: 35, km: 4.1, gear: 'road', src: 'manual', _ts: 1 }
    const S = profile({ a1: noStart }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 8.1, min: 70, n: 2 })
  })
  it('two workouts, or two activities, over each other are what the person logged: nothing is merged', () => {
    const W = profile({}, [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 7, 10)])
    expect(gearTotals(W).road).toEqual({ km: 8, min: 60, n: 2 })
    const A = profile({ a1: act(30, 4, 'road', 7, 0), a2: act(30, 4, 'road', 7, 10, { src: 'import' }) }, [])
    expect(gearTotals(A).road).toEqual({ km: 8, min: 60, n: 2 })
  })
})

// An activity is the workout only when at least half of the ACTIVITY's own length lies inside one
// workout's span. Any overlap at all is the rule that keeps a health import out and the period
// goals honest (lib/activities.js overlapsWorkout); for the gear it would make a run that starts as
// a lift ends lose its minutes and its session.
describe('the same session only when half of the activity lies inside the workout', () => {
  const road = S => gearTotals(S).road
  // A one-hour treadmill run, 7:00 to 8:00, 8 km, in the road shoes.
  const hour = () => [wo('w1', treadmill(60, 8), 60, 'road')]
  // What the run counts for the shoes when it is a session of its own.
  const apart = { km: 8 + 6, min: 60 + 40, n: 2 }
  const same = { km: 8, min: 60, n: 1 }

  it('an activity wholly inside the workout is the workout', () => {
    expect(road(profile({ a1: act(40, 6, 'road', 7, 10) }, hour()))).toEqual(same)
  })
  it('exactly half of it inside is still the workout, at either end', () => {
    expect(road(profile({ a1: act(40, 6, 'road', 7, 40) }, hour()))).toEqual(same)   // 7:40 to 8:20: 20 of 40 minutes inside
    expect(road(profile({ a1: act(40, 6, 'road', 6, 40) }, hour()))).toEqual(same)   // 6:40 to 7:20: 20 of 40 minutes inside
  })
  it('one that only touches it, ending as it starts or starting as it ends, has nothing inside', () => {
    expect(road(profile({ a1: act(40, 6, 'road', 6, 20) }, hour()))).toEqual(apart)  // 6:20 to 7:00
    expect(road(profile({ a1: act(40, 6, 'road', 8, 0) }, hour()))).toEqual(apart)    // 8:00 to 8:40
  })
  it('a minute under half is a session of its own, with all its distance and time, at either end', () => {
    expect(road(profile({ a1: act(40, 6, 'road', 7, 41) }, hour()))).toEqual(apart)   // 7:41 to 8:21: 19 of 40 inside
    expect(road(profile({ a1: act(40, 6, 'road', 6, 39) }, hour()))).toEqual(apart)   // 6:39 to 7:19: 19 of 40 inside
  })
  it('and so is one a millisecond under half', () => {
    const late = act(40, 6, 'road', 7, 40, { at: at(DAY, 7, 40) + 1 })
    expect(road(profile({ a1: late }, hour()))).toEqual(apart)
  })
  it('an activity that runs past both ends of the workout is the workout only when the workout is half of it', () => {
    const half = () => [wo('w1', treadmill(30, 4), 30, 'road')]                       // 7:00 to 7:30
    expect(road(profile({ a1: act(60, 8, 'road', 6, 45) }, half()))).toEqual({ km: 4, min: 30, n: 1 })          // 6:45 to 7:45: the workout is half of it
    expect(road(profile({ a1: act(90, 12, 'road', 6, 30) }, half()))).toEqual({ km: 4 + 12, min: 30 + 90, n: 2 }) // 6:30 to 8:00: a third
  })
  it('the run after the lift, 18:00 to 19:00 then 18:50 to 19:30, is a session of its own: its 40 minutes and its session count', () => {
    const lifted = wo('w1', lift(), 60, 'road', 18, 0)
    const ran = act(40, 6, 'road', 18, 50)
    expect(road(profile({}, [lifted]))).toEqual({ km: 0, min: 60, n: 1 })
    expect(road(profile({ a1: ran }, []))).toEqual({ km: 6, min: 40, n: 1 })
    const both = profile({ a1: ran }, [lifted])
    expect(road(both)).toEqual({ km: 6, min: 100, n: 2 })
    expect(gearSummary(both)[0]).toMatchObject({ id: 'road', km: 106, min: 700, n: 2 })
  })
  it('the same run after a treadmill session keeps its distance too', () => {
    expect(road(profile({ a1: act(40, 6, 'road', 7, 50) }, hour()))).toEqual(apart)
  })
  it('the half has to lie inside ONE workout: two workouts that share an activity between them do not add up', () => {
    const two = () => [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 7, 30)]   // 7:00 to 7:30, 7:30 to 8:00
    // 7:10 to 8:30, 80 minutes: 20 inside the first, 30 inside the second, neither is the 40 it takes.
    expect(road(profile({ a1: act(80, 20, 'road', 7, 10) }, two()))).toEqual({ km: 4 + 4 + 20, min: 30 + 30 + 80, n: 3 })
    // 7:15 to 8:15, 60 minutes: 15 inside the first, 30 inside the second, which is half of it: that one.
    expect(road(profile({ a1: act(60, 9, 'road', 7, 15) }, two()))).toEqual({ km: 8, min: 60, n: 2 })
  })
  it('the distance and the time are each left out only against a workout the activity is the same session as', () => {
    // A lift 7:00 to 8:00 (no distance) and a treadmill run 8:00 to 8:30 (4 km). The activity, 7:35 to
    // 8:15, has 25 minutes inside the lift (the workout it is) and 15 inside the run (not it): the
    // lift counts no distance, so the activity's 6 km stand; the lift counts the time, so its 40 minutes do not.
    const S = profile({ a1: act(40, 6, 'road', 7, 35) }, [wo('w1', lift(), 60, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 8, 0)])
    expect(road(S)).toEqual({ km: 4 + 6, min: 60 + 30, n: 2 })
  })
  it('workouts linked to other gear, or none, never hold an activity', () => {
    const other = gear => [wo('w1', treadmill(60, 8), 60, gear)]
    expect(road(profile({ a1: act(40, 6, 'road', 7, 10) }, other('bike')))).toEqual({ km: 6, min: 40, n: 1 })
    expect(road(profile({ a1: act(40, 6, 'road', 7, 10) }, other(null)))).toEqual({ km: 6, min: 40, n: 1 })
  })
})

// What was not measurable before is not measured now: with no length to take half of, or no span to
// lie inside, the rule is overlapsWorkout's, as it was.
describe('with nothing to take half of, any overlap still joins them, as before', () => {
  const road = S => gearTotals(S).road
  it('an activity with no duration is no activity: it counts nothing, in or out of a workout', () => {
    const W = [wo('w1', treadmill(35, 4), 35, 'road')]
    const zero = act(0, 5, 'road', 7, 10)
    const missing = (({ min, ...rest }) => rest)(act(30, 5, 'road', 7, 10))
    for (const broken of [zero, missing, { ...act(30, 5, 'road', 7, 10), min: 'soon' }]) {
      expect(road(profile({ a1: broken }, W))).toEqual({ km: 4, min: 35, n: 1 })
      expect(road(profile({ a1: broken }, []))).toBeUndefined()
    }
  })
  // A workout with a start and no usable end: it is a moment, and an activity that runs over that
  // moment is the workout (the start strictly inside it), one that starts at it or after is not.
  const open = end => ({ id: 'w1', d: DAY, start: at(DAY, 7, 0), ...(end === undefined ? {} : { end }), entries: treadmill(35, 4), gear: 'road' })
  for (const [label, end] of [['no end', undefined], ['an end that is not a number', 'later'], ['an end of 0', 0], ['an end at its start', at(DAY, 7, 0)]]) {
    it(`a workout with ${label} holds the activity that runs over its start`, () => {
      // 6:50 to 7:30 over the moment 7:00: no session of its own, no distance the workout counts; the
      // workout has no length, so the activity's own minutes are the time.
      expect(road(profile({ a1: act(40, 4.1, 'road', 6, 50) }, [open(end)]))).toEqual({ km: 4, min: 40, n: 1 })
      // 7:00 to 7:40 starts at it: apart.
      expect(road(profile({ a1: act(40, 4.1, 'road', 7, 0) }, [open(end)]))).toEqual({ km: 4 + 4.1, min: 40, n: 2 })
      // Wholly before it.
      expect(road(profile({ a1: act(40, 4.1, 'road', 6, 0) }, [open(end)]))).toEqual({ km: 4 + 4.1, min: 40, n: 2 })
    })
  }
  it('a workout with no start cannot hold anything', () => {
    const W = [{ id: 'w1', d: DAY, end: at(DAY, 8, 0), entries: treadmill(35, 4), gear: 'road' }]
    expect(road(profile({ a1: act(40, 6, 'road', 7, 10) }, W))).toEqual({ km: 4 + 6, min: 40, n: 2 })
  })
  it('never joins what overlapsWorkout keeps apart, and agrees with it wherever there is no span to measure', () => {
    // Every start from 6:00 to 8:30 in five-minute steps, for activities of 10 to 120 minutes, over
    // a workout of an hour and over the odd ones: the gear is never wider than the overlap rule.
    const lifts = [wo('w1', lift(), 60, 'road'), open(undefined), open(0), open(at(DAY, 7, 0)), open(at(DAY, 6, 30))]
    for (const w of lifts) {
      for (let start = at(DAY, 6, 0); start <= at(DAY, 8, 30); start += 5 * 60000) {
        for (const min of [10, 40, 60, 120]) {
          const a = act(min, 0, 'road', 7, 0, { at: start })
          const S = profile({ a1: a }, [w])
          const overlaps = overlapsWorkout(S, start, start + min * 60000)
          const sessions = gearTotals(S).road.n
          const usable = Number(w.end) > Number(w.start)
          if (!overlaps) expect(sessions, `${min} min at ${new Date(start).toTimeString().slice(0, 5)}`).toBe(2)
          if (!usable) expect(sessions === 1, `${min} min at ${new Date(start).toTimeString().slice(0, 5)}, no span`).toBe(overlaps)
        }
      }
    }
  })
})

describe('the sums follow the sessions when one is edited or removed', () => {
  const S0 = () => profile({ a1: act(35, 4.1, 'road', 7, 2), a2: act(50, 10, 'road', 9, 0) }, [wo('w1', treadmill(35, 4), 35, 'road')])
  const totals = S => gearTotals(S).road
  it('removing the workout makes the activity over it count again; removing the activity leaves the workout', () => {
    const S = S0()
    expect(totals(S)).toEqual({ km: 14, min: 85, n: 2 })
    expect(totals({ ...S, workouts: [] })).toEqual({ km: 14.1, min: 85, n: 2 })
    expect(totals({ ...S, activities: withActivity(S.activities, 'a1', null, 5) })).toEqual({ km: 14, min: 85, n: 2 })
  })
  it('removing an activity drops its distance and its time from the gear', () => {
    const S = S0()
    const T = totals({ ...S, activities: withActivity(S.activities, 'a2', null, 5) })
    expect(T).toEqual({ km: 4, min: 35, n: 1 })
  })
  it('editing an activity changes the total: its distance, its minutes, and the gear it is linked to', () => {
    const S = S0()
    const a2 = S.activities.a2
    expect(totals({ ...S, activities: withActivity(S.activities, 'a2', { ...a2, km: 12 }, 5) })).toEqual({ km: 16, min: 85, n: 2 })
    expect(totals({ ...S, activities: withActivity(S.activities, 'a2', { ...a2, min: 80 }, 5) })).toEqual({ km: 14, min: 115, n: 2 })
    const moved = { ...S, activities: withActivity(S.activities, 'a2', { ...a2, gear: 'bike' }, 5) }
    expect(totals(moved)).toEqual({ km: 4, min: 35, n: 1 })
    expect(gearTotals(moved).bike).toEqual({ km: 10, min: 50, n: 1 })
  })
  it('editing a workout changes the total: its length, its distance, and the gear it is linked to', () => {
    const S = S0()
    const longer = { ...S, workouts: [wo('w1', treadmill(35, 6), 50, 'road')] }
    expect(totals(longer)).toEqual({ km: 16, min: 100, n: 2 })
    const unlinked = { ...S, workouts: [{ ...S.workouts[0], gear: undefined }] }
    expect(totals(unlinked)).toEqual({ km: 14.1, min: 85, n: 2 })
    // A workout that now runs over the second activity takes its place there.
    const later = { ...S, workouts: [wo('w1', treadmill(50, 9), 50, 'road', 9, 0)] }
    expect(totals(later)).toEqual({ km: 13.1, min: 85, n: 2 })
  })
})

describe('distance and time are never made from one another', () => {
  it('time without distance adds no distance, and distance with a runaway timer adds no time', () => {
    const S = profile({ s: act(45, 0, 'road', 7, 0, { sport: 'swim' }) }, [wo('w', treadmill(20, 3), 600, 'road', 12, 0)])
    expect(gearTotals(S).road).toEqual({ km: 3, min: 45, n: 2 })
  })
  it('a piece with an hours life only is counted in distance as well, and the two lives are separate', () => {
    const S = { gear: { belt: { name: 'Treadmill belt', kind: 'other', lifeMin: 6000, _ts: 1 } }, activities: { a: act(60, 10, 'belt') }, workouts: [] }
    const [row] = gearSummary(S)
    expect(row).toMatchObject({ id: 'belt', km: 10, min: 60, lifeMin: 6000 })
    expect(row).not.toHaveProperty('lifeKm')
  })
})
