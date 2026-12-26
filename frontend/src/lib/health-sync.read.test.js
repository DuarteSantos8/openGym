import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// v1.4.3 (#544, #127): reading heart rate and weigh-ins back from Health Connect / Apple Health.
// The native plugin and the app's data directory are played in memory, the store by a plain
// object and an `apply` that runs the change on it (as useStore's update does).
const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), calls: [], platform: 'android', granted: { heartRate: true, weight: true }, hr: [], weights: [], fail: null }
})

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path }) => {
      if (!h.files.has(path)) throw new Error('File does not exist')
      return { data: h.files.get(path) }
    },
    writeFile: async ({ path, data }) => { h.files.set(path, data); h.saves++ },
  },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: () => ({
    // `available` (v1.4.7): the read names the build declares; only set by the Play-build tests.
    status: async () => ({ status: 'available', granted: !!h.writeGranted, heartRate: !!h.writeHr, read: { ...h.granted }, ...(h.available ? { available: h.available, history: h.available.includes('history') } : {}) }),
    requestPermissions: async arg => {
      h.calls.push(['request', arg])
      return h.platform === 'ios' ? { granted: false } : { granted: !!h.writeGranted, read: { ...h.granted } }
    },
    readHeartRate: async arg => {
      h.calls.push(['readHeartRate', arg])
      if (h.onReadHeartRate) await h.onReadHeartRate(arg)
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { samples: h.hr.filter(([t]) => t >= arg.from && t <= arg.to), origins: ['com.garmin.android.apps.connectmobile'] }
    },
    readWeights: async arg => {
      h.calls.push(['readWeights', arg])
      if (h.onReadWeights) await h.onReadWeights(arg)
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { records: h.weights.filter(r => r.t >= arg.since) }
    },
    readWorkouts: async arg => {
      h.calls.push(['readWorkouts', arg])
      if (h.onReadWorkouts) await h.onReadWorkouts(arg)
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { records: (h.workouts || []).filter(r => r.start >= arg.since) }
    },
    readBody: async arg => {
      h.calls.push(['readBody', arg])
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { records: (h.body || []).filter(r => r.t >= arg.since) }
    },
    readVitals: async arg => {
      h.calls.push(['readVitals', arg])
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return h.vitals || {}
    },
    write: async arg => { h.calls.push(['write', arg]) },
    remove: async () => {},
    openSettings: async () => {},
    setEnabled: async () => {},
  }),
}))

// 20:00 on the 15th on the machine's clock: a weigh-in's day is the local one, so the fixture
// days hold in any time zone (the audit runs this in UTC+14 and Los Angeles too).
const NOW = new Date(2026, 9, 15, 20, 0, 0).getTime()
const s = sec => NOW - 3600e3 + sec * 1000
const dense = (from, to, bpm) => { const out = []; for (let x = from; x <= to; x++) out.push([s(x), bpm]); return out }
const workout = (id, endSec = 600, extra = {}) => ({ id, d: '2026-10-15', name: 'Push', start: s(0), end: s(endSec), entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true, at: s(100) }] }], ...extra })
const reads = kind => h.calls.filter(c => c[0] === kind)
const file = () => JSON.parse(h.files.get('opengym-health.json') || 'null')

let hs, S, applied
const getState = () => S
const apply = fn => { applied++; const next = JSON.parse(JSON.stringify(S)); fn(next); S = next }
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.resetModules()
  h.files.clear(); h.saves = 0; h.calls = []; h.platform = 'android'; h.granted = { heartRate: true, weight: true, exercise: true }; h.writeGranted = false; h.writeHr = false; h.hr = []; h.weights = []; h.workouts = []; h.onReadWeights = null; h.onReadWorkouts = null; h.fail = null; h.available = null; h.body = null; h.vitals = null
  S = { unit: 'kg', workouts: [workout('w1')], bodyweight: [] }
  applied = 0
  hs = await import('./health-sync.js')
})

// restoreAllMocks: the history tests spy on registerPlugin, which outlived them in a shuffled order.
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('switched off (the default)', () => {
  it('reads nothing at all', async () => {
    await hs.loadHealth()
    h.hr = dense(0, 600, 130)
    await hs.readHealth(getState, { force: true, now: NOW, apply })
    expect(h.calls).toEqual([])
    expect(applied).toBe(0)
  })
})

describe('heart rate', () => {
  it('asks for that read permission only, then fills the workout just finished', async () => {
    h.hr = dense(0, 600, 130)
    const r = await hs.enableRead('hr', getState, { apply })
    expect(r.ok).toBe(true)
    expect(h.calls[0]).toEqual(['request', { read: ['heartRate'], write: [] }])
    expect(reads('readHeartRate')).toHaveLength(1)
    expect(S.workouts[0].entries[0].sets[0].hr).toEqual({ avg: 130, max: 130 })
    expect(S.workouts[0].hr).toMatchObject({ src: 'hc', avg: 130 })
    expect(file()).toMatchObject({ readHr: true, readWeight: false, on: false })
    expect(reads('write')).toEqual([])
  })

  it('stays off when the permission is not granted', async () => {
    h.granted.heartRate = false
    expect(await hs.enableRead('hr', getState, { apply })).toEqual({ ok: false, reason: 'denied' })
    expect(reads('readHeartRate')).toEqual([])
    expect(file()).toBeNull()
  })

  it('looks only at workouts of the last 24 hours, and not more than every few minutes', async () => {
    S.workouts.push({ ...workout('old'), start: NOW - 30 * 3600e3, end: NOW - 29 * 3600e3 })
    await hs.enableRead('hr', getState, { apply })
    expect(reads('readHeartRate').map(c => c[1].from)).toEqual([s(0)])
    // Nothing yet (the watch has not synced): tried again later, not right away.
    await hs.readHealth(getState, { now: NOW + 60e3, apply })
    expect(reads('readHeartRate')).toHaveLength(1)
    h.hr = dense(0, 600, 125)
    await hs.readHealth(getState, { now: NOW + 11 * 60e3, apply })
    expect(reads('readHeartRate')).toHaveLength(2)
    expect(S.workouts[0].hr.avg).toBe(125)
    // A day later it stops looking.
    await hs.readHealth(getState, { force: true, now: NOW + 25 * 3600e3, apply })
    expect(reads('readHeartRate')).toHaveLength(2)
  })

  it('never touches the Apple Watch’s own reading on the iPhone', async () => {
    vi.resetModules(); h.platform = 'ios'; hs = await import('./health-sync.js')
    const watch = { avg: 111, max: 140 }
    S.workouts[0].entries[0].sets[0].hr = watch
    S.workouts[0].hr = { avg: 110, max: 140, src: 'watch', n: 600 }
    h.hr = dense(0, 600, 150)
    await hs.enableRead('hr', getState, { apply })
    expect(S.workouts[0].entries[0].sets[0].hr).toEqual(watch)
    expect(S.workouts[0].hr.src).toBe('watch')
  })

  it('a withdrawn permission is remembered, for Settings to offer asking again', async () => {
    await hs.enableRead('hr', getState, { apply })
    h.fail = 'permission'
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(file().readError).toBe('permission')
  })

  it('turning it off stops the reads and keeps what came in', async () => {
    h.hr = dense(0, 600, 130)
    await hs.enableRead('hr', getState, { apply })
    await hs.disableRead('hr')
    S.workouts.push(workout('w2'))
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(reads('readHeartRate')).toHaveLength(1)
    expect(S.workouts[0].hr.src).toBe('hc')
  })

  // #1370: Samsung Health writes hourly per-minute HR blocks to Health Connect; openGym reads them,
  // caches the series (bucketed at 5 s for dense sources, kept as-is for sparser ones), and writes
  // a HeartRateRecord over the exact workout window.
  it('caches HR (per-minute as-is, dense 1 Hz at 5 s mean) and writes it back to Health Connect (#1370)', async () => {
    h.writeGranted = true; h.writeHr = true
    await hs.enableHealth(S)
    expect(reads('write')[0][1].sessions[0]).not.toHaveProperty('hr')
    h.calls = []
    // Per-minute samples (Samsung Health shape) over the 10-minute workout.
    h.hr = Array.from({ length: 11 }, (_, m) => [s(m * 60), 115 + m * 3])
    await hs.enableRead('hr', getState, { apply })
    expect(file().hrSamples.w1.samples).toEqual(h.hr)
    expect(reads('write')).toHaveLength(1)
    expect(reads('write')[0][1].sessions[0].hr).toEqual(h.hr)
    expect(reads('write')[0][1].sessions[0].start).toBe(s(0))
    expect(reads('write')[0][1].sessions[0].end).toBe(s(600))

    // Dense 1 Hz readings from a watch/tracker are averaged into 5-second buckets (121 points over 600 s).
    h.calls = []
    h.hr = dense(0, 600, 142)
    await hs.readHealth(getState, { apply, force: true, now: NOW + 11 * 60e3 })
    expect(file().hrSamples.w1.samples).toHaveLength(121)
    expect(reads('write').at(-1)[1].sessions[0].hr).toHaveLength(121)
  })

  it('never replaces watch-recorded hrSamples with a Health Connect read', async () => {
    h.writeGranted = true; h.writeHr = true
    await hs.enableHealth(S)
    const watchSamples = [[s(0), 140], [s(5), 155]]
    await hs.recordWorkoutHrSamples('w1', watchSamples, { src: 'watch', n: 120, S })
    h.hr = dense(0, 600, 120)
    await hs.enableRead('hr', getState, { apply })
    expect(file().hrSamples.w1).toMatchObject({ src: 'watch', samples: watchSamples })
  })

  it('rejects HR samples for a workout deleted mid-read before trimming hrSamples', async () => {
    h.writeGranted = true; h.writeHr = true
    await hs.enableHealth(S)
    const live = Array.from({ length: hs.HR_SAMPLES_MAX }, (_, i) => workout('keep-' + i))
    for (let i = 0; i < hs.HR_SAMPLES_MAX; i++) {
      await hs.recordWorkoutHrSamples('keep-' + i, [[s(0), 120], [s(5), 125]], { src: 'watch', n: 10, now: i + 1, S: { unit: 'kg', workouts: live, bodyweight: [] } })
    }
    const doomed = workout('w-del')
    S = { unit: 'kg', workouts: [doomed, ...live], bodyweight: [], deleted: { workouts: {} } }
    h.hr = dense(0, 600, 130)
    await hs.enableRead('hr', () => {
      // Simulate deletion landing during/right after readHeartRate completes.
      if (reads('readHeartRate').length > 0) S = { unit: 'kg', workouts: live, bodyweight: [], deleted: { workouts: { 'w-del': NOW } } }
      return S
    }, { apply })
    expect(file().hrSamples['w-del']).toBeUndefined()
    expect(file().hrSamples['keep-0']).toBeDefined()
    expect(Object.keys(file().hrSamples)).toHaveLength(hs.HR_SAMPLES_MAX)
  })

  it('tracks workout bounds on cached hrSamples, refreshes shrunk windows, and drops stale in-flight reads', async () => {
    h.writeGranted = true; h.writeHr = true
    await hs.enableHealth(S)
    S = { unit: 'kg', workouts: [workout('w1', 600)], bodyweight: [] }
    h.hr = dense(0, 600, 130)
    await hs.enableRead('hr', getState, { apply })
    expect(file().hrSamples.w1.span).toBe(`${s(0)}-${s(600)}`)
    const wideCount = file().hrSamples.w1.samples.length
    expect(wideCount).toBe(121)

    // Shrinking bounds yields fewer samples (61 < 121) but still replaces the stale wider window.
    S = { unit: 'kg', workouts: [workout('w1', 300)], bodyweight: [] }
    await hs.readHealth(getState, { force: true, now: NOW + 11 * 60e3, apply })
    expect(file().hrSamples.w1.span).toBe(`${s(0)}-${s(300)}`)
    expect(file().hrSamples.w1.samples.length).toBe(61)

    // If workout bounds change while readHeartRate is in flight, do not commit the stale-window cache entry.
    S = { unit: 'kg', workouts: [workout('w1', 420)], bodyweight: [] }
    const res = await hs.readHealth(() => {
      if (reads('readHeartRate').length >= 3 && S.workouts[0].end === s(420)) {
        S = { unit: 'kg', workouts: [workout('w1', 240)], bodyweight: [] }
      }
      return S
    }, { force: true, now: NOW + 22 * 60e3, apply })
    expect(res.hrSamples.w1.span).toBe(`${s(0)}-${s(300)}`)
    expect(res.hrSamples.w1.samples.length).toBe(61)
  })
})

describe('weigh-ins', () => {
  const rec = (hAgo, kg, extra = {}) => ({ t: NOW - hAgo * 3600e3, kg, id: 'r' + hAgo, origin: 'com.withings.wiscale2', clientId: null, ...extra })

  it('reads the last 30 days the first time, then from the newest seen', async () => {
    h.weights = [rec(2, 80.4), rec(26, 81, { clientId: 'opengym-bw-2026-10-14' })]
    await hs.enableRead('weight', getState, { apply })
    expect(h.calls[0]).toEqual(['request', { read: ['weight'], write: [] }])
    expect(reads('readWeights')[0][1].since).toBe(NOW - 30 * 24 * 3600e3)
    expect(S.bodyweight).toHaveLength(1)
    expect(S.bodyweight[0]).toMatchObject({ d: '2026-10-15', w: 80.4, t: NOW - 2 * 3600e3, src: 'hc' })
    expect(S.bodyweight[0].ins).toHaveLength(1)
    expect(file().wCursor).toBe(NOW - 2 * 3600e3)
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(reads('readWeights')[1][1].since).toBe(NOW - 2 * 3600e3 - 2 * 24 * 3600e3)
  })

  it('changes nothing on a second read of the same records', async () => {
    h.weights = [rec(2, 80.4)]
    await hs.enableRead('weight', getState, { apply })
    expect(applied).toBe(1)
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(applied).toBe(1)
  })

  // A read runs on every save, a set tick included: one that found nothing new writes no file.
  it('a pass with nothing new leaves the file alone', async () => {
    h.weights = [rec(2, 80.4)]
    await hs.enableRead('weight', getState, { apply })
    const saves = h.saves
    await hs.readHealth(getState, { now: NOW + 60e3, apply })
    expect(h.saves).toBe(saves)
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(h.saves).toBe(saves)   // read again, the same weigh-in
    h.weights.push(rec(1, 80.2))
    await hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply })
    expect(h.saves).toBe(saves + 1)
    expect(file().wCursor).toBe(NOW - 3600e3)
  })

  // #859: the scale's weigh-in joins the typed one at its own time; the typed one is not touched.
  it('keeps a weigh-in typed into openGym that day, the scale\'s beside it', async () => {
    S.bodyweight = [{ d: '2026-10-15', w: 82, t: NOW - 10 * 3600e3 }]
    h.weights = [rec(2, 80.4)]
    await hs.enableRead('weight', getState, { apply })
    expect(applied).toBe(1)
    expect(S.bodyweight[0].ins.map(r => [r.id, r.w, r.src || null])).toEqual([['0', 82, null], [S.bodyweight[0].ins[1].id, 80.4, 'hc']])
  })

  it('on the iPhone, where Apple Health never says whether reading is allowed, just reads', async () => {
    vi.resetModules(); h.platform = 'ios'; hs = await import('./health-sync.js')
    h.weights = [rec(2, 80.4)]
    expect((await hs.enableRead('weight', getState, { apply })).ok).toBe(true)
    expect(S.bodyweight[0].src).toBe('ah')
  })
})

// Idea from #801 (antoni-heredia): Health Connect's history permission lets the first read of
// weigh-ins go further back than the 30 days before the grant.
describe('weigh-ins with the history permission', () => {
  const rec = (dAgo, kg) => ({ t: NOW - dAgo * 24 * 3600e3, kg, id: 'd' + dAgo, origin: 'com.withings.wiscale2', clientId: null })
  const withHistory = async (granted, platform = 'android') => {
    vi.resetModules()
    h.platform = platform
    h.granted = { heartRate: true, weight: true, history: granted }
    const core = await import('@capacitor/core')
    const hc = core.registerPlugin()
    vi.spyOn(core, 'registerPlugin').mockReturnValue({ ...hc, status: async () => ({ status: 'available', granted: false, read: { ...h.granted }, history: true }) })
    hs = await import('./health-sync.js')
  }

  it('asks for it with the weight and then reads a year back', async () => {
    await withHistory(true)
    h.weights = [rec(200, 84), rec(1, 80)]
    await hs.enableRead('weight', getState, { apply })
    expect(h.calls[0]).toEqual(['request', { read: ['weight', 'history'], write: [] }])
    expect(reads('readWeights')[0][1].since).toBe(NOW - 365 * 24 * 3600e3)
    expect(S.bodyweight.map(b => b.w)).toEqual([84, 80])
    expect(file().wHistory).toBe(true)
  })

  it('refused, it still reads the 30 days', async () => {
    await withHistory(false)
    h.weights = [rec(200, 84), rec(1, 80)]
    expect((await hs.enableRead('weight', getState, { apply })).ok).toBe(true)
    expect(reads('readWeights')[0][1].since).toBe(NOW - 30 * 24 * 3600e3)
    expect(S.bodyweight.map(b => b.w)).toEqual([80])
    expect(file().wHistory).toBe(false)
  })

  it('taken back later, the read falls back to 30 days instead of failing', async () => {
    await withHistory(true)
    await hs.enableRead('weight', getState, { apply })
    h.calls = []
    const core = await import('@capacitor/core')
    const plugin = core.registerPlugin()
    let first = true
    const readWeights = plugin.readWeights
    plugin.readWeights = async arg => {
      if (first) { first = false; h.calls.push(['readWeights', arg]); throw Object.assign(new Error('no'), { code: 'permission' }) }
      return readWeights(arg)
    }
    h.weights = [rec(1, 79.5)]
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(reads('readWeights').map(c => c[1].since)).toEqual([NOW + 3 * 60e3 - 365 * 24 * 3600e3, NOW + 3 * 60e3 - 30 * 24 * 3600e3])
    expect(file().wHistory).toBe(false)
    expect(file().readError).toBe(null)
  })

  it('heart rate and the iPhone never ask for it', async () => {
    await withHistory(true)
    await hs.enableRead('hr', getState, { apply })
    expect(h.calls[0]).toEqual(['request', { read: ['heartRate'], write: [] }])
    await withHistory(true, 'ios')
    h.calls = []
    await hs.enableRead('weight', getState, { apply })
    expect(h.calls[0]).toEqual(['request', { read: ['weight'], write: [] }])
  })
})

describe('body composition (v1.4.5)', () => {
  it('asks for the four reads, keeps what the scale saved in this phone\'s file, never in the log', async () => {
    h.granted = { heartRate: false, weight: false, body: true }
    h.body = [{ kind: 'fat', t: NOW - 3600e3, v: 18.2, id: 'a', origin: 'com.withings.wiscale2' }, { kind: 'bmr', t: NOW - 3600e3, v: 1790, id: 'b' }]
    const r = await hs.enableRead('body', getState, { apply })
    expect(r.ok).toBe(true)
    expect(reads('request')[0][1].read).toEqual(['bodyFat', 'leanMass', 'boneMass', 'bodyWater', 'bmr'])
    expect(reads('readBody')).toHaveLength(1)
    expect(file().body.fat).toEqual([{ t: NOW - 3600e3, v: 18.2, id: 'a' }])
    expect(file().body.bmr).toHaveLength(1)
    expect(applied).toBe(0)
    // Off keeps what came in.
    const off = await hs.disableRead('body')
    expect(off.readBody).toBe(false)
    expect(off.body.fat).toHaveLength(1)
  })
  it('turns down when Health Connect refused all four', async () => {
    h.granted = { heartRate: false, weight: false, body: false }
    expect((await hs.enableRead('body', getState, { apply })).reason).toBe('denied')
  })
})

describe('vitals (v1.4.5)', () => {
  it('asks for sleep, resting heart rate, HRV and steps, keeps them in this phone\'s file, never in the log', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = {
      sleep: [{ s: new Date(2026, 9, 14, 23).getTime(), e: new Date(2026, 9, 15, 7).getTime(), a: 0 }],
      rhr: [{ t: NOW - 3600e3 * 10, v: 54 }], hrv: [], steps: [{ d: '2026-10-15', n: 6400 }], hrvKind: 'rmssd',
    }
    const r = await hs.enableRead('vitals', getState, { apply })
    expect(r.ok).toBe(true)
    expect(reads('request')[0][1].read).toEqual(['sleep', 'restingHeartRate', 'hrv', 'steps'])
    // The first read goes a month back.
    expect(reads('readVitals')[0][1]).toEqual({ from: '2026-09-15' })
    expect(file().vitals.days['2026-10-15']).toEqual({ sleepMin: 480, rhr: 54, steps: 6400 })
    expect(applied).toBe(0)
    const off = await hs.disableRead('vitals')
    expect(off.readVitals).toBe(false)
    expect(off.vitals.days['2026-10-15'].steps).toBe(6400)
  })
  it('turns down when none of the four was allowed', async () => {
    h.granted = { heartRate: false, weight: false, vitals: false }
    expect((await hs.enableRead('vitals', getState, { apply })).reason).toBe('denied')
  })
})

// v1.4.7, Google Play review 2026-12-11: the Play build declares fewer read permissions
// (src/play/AndroidManifest.xml) and the native status lists the ones it has (`available`).
describe('a build that declares fewer health permissions (Play)', () => {
  const PLAY = ['heartRate', 'weight', 'bodyFat', 'leanMass', 'exercise']

  it('asks only for body fat and lean mass with body composition', async () => {
    h.available = PLAY
    h.granted = { heartRate: false, weight: false, body: true }
    expect((await hs.enableRead('body', getState, { apply })).ok).toBe(true)
    expect(reads('request')[0][1].read).toEqual(['bodyFat', 'leanMass'])
  })

  it('never asks for vitals, and a switch from an earlier build reads nothing and stays in the file', async () => {
    h.available = PLAY
    h.granted = { heartRate: false, weight: false, vitals: true }
    expect(await hs.enableRead('vitals', getState, { apply })).toEqual({ ok: false, reason: 'unsupported' })
    expect(reads('request')).toEqual([])
    h.files.set('opengym-health.json', JSON.stringify({ readVitals: true, vitals: { days: { '2026-10-14': { steps: 5000 } } } }))
    vi.resetModules()
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    await hs.readHealth(getState, { force: true, now: NOW, apply })
    expect(reads('readVitals')).toEqual([])
    expect(file().readVitals).toBe(true)
  })

  it('reads weigh-ins without the history permission', async () => {
    h.available = PLAY
    await hs.enableRead('weight', getState, { apply })
    expect(reads('request')[0][1].read).toEqual(['weight'])
    expect(file().wHistory).toBe(false)
  })

  it('a build that declares them all asks as before', async () => {
    h.available = [...PLAY, 'boneMass', 'bodyWater', 'bmr', 'sleep', 'restingHeartRate', 'hrv', 'steps', 'history']
    h.granted = { heartRate: false, weight: false, vitals: true }
    await hs.enableRead('vitals', getState, { apply })
    expect(reads('request')[0][1].read).toEqual(['sleep', 'restingHeartRate', 'hrv', 'steps'])
    expect(reads('readVitals')).toHaveLength(1)
  })

  it('healthCaps says what the page may offer', async () => {
    h.available = PLAY
    expect(await hs.healthCaps()).toEqual({ reads: PLAY })
  })
})

describe('stoppingReads cursor guard', () => {
  const wRec = (hAgo, kg, extra = {}) => ({ t: NOW - hAgo * 3600e3, kg, id: 'w' + hAgo, origin: 'com.withings.wiscale2', clientId: null, ...extra })
  const aRec = (hAgo, sport = 'run', id = 'a' + hAgo, min = 30) => ({
    id, sport, start: NOW - hAgo * 3600e3, end: NOW - hAgo * 3600e3 + min * 60e3, title: 'Run', origin: 'com.strava',
  })

  it('advances wCursor for duplicate-only batches but does not apply or advance wCursor when stoppingReads fires mid-read', async () => {
    h.weights = [wRec(5, 81.0)]
    await hs.enableRead('weight', getState, { apply })
    expect(file().wCursor).toBe(NOW - 5 * 3600e3)

    // Duplicate-only batch (matches existing typed reading at the same minute) skips apply but advances wCursor.
    const tDup = NOW - 3 * 3600e3
    const dDup = new Date(tDup)
    const atDup = `${String(dDup.getHours()).padStart(2, '0')}:${String(dDup.getMinutes()).padStart(2, '0')}`
    S.bodyweight[0].ins.push({ id: 'typed', at: atDup, w: 82.0, t: tDup })
    h.weights = [wRec(5, 81.0), wRec(3, 82.0)]
    const beforeApplied = applied
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(applied).toBe(beforeApplied)
    expect(file().wCursor).toBe(tDup)

    // stoppingReads triggered while readWeights is in flight prevents both applying records and advancing wCursor.
    let releaseWeights
    let weightsStarted = false
    const gate = new Promise(resolve => { releaseWeights = resolve })
    h.onReadWeights = async () => { weightsStarted = true; await gate }
    h.weights = [wRec(1, 79.5)]
    const readP = hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply })
    await vi.waitFor(() => expect(weightsStarted).toBe(true))
    const stopP = hs.disableHealth({ stopReads: true })
    releaseWeights()
    await Promise.all([readP, stopP])
    expect(applied).toBe(beforeApplied)
    expect(S.bodyweight[0].ins.some(r => r.w === 79.5)).toBe(false)
    expect(file().wCursor).toBe(tDup)
  })

  it('advances sCursor for duplicate-only batches but does not apply or advance sCursor when stoppingReads fires mid-read', async () => {
    h.workouts = [aRec(6, 'run', 'a6')]
    await hs.enableRead('sport', getState, { apply })
    expect(Object.keys(S.activities || {})).toHaveLength(1)
    expect(file().sCursor).toBe(NOW - 6 * 3600e3)

    // Duplicate-only batch (same sport within 5 min of existing activity) skips apply but advances sCursor.
    const tDup = NOW - 6 * 3600e3 + 60e3
    h.workouts = [
      aRec(6, 'run', 'a6'),
      { id: 'a6-dup', sport: 'run', start: tDup, end: tDup + 30 * 60e3, title: 'Run dup', origin: 'com.garmin' },
    ]
    const beforeApplied = applied
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(applied).toBe(beforeApplied)
    expect(Object.keys(S.activities)).toHaveLength(1)
    expect(file().sCursor).toBe(tDup)

    // stoppingReads triggered while readWorkouts is in flight prevents both applying records and advancing sCursor.
    let releaseWorkouts
    let workoutsStarted = false
    const gate = new Promise(resolve => { releaseWorkouts = resolve })
    h.onReadWorkouts = async () => { workoutsStarted = true; await gate }
    h.workouts = [aRec(3, 'run', 'a3')]
    const readP = hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply })
    await vi.waitFor(() => expect(workoutsStarted).toBe(true))
    const stopP = hs.disableHealth({ stopReads: true })
    releaseWorkouts()
    await Promise.all([readP, stopP])
    expect(applied).toBe(beforeApplied)
    expect(Object.keys(S.activities)).toHaveLength(1)
    expect(file().sCursor).toBe(tDup)
  })

  it('throttles hrTried by workout bounds so edited bounds re-read immediately while unchanged bounds stay throttled', async () => {
    const start1 = NOW - 10 * 3600e3
    const end1 = start1 + 60 * 60e3
    S.workouts = [{ id: 'w-edit', start: start1, end: end1, entries: [] }]
    h.hr = [[start1 + 10_000, 125], [start1 + 20_000, 130]]
    await hs.enableRead('hr', getState, { apply })
    h.calls = []

    // Unchanged workout within throttle window is skipped.
    await hs.readHealth(getState, { force: true, now: NOW + 30e3, apply })
    expect(h.calls.filter(c => c[0] === 'readHeartRate')).toEqual([])

    // Edited bounds trigger an immediate re-read even inside the throttle window.
    const start2 = start1 - 8 * 60e3
    const end2 = end1 - 8 * 60e3
    S.workouts = [{ id: 'w-edit', start: start2, end: end2, entries: [] }]
    await hs.readHealth(getState, { force: true, now: NOW + 60e3, apply })
    expect(h.calls.filter(c => c[0] === 'readHeartRate')).toEqual([
      ['readHeartRate', { from: start2, to: end2 + 5 * 60e3 }],
    ])
    expect(file().hrTried['w-edit']).toEqual({ at: NOW + 60e3, span: `${start2}-${end2}` })
  })

  it('stops an in-flight HR read pass immediately when disableHealth({ stopReads: true }) starts', async () => {
    h.files.set('opengym-health.json', JSON.stringify({ on: false, readHr: true, hrTried: {}, hrSamples: {} }))
    vi.resetModules()
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    const w1 = { id: 'w-stop-1', start: NOW - 4 * 3600e3, end: NOW - 3 * 3600e3, entries: [] }
    const w2 = { id: 'w-stop-2', start: NOW - 2 * 3600e3, end: NOW - 1 * 3600e3, entries: [] }
    S.workouts = [w1, w2]
    h.hr = [[w1.start + 10_000, 140], [w2.start + 10_000, 150]]

    let releaseHr
    let hrStarted = false
    const gate = new Promise(resolve => { releaseHr = resolve })
    h.onReadHeartRate = async () => { hrStarted = true; await gate }
    h.calls = []
    try {
      const readP = hs.readHealth(getState, { force: true, now: NOW, apply })
      await vi.waitFor(() => expect(hrStarted).toBe(true))
      const stopP = hs.disableHealth({ stopReads: true })
      releaseHr()
      await Promise.all([readP, stopP])
    } finally {
      h.onReadHeartRate = null
      releaseHr?.()
    }
    expect(h.calls.filter(c => c[0] === 'readHeartRate')).toHaveLength(1)
    expect(file().hrSamples || {}).toEqual({})
    expect(file().readHr).toBe(false)
  })
})

