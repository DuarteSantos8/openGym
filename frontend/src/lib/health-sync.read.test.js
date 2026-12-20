import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stampChange } from './sync-merge.ts'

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
    writeFile: async ({ path, data }) => { h.onWrite?.(); if (h.failWrite) throw new Error('disk full'); h.files.set(path, data); h.saves++ },
  },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: () => ({
    // `available` (v1.4.7): the read names the build declares; only set by the Play-build tests.
    status: async () => ({ status: 'available', granted: false, read: { ...h.granted }, ...(h.available ? { available: h.available, history: h.available.includes('history') } : {}) }),
    requestPermissions: async arg => {
      h.calls.push(['request', arg])
      return h.platform === 'ios' ? { granted: false } : { granted: false, read: { ...h.granted } }
    },
    readHeartRate: async arg => {
      h.calls.push(['readHeartRate', arg])
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { samples: h.hr.filter(([t]) => t >= arg.from && t <= arg.to), origins: ['com.garmin.android.apps.connectmobile'] }
    },
    readWeights: async arg => {
      h.calls.push(['readWeights', arg])
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { records: h.weights.filter(r => r.t >= arg.since) }
    },
    readBody: async arg => {
      h.calls.push(['readBody', arg])
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { records: (h.body || []).filter(r => r.t >= arg.since) }
    },
    readVitals: async arg => {
      h.calls.push(['readVitals', arg])
      if (h.vGate) await h.vGate
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return h.vitals || {}
    },
    write: async () => { h.calls.push(['write']); if (h.gate) await h.gate },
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
// The store's own update (useStore's update): the change stamped like any other, after every stamp
// the copy holds (sync-merge.ts stampChange).
const stamping = fn => { applied++; const prev = S; const next = JSON.parse(JSON.stringify(S)); fn(next); next._ts = stampChange(prev, next, Date.now()); S = next }
// The store's saveNow: true once the change is on disk.
const saved = async () => true
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.resetModules()
  h.files.clear(); h.saves = 0; h.calls = []; h.platform = 'android'; h.granted = { heartRate: true, weight: true }; h.hr = []; h.weights = []; h.fail = null; h.available = null; h.body = null; h.vitals = null; h.gate = null; h.failWrite = false; h.vGate = null; h.onWrite = null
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
  it('keeps them off the log until the second switch, then a day at a time, and can take them off again', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { rhr: [{ t: NOW - 3600e3 * 10, v: 54 }], steps: [{ d: '2026-10-15', n: 6400 }], hrvKind: 'rmssd' }
    await hs.enableRead('vitals', getState, { apply })
    expect(file().keepVitals).toBe(false)
    expect(S.vitals).toBeUndefined()
    // On: what this phone has goes into the log at once.
    const on = await hs.setKeepVitals(true, { getState, apply, now: NOW })
    expect(on.keepVitals).toBe(true)
    expect(S.vitals).toEqual({ '2026-10-15': { rhr: 54, steps: 6400, _f: { rhr: NOW, steps: NOW }, _ts: NOW } })
    // A read that brings nothing new changes nothing; a new step count restamps that day only.
    const before = applied
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply })
    expect(applied).toBe(before)
    h.vitals = { steps: [{ d: '2026-10-15', n: 8000 }] }
    await hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply })
    expect(S.vitals['2026-10-15']).toEqual({ rhr: 54, steps: 8000, _f: { rhr: NOW, steps: NOW + 6 * 60e3 }, _ts: NOW + 6 * 60e3 })
    // Off, keeping what is there: the log keeps the days, no further ones arrive.
    await hs.setKeepVitals(false, { getState, apply, now: NOW + 7 * 60e3 })
    h.vitals = { steps: [{ d: '2026-10-15', n: 9000 }] }
    await hs.readHealth(getState, { force: true, now: NOW + 10 * 60e3, apply })
    expect(S.vitals['2026-10-15'].steps).toBe(8000)
    // Off and removed: one stamped marker, so the removal syncs and takes other phones' days too.
    await hs.setKeepVitals(false, { clear: true, getState, apply, now: NOW + 11 * 60e3 })
    expect(S.vitals).toEqual({ _clear: { _ts: NOW + 11 * 60e3 } })
    expect(file().vSent).toBeNull()
  })
  it('a read that brought nothing new never puts this phone\'s day back over another phone\'s', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, saveNow: saved, now: NOW })
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
    // Another phone's later copy of the day arrives through the sync.
    S = { ...S, vitals: { '2026-10-15': { sleepMin: 420, steps: 8000, _ts: NOW + 60e3 } } }
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply, saveNow: saved })
    expect(S.vitals['2026-10-15']).toEqual({ sleepMin: 420, steps: 8000, _ts: NOW + 60e3 })
    // This phone's own count moves: only that goes in, the other phone's sleep stays.
    h.vitals = { steps: [{ d: '2026-10-15', n: 1500 }] }
    await hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply, saveNow: saved })
    expect(S.vitals['2026-10-15']).toEqual({ sleepMin: 420, steps: 1500, _f: { sleepMin: NOW + 60e3, steps: NOW + 6 * 60e3 }, _ts: NOW + 6 * 60e3 })
    // A removal another phone made stays: the unchanged read does not fill the day back in.
    S = { ...S, vitals: { _clear: { _ts: NOW + 7 * 60e3 } } }
    await hs.readHealth(getState, { force: true, now: NOW + 9 * 60e3, apply })
    expect(S.vitals).toEqual({ _clear: { _ts: NOW + 7 * 60e3 } })
  })
  // What this phone put in (vSent) is recorded only after the log holds it on disk (saveNow). Killed
  // in between, the file has no record yet, and the next start makes the copy again.
  it('records what the first copy put in only after the log saved it, and makes it again when killed before', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    const seen = []
    const saveNow = () => { seen.push({ vitals: S.vitals, vSent: file().vSent, keep: file().keepVitals }); return new Promise(() => {}) }
    hs.setKeepVitals(true, { getState, apply, saveNow, now: NOW })
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toEqual({ vitals: { '2026-10-15': expect.objectContaining({ steps: 1200 }) }, vSent: null, keep: true })
    // The app is killed before the log reached the disk: the change is lost, the switch is on.
    vi.resetModules()
    hs = await import('./health-sync.js')
    S = { unit: 'kg', workouts: [], bodyweight: [] }
    await hs.loadHealth()
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply, saveNow: saved })
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
  })
  it('a read records what it put in only after the log saved it', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    let saves = 0
    await hs.setKeepVitals(true, { getState, apply, saveNow: async () => { saves++; return true }, now: NOW })
    expect(saves).toBe(1)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
    h.vitals = { steps: [{ d: '2026-10-15', n: 1500 }] }
    let release
    const gate = new Promise(r => { release = r })
    const read = hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply, saveNow: () => gate })
    await vi.waitFor(() => expect(S.vitals['2026-10-15'].steps).toBe(1500))
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })   // not yet
    release(true)
    await read
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1500 } })
    // Nothing moved: nothing to save, and the record stays.
    await hs.readHealth(getState, { force: true, now: NOW + 9 * 60e3, apply, saveNow: () => { throw new Error('not called') } })
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1500 } })
  })
  // A save that failed (the file write said false, or it threw) records nothing: the change is in
  // the log in memory only, and a later pass records it once a save lands, though nothing moved.
  for (const [how, fail] of [['false', async () => false], ['rejected', async () => { throw new Error('disk full') }]]) {
    it(`a failed save (${how}) records nothing, and a later save records it`, async () => {
      h.granted = { heartRate: false, weight: false, vitals: true }
      h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
      await hs.enableRead('vitals', getState, { apply })
      // The first copy: in the log, not recorded.
      await hs.setKeepVitals(true, { getState, apply, saveNow: fail, now: NOW })
      expect(S.vitals['2026-10-15'].steps).toBe(1200)
      expect(file().keepVitals).toBe(true)
      expect(file().vSent).toBeNull()
      // A read: nothing new to put in, the save fails again, still nothing recorded.
      await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3, apply, saveNow: fail })
      expect(file().vSent).toBeNull()
      // The save lands: recorded now.
      let saves = 0
      await hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3, apply, saveNow: async () => { saves++; return true } })
      expect(saves).toBe(1)
      expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
      // A change whose save fails keeps the old record, so the next pass puts it in again.
      h.vitals = { steps: [{ d: '2026-10-15', n: 1500 }] }
      await hs.readHealth(getState, { force: true, now: NOW + 9 * 60e3, apply, saveNow: fail })
      expect(S.vitals['2026-10-15'].steps).toBe(1500)
      expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
      await hs.readHealth(getState, { force: true, now: NOW + 12 * 60e3, apply, saveNow: saved })
      expect(file().vSent).toEqual({ '2026-10-15': { steps: 1500 } })
    })
  }
  it('a first copy whose save failed, turned off and on again, records nothing until a save lands', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, saveNow: async () => false, now: NOW })
    await hs.setKeepVitals(false, { getState, apply, now: NOW + 60e3 })
    // On again: the days are already in the log (in memory), so nothing moves, but the save fails.
    const before = applied
    await hs.setKeepVitals(true, { getState, apply, saveNow: async () => false, now: NOW + 2 * 60e3 })
    expect(applied).toBe(before)
    expect(file().vSent).toBeNull()
    // The save lands: recorded now.
    let saves = 0
    await hs.setKeepVitals(true, { getState, apply, saveNow: async () => { saves++; return true }, now: NOW + 3 * 60e3 })
    expect(saves).toBe(1)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
  })
  // The tour's practice copy (useStore's sandbox): a change put in then goes with that copy, while
  // saveNow saves the real one. Nothing is read or recorded until the tour is over.
  it('reads nothing and records nothing while the tour\'s practice copy stands in', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })   // the launch read stays parked
    vi.setSystemTime(NOW)
    let tour = false
    hs.initHealthSync(getState, apply, saved, () => tour)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
    tour = true
    h.vitals = { steps: [{ d: '2026-10-15', n: 1500 }] }
    const before = reads('readVitals').length
    await hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3 })
    expect(reads('readVitals')).toHaveLength(before)
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
    // Turned off and on in the tour: no first copy is made or recorded.
    await hs.setKeepVitals(false, { getState, apply, now: NOW + 7 * 60e3 })
    await hs.setKeepVitals(true, { getState, apply, now: NOW + 8 * 60e3 })
    expect(file().vSent).toBeNull()
    // The tour over: the next pass reads and puts it in.
    tour = false
    await hs.readHealth(getState, { force: true, now: NOW + 9 * 60e3 })
    expect(S.vitals['2026-10-15'].steps).toBe(1500)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1500 } })
  })
  // The tour begun while a read waits on the hub: what comes back goes neither into the practice
  // copy nor into `sent`, and the next pass after the tour reads it again into the real log.
  it('a read the tour began under puts nothing in and records nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })   // the launch read stays parked
    vi.setSystemTime(NOW)
    let tour = false
    hs.initHealthSync(getState, apply, saved, () => tour)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
    h.vitals = { steps: [{ d: '2026-10-15', n: 1500 }] }
    let release
    h.vGate = new Promise(r => { release = r })
    const before = applied
    const read = hs.readHealth(getState, { force: true, now: NOW + 6 * 60e3 })
    await vi.waitFor(() => expect(reads('readVitals')).toHaveLength(2))
    tour = true
    release()
    await read
    h.vGate = null
    expect(applied).toBe(before)
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
    // The tour over: the next pass, though within the usual wait, reads it again and puts it in.
    tour = false
    await hs.readHealth(getState, { force: true, now: NOW + 7 * 60e3 })
    expect(reads('readVitals')).toHaveLength(3)
    expect(S.vitals['2026-10-15'].steps).toBe(1500)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1500 } })
  })
  it('a first copy the tour began under, while the choice was saved, puts nothing in', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    let tour = false
    hs.initHealthSync(getState, apply, saved, () => tour)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    const before = applied
    h.onWrite = () => { tour = true }
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    h.onWrite = null
    expect(file().keepVitals).toBe(true)
    expect(applied).toBe(before)
    expect(S.vitals).toBeUndefined()
    expect(file().vSent).toBeNull()
    // The tour over: the next read makes the first copy.
    tour = false
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3 })
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
    expect(file().vSent).toEqual({ '2026-10-15': { steps: 1200 } })
  })
  for (const how of ['the server copy off', 'the vitals read off']) {
    it(`a health write still running when ${how} cannot switch the copy back on`, async () => {
      h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {}, readVitals: true, keepVitals: true, vitals: { days: {} }, vSent: {} }))
      await hs.loadHealth()
      let release
      h.gate = new Promise(r => { release = r })
      const sync = hs.syncHealth(S)
      await vi.waitFor(() => expect(reads('write')).toHaveLength(1))
      if (how === 'the server copy off') await hs.setKeepVitals(false, { getState, apply, now: NOW })
      else await hs.disableRead('vitals')
      release()
      await sync
      expect(file().keepVitals).toBe(false)
      expect(file().written).not.toEqual({})               // the write itself was kept
      expect((await hs.loadHealth()).keepVitals).toBe(false)
    })
  }
  it('an off that could not be saved says so and changes nothing, the removal included', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 6400 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    const had = S.vitals
    h.failWrite = true
    await expect(hs.setKeepVitals(false, { clear: true, getState, apply, now: NOW + 60e3 })).rejects.toThrow()
    await expect(hs.disableRead('vitals')).rejects.toThrow()
    expect(S.vitals).toEqual(had)
    expect((await hs.loadHealth()).keepVitals).toBe(true)
    h.failWrite = false
    expect(file().keepVitals).toBe(true)
    // Once the file can be written again, the same choice goes through.
    expect((await hs.setKeepVitals(false, { getState, apply, now: NOW + 2 * 60e3 })).keepVitals).toBe(false)
    expect(file().keepVitals).toBe(false)
  })
  it('the vitals read off takes the server copy\'s switch with it, and it cannot go on without the read', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 6400 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    const off = await hs.disableRead('vitals')
    expect(off.keepVitals).toBe(false)
    expect(S.vitals['2026-10-15'].steps).toBe(6400)   // what is there stays, as the user's data
    expect((await hs.setKeepVitals(true, { getState, apply, now: NOW })).keepVitals).toBe(false)
  })
  // The health file is the phone's and outlives a sign-out: the copy's switch and what it sent belong
  // to the profile it was turned on for (vOwner). Another one, or none, sees it off and sends nothing.
  it('sends nothing to a profile signed in after the one the copy was turned on for', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })   // the launch read stays parked
    vi.setSystemTime(NOW)
    let owner = 'https://gym.example|A'
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    expect(file()).toMatchObject({ keepVitals: true, vOwner: owner, vSent: { '2026-10-15': { steps: 1200 } } })
    expect(hs.vitalsKept(await hs.loadHealth())).toBe(true)
    // Signed out, then B signs in on the same phone: the switch reads off, and no read puts anything in.
    owner = null
    S = { unit: 'kg', workouts: [], bodyweight: [] }
    expect(hs.vitalsKept(await hs.loadHealth())).toBe(false)
    expect((await hs.setKeepVitals(true, { getState, apply, now: NOW + 60e3 })).keepVitals).toBe(false)
    owner = 'https://gym.example|B'
    h.vitals = { steps: [{ d: '2026-10-15', n: 1500 }] }
    await hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3 })
    expect(S.vitals).toBeUndefined()
    expect(hs.vitalsKept(await hs.loadHealth())).toBe(false)
    // B turns it on: a first copy of its own, every day, not cut short by what A was sent.
    await hs.setKeepVitals(true, { getState, apply, now: NOW + 4 * 60e3 })
    expect(S.vitals['2026-10-15'].steps).toBe(1500)
    expect(file()).toMatchObject({ keepVitals: true, vOwner: owner, vSent: { '2026-10-15': { steps: 1500 } } })
    // Back to A: the copy is B's now, A's log gets nothing.
    owner = 'https://gym.example|A'
    S = { unit: 'kg', workouts: [], bodyweight: [] }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1800 }] }
    await hs.readHealth(getState, { force: true, now: NOW + 7 * 60e3 })
    expect(S.vitals).toBeUndefined()
  })
  // "Stop and remove" is saved with the choice (vClear): stopped before the log reached the disk,
  // the next launch puts the removal in again, with its own stamp, and only for its own profile.
  it('a removal the app was stopped in the middle of is put in again at the next launch', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    let owner = 'https://gym.example|A'
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    const onDisk = JSON.parse(JSON.stringify(S))
    const at = NOW + 60e3
    hs.setKeepVitals(false, { clear: true, getState, apply, saveNow: () => new Promise(() => {}), now: at })
    await vi.waitFor(() => expect(file().vClear).toEqual([{ at, owner }]))
    expect(file().keepVitals).toBe(false)
    expect(hs.vitalsClearing(file())).toBe(true)
    // Killed before the log was saved: it is back as it was, with a day another phone wrote since.
    const later = { '2026-10-14': { steps: 700, _ts: at + 60e3 } }
    const relaunch = async who => {
      vi.resetModules()
      hs = await import('./health-sync.js')
      owner = who
      S = { ...JSON.parse(JSON.stringify(onDisk)), vitals: { ...onDisk.vitals, ...later } }
      hs.initHealthSync(getState, stamping, saved, () => false, () => owner)
      await vi.advanceTimersByTimeAsync(3000)
    }
    // Another profile signed in at that launch: nothing of it, and still owed.
    await relaunch('https://gym.example|B')
    await vi.waitFor(() => expect(reads('readVitals').length).toBeGreaterThan(1))
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
    expect(file().vClear).toEqual([{ at, owner: 'https://gym.example|A' }])
    // Its own profile: the marker goes in at the stamp chosen, the later day stays, and it is done.
    await relaunch('https://gym.example|A')
    await vi.waitFor(() => expect(file().vClear).toBeNull())
    expect(S.vitals).toEqual({ _clear: { _ts: at }, ...later })
    const before = applied
    await hs.setKeepVitals(false, { getState, apply, now: at + 3 * 60e3 })
    expect(applied).toBe(before)
  })
  // The marker's stamp is chosen after every stamp the log holds, as the store's own update would
  // stamp a change: a day another phone stamped ahead of this phone's clock goes too.
  it('a removal takes a day stamped ahead of this phone\'s clock too', async () => {
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply: stamping, now: NOW })
    S = { ...S, vitals: { ...S.vitals, '2026-10-14': { steps: 700, _ts: NOW + 10 * 60e3 } } }
    await hs.setKeepVitals(false, { clear: true, getState, apply: stamping, saveNow: saved, now: NOW + 60e3 })
    expect(Object.keys(S.vitals)).toEqual(['_clear'])
    expect(S.vitals._clear._ts).toBeGreaterThan(NOW + 10 * 60e3)
  })
  // The profile is taken when the choice is made: one signed in while a read was still running is
  // neither given the choice nor sent the copy.
  it('a choice made while a read runs is the profile\'s it was made in, not one signed in meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    let owner = 'https://gym.example|A'
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    let release
    h.vGate = new Promise(r => { release = r })
    const read = hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3 })
    await vi.waitFor(() => expect(reads('readVitals')).toHaveLength(2))
    const choice = hs.setKeepVitals(true, { getState, apply, now: NOW + 3 * 60e3 })
    // A signs out and B signs in before the read is back.
    owner = 'https://gym.example|B'
    S = { unit: 'kg', workouts: [], bodyweight: [] }
    release()
    await read
    await choice
    h.vGate = null
    expect(file().vOwner).toBe('https://gym.example|A')
    expect(hs.vitalsKept(file())).toBe(false)
    expect(S.vitals).toBeUndefined()
  })
  // The removal's cutoff is taken with the profile, before anything is waited for: B signed in while
  // a read still ran leaves A's removal the cutoff of A's log, a day stamped ahead of the clock too.
  it('a removal chosen while a read runs keeps the cutoff of its own profile\'s log', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    let owner = 'https://gym.example|A'
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    S = { ...S, vitals: { ...S.vitals, '2026-10-14': { steps: 700, _ts: NOW + 10 * 60e3 } } }
    let release
    h.vGate = new Promise(r => { release = r })
    const read = hs.readHealth(getState, { force: true, now: NOW + 3 * 60e3 })
    await vi.waitFor(() => expect(reads('readVitals').length).toBeGreaterThan(1))
    const off = hs.setKeepVitals(false, { clear: true, getState, apply, saveNow: () => new Promise(() => {}), now: NOW + 60e3 })
    owner = 'https://gym.example|B'
    S = { unit: 'kg', workouts: [], bodyweight: [] }
    release()
    await read
    h.vGate = null
    await vi.waitFor(() => expect(file().vClear).toHaveLength(1))
    expect(file().vClear[0].owner).toBe('https://gym.example|A')
    expect(file().vClear[0].at).toBeGreaterThan(NOW + 10 * 60e3)
    expect(S.vitals).toBeUndefined()
    void off
  })
  // Each profile's removal still owed is kept on its own: B's, made and done, leaves A's in place,
  // and A's is put in when A is back.
  it('one profile\'s removal never takes the place of another\'s still owed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    const A = 'https://gym.example|A', B = 'https://gym.example|B'
    let owner = A
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    const at = NOW + 60e3
    hs.setKeepVitals(false, { clear: true, getState, apply, saveNow: () => new Promise(() => {}), now: at })
    await vi.waitFor(() => expect(file().vClear).toEqual([{ at, owner: A }]))
    const onDisk = { unit: 'kg', workouts: [], bodyweight: [], vitals: { '2026-10-15': { steps: 1200, _ts: NOW } } }
    // B signs in, turns the copy on, then off with the removal, which goes through.
    owner = B
    S = { unit: 'kg', workouts: [], bodyweight: [] }
    await hs.setKeepVitals(true, { getState, apply, now: NOW + 2 * 60e3 })
    await hs.setKeepVitals(false, { clear: true, getState, apply, now: NOW + 3 * 60e3 })
    expect(Object.keys(S.vitals)).toEqual(['_clear'])
    expect(file().vClear).toEqual([{ at, owner: A }])
    // A at the next launch: its own removal goes in, and nothing is owed any more.
    vi.resetModules()
    hs = await import('./health-sync.js')
    owner = A
    S = onDisk
    hs.initHealthSync(getState, stamping, saved, () => false, () => owner)
    await vi.advanceTimersByTimeAsync(3000)
    await vi.waitFor(() => expect(file().vClear).toBeNull())
    expect(S.vitals).toEqual({ _clear: { _ts: at } })
  })
  // A save waits its turn, and saves the profile signed in when the turn comes: one that turned out
  // to be another's leaves the removal owed.
  it('a removal whose save came after another profile signed in stays owed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    let owner = 'https://gym.example|A'
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    let release
    const gate = new Promise(r => { release = r })
    const at = NOW + 60e3
    const off = hs.setKeepVitals(false, { clear: true, getState, apply, saveNow: () => gate, now: at })
    await vi.waitFor(() => expect(S.vitals._clear).toEqual({ _ts: at }))
    owner = 'https://gym.example|B'
    release(true)
    await off
    expect(file().vClear).toEqual([{ at, owner: 'https://gym.example|A' }])
  })
  // The save says whose copy it wrote: one of B's, signed in while it waited its turn, leaves A's
  // removal owed even when A is signed in again by the time it answers.
  it('a removal whose save wrote another profile\'s copy stays owed, A signed in again or not', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    const A = 'https://gym.example|A', B = 'https://gym.example|B'
    let owner = A
    hs.initHealthSync(getState, apply, saved, () => false, () => owner)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    const at = NOW + 60e3
    await hs.setKeepVitals(false, { clear: true, getState, apply, saveNow: async () => ({ ok: true, of: B }), now: at })
    expect(owner).toBe(A)
    expect(file().vClear).toEqual([{ at, owner: A }])
    await hs.setKeepVitals(false, { clear: true, getState, apply, saveNow: async () => ({ ok: true, of: A }), now: at + 1 })
    expect(file().vClear).toBeNull()
  })
  // A server from before the vitals copy would keep them as a setting every token with any read
  // reads: the copy is not turned on there, and stops going to one that no longer says it keeps them.
  it('sends nothing to a server that does not say it keeps the vitals', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    vi.setSystemTime(NOW)
    let keeps = false
    hs.initHealthSync(getState, apply, saved, () => false, () => 'https://gym.example|A', () => keeps)
    h.granted = { heartRate: false, weight: false, vitals: true }
    h.vitals = { steps: [{ d: '2026-10-15', n: 1200 }] }
    await hs.enableRead('vitals', getState, { apply })
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    expect(hs.vitalsKept(file())).toBe(false)
    expect(S.vitals).toBeUndefined()
    keeps = true
    await hs.setKeepVitals(true, { getState, apply, now: NOW })
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
    keeps = false
    h.vitals = { steps: [{ d: '2026-10-15', n: 5000 }] }
    await hs.readHealth(getState, { force: true, now: NOW + 20 * 60e3 })
    expect(S.vitals['2026-10-15'].steps).toBe(1200)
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
