import { describe, it, expect, vi } from 'vitest'
import { Window } from 'happy-dom'
import { SportsLib } from '@sports-alliance/sports-lib'
import { fileProblem, previewActivityFile, activityFromPreview } from './addon-activity.js'
import { mergeImportedActivities, activitiesOf, readActivity } from './activities.js'
import { workoutFit } from './fit-export.js'

const gpx = '<?xml version="1.0"?><gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Walk</name><trkseg><trkpt lat="40.0" lon="-74.0"><time>2026-11-10T10:00:00Z</time></trkpt><trkpt lat="40.005" lon="-74.0"><time>2026-11-10T10:10:00Z</time></trkpt></trkseg></trk></gpx>'

describe('local activity preview', () => {
  it('rejects other file types and over-sized inputs before reading the bytes', async () => {
    expect(fileProblem({ name: 'hack.html', size: 10 })).toMatch(/GPX/)
    expect(fileProblem({ name: 'x.fit', size: 20 * 1024 * 1024 })).toMatch(/15 MB/)
    const text = vi.fn()
    await expect(previewActivityFile({ name: 'bad.txt', size: 99, text })).rejects.toThrow(/GPX/)
    expect(text).not.toHaveBeenCalled()
  })

  it('parses a real GPX file without uploading it and produces honest units', async () => {
    const file = { name: 'morning.gpx', size: gpx.length, text: async () => gpx }
    const result = await previewActivityFile(file, {
      loadLibrary: async () => ({ SportsLib }), DOMParserCtor: (new Window()).DOMParser
    })
    expect(result.kind).toBe('GPX')
    expect(result.distanceKm).toBeCloseTo(0.56, 1)
    expect(result.durationMinutes).toBe(10)
    expect(result.filename).toBe('morning.gpx')
    expect(result.localOnly).toBe(true)
    // The real parser's start, not the import date (sports-lib: the startDate property).
    expect(result.startedAt).toBe(Date.parse('2026-11-10T10:00:00Z'))
    const record = activityFromPreview(result, { now: new Date('2026-12-01T12:00:00Z'), timeZone: 'UTC' })
    expect(record).toMatchObject({ d: '2026-11-10', at: Date.parse('2026-11-10T10:00:00Z') })
  })

  it('reads the sport the real parser recognised (sports-lib: the type property)', async () => {
    const run = gpx.replace('<trk><name>Walk</name>', '<trk><name>Run</name><type>running</type>')
    const result = await previewActivityFile({ name: 'run.gpx', size: run.length, text: async () => run }, {
      loadLibrary: async () => ({ SportsLib }), DOMParserCtor: (new Window()).DOMParser
    })
    expect(result.sport).toBe('run')
  })

  it('passes TCX and FIT to their appropriate library importers', async () => {
    const event = { getFirstActivity: () => ({
      getDistance: () => ({ getValue: () => 1000 }),
      getDuration: () => ({ getValue: () => 120 })
    }) }
    const imports = { importFromTCX: vi.fn(async () => event), importFromFit: vi.fn(async () => event) }
    const opts = { loadLibrary: async () => ({ SportsLib: imports }), DOMParserCtor: (new Window()).DOMParser }
    const tcx = await previewActivityFile({ name: 'trip.tcx', size: 20, text: async () => '<TrainingCenterDatabase />' }, opts)
    expect(tcx.durationMinutes).toBe(2)
    expect(imports.importFromTCX).toHaveBeenCalledTimes(1)
    const fit = await previewActivityFile({ name: 'watch.fit', size: 10, arrayBuffer: async () => new ArrayBuffer(10) }, opts)
    expect(fit.distanceKm).toBe(1)
    expect(imports.importFromFit).toHaveBeenCalledTimes(1)
  })
})

describe('importing a previewed activity into S.activities (ADR 0001/0002)', () => {
  const preview = over => ({ kind: 'FIT', filename: 'watch.fit', distanceM: 5000, durationS: 1800, startedAt: Date.parse('2026-11-10T10:00:00Z'), sport: 'run', distanceKm: 5, durationMinutes: 30, localOnly: true, ...over })

  it('extracts sport and start date from the library activity', async () => {
    // The shape sports-lib's Activity really has: properties, not getters.
    const event = { getFirstActivity: () => ({
      getDistance: () => ({ getValue: () => 5000 }),
      getDuration: () => ({ getValue: () => 1800 }),
      type: 'Road Running',
      startDate: new Date('2026-11-10T10:00:00Z'),
    }) }
    const opts = { loadLibrary: async () => ({ SportsLib: { importFromFit: async () => event } }), DOMParserCtor: (new Window()).DOMParser }
    const r = await previewActivityFile({ name: 'watch.fit', size: 10, arrayBuffer: async () => new ArrayBuffer(10) }, opts)
    expect(r.sport).toBe('run')
    expect(r.startedAt).toBe(Date.parse('2026-11-10T10:00:00Z'))
    expect(r.durationS).toBe(1800)
    expect(r.distanceM).toBe(5000)
  })

  it('builds a valid import record with a stable id and src import', () => {
    const a = activityFromPreview(preview(), { timeZone: 'UTC' })
    expect(a).toMatchObject({ d: '2026-11-10', sport: 'run', min: 30, km: 5, src: 'import', title: 'watch' })
    expect(a.id).toMatch(/^i/)
    expect(a.at).toBe(Date.parse('2026-11-10T10:00:00Z'))
  })

  it('the same file yields the same id (re-import never duplicates)', () => {
    const a = activityFromPreview(preview(), { timeZone: 'UTC' })
    const b = activityFromPreview(preview(), { timeZone: 'UTC' })
    expect(a.id).toBe(b.id)
    const S = {}
    expect(mergeImportedActivities(S, [a])).toBe(1)
    expect(mergeImportedActivities(S, [b])).toBe(0)
    expect(activitiesOf(S)).toHaveLength(1)
  })

  it('an unknown sport is other, never a silent guess', () => {
    const a = activityFromPreview(preview({ sport: 'underwater-basket-weaving' }), { timeZone: 'UTC' })
    expect(a.sport).toBe('other')
  })

  it('no usable duration means no record', () => {
    expect(activityFromPreview(preview({ durationS: 0 }), { timeZone: 'UTC' })).toBe(null)
    expect(activityFromPreview(null)).toBe(null)
    expect(activityFromPreview(preview({ durationS: 20 }), { timeZone: 'UTC' })).toBe(null)   // rounds to 0 min
  })

  it.each([
    ['duration over one day', { durationS: 86_401 }],
    ['distance above the history limit', { distanceM: 1_200_000 }],
    ['distance that rounds to the exclusive history limit', { distanceM: 999_999 }],
    ['reported distance below the precision of history', { distanceM: 4 }],
  ])('keeps a preview with %s out of history', (_label, metrics) => {
    expect(activityFromPreview(preview(metrics), { timeZone: 'UTC' })).toBeNull()
  })

  it('accepts the longest representable duration and distance without losing either metric', () => {
    const activity = activityFromPreview(preview({ durationS: 86_400, distanceM: 999_990 }), { timeZone: 'UTC' })
    expect(readActivity(activity)).toMatchObject({ min: 1440, km: 999.99 })
  })

  it('keeps accepting activities that did not report a distance', () => {
    const activity = activityFromPreview(preview({ distanceM: null }), { timeZone: 'UTC' })
    expect(activity).toMatchObject({ min: 30 })
    expect(activity).not.toHaveProperty('km')
  })

  it('walking is other, not a guessed hike', async () => {
    const event = { getFirstActivity: () => ({
      getDistance: () => ({ getValue: () => 1000 }),
      getDuration: () => ({ getValue: () => 1800 }),
      type: 'Walking',
    }) }
    const opts = { loadLibrary: async () => ({ SportsLib: { importFromFit: async () => event } }), DOMParserCtor: (new Window()).DOMParser }
    const r = await previewActivityFile({ name: 'walk.fit', size: 10, arrayBuffer: async () => new ArrayBuffer(10) }, opts)
    expect(r.sport).toBe('other')
  })

  it('a removed activity is not brought back by re-import', () => {
    const a = activityFromPreview(preview(), { timeZone: 'UTC' })
    const S = {}
    mergeImportedActivities(S, [a])
    S.activities[a.id] = { _ts: Date.now() }   // a stamped removal, the way History deletes
    expect(mergeImportedActivities(S, [a])).toBe(0)
    expect(activitiesOf(S)).toHaveLength(0)
  })

  it('the id does not depend on the time zone or the import day', () => {
    const tokyo = activityFromPreview(preview({ startedAt: Date.parse('2026-11-10T20:00:00Z') }), { timeZone: 'Asia/Tokyo', now: new Date('2026-11-11T00:00:00Z') })
    const ny = activityFromPreview(preview({ startedAt: Date.parse('2026-11-10T20:00:00Z') }), { timeZone: 'America/New_York', now: new Date('2026-12-01T00:00:00Z') })
    expect(tokyo.d).not.toBe(ny.d)   // filed on each device's own local day
    expect(tokyo.id).toBe(ny.id)     // but the same activity
  })

  it('an undated file keeps one id across days, and two different undated files never share one', () => {
    const undated = over => preview({ startedAt: null, fileKey: 'abc:10', ...over })
    const monday = activityFromPreview(undated(), { timeZone: 'UTC', now: new Date('2026-11-09T12:00:00Z') })
    const friday = activityFromPreview(undated(), { timeZone: 'UTC', now: new Date('2026-11-13T12:00:00Z') })
    expect(monday.id).toBe(friday.id)
    const S = {}
    mergeImportedActivities(S, [monday])
    S.activities[monday.id] = { _ts: Date.now() }   // removed
    expect(mergeImportedActivities(S, [friday])).toBe(0)
    const ride = activityFromPreview(undated({ fileKey: 'def:12', sport: 'ride' }), { timeZone: 'UTC', now: new Date('2026-11-09T12:00:00Z') })
    expect(ride.id).not.toBe(monday.id)
    // Neither a start nor a fingerprint: it could never be recognised again, so it is not offered.
    expect(activityFromPreview(preview({ startedAt: null }), { timeZone: 'UTC' })).toBe(null)
  })

  it('recognises the same offset-free TCX file when the parser uses a different local time zone', async () => {
    const tcx = '<TrainingCenterDatabase><Lap StartTime="2026-11-10T10:00:00" /></TrainingCenterDatabase>'
    const file = { name: 'trip.tcx', size: tcx.length, text: async () => tcx }
    const read = async (startDate, timeZone) => {
      const result = await previewActivityFile(file, {
        loadLibrary: async () => ({ SportsLib: { importFromTCX: async () => ({
          getFirstActivity: () => ({ startDate: new Date(startDate), getDuration: () => ({ getValue: () => 600 }) })
        }) } }),
        DOMParserCtor: (new Window()).DOMParser,
      })
      return activityFromPreview(result, { timeZone })
    }
    const first = await read('2026-11-10T10:00:00Z', 'UTC')
    const second = await read('2026-11-10T15:00:00Z', 'America/New_York')
    expect(second.at).not.toBe(first.at)
    expect(second.id).toBe(first.id)
    const S = {}
    expect(mergeImportedActivities(S, [first])).toBe(1)
    expect(mergeImportedActivities(S, [second])).toBe(0)
    S.activities[first.id] = { _ts: Date.now() }
    expect(mergeImportedActivities(S, [second])).toBe(0)
  })

  it('fingerprints the file and counts every activity it holds', async () => {
    const one = { getDistance: () => ({ getValue: () => 1000 }), getDuration: () => ({ getValue: () => 600 }) }
    const event = { getFirstActivity: () => one, getActivities: () => [one, one, one] }
    const opts = { loadLibrary: async () => ({ SportsLib: { importFromTCX: async () => event } }), DOMParserCtor: (new Window()).DOMParser }
    const a = await previewActivityFile({ name: 'a.tcx', size: 20, text: async () => '<TrainingCenterDatabase>a</TrainingCenterDatabase>' }, opts)
    const b = await previewActivityFile({ name: 'b.tcx', size: 20, text: async () => '<TrainingCenterDatabase>b</TrainingCenterDatabase>' }, opts)
    expect(a.activityCount).toBe(3)
    expect(a.fileKey).toBeTruthy()
    expect(a.fileKey).not.toBe(b.fileKey)
  })
})

describe('FIT round-trip with fit-export.js (pack 3.2: where representable)', () => {
  const T0 = Date.parse('2026-11-10T10:00:00Z')
  // A cardio-only run: the one workout shape fit-export writes as a run/ride lap session that a
  // FIT reader can hand back as a single activity with a sport, a duration and a distance.
  const runWorkout = {
    id: 'rt1', d: '2026-11-10', start: T0, end: T0 + 30 * 60000,
    entries: [{ id: 'run', target: { mode: 'cardio' }, sets: [{ min: 30, km: 5, done: true, at: T0 + 30 * 60000 }] }],
  }
  const fitOpts = { loadLibrary: async () => ({ SportsLib }), DOMParserCtor: (new Window()).DOMParser }
  const fitFile = bytes => ({ name: 'roundtrip.fit', size: bytes.length, arrayBuffer: async () => bytes.buffer })

  it('a workout exported to FIT imports back as the same run, duration, distance and day', async () => {
    const bytes = workoutFit(runWorkout, { unit: 'kg', version: '1.4.0', exOf: () => ({ n: 'Outdoor Run', bp: 'cardio', eq: '' }) })
    const result = await previewActivityFile(fitFile(bytes), fitOpts)
    expect(result.kind).toBe('FIT')
    expect(result.sport).toBe('run')
    expect(result.durationMinutes).toBe(30)
    expect(result.distanceKm).toBeCloseTo(5, 1)
    expect(result.startedAt).toBe(T0)
    const record = activityFromPreview(result, { now: new Date('2026-12-01T12:00:00Z'), timeZone: 'UTC' })
    expect(record).toMatchObject({ d: '2026-11-10', sport: 'run', min: 30, src: 'import', at: T0 })
    expect(record.km).toBeCloseTo(5, 1)
    // Re-importing the exported file is recognised, never a second activity.
    const S = {}
    expect(mergeImportedActivities(S, [record])).toBe(1)
    const again = activityFromPreview(await previewActivityFile(fitFile(bytes), fitOpts), { timeZone: 'UTC' })
    expect(again.id).toBe(record.id)
    expect(mergeImportedActivities(S, [again])).toBe(0)
  })

  it('a corrupt FIT (right extension, garbage bytes) is refused, not crashed on', async () => {
    const garbage = new Uint8Array([0x0e, 0x10, 0xd4, 0x08, 0xff, 0xff, 0xff, 0xff, 0x2e, 0x46, 0x49, 0x54, 0x00, 0x00, 1, 2, 3, 4])
    await expect(previewActivityFile(fitFile(garbage), fitOpts)).rejects.toThrow()
  })

  it('a truncated FIT (header cut short) is refused, not crashed on', async () => {
    const bytes = workoutFit(runWorkout, { exOf: () => ({ n: 'Outdoor Run', bp: 'cardio' }) })
    const cut = bytes.slice(0, 6)   // half a header: no complete .FIT container
    await expect(previewActivityFile({ name: 'cut.fit', size: cut.length, arrayBuffer: async () => cut.buffer }, fitOpts)).rejects.toThrow()
  })
})
