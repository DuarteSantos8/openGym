import { describe, it, expect } from 'vitest'
import {
  readActivity, activitiesOf, withActivity, activityTotals, activityStimuli, activityFromHealth, mergeHealthActivities,
  sportOfName, activitiesFromHealthExport, splitSportWorkouts, mergeImportedActivities, isOwnRecord, hkSportName, activityLine,
  activitiesFromStravaExport, isStravaExport, stravaStart, dayActivities, findActivityDuplicate,
} from './activities.js'
import { streakInfo } from './streak.ts'
import { fatigueOf } from './recovery.ts'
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

describe('activities: a day’s line (#1942)', () => {
  const tr = (s, ...a) => a.reduce((out, v, i) => out.replace('{' + i + '}', v), s)
  it('one activity is its own line, with the sport’s icon', () => {
    const S = { activities: { a: { d: '2026-12-21', sport: 'football', min: 90, src: 'manual', _ts: 1 } } }
    expect(dayActivities(S, '2026-12-21', tr)).toEqual({ line: 'Football · 90 min', icon: 'target', min: 90, n: 1 })
  })
  it('several are named together with their minutes, in the order done; none is null', () => {
    const S = { activities: {
      a: { d: '2026-12-21', sport: 'run', min: 40, at: 1000, src: 'manual', _ts: 1 },
      b: { d: '2026-12-21', sport: 'climb', min: 90, at: 5000, src: 'manual', _ts: 1 },
      c: { d: '2026-12-20', sport: 'swim', min: 30, src: 'manual', _ts: 1 },
      gone: { _ts: 2 },
    } }
    expect(dayActivities(S, '2026-12-21', tr)).toMatchObject({ line: 'Run + Climbing · 130 min', icon: 'figureRun', min: 130, n: 2 })
    expect(dayActivities(S, '2026-12-22', tr)).toBeNull()
    expect(dayActivities({}, '2026-12-22', tr)).toBeNull()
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
    for (const sport of ['strength', 'gym', 'walk']) expect(activityFromHealth({ ...rec, sport }, {}, 'hc', now)).toBe(null)
    expect(activityFromHealth({ ...rec, end: rec.start + 3 * 60e3 }, {}, 'hc', now)).toBe(null)
    expect(activityFromHealth(rec, {}, 'hc', at('2026-11-01'))).toBe(null)
  })
  it('skips one that lies over a workout logged here (the treadmill the watch also saved)', () => {
    const S = { workouts: [{ id: 'w', d: '2026-11-02', start: rec.start - 10 * 60e3, end: rec.end + 5 * 60e3 }] }
    expect(activityFromHealth(rec, S, 'hc', now)).toBe(null)
  })
  it('skips one during the workout that is still going on, not one before it or while an old one is edited', () => {
    const active = { id: 'a', start: rec.start - 10 * 60e3, entries: [] }
    expect(activityFromHealth(rec, { active }, 'hc', now)).toBe(null)
    expect(activityFromHealth(rec, { active: { ...active, start: rec.end } }, 'hc', now)).not.toBe(null)
    expect(activityFromHealth(rec, { active: { ...active, editingWorkoutId: 'w' } }, 'hc', now)).not.toBe(null)
    expect(activityFromHealth(rec, { active: { ...active, backfill: { durationMin: 60 } } }, 'hc', now)).not.toBe(null)
  })
  it('one treadmill run from the machine, the watch and Strava comes in once (#1846)', () => {
    const S = {}, min = 60e3
    const twins = [
      { ...rec, id: 'machine', origin: 'com.technogym.mywellness' },
      { ...rec, id: 'watch', origin: 'com.garmin.android.apps.connectmobile', start: rec.start - 8 * min },
      { ...rec, id: 'strava', start: rec.start + 7 * min, end: rec.end + min },
    ]
    expect(mergeHealthActivities(S, twins, { src: 'hc', now })).toHaveLength(1)
    // Read again later, one at a time.
    for (const r of twins) expect(mergeHealthActivities(S, [r], { src: 'hc', now })).toHaveLength(0)
    // Another sport at that time, and a second run right after it, are their own sessions.
    expect(mergeHealthActivities(S, [{ ...rec, id: 'bike', sport: 'ride' }, { ...rec, id: 'next', start: rec.end, end: rec.end + 20 * min }], { src: 'hc', now })).toHaveLength(2)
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
    expect(hkSportName('HKWorkoutActivityTypeSomethingNew')).toBe('other')
  })
  it('reads the runs and matches of an Apple Health export, and skips openGym, strength and walks', () => {
    const xml = `<?xml version="1.0"?><HealthData>
      <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="42.5" durationUnit="min" totalDistance="8.2" totalDistanceUnit="km" sourceName="Strava" startDate="2026-10-05 07:00:00 +0200" endDate="2026-10-05 07:42:30 +0200"><MetadataEntry key="x" value="y"/></Workout>
      <Workout workoutActivityType="HKWorkoutActivityTypeTennis" duration="1.5" durationUnit="hr" sourceName="Watch" startDate="2026-10-06 18:00:00 +0200" endDate="2026-10-06 19:30:00 +0200"/>
      <Workout workoutActivityType="HKWorkoutActivityTypeTraditionalStrengthTraining" duration="60" durationUnit="min" sourceName="openGym" startDate="2026-10-07 18:00:00 +0200"/>
      <Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="30" durationUnit="min" sourceName="Watch" startDate="2026-10-08 12:00:00 +0200"/>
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

describe('findActivityDuplicate: the same session logged twice', () => {
  const S = {
    activities: {
      a: { d: '2026-12-08', sport: 'run', min: 45, at: at('2026-12-08', 7), src: 'manual', _ts: 1 },
      b: { d: '2026-12-08', sport: 'climb', min: 90, src: 'manual', _ts: 1 },
      gone: { _ts: 2 },
    },
  }
  it('same day, sport, minutes and start', () => {
    expect(findActivityDuplicate(S, { d: '2026-12-08', sport: 'run', min: 45, at: at('2026-12-08', 7) })?.id).toBe('a')
  })
  it('another start, length or sport is another session', () => {
    expect(findActivityDuplicate(S, { d: '2026-12-08', sport: 'run', min: 45, at: at('2026-12-08', 18) })).toBe(null)
    expect(findActivityDuplicate(S, { d: '2026-12-08', sport: 'run', min: 30, at: at('2026-12-08', 7) })).toBe(null)
    expect(findActivityDuplicate(S, { d: '2026-12-08', sport: 'ride', min: 45, at: at('2026-12-08', 7) })).toBe(null)
    expect(findActivityDuplicate(S, { d: '2026-12-09', sport: 'run', min: 45, at: at('2026-12-09', 7) })).toBe(null)
  })
  it('two without a start are one session; one with a start is not the one without', () => {
    expect(findActivityDuplicate(S, { d: '2026-12-08', sport: 'climb', min: 90 })?.id).toBe('b')
    expect(findActivityDuplicate(S, { d: '2026-12-08', sport: 'climb', min: 90, at: at('2026-12-08', 19) })).toBe(null)
  })
  it('nothing to compare is no duplicate', () => {
    expect(findActivityDuplicate(S, null)).toBe(null)
    expect(findActivityDuplicate({}, { d: '2026-12-08', sport: 'run', min: 45 })).toBe(null)
  })
})
