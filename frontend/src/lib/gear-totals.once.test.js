import { describe, expect, it } from 'vitest'
import { gearTotals, gearSummary } from './gear-totals.js'
import { withActivity, overlapsWorkout } from './activities.js'

// Gear life, each session once. A run the watch saved and the same run logged as a workout are one
// session: the sums count it once. It is the same session when at least half of the SHORTER of the
// two lies inside the other, which is narrower than the any-overlap rule that keeps a health import
// out and the period goals honest (lib/activities.js overlapsWorkout, left as it is). The gear gets
// the larger distance and the longer time of the records that are one session, each count on its
// own, so a watch run that saw more than an app timer started late or stopped early is not cut down
// to it. Distance and time stay two separate counts, and neither is ever worked out from the other.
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
    // The watch saw 100 m more than the app: the larger distance stands, and it stands once.
    const S = profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 4.1, min: 35, n: 1 })
    expect(gearSummary(S)[0]).toMatchObject({ id: 'road', km: 104.1, min: 635, n: 1 })
  })
  it('the same when the activity is the one that started first or lasted longer', () => {
    // The watch run is the longer record and has the larger distance: its figures are the session's.
    const S = profile({ a1: act(60, 5, 'road', 6, 50) }, [wo('w1', treadmill(30, 4.5), 30, 'road', 7, 5)])
    expect(gearTotals(S).road).toEqual({ km: 5, min: 60, n: 1 })
  })
  it('several activities over one workout add nothing for what the workout already counts', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 0), a2: act(15, 2, 'road', 7, 20) }, [wo('w1', treadmill(35, 5), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 5, min: 35, n: 1 })
  })
  it('only what the workout leaves out comes from the activity: a lift has no distance, the run beside it does', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 0) }, [wo('w1', lift(), 60, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 3, min: 60, n: 1 })
  })
  it('a timer left running adds no time, so the activity keeps its minutes; the larger distance is counted once', () => {
    const S = profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 600, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 4.1, min: 35, n: 1 })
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

// Two records are the same session only when at least half of the SHORTER of the two lies inside the
// other. Any overlap at all is the rule that keeps a health import out and the period goals honest
// (lib/activities.js overlapsWorkout); for the gear it would make a run that starts as a lift ends
// lose its minutes and its session. Half of the activity alone would miss an app timer started late
// or stopped early: the workout is then the shorter record, lying inside the watch run that saw all of it.
describe('the same session only when half of the shorter record lies inside the other', () => {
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
  it('an activity that runs past both ends of the workout is the same session however much longer it is: the workout is the shorter record', () => {
    const half = () => [wo('w1', treadmill(30, 4), 30, 'road')]                                         // 7:00 to 7:30
    expect(road(profile({ a1: act(60, 8, 'road', 6, 45) }, half()))).toEqual({ km: 8, min: 60, n: 1 })   // 6:45 to 7:45: the workout is half of it
    // 6:30 to 8:00, the workout a third of it. This used to be two sessions (4 + 12 km, 30 + 90 min):
    // half of the activity did not lie inside the workout, so the workout's half hour and its
    // distance were counted a second time. Half of the SHORTER record is what counts, and all of the
    // workout lies inside the run, so it is one session, and the run that saw all of it is the one counted.
    expect(road(profile({ a1: act(90, 12, 'road', 6, 30) }, half()))).toEqual({ km: 12, min: 90, n: 1 })
  })
  it('when the workout is the shorter record, half of the workout inside the activity is enough, at either end', () => {
    const run = () => ({ a1: act(120, 12, 'road', 6, 0) })                                              // 6:00 to 8:00
    const short = (h, m) => [wo('w1', treadmill(30, 4), 30, 'road', h, m)]
    expect(road(profile(run(), short(7, 45)))).toEqual({ km: 12, min: 120, n: 1 })   // 7:45 to 8:15: 15 of 30 minutes inside
    expect(road(profile(run(), short(5, 45)))).toEqual({ km: 12, min: 120, n: 1 })   // 5:45 to 6:15: 15 of 30 minutes inside
  })
  it('a minute under that half is two sessions, and so is a millisecond', () => {
    const run = () => ({ a1: act(120, 12, 'road', 6, 0) })
    const apart2 = { km: 12 + 4, min: 120 + 30, n: 2 }
    expect(road(profile(run(), [wo('w1', treadmill(30, 4), 30, 'road', 7, 46)]))).toEqual(apart2)   // 7:46 to 8:16: 14 of 30 inside
    expect(road(profile(run(), [wo('w1', treadmill(30, 4), 30, 'road', 5, 44)]))).toEqual(apart2)   // 5:44 to 6:14: 14 of 30 inside
    const late = wo('w1', treadmill(30, 4), 30, 'road', 7, 45)
    expect(road(profile(run(), [{ ...late, start: late.start + 1, end: late.end + 1 }]))).toEqual(apart2)
  })
  it('two records of the same length are one session when half of each is shared', () => {
    const run = () => ({ a1: act(40, 6, 'road', 7, 0) })                                                // 7:00 to 7:40
    expect(road(profile(run(), [wo('w1', treadmill(40, 8), 40, 'road', 7, 20)]))).toEqual({ km: 8, min: 40, n: 1 })    // 7:20 to 8:00: 20 of 40
    expect(road(profile(run(), [wo('w1', treadmill(40, 8), 40, 'road', 7, 21)]))).toEqual({ km: 14, min: 80, n: 2 })   // 7:21 to 8:01: 19 of 40
  })
  it('a short workout anywhere inside a long run is that run', () => {
    expect(road(profile({ a1: act(120, 12, 'road', 6, 0) }, [wo('w1', treadmill(5, 1), 5, 'road', 7, 0)]))).toEqual({ km: 12, min: 120, n: 1 })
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
  it('the distance and the time are each left out only against a workout the activity is the same session as', () => {
    // A lift 7:00 to 8:00 (no distance) and a treadmill run 8:10 to 8:40 (4 km). The activity, 7:35 to
    // 8:15, has 25 minutes inside the lift (the workout it is) and only 5 inside the run (not it): the
    // lift counts no distance, so the activity's 6 km stand; the lift counts the time, so its 40 minutes do not.
    const S = profile({ a1: act(40, 6, 'road', 7, 35) }, [wo('w1', lift(), 60, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 8, 10)])
    expect(road(S)).toEqual({ km: 4 + 6, min: 60 + 30, n: 2 })
  })
  it('workouts linked to other gear, or none, never hold an activity', () => {
    const other = gear => [wo('w1', treadmill(60, 8), 60, gear)]
    expect(road(profile({ a1: act(40, 6, 'road', 7, 10) }, other('bike')))).toEqual({ km: 6, min: 40, n: 1 })
    expect(road(profile({ a1: act(40, 6, 'road', 7, 10) }, other(null)))).toEqual({ km: 6, min: 40, n: 1 })
  })
})

// A joined pair is one session, and the gear gets the larger distance and the longer time of the two,
// each on its own. The workout is not always the better record: an app timer started late or stopped
// early leaves it the shorter one, and the watch run that saw all of it would otherwise lose its distance.
describe('a joined pair gives the gear the larger distance and the longer time of the two', () => {
  const road = S => gearTotals(S).road
  it('the timer started late: a 40 minute, 8 km watch run from 7:00 and a 3 km workout from 7:25 to 7:40 are 8 km, 40 minutes, one session', () => {
    const S = profile({ a1: act(40, 8, 'road', 7, 0) }, [wo('w1', treadmill(15, 3), 15, 'road', 7, 25)])
    expect(road(S)).toEqual({ km: 8, min: 40, n: 1 })
    expect(gearSummary(S)[0]).toMatchObject({ id: 'road', km: 108, min: 640, n: 1 })
  })
  it('the workout inside a longer run: a 90 minute, 12 km watch run from 6:30 and a 4 km workout from 7:00 to 7:30 are 12 km, 90 minutes, one session', () => {
    const S = profile({ a1: act(90, 12, 'road', 6, 30) }, [wo('w1', treadmill(30, 4), 30, 'road', 7, 0)])
    expect(road(S)).toEqual({ km: 12, min: 90, n: 1 })
    expect(gearSummary(S)[0]).toMatchObject({ id: 'road', km: 112, min: 690, n: 1 })
  })
  it('the timer stopped early: the watch run has the rest of it', () => {
    expect(road(profile({ a1: act(40, 8, 'road', 7, 0) }, [wo('w1', treadmill(25, 3), 25, 'road', 7, 0)]))).toEqual({ km: 8, min: 40, n: 1 })
  })
  it('the distance and the time each go to the larger of the two, on their own', () => {
    // The watch has the distance, the workout has the time.
    expect(road(profile({ a1: act(30, 5, 'road', 7, 0) }, [wo('w1', treadmill(50, 4), 50, 'road', 7, 0)]))).toEqual({ km: 5, min: 50, n: 1 })
    // And the other way round.
    expect(road(profile({ a1: act(50, 4, 'road', 7, 0) }, [wo('w1', treadmill(30, 5), 30, 'road', 7, 0)]))).toEqual({ km: 5, min: 50, n: 1 })
  })
  it('equal figures are one session of those figures', () => {
    expect(road(profile({ a1: act(35, 4, 'road', 7, 0) }, [wo('w1', treadmill(35, 4), 35, 'road', 7, 0)]))).toEqual({ km: 4, min: 35, n: 1 })
  })
  it('a lift logged late, and the run the watch saw in full: the run is the distance and the time', () => {
    expect(road(profile({ a1: act(40, 8, 'road', 7, 0) }, [wo('w1', lift(), 15, 'road', 7, 25)]))).toEqual({ km: 8, min: 40, n: 1 })
  })
  it('taking a record away leaves the other with its own figures', () => {
    const both = profile({ a1: act(40, 8, 'road', 7, 0) }, [wo('w1', treadmill(15, 3), 15, 'road', 7, 25)])
    expect(road({ ...both, workouts: [] })).toEqual({ km: 8, min: 40, n: 1 })
    expect(road({ ...both, activities: {} })).toEqual({ km: 3, min: 15, n: 1 })
  })
})

// Several records of one session. Records that lie over each other form a group: one session, counted
// once. Its workouts add up (what the person logged is not merged). Its activities that are the same
// session as each other are one run, the same run from two sources, and count at their larger
// figures; the runs add up, so a run saved in two parts is kept. The gear gets the larger of the two
// totals, the distance and the time each on its own. An activity over no workout counts in full.
describe('several records of one session', () => {
  const road = S => gearTotals(S).road
  // The result in every order the records could come in.
  const everyOrder = (activities, workouts) => {
    const ids = Object.keys(activities)
    const out = []
    for (const w of [workouts, [...workouts].reverse()]) {
      for (const order of [ids, [...ids].reverse()]) {
        out.push(road(profile(Object.fromEntries(order.map(id => [id, activities[id]])), w)))
      }
    }
    return out
  }
  const counts = (activities, workouts, expected) => {
    for (const got of everyOrder(activities, workouts)) expect(got).toEqual(expected)
  }

  describe('several activities over one workout', () => {
    it('the run saved in two parts that together saw more than the workout: the parts add up and are the larger total', () => {
      const parts = { a1: act(20, 3.2, 'road', 7, 0), a2: act(20, 3.3, 'road', 7, 20) }
      counts(parts, [wo('w1', treadmill(40, 6), 40, 'road')], { km: 6.5, min: 40, n: 1 })
    })
    it('the workout is the larger total: the parts add nothing', () => {
      const parts = { a1: act(20, 3, 'road', 7, 0), a2: act(15, 2, 'road', 7, 20) }
      counts(parts, [wo('w1', treadmill(40, 7), 40, 'road')], { km: 7, min: 40, n: 1 })
    })
    it('a lift with two separate runs inside it: both runs keep their distance, the lift keeps its time, one session', () => {
      const runs = { a1: act(20, 3, 'road', 7, 5), a2: act(20, 2, 'road', 7, 35) }
      counts(runs, [wo('w1', lift(), 60, 'road')], { km: 5, min: 60, n: 1 })
    })
    it('one of them over the workout and one beside it: the one beside it is a session of its own', () => {
      const parts = { a1: act(30, 5, 'road', 7, 0), a2: act(20, 3, 'road', 7, 30) }   // 7:00 to 7:30, and 7:30 to 7:50
      counts(parts, [wo('w1', treadmill(30, 4), 30, 'road')], { km: 5 + 3, min: 30 + 20, n: 2 })
    })
  })

  // The same run from two sources (the watch and a health import never agree to the second) is one
  // record, not two: before this it was added up, a second time over the workout it lay on.
  describe('activities that are the same session as each other, in a group with a workout', () => {
    const copy = (min, km, h, m, src = 'import') => act(min, km, 'road', h, m, { src })
    it('the same 8 km run from two sources over a workout is 8 km and one session', () => {
      const run = { a1: act(40, 8, 'road', 7, 0), a2: copy(40, 8, 7, 0) }
      counts(run, [wo('w1', treadmill(40, 5), 40, 'road')], { km: 8, min: 40, n: 1 })
      // Over a lift the run's distance is all there is, and it is still not counted twice.
      counts(run, [wo('w1', lift(), 45, 'road')], { km: 8, min: 45, n: 1 })
    })
    it('slightly different distances and minutes give the larger of each, once', () => {
      // The second source starts two minutes in, ends with the first, and is 100 m longer.
      const run = { a1: act(40, 8, 'road', 7, 0), a2: copy(38, 8.1, 7, 2) }
      counts(run, [wo('w1', treadmill(40, 5), 40, 'road')], { km: 8.1, min: 40, n: 1 })
    })
    it('three sources are one run too', () => {
      const run = { a1: act(40, 8, 'road', 7, 0), a2: copy(40, 8.2, 7, 0), a3: act(39, 7.9, 'road', 7, 1, { src: 'ah' }) }
      counts(run, [wo('w1', treadmill(40, 5), 40, 'road')], { km: 8.2, min: 40, n: 1 })
    })
    it('the two parts of a run, 7:00 to 7:20 and 7:25 to 7:45, 4 km each, inside a 7 km workout are 8 km', () => {
      const parts = { a1: act(20, 4, 'road', 7, 0), a2: act(20, 4, 'road', 7, 25) }
      counts(parts, [wo('w1', treadmill(45, 7), 45, 'road')], { km: 8, min: 45, n: 1 })
    })
    it('each part from two sources: the copies count once and the parts still add up', () => {
      const parts = { a1: act(20, 4, 'road', 7, 0), a2: copy(20, 4, 7, 0), a3: act(20, 4, 'road', 7, 25), a4: copy(20, 4, 7, 25) }
      counts(parts, [wo('w1', treadmill(45, 7), 45, 'road')], { km: 8, min: 45, n: 1 })
    })
    it('less than half over each other is two runs, and both count', () => {
      // 7:00 to 7:40 and 7:30 to 8:10 share 10 of 40 minutes; the workout, 7:00 to 8:10, holds both.
      const two = { a1: act(40, 5, 'road', 7, 0), a2: copy(40, 4, 7, 30) }
      counts(two, [wo('w1', treadmill(70, 6), 70, 'road')], { km: 9, min: 80, n: 1 })
    })
    it('a chain of activities over each other is one run, whichever end comes first', () => {
      // 7:00 to 7:20, 7:10 to 7:30 and 7:20 to 7:40: each is half over the next, the first and the last
      // only touch. The run is the largest of the three, not whichever pair was looked at first.
      const chain = { a1: act(20, 3, 'road', 7, 0), a2: copy(20, 5, 7, 10), a3: act(20, 4, 'road', 7, 20, { src: 'ah' }) }
      counts(chain, [wo('w1', lift(), 40, 'road')], { km: 5, min: 40, n: 1 })
    })
    it('two workouts over each other still add up, with the run over both of them', () => {
      const S = [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 7, 10)]   // 7:00 to 7:30, 7:10 to 7:40
      counts({ a1: act(40, 6, 'road', 7, 0), a2: copy(40, 6, 7, 0) }, S, { km: 8, min: 60, n: 2 })
    })
    it('with no workout over them the same run from two sources is still two sessions, as it always was', () => {
      const run = { a1: act(40, 8, 'road', 7, 0), a2: copy(40, 8, 7, 0) }
      counts(run, [], { km: 16, min: 80, n: 2 })
      // A workout that is not the same session as either of them changes nothing.
      counts(run, [wo('w1', treadmill(30, 4), 30, 'road', 9, 0)], { km: 20, min: 110, n: 3 })
    })
    it('an activity over no workout is counted in full, even over one that is in a workout\'s group', () => {
      // A lift 7:00 to 7:40; the run 7:00 to 8:00 is over it, the same run from a second source, 7:30
      // to 8:30, has only 10 of the lift's 40 minutes and is not. It is a session of its own.
      const runs = { a1: act(60, 10, 'road', 7, 0), a2: copy(60, 10, 7, 30) }
      counts(runs, [wo('w1', lift(), 40, 'road')], { km: 20, min: 120, n: 2 })
    })
  })

  describe('one activity over several workouts', () => {
    const two = () => [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 7, 30)]   // 7:00 to 7:30, 7:30 to 8:00
    it('the run saw more than both workouts: its distance and time, and both workouts are still sessions', () => {
      // 7:10 to 8:30: 20 minutes inside the first workout and 30 inside the second, half of the shorter record each.
      // The activity is not a session on top of them, and neither workout is dropped as a session.
      counts({ a1: act(80, 20, 'road', 7, 10) }, two(), { km: 20, min: 80, n: 2 })
    })
    it('the workouts together saw more than the run: both workouts count in full', () => {
      counts({ a1: act(60, 1, 'road', 7, 0) }, two(), { km: 8, min: 60, n: 2 })
    })
    it('exactly half of the shorter workout inside is enough for each of them', () => {
      // 7:15 to 8:15: 15 inside the first workout (half of its 30 minutes), 30 inside the second.
      counts({ a1: act(60, 9, 'road', 7, 15) }, two(), { km: 9, min: 60, n: 2 })
    })
    it('a lift and a treadmill run under one watch run that overlaps both of them', () => {
      // 7:35 to 8:15 over the lift (7:00 to 8:00) and half of the run (8:00 to 8:30): one group. The
      // workouts add up to 4 km and 90 minutes, the activity is 6 km and 40 minutes.
      const S = [wo('w1', lift(), 60, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 8, 0)]
      counts({ a1: act(40, 6, 'road', 7, 35) }, S, { km: 6, min: 90, n: 2 })
    })
    it('a workout that only touches the run stays a session of its own, in full', () => {
      // The run, 7:00 to 7:40, lies over the first workout (7:00 to 7:30). The second workout, 7:35 to
      // 8:35, shares only 5 minutes with it, far under half of the shorter record (the 40 minute run).
      const S = [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(60, 6), 60, 'road', 7, 35)]
      counts({ a1: act(40, 5, 'road', 7, 0) }, S, { km: 5 + 6, min: 40 + 60, n: 2 })
    })
  })

  describe('records that join through each other', () => {
    it('two workouts and two activities in a chain are one group', () => {
      // The first activity lies over both workouts, the second only over the second one.
      const S = [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 7, 30)]
      const A = { a1: act(40, 5, 'road', 7, 10), a2: act(15, 4.5, 'road', 7, 45) }
      // The workouts add up to 8 km and 60 minutes, the activities to 9.5 km and 55 minutes.
      counts(A, S, { km: 9.5, min: 60, n: 2 })
    })
  })

  // A record with none of a count joins nothing for that count. It would otherwise chain records that
  // are not the same session into one run or one group, and only the largest of them would count.
  describe('a record with no distance, or no time, joins nothing for that count', () => {
    const copy = (min, km, h, m, src = 'import') => act(min, km, 'road', h, m, { src })
    it('a 60 minute lift, a 60 minute activity with no distance and two 30 minute, 5 km runs are 10 km', () => {
      const A = { a0: act(60, 0, 'road', 7, 0, { sport: 'other' }), a1: act(30, 5, 'road', 7, 0), a2: copy(30, 5, 7, 30) }
      counts(A, [wo('w1', lift(), 60, 'road')], { km: 10, min: 60, n: 1 })
    })
    it('a 5 km treadmill run, a later lift with a 4 km run, and a 90 minute activity with no distance over both are 9 km', () => {
      // 7:00 to 7:30 on the treadmill, the lift 8:00 to 9:00 with the run 8:00 to 8:30, the activity 7:15 to 8:45.
      const S = [wo('w1', treadmill(30, 5), 30, 'road'), wo('w2', lift(), 60, 'road', 8, 0)]
      const A = { a0: act(90, 0, 'road', 7, 15, { sport: 'other' }), a1: act(30, 4, 'road', 8, 0) }
      counts(A, S, { km: 9, min: 90, n: 2 })
    })
    it('a workout whose timer was left running has no time, so it does not join the runs inside it for the time', () => {
      // The lift from 7:00 left running for seven hours, a lift 8:00 to 9:00 with a run 8:00 to 8:30, and a
      // run 10:00 to 10:30 that is in no other workout: 60 minutes and 30 minutes.
      const S = [wo('w0', lift(), 420, 'road'), wo('w2', lift(), 60, 'road', 8, 0)]
      counts({ a1: act(30, 3, 'road', 8, 0), a2: act(30, 4, 'road', 10, 0) }, S, { km: 7, min: 90, n: 2 })
      // The same run from two sources inside it is still one run.
      counts({ a1: act(30, 4, 'road', 10, 0), a2: copy(30, 4, 10, 0) }, [S[0]], { km: 4, min: 30, n: 1 })
    })
    it('a record over both that has a distance of its own still counts it, when it is the larger', () => {
      const S = [wo('w1', treadmill(30, 5), 30, 'road'), wo('w2', lift(), 60, 'road', 8, 0)]
      counts({ a0: act(90, 10, 'road', 7, 15), a1: act(30, 4, 'road', 8, 0) }, S, { km: 10, min: 90, n: 2 })
    })
  })
})

// The records of any layout, in any order: the same sums, never more than every record counted once and
// never less than the largest single record, the sessions are the workouts plus the activities that
// lie over none of them, and the sums are what the rule gives when it is worked out a second way.
describe('records in any order: nothing counted twice, nothing dropped', () => {
  // A small seeded generator, so a failing layout can be replayed from its seed.
  const rng = seed => () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = (r, n) => Math.floor(r() * n)
  const shuffled = (r, list) => {
    const a = [...list]
    for (let i = a.length - 1; i > 0; i--) { const j = pick(r, i + 1); [a[i], a[j]] = [a[j], a[i]] }
    return a
  }
  const BASE = at(DAY, 6, 0)
  // One to three workouts and one to three activities, starting on a five minute grid inside two
  // hours, 10 to 90 minutes long, distances in halves of a kilometre (a lift one time in three, an
  // activity with no distance one time in four), so every sum is exact and no record has an odd span.
  // One workout in eight is a timer left running for seven hours: it counts no time (`min`).
  const layout = seed => {
    const r = rng(seed)
    const span = () => ({ from: pick(r, 24) * 5, mins: (2 + pick(r, 17)) * 5 })
    const ws = Array.from({ length: 1 + pick(r, 3) }, (_, i) => {
      const w = { id: `w${i}`, ...span(), km: pick(r, 3) ? pick(r, 20) / 2 : 0 }
      if (!pick(r, 8)) w.mins = 420
      return { ...w, min: w.mins > 360 ? 0 : w.mins }
    })
    const as = Array.from({ length: 1 + pick(r, 3) }, (_, i) => {
      const a = { id: `a${i}`, ...span(), km: pick(r, 4) ? pick(r, 30) / 2 : 0 }
      return { ...a, min: a.mins }
    })
    return { ws, as }
  }
  const workoutOf = w => ({ id: w.id, d: DAY, start: BASE + w.from * 60000, end: BASE + (w.from + w.mins) * 60000, entries: w.km ? treadmill(w.mins, w.km) : lift(), gear: 'road' })
  const activityOf = (a, i) => ({ d: DAY, sport: 'run', min: a.mins, ...(a.km ? { km: a.km } : {}), at: BASE + a.from * 60000, gear: 'road', src: 'hc', _ts: i + 1 })
  const build = (ws, as) => profile(Object.fromEntries(as.map((a, i) => [a.id, activityOf(a, i)])), ws.map(workoutOf))
  // The rule, written out on its own, for any two spans: they overlap, and the overlap is at least
  // half of the shorter.
  const joined = (x, y) => {
    const overlap = Math.min(x.from + x.mins, y.from + y.mins) - Math.max(x.from, y.from)
    return overlap > 0 && overlap * 2 >= Math.min(x.mins, y.mins)
  }
  const sum = (list, key) => list.reduce((s, x) => s + x[key], 0)
  // Everything `first` is linked to, through the records it is linked to, and so on.
  const walk = (first, items, linked) => {
    const seen = new Set([first]), todo = [first]
    while (todo.length) {
      const x = todo.pop()
      for (const y of items) if (!seen.has(y) && linked(x, y)) { seen.add(y); todo.push(y) }
    }
    return [...seen]
  }
  // Walks `items` into groups: each record with the ones it is linked to, through each other.
  const groupsOf = (items, linked) => {
    const left = new Set(items), out = []
    while (left.size) {
      const g = walk([...left][0], items, linked)
      g.forEach(x => left.delete(x))
      out.push(g)
    }
    return out
  }
  // The sums worked out from the plain words of the rule, by walking the records instead of the sets
  // the code keeps: a workout and an activity over each other are walked into a group, one session per
  // workout in it (one when it has none). Then each count on its own, distance and time, over only the
  // records that have some of it: a workout and an activity over each other are linked, and so are two
  // activities over each other in one group; the activities linked to each other are one run; in each
  // set of linked records the workouts add up, the runs add up at their largest figure, and the larger
  // of the two totals counts. An activity in no group with a workout is a run of its own.
  const expected = (ws, as) => {
    const items = [...ws.map(w => ({ ...w, work: true })), ...as.map(a => ({ ...a, work: false }))]
    const groups = groupsOf(items, (x, y) => x.work !== y.work && joined(x, y))
    const groupOf = x => groups.find(g => g.includes(x))
    const n = groups.reduce((s, g) => s + (g.filter(x => x.work).length || 1), 0)
    const total = key => {
      const linked = (x, y) => joined(x, y) && (x.work !== y.work || (!x.work && groupOf(x) === groupOf(y)))
      let t = 0
      for (const set of groupsOf(items.filter(x => x[key] > 0), linked)) {
        const acts = set.filter(x => !x.work)
        const runs = groupsOf(acts, linked)
        t += Math.max(sum(set.filter(x => x.work), key), runs.reduce((s, run) => s + Math.max(...run.map(x => x[key])), 0))
      }
      return t
    }
    return { km: total('km'), min: total('min'), n }
  }

  it('keeps every sum the same in any order, between the largest record and all of them, and counts the sessions once', () => {
    let pairs = 0, groups = 0, bridged = 0, split = 0, runs = 0, chained = 0
    for (let seed = 1; seed <= 400; seed++) {
      const { ws, as } = layout(seed)
      const got = gearTotals(build(ws, as)).road
      const why = `seed ${seed}`

      // The rule worked out a second way, and the activities over each other inside a group counted once.
      expect(got, why).toEqual(expected(ws, as))
      if (as.some((a, i) => as.some((b, j) => j > i && joined(a, b) && ws.some(w => joined(w, a) && joined(w, b))))) runs++

      // The same in any order the records come in.
      const r = rng(seed * 7919)
      for (let k = 0; k < 6; k++) expect(gearTotals(build(shuffled(r, ws), shuffled(r, as))).road, why).toEqual(got)

      // Never more than every record counted once, never less than the largest single record.
      const all = [...ws, ...as]
      expect(got.km, why).toBeLessThanOrEqual(sum(all, 'km'))
      expect(got.min, why).toBeLessThanOrEqual(sum(all, 'min'))
      expect(got.km, why).toBeGreaterThanOrEqual(Math.max(...all.map(x => x.km)))
      expect(got.min, why).toBeGreaterThanOrEqual(Math.max(...all.map(x => x.min)))

      // The sessions: every workout, and each activity that lies over none of them.
      const loose = as.filter(a => !ws.some(w => joined(w, a)))
      expect(got.n, why).toBe(ws.length + loose.length)

      // With no activity over a workout nothing is merged: every record counts in full.
      const touching = as.filter(a => ws.some(w => joined(w, a)))
      if (!touching.length) expect(got, why).toEqual({ km: sum(all, 'km'), min: sum(all, 'min'), n: all.length })
      else groups++
      if (as.some(a => ws.filter(w => joined(w, a)).length > 1)) bridged++   // one activity over several workouts
      if (ws.some(w => as.filter(a => joined(w, a)).length > 1)) split++     // several activities over one workout
      // A record with no distance, or no time, over two or more others.
      if (as.some(a => !a.km && [...ws, ...as].filter(x => x !== a && joined(x, a)).length > 1) ||
          ws.some(w => !w.min && as.filter(a => joined(w, a)).length > 1)) chained++

      // One workout and one activity over each other and nothing else: the larger of the two, each count on its own.
      if (ws.length === 1 && as.length === 1 && joined(ws[0], as[0])) {
        pairs++
        expect(got, why).toEqual({ km: Math.max(ws[0].km, as[0].km), min: Math.max(ws[0].min, as[0].min), n: 1 })
      }
    }
    // The generator has to reach what it is there to check, the two shapes of several records included.
    expect(groups).toBeGreaterThan(100)
    expect(pairs).toBeGreaterThan(10)
    expect(bridged).toBeGreaterThan(20)
    expect(split).toBeGreaterThan(20)
    expect(runs).toBeGreaterThan(20)
    expect(chained).toBeGreaterThan(20)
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
      // 6:50 to 7:30 over the moment 7:00: no session of its own, and the larger distance (the
      // activity's); the workout has no length, so the activity's own minutes are the time.
      expect(road(profile({ a1: act(40, 4.1, 'road', 6, 50) }, [open(end)]))).toEqual({ km: 4.1, min: 40, n: 1 })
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
  it('removing the workout leaves the activity with its own figures; removing the activity leaves the workout with its own', () => {
    const S = S0()
    // The watch run (4.1 km) and the workout (4 km) are one session: the larger distance, once.
    expect(totals(S)).toEqual({ km: 14.1, min: 85, n: 2 })
    expect(totals({ ...S, workouts: [] })).toEqual({ km: 14.1, min: 85, n: 2 })
    expect(totals({ ...S, activities: withActivity(S.activities, 'a1', null, 5) })).toEqual({ km: 14, min: 85, n: 2 })
  })
  it('removing an activity drops its distance and its time from the gear', () => {
    const S = S0()
    const T = totals({ ...S, activities: withActivity(S.activities, 'a2', null, 5) })
    expect(T).toEqual({ km: 4.1, min: 35, n: 1 })
  })
  it('editing an activity changes the total: its distance, its minutes, and the gear it is linked to', () => {
    const S = S0()
    const a2 = S.activities.a2
    expect(totals({ ...S, activities: withActivity(S.activities, 'a2', { ...a2, km: 12 }, 5) })).toEqual({ km: 16.1, min: 85, n: 2 })
    expect(totals({ ...S, activities: withActivity(S.activities, 'a2', { ...a2, min: 80 }, 5) })).toEqual({ km: 14.1, min: 115, n: 2 })
    const moved = { ...S, activities: withActivity(S.activities, 'a2', { ...a2, gear: 'bike' }, 5) }
    expect(totals(moved)).toEqual({ km: 4.1, min: 35, n: 1 })
    expect(gearTotals(moved).bike).toEqual({ km: 10, min: 50, n: 1 })
  })
  it('editing a workout changes the total: its length, its distance, and the gear it is linked to', () => {
    const S = S0()
    const longer = { ...S, workouts: [wo('w1', treadmill(35, 6), 50, 'road')] }
    expect(totals(longer)).toEqual({ km: 16, min: 100, n: 2 })
    const unlinked = { ...S, workouts: [{ ...S.workouts[0], gear: undefined }] }
    expect(totals(unlinked)).toEqual({ km: 14.1, min: 85, n: 2 })
    // A workout that now runs over the second activity joins it there, and the activity has the larger distance.
    const later = { ...S, workouts: [wo('w1', treadmill(50, 9), 50, 'road', 9, 0)] }
    expect(totals(later)).toEqual({ km: 14.1, min: 85, n: 2 })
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
