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
    status: async () => ({ status: 'available', granted: false, read: { ...h.granted } }),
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
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return h.vitals || {}
    },
    readWorkouts: async arg => {
      h.calls.push(['readWorkouts', arg])
      if (h.workoutsHook) return h.workoutsHook(arg)
      if (h.fail) throw Object.assign(new Error('no'), { code: h.fail })
      return { records: (h.workouts || []).filter(r => r.start >= arg.since) }
    },
    write: async () => { h.calls.push(['write']) },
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
  h.files.clear(); h.saves = 0; h.calls = []; h.platform = 'android'; h.granted = { heartRate: true, weight: true }; h.hr = []; h.weights = []; h.workouts = []; h.fail = null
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
  it('turns down when none of the four was allowed', async () => {
    h.granted = { heartRate: false, weight: false, vitals: false }
    expect((await hs.enableRead('vitals', getState, { apply })).reason).toBe('denied')
  })
})

describe('day workouts for recovery suggestions', () => {
  const day = '2026-10-15'
  const walk = { id: 'hc-w1', sport: 'walk', start: new Date(2026, 9, 15, 8, 30).getTime(), end: new Date(2026, 9, 15, 9, 5).getTime(), title: 'Morning Walk', origin: 'com.garmin.android.apps.connectmobile' }

  it('on Android, reads workouts only when exercise read permission is already granted and never prompts', async () => {
    h.granted = { heartRate: false, weight: false, exercise: false }
    h.workouts = [walk]
    expect(await hs.readDayWorkouts(day, S)).toEqual({ records: [], src: 'hc' })
    expect(reads('request')).toEqual([])
    expect(reads('readWorkouts')).toEqual([])

    h.granted.exercise = true
    const res = await hs.readDayWorkouts(day, S)
    expect(res).toEqual({ records: [walk], src: 'hc' })
    expect(reads('request')).toEqual([])
    expect(reads('readWorkouts')).toHaveLength(1)
    expect(reads('readWorkouts')[0][1]).toEqual({
      since: new Date('2026-10-15T00:00:00').getTime(),
      until: new Date('2026-10-16T00:00:00').getTime(),
      details: true,
      sports: ['walk', 'stretch'],
    })
    // Subsequent call within TTL hits the in-memory cache without a second native query.
    expect(await hs.readDayWorkouts(day, S)).toEqual({ records: [walk], src: 'hc' })
    expect(reads('readWorkouts')).toHaveLength(1)

    // sports: null fetches all day workouts (used by ActivitySheet for Rucking/Run/Hike) with its own cache key.
    expect(await hs.readDayWorkouts(day, S, { sports: null })).toEqual({ records: [walk], src: 'hc' })
    expect(reads('readWorkouts')).toHaveLength(2)
    expect(reads('readWorkouts')[1][1]).toEqual({
      since: new Date('2026-10-15T00:00:00').getTime(),
      until: new Date('2026-10-16T00:00:00').getTime(),
      details: true,
    })
  })

  it('on iOS, reads silently when Health is enabled and does nothing while Health is off', async () => {
    vi.resetModules(); h.platform = 'ios'; hs = await import('./health-sync.js')
    h.workouts = [walk]
    expect(await hs.readDayWorkouts(day, S)).toEqual({ records: [], src: 'ah' })
    expect(reads('readWorkouts')).toEqual([])

    h.files.set('opengym-health.json', JSON.stringify({ on: false, readSport: true }))
    vi.resetModules(); hs = await import('./health-sync.js')
    expect(await hs.readDayWorkouts(day, S)).toEqual({ records: [walk], src: 'ah' })
    expect(reads('request')).toEqual([])
  })

  it('stays silent when the Health module is disabled or the plugin throws', async () => {
    h.granted = { exercise: true }
    h.workouts = [walk]
    expect(await hs.readDayWorkouts(day, { ...S, modules: { health: false } })).toEqual({ records: [], src: null })
    expect(reads('readWorkouts')).toEqual([])

    h.fail = 'permission'
    expect(await hs.readDayWorkouts(day, S)).toEqual({ records: [], src: null })
  })

  it('does not cache or clobber pending reads when clearDayWorkoutsCache runs mid-flight', async () => {
    h.granted = { exercise: true }
    const resolvers = []
    h.workoutsHook = async () => new Promise(resolve => { resolvers.push(resolve) })
    try {
      // Case 1: p1 finishes while p2 is still pending -> p1 must not remove p2 from dayWorkoutPending.
      const p1 = hs.readDayWorkouts(day, S)
      await vi.waitFor(() => expect(resolvers).toHaveLength(1))
      hs.clearDayWorkoutsCache()
      const p2 = hs.readDayWorkouts(day, S)
      await vi.waitFor(() => expect(resolvers).toHaveLength(2))
      resolvers[0]({ records: [] })
      expect(await p1).toEqual({ records: [], src: 'hc' })
      // p3 must share the still-pending p2 rather than triggering a third native read.
      const p3 = hs.readDayWorkouts(day, S)
      expect(reads('readWorkouts')).toHaveLength(2)
      resolvers[1]({ records: [walk] })
      expect(await p2).toEqual({ records: [walk], src: 'hc' })
      expect(await p3).toEqual({ records: [walk], src: 'hc' })

      // Case 2: stale read resolves AFTER a newer read has already cached -> must not overwrite cache.
      hs.clearDayWorkoutsCache()
      const stale = hs.readDayWorkouts(day, S)
      await vi.waitFor(() => expect(resolvers).toHaveLength(3))
      hs.clearDayWorkoutsCache()
      const fresh = hs.readDayWorkouts(day, S)
      await vi.waitFor(() => expect(resolvers).toHaveLength(4))
      resolvers[3]({ records: [walk] })
      expect(await fresh).toEqual({ records: [walk], src: 'hc' })
      resolvers[2]({ records: [] })
      expect(await stale).toEqual({ records: [], src: 'hc' })
      expect(await hs.readDayWorkouts(day, S)).toEqual({ records: [walk], src: 'hc' })
      expect(reads('readWorkouts')).toHaveLength(4)
    } finally {
      h.workoutsHook = null
    }
  })
})
