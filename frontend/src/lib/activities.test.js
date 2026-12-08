import { describe, it, expect } from 'vitest'
import {
  readActivity, activitiesOf, withActivity, activityTotals, activityStimuli, activityFromHealth, mergeHealthActivities,
  sportOfName, activitiesFromHealthExport, splitSportWorkouts, mergeImportedActivities, isOwnRecord, hkSportName, activityLine,
  activitiesFromStravaExport, isStravaExport, stravaStart, isRuckName, resolveHealthSport, matchingActivitySessions,
} from './activities.js'
import { packKgFromDisplay, packDisplayFromKg } from './health-metrics.js'
import { streakInfo } from './streak.js'
import { fatigueOf } from './recovery.js'
import { parseImport, mergeImport, parseCSV } from './import-csv.js'

const at = (iso, h = 18) => new Date(`${iso}T${String(h).padStart(2, '0')}:00:00`).getTime()

describe('activities: the stored entry', () => {
  it('reads a clean entry and drops broken ones', () => {
    expect(readActivity({ d: '2026-11-02', sport: 'run', min: 42.4, km: 8.123, src: 'hc' })).toEqual({ d: '2026-11-02', sport: 'run', min: 42, km: 8.12, src: 'hc' })
    expect(readActivity({ d: '2026-11-02', sport: 'quidditch', min: 30 }).sport).toBe('other')
    expect(readActivity({ d: '2026-11-02', sport: 'run', min: 0 })).toBe(null)
    expect(readActivity({ d: 'yesterday', sport: 'run', min: 30 })).toBe(null)
    expect(readActivity({ _ts: 5 })).toBe(null)
  })
  it('a removal is a stamped empty entry, so it syncs and stays gone', () => {
    let map = withActivity({}, 'a1', { d: '2026-11-02', sport: 'football', min: 90 }, 10)
    expect(activitiesOf({ activities: map })).toHaveLength(1)
    map = withActivity(map, 'a1', null, 20)
    expect(map.a1).toEqual({ _ts: 20 })
    expect(activitiesOf({ activities: map })).toEqual([])
  })
  it('adds up a month', () => {
    const S = { activities: {
      a: { d: '2026-10-03', sport: 'run', min: 40, km: 8 }, b: { d: '2026-10-10', sport: 'run', min: 50, km: 10.5 },
      c: { d: '2026-10-10', sport: 'racket', min: 60 }, d: { d: '2026-09-30', sport: 'run', min: 30 },
    } }
    const tot = activityTotals(S, '2026-10-01', '2026-10-31')
    expect(tot).toMatchObject({ n: 3, min: 150, km: 18.5, days: 2 })
    expect(tot.sports[0]).toMatchObject({ sport: 'run', n: 2, min: 90 })
    expect(activityLine({ sport: 'run', min: 42, km: 8.1 })).toBe('Run · {0} min · 8.1 km')
  })
})

describe('activities: the week streak', () => {
  const S = { workouts: [{ id: 'w', d: '2026-10-19', entries: [] }], activities: { a: { d: '2026-10-28', sport: 'football', min: 90 } } }
  it('counts only when the profile opted in', () => {
    expect(streakInfo(S, '2026-10-30').current).toBe(1)
    expect(streakInfo({ ...S, activityStreak: true }, '2026-10-30').current).toBe(2)
  })
  it('a removed activity counts for nothing', () => {
    expect(streakInfo({ ...S, activityStreak: true, activities: { a: { _ts: 3 } } }, '2026-10-30').current).toBe(1)
  })
})

describe('activities: the recovery model', () => {
  it('football tires the legs and leaves the arms alone', () => {
    const now = at('2026-11-02', 21)
    const S = { activities: { a: { d: '2026-11-02', sport: 'football', min: 90, at: at('2026-11-02', 18) } } }
    const f = fatigueOf([], now, { activities: activityStimuli(S, now) })
    expect(f.quadriceps).toBeGreaterThan(0.4)
    expect(f.hamstring).toBeGreaterThan(0.4)
    expect(f.biceps).toBe(0)
    // nothing without activities, and nothing once switched off
    expect(fatigueOf([], now).quadriceps).toBe(0)
    expect(activityStimuli({ ...S, activityRecovery: false }, now)).toEqual([])
  })
  it('fades with time and never counts the future', () => {
    const S = { activities: { a: { d: '2026-11-02', sport: 'run', min: 45, at: at('2026-11-02', 7) } } }
    const soon = at('2026-11-02', 9), later = at('2026-11-05', 9)
    const a = fatigueOf([], soon, { activities: activityStimuli(S, soon) }).calves
    const b = fatigueOf([], later, { activities: activityStimuli(S, later) }).calves
    expect(a).toBeGreaterThan(b)
    expect(activityStimuli(S, at('2026-11-01'))).toEqual([])
  })
})

describe('activities: from the health store', () => {
  const now = at('2026-11-03', 12)
  const rec = { id: 'hc-1', sport: 'run', start: at('2026-11-02', 7), end: at('2026-11-02', 7) + 42 * 60e3, origin: 'com.strava' }
  it('takes a run from Strava, with its day and minutes', () => {
    expect(activityFromHealth(rec, {}, 'hc', now)).toMatchObject({ d: '2026-11-02', sport: 'run', min: 42, src: 'hc' })
  })
  it('skips openGym\'s own, strength, gym cardio, walks, short ones and the future', () => {
    expect(isOwnRecord({ origin: 'ch.duartesantos.opengym' })).toBe(true)
    expect(isOwnRecord({ origin: 'ch.opengym.app.watchkitapp' })).toBe(true)
    expect(isOwnRecord({ clientId: 'opengym-w-1' })).toBe(true)
    expect(activityFromHealth({ ...rec, origin: 'ch.opengym.app' }, {}, 'ah', now)).toBe(null)
    for (const sport of ['strength', 'gym', 'walk', 'stretch']) expect(activityFromHealth({ ...rec, sport }, {}, 'hc', now)).toBe(null)
    expect(activityFromHealth({ ...rec, end: rec.start + 3 * 60e3 }, {}, 'hc', now)).toBe(null)
    expect(activityFromHealth(rec, {}, 'hc', at('2026-11-01'))).toBe(null)
  })
  it('skips one that lies over a workout logged here (the treadmill the watch also saved)', () => {
    const S = { workouts: [{ id: 'w', d: '2026-11-02', start: rec.start - 10 * 60e3, end: rec.end + 5 * 60e3 }] }
    expect(activityFromHealth(rec, S, 'hc', now)).toBe(null)
  })
  it('merges once, and never brings a removed one back', () => {
    const S = {}
    expect(mergeHealthActivities(S, [rec], { src: 'hc', now })).toHaveLength(1)
    expect(mergeHealthActivities(S, [rec], { src: 'hc', now })).toHaveLength(0)
    const id = Object.keys(S.activities)[0]
    S.activities = withActivity(S.activities, id, null, now)
    expect(mergeHealthActivities(S, [rec], { src: 'hc', now })).toHaveLength(0)
    expect(activitiesOf(S)).toEqual([])
  })
})

describe('activities: imports', () => {
  it('names a sport, and leaves gym cardio alone', () => {
    expect(sportOfName('Padel with Tom')).toBe('racket')
    expect(sportOfName('Fußball')).toBe('football')
    expect(sportOfName('Bouldering')).toBe('climb')
    expect(sportOfName('Running')).toBe('run')
    expect(sportOfName('Treadmill run')).toBe(null)
    expect(sportOfName('Rowing machine')).toBe(null)
    expect(sportOfName('Bench Press (Barbell)')).toBe(null)
    expect(hkSportName('HKWorkoutActivityTypeSoccer')).toBe('football')
    expect(hkSportName('HKWorkoutActivityTypeFlexibility')).toBe('stretch')
    expect(hkSportName('HKWorkoutActivityTypeCooldown')).toBe('stretch')
    expect(hkSportName('HKWorkoutActivityTypePreparationAndRecovery')).toBe('stretch')
    expect(hkSportName('HKWorkoutActivityTypeSomethingNew')).toBe('other')
  })
  it('reads the runs and matches of an Apple Health export, and skips openGym, strength, walks and stretches', () => {
    const xml = `<?xml version="1.0"?><HealthData>
      <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="42.5" durationUnit="min" totalDistance="8.2" totalDistanceUnit="km" sourceName="Strava" startDate="2026-10-05 07:00:00 +0200" endDate="2026-10-05 07:42:30 +0200"><MetadataEntry key="x" value="y"/></Workout>
      <Workout workoutActivityType="HKWorkoutActivityTypeTennis" duration="1.5" durationUnit="hr" sourceName="Watch" startDate="2026-10-06 18:00:00 +0200" endDate="2026-10-06 19:30:00 +0200"/>
      <Workout workoutActivityType="HKWorkoutActivityTypeTraditionalStrengthTraining" duration="60" durationUnit="min" sourceName="openGym" startDate="2026-10-07 18:00:00 +0200"/>
      <Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="30" durationUnit="min" sourceName="Watch" startDate="2026-10-08 12:00:00 +0200"/>
      <Workout workoutActivityType="HKWorkoutActivityTypeFlexibility" duration="20" durationUnit="min" sourceName="Watch" startDate="2026-10-08 18:00:00 +0200"/>
      <Workout workoutActivityType="HKWorkoutActivityTypeSoccer" duration="90" durationUnit="min" sourceName="openGym" startDate="2026-10-09 12:00:00 +0200"/>
    </HealthData>`
    const list = activitiesFromHealthExport(xml)
    expect(list.map(a => [a.d, a.sport, a.min, a.km ?? null])).toEqual([['2026-10-05', 'run', 43, 8.2], ['2026-10-06', 'racket', 90, null]])
    // through the import itself: an export with no weigh-in is still something to import
    const parsed = parseImport(xml, { unit: 'kg' })
    expect(parsed.kind).toBe('bodyweight')
    expect(parsed.activities).toHaveLength(2)
    const S = { workouts: [], bodyweight: [], customEx: [], exWeights: {} }
    expect(mergeImport(S, parsed).activities).toBe(2)
    expect(mergeImport(S, parsed).activities).toBe(0)
    expect(activitiesOf(S)).toHaveLength(2)
  })
  it('turns a session that was only sport into an activity and keeps a real workout', () => {
    const nameOf = e => ({ c1: 'Padel', c2: 'Bench Press', c3: 'Football' })[e.id] || ''
    const workouts = [
      { d: '2026-10-01', start: at('2026-10-01'), name: 'Padel night', entries: [{ id: 'c1', sets: [{ min: 75, done: true }] }] },
      { d: '2026-10-02', name: 'Push', entries: [{ id: 'c2', sets: [{ w: 80, r: 5, done: true }] }, { id: 'c1', sets: [{ min: 10, done: true }] }] },
      { d: '2026-10-03', name: 'Imported', entries: [{ id: 'c3', sets: [{ min: 45, done: true }, { min: 45, done: true }] }] },
    ]
    const { workouts: kept, activities } = splitSportWorkouts(workouts, nameOf)
    expect(kept.map(w => w.d)).toEqual(['2026-10-02'])
    expect(activities.map(a => [a.d, a.sport, a.min, a.title])).toEqual([['2026-10-01', 'racket', 75, 'Padel night'], ['2026-10-03', 'football', 90, 'Football']])
    const S = {}
    expect(mergeImportedActivities(S, activities)).toBe(2)
    expect(mergeImportedActivities(S, activities)).toBe(0)
  })
})


// Strava's account archive, activities.csv (#1313, idea by @christophercuongkim).
describe('activities: a Strava archive', () => {
  const HEAD = 'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Elapsed Time,Distance'
  const rows = text => parseCSV(text)
  const file = (...lines) => rows([HEAD, ...lines].join('\n'))

  it('reads the header, the UTC date and the exact seconds and metres', () => {
    expect(isStravaExport(rows(HEAD)[0])).toBe(true)
    expect(isStravaExport(['Date', 'Exercise'])).toBe(false)
    expect(stravaStart('Nov 14, 2026, 12:39:54 AM')).toBe(Date.UTC(2026, 10, 14, 0, 39, 54))
    expect(stravaStart('Mar 3, 2025, 6:05:00 PM')).toBe(Date.UTC(2025, 2, 3, 18, 5, 0))
    expect(stravaStart('14.11.2026 00:39')).toBeNaN()
    const [a] = activitiesFromStravaExport(file('1,"Nov 14, 2026, 7:00:00 AM",Morning Run,Run,,"45:00",10.02,170,2712,10021.5'))
    expect(a).toMatchObject({ sport: 'run', min: 45, at: Date.UTC(2026, 10, 14, 7), src: 'import', title: 'Morning Run' })
    expect(a.km).toBeCloseTo(10.02, 2)
    expect(a.id).toMatch(/^i/)
  })

  it('keeps sport, leaves gym sessions, walks, short ones and our own uploads out', () => {
    const got = activitiesFromStravaExport(file(
      '1,"Nov 1, 2026, 7:00:00 AM",Ride,Ride,,1,1,1,3600,30000',
      '2,"Nov 2, 2026, 7:00:00 AM",Legs,Weight Training,,1,1,1,3600,0',
      '3,"Nov 3, 2026, 7:00:00 AM",Stroll,Walk,,1,1,1,3600,3000',
      '4,"Nov 4, 2026, 7:00:00 AM",Zwift,Virtual Ride,,1,1,1,3600,30000',
      '5,"Nov 5, 2026, 7:00:00 AM",Padel with Tom,Workout,,1,1,1,3600,0',
      '6,"Nov 6, 2026, 7:00:00 AM",Jog,Run,,1,1,1,120,400',
      '7,"Nov 7, 2026, 7:00:00 AM",Push,Run,Logged with openGym,1,1,1,3600,0',
      '8,"Nov 8, 2026, 7:00:00 AM",Crag day,Rock Climbing,,1,1,1,7200,0',
    ))
    expect(got.map(a => a.sport)).toEqual(['ride', 'racket', 'climb'])
  })

  it('comes in once, and not again when the health store already has the run', () => {
    const at = Date.UTC(2026, 10, 14, 7)
    const list = activitiesFromStravaExport(file('1,"Nov 14, 2026, 7:00:00 AM",Run,Run,,1,1,1,2700,10000'))
    const S = { workouts: [], activities: {} }
    expect(mergeImportedActivities(S, list)).toBe(1)
    expect(mergeImportedActivities(S, list)).toBe(0)
    // the same run read from Health Connect, two minutes off: not a second one
    expect(mergeHealthActivities(S, [{ id: 'hc1', sport: 'run', start: at + 120e3, end: at + 47 * 60e3 }], { src: 'hc', now: at + 864e5 })).toEqual([])
    // and the other way round
    const H = { workouts: [], activities: {} }
    mergeHealthActivities(H, [{ id: 'hc1', sport: 'run', start: at + 120e3, end: at + 47 * 60e3 }], { src: 'hc', now: at + 864e5 })
    expect(mergeImportedActivities(H, list)).toBe(0)
  })

  it('skips a session over a workout logged here', () => {
    const at = Date.UTC(2026, 10, 14, 7)
    const list = activitiesFromStravaExport(file('1,"Nov 14, 2026, 7:00:00 AM",Run,Run,,1,1,1,2700,10000'))
    expect(mergeImportedActivities({ workouts: [{ d: '2026-11-14', start: at - 60e3, end: at + 30 * 60e3 }], activities: {} }, list)).toBe(0)
  })

  it('parseImport tells the file by its header and brings activities only', () => {
    const csv = [HEAD, '1,"Nov 14, 2026, 7:00:00 AM",Run,Run,,1,1,1,2700,10000'].join('\n')
    const p = parseImport(csv, { unit: 'kg' })
    expect(p).toMatchObject({ kind: 'bodyweight', source: 'Strava', bodyweight: [] })
    expect(p.activities).toHaveLength(1)
    expect(parseImport([HEAD, '2,"Nov 2, 2026, 7:00:00 AM",Legs,Weight Training,,1,1,1,3600,0'].join('\n'), { unit: 'kg' }))
      .toEqual({ kind: 'bodyweight', source: 'Strava', bodyweight: [] })
  })
})

describe('activities: rucking, pack weight, and health-store detection', () => {
  const now = at('2026-11-21', 20)
  const rec = (id, sport, h, min, extra = {}) => ({
    id, sport, start: at('2026-11-21', h), end: at('2026-11-21', h) + min * 60e3,
    origin: 'com.garmin.android.apps.connectmobile', ...extra,
  })

  it('stores canonical packKg and recorded metrics cleanly and round-trips lb values', () => {
    const kg = packKgFromDisplay(20, 'lb')
    expect(kg).toBe(9.072)
    expect(packDisplayFromKg(kg, 'lb')).toBe(20)
    const clean = readActivity({
      d: '2026-11-21', sport: 'ruck', min: 45, packKg: kg, km: 5.25, kcal: 410,
      steps: 6100, hr: { avg: 132, min: 98, max: 154 }, elev: 85, speed: { avg: 7.0, max: 8.2 },
      cadence: 122, floors: 8.5, laps: [{ sec: 900, km: 1.61 }],
      src: 'hc', srcId: 'g-ruck-1', app: 'Garmin Connect', title: 'Morning Rucking',
    })
    expect(clean).toMatchObject({
      d: '2026-11-21', sport: 'ruck', min: 45, packKg: 9.072, km: 5.25, kcal: 410,
      steps: 6100, hr: { avg: 132, min: 98, max: 154 }, elev: 85, speed: { avg: 7, max: 8.2 },
      cadence: 122, floors: 8.5, laps: [{ sec: 900, km: 1.61 }],
      src: 'hc', srcId: 'g-ruck-1', app: 'Garmin Connect', title: 'Morning Rucking',
    })
    expect(readActivity({ d: '2026-11-21', sport: 'ruck', min: 30, packKg: -5 }).packKg).toBeUndefined()
    expect(readActivity({ d: '2026-11-21', sport: 'ruck', min: 30, packKg: 500 }).packKg).toBeUndefined()
  })

  it('loads legs, back, traps and core in recovery and scales gently with pack weight', () => {
    const baseS = { activities: { a: { d: '2026-11-21', sport: 'ruck', min: 60, at: at('2026-11-21', 10) } } }
    const heavyS = { activities: { a: { d: '2026-11-21', sport: 'ruck', min: 60, packKg: 20, at: at('2026-11-21', 10) } } }
    const fBase = fatigueOf([], now, { activities: activityStimuli(baseS, now) })
    const fHeavy = fatigueOf([], now, { activities: activityStimuli(heavyS, now) })
    expect(fBase.quadriceps).toBeGreaterThan(0)
    expect(fBase.trapezius).toBeGreaterThan(0)
    expect(fBase['upper-back']).toBeGreaterThan(0)
    expect(fBase['lower-back']).toBeGreaterThan(0)
    expect(fHeavy.quadriceps).toBeGreaterThan(fBase.quadriceps)
    expect(fHeavy.trapezius).toBeGreaterThan(fBase.trapezius)
  })

  it('recognizes Rucking titles across Garmin Health Connect types (hike, walk, other) and Strava', () => {
    expect(isRuckName('Rucking')).toBe(true)
    expect(isRuckName('Tampa Rucking')).toBe(true)
    expect(isRuckName('Weighted walk')).toBe(true)
    expect(isRuckName('Morning Walk')).toBe(false)
    expect(sportOfName('Morning Rucking')).toBe('ruck')
    expect(resolveHealthSport({ sport: 'other', title: 'Rucking' })).toBe('ruck')
    expect(resolveHealthSport({ sport: 'walk', title: 'Neighborhood Ruck' })).toBe('ruck')
    expect(resolveHealthSport({ sport: 'hike', title: 'Rucking' })).toBe('ruck')
    // Even if Health Connect typed a titled Rucking session as 'walk', activityFromHealth keeps it as 'ruck'.
    const fromWalk = activityFromHealth(rec('g1', 'walk', 8, 45, { title: 'Rucking', km: 5.1, kcal: 390, hrAvg: 130 }), {}, 'hc', now)
    expect(fromWalk).toMatchObject({ d: '2026-11-21', sport: 'ruck', min: 45, km: 5.1, kcal: 390, hr: { avg: 130 }, app: 'Garmin Connect', srcId: 'g1' })
  })

  it('matches Rucking candidates in priority order (titled Ruck first, then hike/walk/other fallback) and skips already-logged sessions', () => {
    const records = [
      rec('r-run', 'run', 7, 30, { title: 'Morning Run' }),
      rec('r-other', 'other', 8, 40, { title: 'Garmin Outdoor', km: 4.5, kcal: 350, hrAvg: 128 }),
      rec('r-hike', 'hike', 9, 50, { title: 'Trail', km: 5.2, elev: 110 }),
      rec('r-ruck', 'other', 10, 45, { title: 'Rucking', km: 4.8, steps: 5800, hrAvg: 135, kcal: 420 }),
      rec('r-walk', 'walk', 11, 25, { title: 'Lunch Walk' }),
    ]
    const ruckMatches = matchingActivitySessions(records, {}, { d: '2026-11-21', sport: 'ruck', src: 'hc', now })
    // Exact 'Rucking' title comes first even though r-walk started later; run is excluded.
    expect(ruckMatches.map(m => [m.id, m.exact])).toEqual([
      ['r-ruck', true],
      ['r-walk', false],
      ['r-hike', false],
      ['r-other', false],
    ])
    // For 'run', only exact runs match.
    expect(matchingActivitySessions(records, {}, { d: '2026-11-21', sport: 'run', src: 'hc', now }).map(m => m.id)).toEqual(['r-run'])

    // Excludes sessions already logged in S.activities (when already ruck) or S.recoverySessions by srcId,
    // while allowing auto-imported generic hc/ah 'other' or 'hike' entries to be upgraded in place to 'ruck'.
    const S = {
      activities: {
        a1: { d: '2026-11-21', sport: 'ruck', min: 45, srcId: 'r-ruck', at: at('2026-11-21', 10), src: 'hc' },
        a2: { d: '2026-11-21', sport: 'other', min: 40, at: at('2026-11-21', 8), src: 'hc' },
        a3: { d: '2026-11-21', sport: 'hike', min: 50, at: at('2026-11-21', 9), src: 'manual' },
      },
      recoverySessions: { rec1: { d: '2026-11-21', kind: 'walk', min: 25, srcId: 'r-walk', at: at('2026-11-21', 11) } },
    }
    expect(matchingActivitySessions(records, S, { d: '2026-11-21', sport: 'ruck', src: 'hc', now }).map(m => [m.id, m.replaceId || null]))
      .toEqual([['r-other', 'a2']])
  })

  it('prefers exact srcId match before start-time fallback so distinct nearby activities are never overwritten', () => {
    const t0 = at('2026-11-21', 9, 0)
    const S = {
      activities: {
        // B starts 30s after A so activitiesOf() returns B before A.
        actA: { d: '2026-11-21', sport: 'other', min: 40, srcId: 'id-A', at: t0, src: 'hc' },
        actB: { d: '2026-11-21', sport: 'hike', min: 45, srcId: 'id-B', at: t0 + 30e3, src: 'hc' },
      },
    }
    const recs = [
      { id: 'id-A', sport: 'other', start: t0, end: t0 + 40 * 60e3, origin: 'com.garmin.android.apps.connectmobile' },
      { id: 'id-B', sport: 'hike', start: t0 + 30e3, end: t0 + 30e3 + 45 * 60e3, origin: 'com.garmin.android.apps.connectmobile' },
    ]
    const matched = matchingActivitySessions(recs, S, { d: '2026-11-21', sport: 'ruck', src: 'hc', now })
    const byId = Object.fromEntries(matched.map(m => [m.id, m.replaceId]))
    expect(byId['id-A']).toBe('actA')
    expect(byId['id-B']).toBe('actB')
  })
})
