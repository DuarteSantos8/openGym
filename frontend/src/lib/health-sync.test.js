import { beforeEach, describe, expect, it, vi } from 'vitest'

// #200: the Android app keeping Health Connect in step with the log. The native plugin
// (HealthConnectPlugin.java) and the app's data directory are played in memory.
const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), calls: [], status: { status: 'available', granted: false }, grant: true, fail: null, platform: 'android', plugins: [] }
})

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path }) => {
      if (h.onRead) await h.onRead(path)
      if (!h.files.has(path)) throw new Error('File does not exist')
      return { data: h.files.get(path) }
    },
    writeFile: async ({ path, data }) => {
      if (h.fileWriteFail) throw new Error('disk full')
      h.files.set(path, data)
    },
  },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: (ev, cb) => { const entry = { ev, cb }; (h.appListeners ||= []).push(entry); return { remove() { h.appListeners = (h.appListeners || []).filter(x => x !== entry) } } } } }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: name => (h.plugins.push(name), {
    status: async () => {
      if (h.onStatus) await h.onStatus()
      return { ...h.status }
    },
    requestPermissions: async arg => {
      h.calls.push(arg ? ['request', arg] : ['request'])
      if (h.requestFail) throw Object.assign(new Error('failed'), { code: h.requestFail })
      if (arg?.write?.length) {
        if (arg.write.includes('calories')) h.status.calories = h.grantKcal
        if (arg.write.includes('totalCalories')) h.status.totalCalories = h.grantTotalKcal
        if (arg.write.includes('heartRate')) h.status.heartRate = h.grantHr
        return { granted: h.status.granted, calories: h.status.calories, totalCalories: h.status.totalCalories, heartRate: h.status.heartRate }
      }
      h.status.granted = h.grant; return { granted: h.grant }
    },
    write: async arg => {
      h.calls.push(['write', arg])
      if (h.onWrite) await h.onWrite(arg)
      if (h.fail) throw Object.assign(new Error('refused'), { code: h.fail, ...(h.failData ? { data: h.failData } : {}) })
      return h.writeAnswer || undefined
    },
    remove: async arg => {
      h.calls.push(['remove', arg])
      if (h.onRemove) await h.onRemove(arg)
      if (h.removeFail) throw Object.assign(new Error('refused'), { code: h.removeFail })
      return h.removeAnswer || (h.left ? { left: h.left } : undefined)
    },
    openSettings: async () => {},
    setEnabled: async ({ on }) => { h.calls.push(['setEnabled', on]) },
  }),
}))

const at = (d, hh) => new Date(2026, 8, d, hh).getTime()
const workout = (id, d) => ({ id, d: `2026-09-${d}`, start: at(d, 18), end: at(d, 19), name: 'Push',
  entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }] }] })
const state = (workouts, bodyweight = []) => ({ unit: 'kg', workouts, bodyweight })
const writes = () => h.calls.filter(c => c[0] === 'write').map(c => c[1])
const removes = () => h.calls.filter(c => c[0] === 'remove').map(c => c[1])
const file = () => JSON.parse(h.files.get('opengym-health.json') || 'null')

let hs
beforeEach(async () => {
  vi.resetModules()
  h.files.clear(); h.calls = []; h.status = { status: 'available', granted: false }; h.grant = true; h.grantKcal = undefined; h.grantTotalKcal = undefined; h.grantHr = undefined; h.fail = null; h.failData = null; h.removeFail = null; h.requestFail = null; h.onRead = null; h.onWrite = null; h.onRemove = null; h.onStatus = null; h.left = null; h.removeAnswer = null; h.writeAnswer = null; h.fileWriteFail = false; h.platform = 'android'; h.plugins = []; h.appListeners = []
  hs = await import('./health-sync.js')
})

describe('off (the default)', () => {
  it('writes nothing and asks for nothing, even after the file is read', async () => {
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(h.calls).toEqual([])
    expect(h.files.has('opengym-health.json')).toBe(false)
  })
})

describe('turning it on', () => {
  it('asks for the permissions, then writes the whole log once', async () => {
    const r = await hs.enableHealth(state([workout('w1', 17)], [{ d: '2026-09-17', w: 80, t: at(17, 7) }]))
    expect(r.ok).toBe(true)
    expect(h.calls[0]).toEqual(['request'])
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions.map(s => s.id)).toEqual(['opengym-w-w1'])
    expect(writes()[0].weights.map(s => s.id)).toEqual(['opengym-bw-2026-09-17'])
    expect(file().on).toBe(true)
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1', 'opengym-bw-2026-09-17'])
  })
  it('stays off when the permissions are not granted', async () => {
    h.grant = false
    const r = await hs.enableHealth(state([workout('w1', 17)]))
    expect(r).toEqual({ ok: false, reason: 'denied' })
    expect(writes()).toEqual([])
    expect(file()).toBeNull()
  })
  it('does not ask again when they were granted before', async () => {
    h.status.granted = true
    await hs.enableHealth(state([]))
    expect(h.calls.find(c => c[0] === 'request')).toBeUndefined()
  })
  it('says so when Health Connect is not there', async () => {
    h.status = { status: 'missing', granted: false }
    expect(await hs.enableHealth(state([]))).toEqual({ ok: false, reason: 'missing' })
  })
})

describe('keeping in step', () => {
  it('writes only what is new, and removes what was deleted', async () => {
    await hs.enableHealth(state([workout('w1', 17)]))
    h.calls = []
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(h.calls).toEqual([])

    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    expect(writes().map(w => w.sessions.map(s => s.id))).toEqual([['opengym-w-w2']])

    h.calls = []
    await hs.syncHealth({ ...state([workout('w2', 18)]), deleted: { workouts: { w1: at(20, 9) } } })
    expect(writes()).toEqual([])
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [] }])
    expect(Object.keys(file().written)).toEqual(['opengym-w-w2'])
  })
  it('remembers a refused permission, keeps what it has, and clears it once allowed again', async () => {
    await hs.enableHealth(state([workout('w1', 17)]))
    h.fail = 'permission'
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    expect(file().error).toBe('permission')
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1'])

    h.fail = null
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    expect(file().error).toBeNull()
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1', 'opengym-w-w2'])
  })
  it('runs one sync at a time and follows it with the newest state', async () => {
    await hs.enableHealth(state([]))
    h.calls = []
    const a = hs.syncHealth(state([workout('w1', 17)]))
    const b = hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    const c = hs.syncHealth(state([workout('w1', 17), workout('w2', 18), workout('w3', 19)]))
    await Promise.all([a, b, c])
    // The second call is overtaken by the third before it runs: two writes, not three.
    expect(writes().map(w => w.sessions.map(s => s.id))).toEqual([['opengym-w-w1'], ['opengym-w-w2', 'opengym-w-w3']])
  })
})

// The owner, TestFlight: a workout or a weigh-in deleted in openGym goes from Apple Health too,
// wherever the deletion was made, and nothing else ever does.
describe('deleting in openGym', () => {
  const bw = (d, w) => ({ d: `2026-09-${d}`, w, t: at(d, 7) })
  it('takes a deleted workout and a removed weigh-in out, and rewrites an edited one', async () => {
    await hs.enableHealth(state([workout('w1', 17), workout('w2', 18)], [bw(17, 80), bw(18, 79)]))
    h.calls = []
    const edited = { ...workout('w2', 18), name: 'Push, heavier' }
    await hs.syncHealth({ ...state([edited], [bw(18, 79)]), deleted: { workouts: { w1: at(20, 9) }, bodyweight: { '2026-09-17': at(20, 9) } } })
    expect(writes().map(w => w.sessions.map(s => s.title))).toEqual([['Push, heavier']])
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: ['opengym-bw-2026-09-17'] }])
    expect(Object.keys(file().written).sort()).toEqual(['opengym-bw-2026-09-18', 'opengym-w-w2'])
  })

  it('a copy that merely lacks them (signed out, not loaded yet) removes nothing', async () => {
    await hs.enableHealth(state([workout('w1', 17)], [bw(17, 80)]))
    h.calls = []
    await hs.syncHealth(state([], []))
    expect(removes()).toEqual([])
    expect(Object.keys(file().written).sort()).toEqual(['opengym-bw-2026-09-17', 'opengym-w-w1'])
    // …and back with them, nothing is written twice.
    await hs.syncHealth(state([workout('w1', 17)], [bw(17, 80)]))
    expect(h.calls).toEqual([])
  })

  it('a deletion made on another device goes when it syncs in, even after a copy without the workout', async () => {
    await hs.enableHealth(state([workout('w1', 17), workout('w2', 18)]))
    await hs.syncHealth(state([workout('w2', 18)]))              // the merge has not brought the record yet
    expect(removes()).toEqual([])
    await hs.syncHealth({ ...state([workout('w2', 18)]), deleted: { workouts: { w1: at(21, 9) } } })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [] }])
  })

  it('a deletion while it was off goes once it is on again', async () => {
    await hs.enableHealth(state([workout('w1', 17)]))
    await hs.disableHealth({ removeWritten: false })
    h.calls = []
    const after = { ...state([]), deleted: { workouts: { w1: at(21, 9) } } }
    await hs.syncHealth(after)
    expect(h.calls.filter(c => c[0] === 'remove')).toEqual([])
    await hs.enableHealth(after)
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [] }])
    expect(file().written).toEqual({})
  })

  it('an add-back (a negative stamp) is not a deletion, and an entry this phone never wrote is skipped', async () => {
    await hs.enableHealth(state([workout('w1', 17)]))
    h.calls = []
    await hs.syncHealth({ ...state([]), deleted: { workouts: { w1: -at(21, 9), old: at(21, 9) } } })
    expect(removes()).toEqual([])
  })

  it('"Reset everything" takes out what it wiped', async () => {
    await hs.enableHealth(state([workout('w1', 17)], [bw(17, 80)]))
    h.calls = []
    await hs.syncHealth({ ...state([]), resetAt: at(22, 9), resetIds: { workouts: ['w1'], bodyweight: ['2026-09-17|' + at(17, 7)] } })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: ['opengym-bw-2026-09-17'] }])
  })

  it('a refused removal is tried again on the next sync, and one Apple Health kept is not forgotten', async () => {
    await hs.enableHealth(state([workout('w1', 17), workout('w2', 18)]))
    const gone = { ...state([]), deleted: { workouts: { w1: at(21, 9), w2: at(21, 9) } } }
    h.removeFail = 'permission'
    await hs.syncHealth(gone)
    expect(file().error).toBe('permission')
    expect(Object.keys(file().written).sort()).toEqual(['opengym-w-w1', 'opengym-w-w2'])
    h.removeFail = null
    h.left = ['opengym-w-w2']                                   // say the watch's copy stayed
    h.calls = []
    await hs.syncHealth(gone)
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1', 'opengym-w-w2'], weights: [] }])
    expect(Object.keys(file().written)).toEqual(['opengym-w-w2'])
    expect(file().error).toBeNull()
    h.left = null
    h.calls = []
    await hs.syncHealth(gone)
    expect(removes()).toEqual([{ sessions: ['opengym-w-w2'], weights: [] }])
    expect(file().written).toEqual({})
  })
})

describe('turning it off', () => {
  it('can leave what it wrote in Health Connect', async () => {
    await hs.enableHealth(state([workout('w1', 17)]))
    h.calls = []
    await hs.disableHealth({ removeWritten: false })
    expect(removes()).toEqual([])
    expect(file().on).toBe(false)
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    expect(writes()).toEqual([])
  })
  it('or remove exactly what it wrote', async () => {
    await hs.enableHealth(state([workout('w1', 17)], [{ d: '2026-09-17', w: 80, t: at(17, 7) }]))
    await hs.disableHealth({ removeWritten: true })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: ['opengym-bw-2026-09-17'] }])
    expect(file()).toMatchObject({ on: false, written: {} })
  })
})

// The iPhone app: the same switch, the same records and file, through Apple Health
// (AppleHealthPlugin.swift), which also tells the Apple Watch app whether it is on.
describe('on the iPhone', () => {
  beforeEach(async () => {
    vi.resetModules()
    h.platform = 'ios'
    hs = await import('./health-sync.js')
  })
  it('talks to Apple Health and says which one it is', async () => {
    expect(await hs.healthStatus()).toMatchObject({ status: 'available', platform: 'ios' })
    expect(h.plugins).toEqual(['AppleHealth'])
  })
  it('writes the same records, and tells the watch when it goes on and off', async () => {
    await hs.enableHealth(state([workout('w1', 17)]))
    expect(writes()[0].sessions.map(r => r.id)).toEqual(['opengym-w-w1'])
    expect(h.calls.filter(c => c[0] === 'setEnabled')).toEqual([['setEnabled', true]])
    await hs.disableHealth({ removeWritten: false })
    expect(h.calls.filter(c => c[0] === 'setEnabled')).toEqual([['setEnabled', true], ['setEnabled', false]])
  })
  it('tells the watch nothing when asking was refused', async () => {
    h.grant = false
    expect(await hs.enableHealth(state([]))).toMatchObject({ ok: false, reason: 'denied' })
    expect(h.calls.filter(c => c[0] === 'setEnabled')).toEqual([])
  })
  it('Android has no watch to tell', async () => {
    vi.resetModules()
    h.platform = 'android'
    hs = await import('./health-sync.js')
    await hs.enableHealth(state([workout('w1', 17)]))
    expect(h.calls.filter(c => c[0] === 'setEnabled')).toEqual([])
    expect((await hs.healthStatus()).platform).toBe('android')
  })
  it('leaves weigh-ins unwritten when bodyMass permission is missing and syncs them once granted', async () => {
    h.writeAnswer = { skipped: [], failed: [], weightsDenied: true }
    const S = state([workout('w1', 17)], [{ d: '2026-09-17', w: 80, t: at(17, 7) }])
    const res = await hs.enableHealth(S)
    expect(res.ok).toBe(true)
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1'])
    expect(file().refused).toBeUndefined()

    h.calls = []; h.writeAnswer = { skipped: [], failed: [], weightsDenied: false }
    await hs.syncHealth(S)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions).toEqual([])
    expect(writes()[0].weights.map(w => w.id)).toEqual(['opengym-bw-2026-09-17'])
    expect(Object.keys(file().written).sort()).toEqual(['opengym-bw-2026-09-17', 'opengym-w-w1'])
  })
  it('keeps the previous weight fingerprint when an edited weigh-in runs while bodyMass is denied', async () => {
    const bw1 = { d: '2026-09-17', w: 80, t: at(17, 7) }
    await hs.enableHealth(state([], [bw1]))
    const oldHash = file().written['opengym-bw-2026-09-17'].h

    h.calls = []; h.writeAnswer = { skipped: [], failed: [], weightsDenied: true }
    const bw2 = { d: '2026-09-17', w: 81, t: at(17, 7) }
    await hs.syncHealth(state([], [bw2]))
    expect(file().written['opengym-bw-2026-09-17'].h).toBe(oldHash)

    h.calls = []; h.writeAnswer = { skipped: [], failed: [], weightsDenied: false }
    await hs.syncHealth(state([], [bw2]))
    expect(writes()).toHaveLength(1)
    expect(writes()[0].weights.map(w => w.id)).toEqual(['opengym-bw-2026-09-17'])
    expect(file().written['opengym-bw-2026-09-17'].h).not.toBe(oldHash)
  })
})

// #724: workouts carry their estimated active energy once the hub allows it. Someone who turned
// Health on before that permission existed is asked for it once.
describe('active energy', () => {
  it('asks once for calories, then writes the estimate with each session', async () => {
    h.status = { status: 'available', granted: true, calories: false }
    h.grantKcal = true
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {} }))
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['calories'] }]])
    expect(writes()[0].sessions[0].kcal).toBeGreaterThan(0)
    expect(file().kcalAsked).toBe(true)
  })
  it('never asks again after a no, and writes without calories', async () => {
    h.status = { status: 'available', granted: true, calories: false }
    h.grantKcal = false
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {} }))
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(1)
    expect(writes().flatMap(w => w.sessions).some(s => 'kcal' in s)).toBe(false)
  })
})

// #1370: Android Health Connect writes a HeartRateRecord beside each workout that has heart rate,
// once WRITE_HEART_RATE is granted. Someone who turned Health on earlier is asked once.
describe('heart rate beside workouts (#1370)', () => {
  it('asks once for heartRate on Android, writes hr samples for workouts with HR, and omits it for those without', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: false }
    h.grantHr = true
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, written: {} }))
    await hs.loadHealth()
    const withHr = { ...workout('w1', 17), hr: { avg: 134, max: 162, src: 'hc', n: 60 } }
    const noHr = workout('w2', 18)
    await hs.syncHealth(state([withHr, noHr]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['heartRate'] }]])
    expect(writes()[0].sessions[0].hr.length).toBeGreaterThan(0)
    expect(writes()[0].sessions[1]).not.toHaveProperty('hr')
    expect(file().hrAsked).toBe(true)
  })

  it('asks for calories and heartRate together in one prompt when both are missing', async () => {
    h.status = { status: 'available', granted: true, calories: false, heartRate: false }
    h.grantKcal = true; h.grantHr = true
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {} }))
    await hs.loadHealth()
    await hs.syncHealth(state([{ ...workout('w1', 17), hr: { avg: 130, max: 150, src: 'watch', n: 60 } }]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['calories', 'heartRate'] }]])
    expect(writes()[0].sessions[0].kcal).toBeGreaterThan(0)
    expect(writes()[0].sessions[0].hr.length).toBeGreaterThan(0)
    expect(file()).toMatchObject({ kcalAsked: true, hrAsked: true })
  })

  it('never asks again after a no, and never asks for heartRate write on iOS', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: false }
    h.grantHr = false
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, written: {} }))
    await hs.loadHealth()
    const w1 = { ...workout('w1', 17), hr: { avg: 130, max: 150, src: 'hc', n: 60 } }
    await hs.syncHealth(state([w1]))
    await hs.syncHealth(state([w1, { ...workout('w2', 18), hr: { avg: 125, max: 145, src: 'hc', n: 60 } }]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(1)
    expect(writes().flatMap(w => w.sessions).some(s => 'hr' in s)).toBe(false)

    vi.resetModules(); h.calls = []; h.files.clear(); h.platform = 'ios'
    h.status = { status: 'available', granted: true, calories: true, heartRate: false }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, written: {} }))
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    await hs.syncHealth(state([w1]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([])
    expect(writes()[0].sessions[0]).not.toHaveProperty('hr')
  })

  it('recordWorkoutHrSamples caches watch series, triggers sync, beats hc, and prunes on deletion', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const S = state([workout('w1', 17)])
    await hs.syncHealth(S)
    expect(writes()[0].sessions[0]).not.toHaveProperty('hr')

    const watchSamples = [[at(17, 18), 118], [at(17, 18) + 5e3, 136], [at(17, 18) + 10e3, 152]]
    expect(await hs.recordWorkoutHrSamples('w1', watchSamples, { src: 'watch', n: 180, S })).toBe(true)
    // Wait a tick for syncHealth queued inside recordWorkoutHrSamples.
    await hs.syncHealth(S)
    expect(writes().at(-1).sessions[0].hr).toEqual(watchSamples)
    expect(file().hrSamples.w1).toMatchObject({ src: 'watch', n: 180, samples: watchSamples })

    // Health Connect read never replaces a watch recording.
    expect(await hs.recordWorkoutHrSamples('w1', [[at(17, 18), 100], [at(17, 18) + 5e3, 105], [at(17, 18) + 10e3, 110], [at(17, 18) + 15e3, 115]], { src: 'hc', n: 240, S })).toBe(false)
    expect(file().hrSamples.w1.src).toBe('watch')

    // Absent from state (not deleted): kept; explicitly deleted: pruned.
    await hs.syncHealth(state([]))
    expect(file().hrSamples.w1).toBeDefined()
    await hs.syncHealth({ ...state([]), deleted: { workouts: { w1: at(20, 9) } } })
    expect(file().hrSamples.w1).toBeUndefined()
  })

  it('keeps failed permission requests retryable until a completed response arrives', async () => {
    h.status = { status: 'available', granted: true, calories: false, heartRate: false }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {} }))
    await hs.loadHealth()
    const w1 = { ...workout('w1', 17), hr: { avg: 132, max: 158, src: 'hc', n: 60 } }

    h.requestFail = 'failed'
    await hs.syncHealth(state([w1]))
    expect(file().hrAsked).toBeFalsy()
    expect(file().kcalAsked).toBeFalsy()
    expect(writes()[0].sessions[0]).not.toHaveProperty('hr')

    // Next sync retries; an explicit denial completes the request and persists the asked flags.
    h.requestFail = null
    h.grantKcal = false
    h.grantHr = false
    await hs.syncHealth(state([w1]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(2)
    expect(file()).toMatchObject({ kcalAsked: true, hrAsked: true })

    // No further prompt after explicit denial.
    await hs.syncHealth(state([w1, { ...workout('w2', 18), hr: { avg: 128, max: 150, src: 'hc', n: 60 } }]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(2)
  })

  it('shares one cold loadHealth read across concurrent recordWorkoutHrSamples calls without losing either workout', async () => {
    h.files.set('opengym-health.json', JSON.stringify({ on: false, written: {}, hrSamples: {} }))
    let reads = 0
    let release
    const gate = new Promise(resolve => { release = resolve })
    h.onRead = async () => { reads++; await gate }

    const s1 = [[at(17, 18), 125], [at(17, 18) + 5e3, 140]]
    const s2 = [[at(18, 18), 130], [at(18, 18) + 5e3, 150]]
    const p1 = hs.recordWorkoutHrSamples('w1', s1, { src: 'watch', n: 60, now: 1000 })
    const p2 = hs.recordWorkoutHrSamples('w2', s2, { src: 'watch', n: 60, now: 2000 })
    release()
    expect(await Promise.all([p1, p2])).toEqual([true, true])
    expect(reads).toBe(1)
    expect(file().hrSamples.w1.samples).toEqual(s1)
    expect(file().hrSamples.w2.samples).toEqual(s2)
  })

  it('evicting the oldest workout past HR_SAMPLES_MAX does not rewrite it with synthetic fallback HR', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const w0 = { ...workout('w0', 17), hr: { avg: 135, max: 160, src: 'watch', n: 300 } }
    const real = [[at(17, 18), 118], [at(17, 18) + 5e3, 142], [at(17, 18) + 10e3, 160]]
    expect(await hs.recordWorkoutHrSamples('w0', real, { src: 'watch', n: 300, now: 1 })).toBe(true)
    await hs.syncHealth(state([w0]))
    expect(writes()[0].sessions[0].hr).toEqual(real)

    // Fill the cache past HR_SAMPLES_MAX so w0 is evicted.
    for (let i = 1; i <= hs.HR_SAMPLES_MAX; i++) {
      await hs.recordWorkoutHrSamples('w' + i, [[at(18, 18), 120], [at(18, 18) + 5e3, 125]], { src: 'watch', n: 20, now: i + 1 })
    }
    expect(Object.keys(file().hrSamples)).toHaveLength(hs.HR_SAMPLES_MAX)
    expect(file().hrSamples.w0).toBeUndefined()

    // Syncing unchanged w0 must not send synthetic fallback HR to HC.write.
    h.calls = []
    await hs.syncHealth(state([w0]))
    expect(writes()).toEqual([])
  })

  it('tracks pending companion HR deletion when WRITE_HEART_RATE is revoked during delete or disconnect', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const withHr = { ...workout('w1', 17), hr: { avg: 134, max: 162, src: 'watch', n: 60 } }
    const noHr = workout('w2', 18)
    await hs.syncHealth(state([withHr, noHr]))
    expect(file().written['opengym-w-w1'].hr).toBe(true)
    expect(file().written['opengym-w-w2'].hr).toBeUndefined()

    // Deleting w1 passes hr: ['opengym-w-w1']; if permission is revoked, `left` keeps it pending and flags permission.
    h.calls = []
    h.left = ['opengym-w-w1']
    const deleted = { ...state([noHr]), deleted: { workouts: { w1: at(20, 9) } } }
    await hs.syncHealth(deleted)
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [], hr: ['opengym-w-w1'] }])
    expect(file().written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true })
    expect(file().error).toBe('permission')

    // Disconnect with removeWritten keeps incomplete HR removals pending, pauses foreground re-exports, and rejects.
    h.calls = []
    await expect(hs.disableHealth({ removeWritten: true })).rejects.toThrow('incomplete')
    expect(removes()).toEqual([{ sessions: ['opengym-w-w2', 'opengym-w-w1'], weights: [], hr: ['opengym-w-w1'] }])
    expect(file()).toMatchObject({ on: false, error: 'permission', removing: true })
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1'])

    // Foreground sync while incomplete disconnect is pending does not re-export already removed workouts.
    h.calls = []
    await hs.syncHealth(state([withHr, noHr]))
    expect(writes()).toEqual([])
    expect(removes()).toEqual([])

    // Once WRITE_HEART_RATE is re-granted, retry completes and clears written and error.
    h.left = null
    h.calls = []
    await hs.disableHealth({ removeWritten: true })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [], hr: ['opengym-w-w1'] }])
    expect(file()).toMatchObject({ on: false, written: {}, error: null, removing: false })
  })

  it('keeps heart-rate exports pending when native write reports hrDenied', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const real = [[at(17, 18), 118], [at(17, 18) + 5e3, 142]]
    const w1 = { ...workout('w1', 17), hr: { avg: 130, max: 142, src: 'watch', n: 60 } }
    await hs.recordWorkoutHrSamples('w1', real, { src: 'watch', n: 60, now: 1 })

    // WRITE_HEART_RATE revoked between status() and write(): native omits HR and flags hrDenied.
    h.writeAnswer = { skipped: [], failed: [], hrDenied: true }
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions[0].hr).toEqual(real)
    expect(file().written['opengym-w-w1'].hr).toBeUndefined()
    expect(file().written['opengym-w-w1'].hrReal).toBeUndefined()

    // While permission remains denied, syncing unchanged w1 does not keep retrying HC.write.
    h.status.heartRate = false
    h.calls = []; h.writeAnswer = null
    await hs.syncHealth(state([w1]))
    expect(writes()).toEqual([])

    // Once WRITE_HEART_RATE returns, companion HR writes immediately with real samples and sets hrReal.
    h.status.heartRate = true
    h.calls = []
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions[0].hr).toEqual(real)
    expect(file().written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true, hrReal: true })

    // Editing bounds + receiving fuller samples while hrDenied keeps prior hr/span pending until granted.
    const wEdited = { ...w1, end: at(17, 18) + 30 * 60e3 }
    h.writeAnswer = { skipped: [], failed: [], hrDenied: true }
    h.calls = []
    await hs.syncHealth(state([wEdited]))
    expect(file().written['opengym-w-w1']).toMatchObject({
      k: 'session', hr: true, hrReal: true, span: `${at(17, 18)}-${at(17, 19)}`,
    })
    h.writeAnswer = { skipped: [], failed: [], hrDenied: false }
    h.calls = []
    await hs.syncHealth(state([wEdited]))
    expect(writes()).toHaveLength(1)
    expect(file().written['opengym-w-w1'].span).toBe(`${at(17, 18)}-${at(17, 18) + 30 * 60e3}`)
  })

  it('reconciles stale -hr companion removal on bounds change and keeps retryable if left', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const start = at(17, 18), end60 = at(17, 19), end30 = start + 30 * 60e3
    const real = [[start, 120], [start + 45 * 60e3, 145]]
    const w60 = { ...workout('w1', 17), start, end: end60 }
    await hs.recordWorkoutHrSamples('w1', real, { src: 'watch', n: 120, now: 1 })
    await hs.syncHealth(state([w60]))

    // Evict w1 samples and revoke heartRate permission, then shorten workout from 60 to 30 min.
    for (let i = 1; i <= hs.HR_SAMPLES_MAX; i++) {
      await hs.recordWorkoutHrSamples('e' + i, [[at(18, 18), 120], [at(18, 18) + 5e3, 125]], { src: 'watch', n: 10, now: i + 1 })
    }
    h.status.heartRate = false
    h.left = ['opengym-w-w1']
    h.calls = []
    const w30 = { ...workout('w1', 17), start, end: end30 }
    await hs.syncHealth(state([w30]))
    expect(writes()).toHaveLength(1)
    expect(removes()).toEqual([{ sessions: [], weights: [], hr: ['opengym-w-w1'] }])
    expect(file().written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true, span: `${start}-${end60}` })
    expect(file().error).toBe('permission')

    // enableHealth re-requests heartRate when tapped from the permission warning banner while base grant stands.
    h.grantHr = true
    h.calls = []
    await hs.enableHealth(state([w30]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['heartRate'] }]])

    // Retry when permission returns only calls remove (no redundant write) and clears pending state and error.
    h.left = null
    h.calls = []
    await hs.syncHealth(state([w30]))
    expect(writes()).toEqual([])
    expect(removes()).toEqual([{ sessions: [], weights: [], hr: ['opengym-w-w1'] }])
    expect(file().written['opengym-w-w1'].hr).toBeUndefined()
    expect(file().written['opengym-w-w1'].span).toBeUndefined()
    expect(file().error).toBeNull()
  })

  it('blocks new syncs from recordWorkoutHrSamples while disableHealth is disconnecting and draining', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const w1 = workout('w1', 17)
    const w2 = workout('w2', 18)
    await hs.syncHealth(state([w1]))

    // Start disableHealth and hold HC.remove open while a late workoutHr arrives for w2.
    let releaseRemove
    const removeGate = new Promise(resolve => { releaseRemove = resolve })
    let removeCalled = false
    h.onRemove = async () => { removeCalled = true; await removeGate }
    h.calls = []

    const S = state([w1, w2])
    const disableP = hs.disableHealth({ removeWritten: true })
    await vi.waitFor(() => expect(removeCalled).toBe(true))

    // Late recordWorkoutHrSamples still caches samples locally but must NOT start HC.write.
    expect(await hs.recordWorkoutHrSamples('w2', [[at(18, 18), 125], [at(18, 18) + 5e3, 130]], { src: 'watch', n: 20, S })).toBe(true)
    expect(writes()).toEqual([])

    releaseRemove()
    await disableP
    expect(writes()).toEqual([])
    expect(file()).toMatchObject({ on: false, written: {} })
    expect(file().hrSamples.w2).toBeDefined()

    // Also verifies disableHealth drains an in-flight HC.write before calling remove, and keeps sync paused after failure.
    h.onRemove = null
    await hs.enableHealth(state([w1]))
    let releaseWrite
    const writeGate = new Promise(resolve => { releaseWrite = resolve })
    let writePaused = false
    h.onWrite = async () => { if (!writePaused) { writePaused = true; await writeGate } }
    const syncP = hs.syncHealth(S)
    await vi.waitFor(() => expect(writePaused).toBe(true))

    const seenChanges = []
    const unsub = hs.onHealthChange(next => seenChanges.push(next))
    h.calls = []
    h.removeFail = 'failed'
    const disFailP = hs.disableHealth({ removeWritten: true })
    await Promise.resolve()
    await Promise.resolve()
    // Drain waits at the native boundary for in-flight HC.write before invoking HC.remove.
    expect(removes()).toEqual([])
    releaseWrite()
    await syncP
    await expect(disFailP).rejects.toThrow('refused')
    unsub()
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1', 'opengym-w-w2'], weights: [], hr: ['opengym-w-w2'] }])

    // The removal intent and failure state stay persisted and published, so sync is paused until retry completes.
    expect(file()).toMatchObject({ on: false, removing: true, error: 'failed' })
    expect(seenChanges.at(-1)).toMatchObject({ on: false, removing: true, error: 'failed' })
    h.removeFail = null
    h.onWrite = null
    const w3 = workout('w3', 19)
    h.calls = []
    await hs.syncHealth(state([w1, w2, w3]))
    expect(writes()).toEqual([])

    h.calls = []
    await hs.disableHealth({ removeWritten: true })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1', 'opengym-w-w2'], weights: [], hr: ['opengym-w-w2'] }])
    expect(file()).toMatchObject({ on: false, written: {}, error: null, removing: false })
  })

  it('tracks companion HR write outcomes separately and preserves confirmed span on companion failure', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const real = [[at(17, 18), 120], [at(17, 18) + 5e3, 145]]
    const w1 = { ...workout('w1', 17), hr: { avg: 132, max: 145, src: 'watch', n: 60 } }
    await hs.recordWorkoutHrSamples('w1', real, { src: 'watch', n: 60, now: 1 })

    // Temporary companion HR insert failure (`hrFailed`) + active calorie failure (`kcalFailed`):
    // session succeeds, HR is NOT marked refused, and unchanged sync retries HR.
    h.writeAnswer = { skipped: [], failed: [], kcalFailed: ['opengym-w-w1'], hrDenied: false, hrWritten: [], hrSkipped: [], hrFailed: ['opengym-w-w1'] }
    await hs.syncHealth(state([w1]))
    expect(file().written['opengym-w-w1'].hr).toBeUndefined()
    expect(file().written['opengym-w-w1'].hrRefused).toBeUndefined()
    expect(file().refused || []).toEqual([])

    h.calls = []
    h.writeAnswer = { skipped: [], failed: [], hrDenied: false, hrWritten: [], hrSkipped: ['opengym-w-w1'], hrFailed: [] }
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(file().written['opengym-w-w1'].hr).toBeUndefined()
    expect(file().written['opengym-w-w1'].hrReal).toBeUndefined()
    expect(file().written['opengym-w-w1'].hrRefused).toBeTruthy()
    expect(file().refused).toContain('opengym-w-w1-hr')

    h.calls = []
    await hs.syncHealth(state([w1]))
    expect(writes()).toEqual([])

    // Updated HR samples get a new hash and export once hrWritten confirms companion insert.
    const fuller = [...real, [at(17, 18) + 10e3, 155]]
    await hs.recordWorkoutHrSamples('w1', fuller, { src: 'watch', n: 90, now: 2 })
    h.writeAnswer = { skipped: [], failed: [], hrDenied: false, hrWritten: ['opengym-w-w1'], hrSkipped: [], hrFailed: [] }
    h.calls = []
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(file().written['opengym-w-w1']).toMatchObject({
      k: 'session', hr: true, hrReal: true, span: `${at(17, 18)}-${at(17, 19)}`,
    })
    expect(file().written['opengym-w-w1'].hrRefused).toBeUndefined()

    // Editing bounds when companion write leaves HR unwritten keeps previous confirmed span pending for retry.
    const wEdited = { ...w1, end: at(17, 18) + 30 * 60e3 }
    h.writeAnswer = { skipped: [], failed: [], hrDenied: false, hrWritten: [], hrSkipped: [], hrFailed: [] }
    h.calls = []
    await hs.syncHealth(state([wEdited]))
    expect(file().written['opengym-w-w1']).toMatchObject({
      k: 'session', hr: true, hrReal: true, span: `${at(17, 18)}-${at(17, 19)}`,
    })
    expect(file().written['opengym-w-w1'].hrRefused).toBeUndefined()
  })

  it('rejects recordWorkoutHrSamples for deleted workouts before trimming and propagates failed writes', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    for (let i = 0; i < hs.HR_SAMPLES_MAX; i++) {
      await hs.recordWorkoutHrSamples('k' + i, [[at(17, 18), 120], [at(17, 18) + 5e3, 125]], { src: 'watch', n: 10, now: i + 1 })
    }
    const deletedState = { ...state([]), deleted: { workouts: { gone1: at(20, 9) } } }
    expect(await hs.recordWorkoutHrSamples('gone1', [[at(18, 18), 130]], { src: 'watch', n: 10, now: 999, S: deletedState })).toBe(false)
    expect(file().hrSamples.gone1).toBeUndefined()
    expect(file().hrSamples.k0).toBeDefined()

    // Absent workout without deletion marker or predicate is still accepted; accept() returning false rejects after load.
    expect(await hs.recordWorkoutHrSamples('ok-absent', [[at(18, 18), 132]], { src: 'watch', n: 10, now: 1000, S: state([]) })).toBe(true)
    expect(await hs.recordWorkoutHrSamples('ok-discarded', [[at(18, 18), 132]], { src: 'watch', n: 10, now: 1001, accept: () => false })).toBe(false)
    expect(file().hrSamples['ok-discarded']).toBeUndefined()

    // Failed writeJsonFile rejects and keeps retryable until durable.
    const samples = [[at(19, 18), 140], [at(19, 18) + 5e3, 148]]
    h.fileWriteFail = true
    await expect(hs.recordWorkoutHrSamples('w-retry', samples, { src: 'watch', n: 20, now: 2000 })).rejects.toThrow('disk full')
    h.fileWriteFail = false
    expect(await hs.recordWorkoutHrSamples('w-retry', samples, { src: 'watch', n: 20, now: 2001 })).toBe(true)
    expect(file().hrSamples['w-retry']).toBeDefined()
    expect(await hs.recordWorkoutHrSamples('w-retry', samples, { src: 'watch', n: 20, now: 2002 })).toBe(false)
  })

  it('tracks partial committed chunks reported on SecurityException during write', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const w1 = { ...workout('w1', 17), hr: { avg: 132, max: 158, src: 'watch', n: 60 } }
    const w2 = { ...workout('w2', 18), hr: { avg: 128, max: 150, src: 'watch', n: 45 } }
    h.fail = 'permission'
    h.failData = { written: ['opengym-w-w1'], hrWritten: [] }
    const out = await hs.syncHealth(state([w1, w2]))
    expect(out.error).toBe('permission')
    expect(file().written['opengym-w-w1']).toBeDefined()
    expect(file().written['opengym-w-w1'].hr).toBeUndefined()
    expect(file().written['opengym-w-w2']).toBeUndefined()

    // Retrying once permission returns sends w1's missing companion HR and w2.
    // Since w1 now has hasHr in planSync and written['opengym-w-w1'] lacks hr: true, w1 companion + w2 go through.
    h.fail = null; h.failData = null
    h.calls = []
    await hs.syncHealth(state([w1, w2]))
    expect(writes()[0].sessions.map(s => s.id)).toEqual(['opengym-w-w1', 'opengym-w-w2'])
    expect(file().written['opengym-w-w1'].hr).toBe(true)
    expect(file().written['opengym-w-w2'].hr).toBe(true)
  })
})

// v1.4.5 (TestFlight 59): a record the store would refuse never goes, and one it refused anyway is
// not tried again at every sync and every launch.
describe('records the stores refuse', () => {
  const on = () => { h.status = { status: 'available', granted: true, calories: true }; h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {}, kcalAsked: true })) }
  it('a workout left open for more than a day goes without calories, the same on both phones', async () => {
    for (const platform of ['ios', 'android']) {
      vi.resetModules(); h.calls = []; h.files.clear(); h.platform = platform
      hs = await import('./health-sync.js')
      on()
      await hs.loadHealth()
      const forgotten = { ...workout('w1', 17), end: at(18, 20) }
      await hs.syncHealth(state([forgotten, workout('w2', 18)]))
      const sent = writes()[0].sessions
      expect(sent.map(s => s.id)).toEqual(['opengym-w-w1', 'opengym-w-w2'])
      expect(sent[0]).not.toHaveProperty('kcal')
      expect(sent[0]).not.toHaveProperty('segments')
      expect(sent[0].end - sent[0].start).toBe(26 * 3600e3)
      expect(sent[1].kcal).toBeGreaterThan(0)
    }
  })
  it('one the native side skipped or the store refused is kept as written, and not sent again', async () => {
    on()
    await hs.loadHealth()
    h.writeAnswer = { skipped: ['opengym-w-w1'], failed: ['opengym-bw-2026-09-17'] }
    const S = state([workout('w1', 17), workout('w2', 18)], [{ d: '2026-09-17', w: 80, t: at(17, 7) }])
    const out = await hs.syncHealth(S)
    expect(out.error).toBe(null)
    expect(Object.keys(file().written).sort()).toEqual(['opengym-bw-2026-09-17', 'opengym-w-w1', 'opengym-w-w2'])
    expect(file().refused).toEqual(['opengym-w-w1', 'opengym-bw-2026-09-17'])
    h.calls = []; h.writeAnswer = null
    await hs.syncHealth(S)
    expect(writes()).toEqual([])
    // Changed in the log, it is tried again.
    await hs.syncHealth(state([{ ...workout('w1', 17), name: 'Pull' }, workout('w2', 18)], S.bodyweight))
    expect(writes().map(w => w.sessions.map(s => s.id))).toEqual([['opengym-w-w1']])
  })
  it('the refused list stays short', async () => {
    on()
    await hs.loadHealth()
    h.writeAnswer = { failed: Array.from({ length: 80 }, (_, i) => 'x' + i), skipped: [null, 5, ''] }
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(file().refused).toHaveLength(hs.REFUSED_MAX)
    expect(file().refused.at(-1)).toBe('x79')
  })
  it('a workout with times the stores do not take never reaches the plugin, nor do the others stop', async () => {
    on()
    await hs.loadHealth()
    const bad = [
      { ...workout('nan', 17), start: NaN },
      { ...workout('inf', 17), end: Infinity },
      { ...workout('old', 17), start: new Date(1999, 0, 1).getTime(), end: new Date(1999, 0, 1, 1).getTime() },
      { ...workout('back', 17), end: at(17, 17) },
      { ...workout('week', 17), start: at(1, 18), end: at(17, 19) },
      { ...workout('ahead', 17), start: Date.now() + 3 * 864e5, end: Date.now() + 3 * 864e5 + 3600e3 },
    ]
    await hs.syncHealth(state([...bad, workout('ok', 18)], [{ d: '2026-09-17', w: 8000, t: at(17, 7) }, { d: '2026-09-18', w: 80, t: at(18, 7) }]))
    expect(writes()[0].sessions.map(s => s.id)).toEqual(['opengym-w-ok'])
    expect(writes()[0].weights.map(s => s.id)).toEqual(['opengym-bw-2026-09-18'])
  })
})

describe('total calories beside workouts (#1370)', () => {
  it('asks once for totalCalories on Android and writes totalKcal alongside kcal', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: false, heartRate: true }
    h.grantTotalKcal = true
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    await hs.syncHealth(state([{ ...workout('w1', 17), kcal: 360 }]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['totalCalories'] }]])
    expect(writes()[0].sessions[0].kcal).toBeGreaterThan(0)
    expect(writes()[0].sessions[0].totalKcal).toBe(360)
    expect(file().totalKcalAsked).toBe(true)
  })

  it('asks for calories, totalCalories and heartRate together in one prompt when all three are missing', async () => {
    h.status = { status: 'available', granted: true, calories: false, totalCalories: false, heartRate: false }
    h.grantKcal = true; h.grantTotalKcal = true; h.grantHr = true
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {} }))
    await hs.loadHealth()
    await hs.syncHealth(state([{ ...workout('w1', 17), kcal: 360, hr: { avg: 130, max: 150, src: 'watch', n: 60 } }]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['calories', 'totalCalories', 'heartRate'] }]])
    expect(writes()[0].sessions[0].kcal).toBeGreaterThan(0)
    expect(writes()[0].sessions[0].totalKcal).toBe(360)
    expect(writes()[0].sessions[0].hr.length).toBeGreaterThan(0)
    expect(file()).toMatchObject({ kcalAsked: true, totalKcalAsked: true, hrAsked: true })
  })

  it('never asks again after denial, keeps failed requests retryable, and never asks or writes totalKcal on iOS', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: false, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()

    h.requestFail = 'failed'
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(file().totalKcalAsked).toBeFalsy()
    expect(writes()[0].sessions[0]).not.toHaveProperty('totalKcal')

    h.requestFail = null
    h.grantTotalKcal = false
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18), workout('w3', 19)]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(2)
    expect(file().totalKcalAsked).toBe(true)
    expect(writes().flatMap(w => w.sessions).some(s => 'totalKcal' in s)).toBe(false)

    vi.resetModules(); h.calls = []; h.files.clear(); h.platform = 'ios'
    h.status = { status: 'available', granted: true, calories: true, totalCalories: false, heartRate: false }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, written: {} }))
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([])
    expect(writes()[0].sessions[0]).not.toHaveProperty('totalKcal')
  })
})

describe('segments toggle (Samsung Health compatibility)', () => {
  const stampedWorkout = (id, d) => ({
    id, d: `2026-09-${d}`, start: at(d, 18), end: at(d, 19), name: 'Push',
    entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true, at: at(d, 18) + 60e3 }] }],
  })

  it('defaults to sending segments on Android even for legacy health files without the flag', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, totalKcalAsked: true, hrAsked: true, written: {} }))
    const loaded = await hs.loadHealth()
    expect(loaded.segments).toBe(true)
    await hs.syncHealth(state([stampedWorkout('w1', 17)]))
    expect(writes()[0].sessions[0].segments).toHaveLength(1)
  })

  it('toggling segments off persists and immediately re-syncs without segments, and toggling back on restores them', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    const S = state([stampedWorkout('w1', 17)])
    await hs.enableHealth(S)
    expect(writes()[0].sessions[0].segments).toHaveLength(1)

    h.calls = []
    const off = await hs.setHealthSegments(false, S)
    expect(off.segments).toBe(false)
    expect(file().segments).toBe(false)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions[0]).not.toHaveProperty('segments')

    h.calls = []
    const on = await hs.setHealthSegments(true, S)
    expect(on.segments).toBe(true)
    expect(file().segments).toBe(true)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions[0].segments).toHaveLength(1)
  })

  it('persists segments off before enableHealth and honors it when turned on', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    await hs.setHealthSegments(false)
    expect(file()).toMatchObject({ on: false, segments: false })
    await hs.enableHealth(state([stampedWorkout('w1', 17)]))
    expect(writes()[0].sessions[0]).not.toHaveProperty('segments')
  })

  it('never sends segments on iOS regardless of the flag', async () => {
    vi.resetModules(); h.calls = []; h.files.clear(); h.platform = 'ios'
    h.status = { status: 'available', granted: true, calories: true }
    hs = await import('./health-sync.js')
    await hs.enableHealth(state([stampedWorkout('w1', 17)]))
    expect(writes()[0].sessions[0]).not.toHaveProperty('segments')
  })

  it('commits setHealthSegments only when persistence succeeds and notifies nothing on failure', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    const S = state([stampedWorkout('w1', 17)])
    await hs.enableHealth(S)
    const seen = []
    const unsub = hs.onHealthChange(v => seen.push(v.segments))
    h.fileWriteFail = true
    h.calls = []
    await expect(hs.setHealthSegments(false, S)).rejects.toThrow('disk full')
    unsub()
    expect(seen).toEqual([])
    expect(writes()).toEqual([])
    expect((await hs.loadHealth()).segments).toBe(true)
    expect(file().segments).toBe(true)
  })
})

describe('total calories outcome tracking, recovery cleanup, and discarded sample cleanup', () => {
  it('leaves skipped or failed totalKcal pending retry even after session writes, and tracks totalKcal removal on delete and disconnect recovery', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, totalKcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    const w1 = { ...workout('w1', 17), kcal: 360 }

    // Session written, but totalKcal skipped/missing from totalKcalWritten: not marked totalKcal: true, retries next sync.
    h.writeAnswer = { skipped: [], failed: [], totalKcalDenied: false, totalKcalWritten: [], totalKcalSkipped: ['opengym-w-w1'], totalKcalFailed: [], hrDenied: false, hrWritten: [], hrSkipped: [], hrFailed: [] }
    await hs.syncHealth(state([w1]))
    expect(file().written['opengym-w-w1'].totalKcal).toBeUndefined()
    expect(file().refused || []).toEqual([])

    h.calls = []
    h.writeAnswer = { skipped: [], failed: [], totalKcalDenied: false, totalKcalWritten: ['opengym-w-w1'], totalKcalSkipped: [], totalKcalFailed: [], hrDenied: false, hrWritten: [], hrSkipped: [], hrFailed: [] }
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(file().written['opengym-w-w1'].totalKcal).toBe(true)

    // Deleting w1 with revoked WRITE_TOTAL_CALORIES_BURNED passes totalKcal and retains pending removal on permission error.
    h.calls = []
    h.left = ['opengym-w-w1']
    const deleted = { ...state([]), deleted: { workouts: { w1: at(20, 9) } } }
    await hs.syncHealth(deleted)
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [], totalKcal: ['opengym-w-w1'] }])
    expect(file().written['opengym-w-w1'].totalKcal).toBe(true)
    expect(file().error).toBe('permission')

    // Disconnect ("Stop and remove what it wrote") fails due to revoked WRITE_TOTAL_CALORIES_BURNED, staying removing: true.
    h.calls = []
    await expect(hs.disableHealth({ removeWritten: true })).rejects.toThrow('incomplete')
    expect(file()).toMatchObject({ on: false, removing: true, error: 'permission' })
    expect(file().written['opengym-w-w1'].totalKcal).toBe(true)

    // Tapping permission banner (enableHealth) when still denied preserves removing: true, error: 'permission', and never starts HC.write.
    h.status.totalCalories = false
    h.grantTotalKcal = false
    h.calls = []
    const deniedRecovery = await hs.enableHealth(state([w1]))
    expect(deniedRecovery.ok).toBe(false)
    expect(deniedRecovery.reason).toBe('denied')
    expect(writes()).toEqual([])
    expect(file()).toMatchObject({ on: false, removing: true, error: 'permission' })
    expect(file().written['opengym-w-w1'].totalKcal).toBe(true)

    // Once WRITE_TOTAL_CALORIES_BURNED is granted again, enableHealth retries cleanup instead of exporting, completing disconnect.
    h.grantTotalKcal = true
    h.left = null
    h.calls = []
    const okRecovery = await hs.enableHealth(state([w1]))
    expect(okRecovery.ok).toBe(true)
    expect(writes()).toEqual([])
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [], totalKcal: ['opengym-w-w1'] }])
    expect(file()).toMatchObject({ on: false, removing: false, written: {}, error: null })
  })

  it('waits for pending recordWorkoutHrSamples write before dropping discarded workout samples and preserves saved workouts', async () => {
    let release
    const gate = new Promise(resolve => { release = resolve })
    let readHit = false
    h.onRead = async () => { readHit = true; await gate }
    const S = { unit: 'kg', active: { id: 'w-disc', entries: [] }, workouts: [] }

    const writeP = hs.recordWorkoutHrSamples('w-disc', [[at(18, 18), 130], [at(18, 18) + 5e3, 140]], { src: 'watch', n: 10, S })
    await vi.waitFor(() => expect(readHit).toBe(true))

    // Workout is discarded on phone while recordWorkoutHrSamples is mid-flight (loaded after active cleared? test explicit drop after save!).
    S.active = null
    h.onRead = null
    let S2 = { unit: 'kg', active: null, workouts: [] }
    // Reset to verify wait-then-drop when write completed after synchronous discard:
    release()
    await writeP

    // Now test in-flight write when accept still passed initially and discard happens during disk write:
    let holdAccept = true
    let writeGateResolve
    const writeGate = new Promise(resolve => { writeGateResolve = resolve })
    h.files.set('opengym-health.json', JSON.stringify({ on: false, written: {}, hrSamples: {} }))
    vi.resetModules()
    const { Filesystem } = await import('@capacitor/filesystem')
    const origWriteFile = Filesystem.writeFile
    let intercepted = false
    Filesystem.writeFile = async args => {
      if (!intercepted && args.data.includes('w-race')) {
        intercepted = true
        await writeGate
      }
      return origWriteFile(args)
    }
    try {
      const hsRace = await import('./health-sync.js')
      await hsRace.loadHealth()
      const pRace = hsRace.recordWorkoutHrSamples('w-race', [[at(18, 18), 132], [at(18, 18) + 5e3, 142]], {
        src: 'watch', n: 10, accept: () => holdAccept,
      })
      await vi.waitFor(() => expect(intercepted).toBe(true))
      const dropP = hsRace.dropWorkoutHrSamples('w-race', { S: () => S2 })
      holdAccept = false
      writeGateResolve()
      await pRace
      expect(await dropP).toBe(true)
      expect(JSON.parse(h.files.get('opengym-health.json')).hrSamples['w-race']).toBeUndefined()

      // Preserves samples when workout was finished normally (present in S.workouts).
      S2 = { unit: 'kg', active: null, workouts: [workout('w-saved', 18)] }
      await hsRace.recordWorkoutHrSamples('w-saved', [[at(18, 18), 136], [at(18, 18) + 5e3, 144]], { src: 'watch', n: 10, S: () => S2 })
      expect(await hsRace.dropWorkoutHrSamples('w-saved', { S: () => S2 })).toBe(false)
      expect(JSON.parse(h.files.get('opengym-health.json')).hrSamples['w-saved']).toBeDefined()

      // A failed delete write is reported as not dropped, keeps the samples, and succeeds on retry.
      S2 = { unit: 'kg', active: null, workouts: [] }
      await hsRace.recordWorkoutHrSamples('w-retry', [[at(18, 18), 136], [at(18, 18) + 5e3, 144]], { src: 'watch', n: 10, S: () => ({ ...S2, active: { id: 'w-retry' } }) })
      h.fileWriteFail = true
      expect(await hsRace.dropWorkoutHrSamples('w-retry', { S: () => S2 })).toBe(false)
      h.fileWriteFail = false
      expect(JSON.parse(h.files.get('opengym-health.json')).hrSamples['w-retry']).toBeDefined()
      expect(await hsRace.dropWorkoutHrSamples('w-retry', { S: () => S2 })).toBe(true)
      expect(JSON.parse(h.files.get('opengym-health.json')).hrSamples['w-retry']).toBeUndefined()
    } finally {
      Filesystem.writeFile = origWriteFile
    }
  })

  it('retains stale total-calorie cleanup checkpoint (including tkSpan) across rejected HC.remove and clears after retry', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: false }
    const w1 = workout('w1', 17)
    await hs.enableHealth(state([w1]))
    const origSpan = `${w1.start}-${w1.end}`
    expect(file().written['opengym-w-w1']).toMatchObject({ totalKcal: true, tkSpan: origSpan })

    // Revoke WRITE_TOTAL_CALORIES and move the workout interval; HC.remove rejects after HC.write succeeds.
    h.status.totalCalories = false
    const moved = { ...w1, start: at(17, 19), end: at(17, 20) }
    h.calls = []
    h.removeFail = 'failed'
    await hs.syncHealth(state([moved]))
    expect(writes()).toHaveLength(1)
    expect(removes()).toEqual([{ sessions: [], weights: [], totalKcal: ['opengym-w-w1'] }])
    expect(file().error).toBe('failed')
    expect(file().written['opengym-w-w1']).toMatchObject({ totalKcal: true, tkSpan: origSpan })

    // Next sync retries companion-only removal without rewriting the session and clears tkSpan once it succeeds.
    h.removeFail = null
    h.calls = []
    await hs.syncHealth(state([moved]))
    expect(writes()).toEqual([])
    expect(removes()).toEqual([{ sessions: [], weights: [], totalKcal: ['opengym-w-w1'] }])
    expect(file().error).toBeNull()
    expect(file().written['opengym-w-w1'].totalKcal).toBeUndefined()
    expect(file().written['opengym-w-w1'].tkSpan).toBeUndefined()
  })

  it('persists pendingHrDrops across restarts, confirms durable absence before clearing, and runs cleanup when Health Connect is off', async () => {
    const store = new Map()
    const origLsDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)) },
        removeItem: k => { store.delete(k) },
      },
    })
    try {
      // 1. Failed strict drop + failed empty-plan sync prune keeps the retry alive until durably deleted.
      h.status = { status: 'available', granted: true, calories: true, totalCalories: false, heartRate: false }
      await hs.enableHealth(state([]))
      await hs.recordWorkoutHrSamples('w-prune', [[at(18, 18), 130], [at(18, 18) + 5e3, 140]], {
        src: 'watch', n: 5, S: () => ({ unit: 'kg', active: { id: 'w-prune' }, workouts: [] }),
      })
      expect(file().hrSamples['w-prune']).toBeDefined()

      store.set('gym_watch_discarded', JSON.stringify([{ id: 'w-prune', at: Date.now() }]))
      h.fileWriteFail = true
      expect(await hs.dropWorkoutHrSamples('w-prune', { S: () => state([]) })).toBe(false)
      expect(JSON.parse(store.get('gym_health_pending_hr_drops'))).toEqual(['w-prune'])

      // Empty-plan sync attempts prune under write failure; sample and pending drop both remain durable/pending.
      await hs.syncHealth(state([]))
      expect(file().hrSamples['w-prune']).toBeDefined()
      expect(JSON.parse(store.get('gym_health_pending_hr_drops'))).toEqual(['w-prune'])

      h.fileWriteFail = false
      await hs.syncHealth(state([]))
      expect(file().hrSamples['w-prune']).toBeUndefined()
      expect(store.has('gym_health_pending_hr_drops')).toBe(false)

      // 2. With Health Connect export and all reads OFF, pending drops survive restart and execute on foreground.
      vi.resetModules()
      h.files.clear()
      h.calls = []
      h.status = { status: 'available', granted: false }
      store.clear()
      const hsOff = await import('./health-sync.js')
      await hsOff.recordWorkoutHrSamples('w-off', [[at(18, 18), 128], [at(18, 18) + 5e3, 134]], {
        src: 'watch', n: 5, S: () => ({ unit: 'kg', active: { id: 'w-off' }, workouts: [] }),
      })
      await hsOff.recordWorkoutHrSamples('w-resaved', [[at(18, 19), 138], [at(18, 19) + 5e3, 144]], {
        src: 'watch', n: 5, S: () => ({ unit: 'kg', active: { id: 'w-resaved' }, workouts: [] }),
      })
      h.fileWriteFail = true
      expect(await hsOff.dropWorkoutHrSamples('w-off', { S: () => state([]) })).toBe(false)
      expect(await hsOff.dropWorkoutHrSamples('w-resaved', { S: () => state([]) })).toBe(false)
      expect(JSON.parse(store.get('gym_health_pending_hr_drops')).sort()).toEqual(['w-off', 'w-resaved'])

      // Simulated app restart with storage recovered and `w-resaved` present in saved workouts.
      vi.resetModules()
      h.fileWriteFail = false
      h.calls = []
      h.appListeners = []
      const hsRestart = await import('./health-sync.js')
      const afterRestartState = state([workout('w-resaved', 18)])
      hsRestart.initHealthSync(() => afterRestartState)
      await vi.waitFor(() => expect(h.appListeners.some(l => l.ev === 'appStateChange')).toBe(true))
      h.appListeners.find(l => l.ev === 'appStateChange').cb({ isActive: true })
      await vi.waitFor(() => expect(store.has('gym_health_pending_hr_drops')).toBe(false))

      expect(file().on).toBe(false)
      expect(file().hrSamples['w-off']).toBeUndefined()
      expect(file().hrSamples['w-resaved']).toBeDefined()
      expect(h.calls).toEqual([])
    } finally {
      if (origLsDesc) Object.defineProperty(globalThis, 'localStorage', origLsDesc)
      else delete globalThis.localStorage
    }
  })

  it('retains full-disconnect read shutdown across permission recovery while preserving export-only behavior', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    const w1 = workout('w1', 17)
    const w1WithHr = { ...w1, hr: { avg: 132, max: 155, n: 10, src: 'watch' } }
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      totalKcalAsked: true,
      hrAsked: true,
      readHr: true,
      readWeight: true,
      readBody: true,
      readVitals: true,
      readSport: true,
      written: {},
      hrSamples: { w1: { src: 'watch', n: 2, samples: [[at(17, 18), 130], [at(17, 18) + 5e3, 134]], at: at(17, 19) } },
    }))
    await hs.loadHealth()
    await hs.syncHealth(state([w1WithHr]))

    // 1. Integrations full disconnect (`stopReads: true`) hits revoked HR permission: stops reads immediately and keeps removing/removingReads until recovery.
    h.left = ['opengym-w-w1']
    h.status.heartRate = false
    h.grantHr = false
    await expect(hs.disableHealth({ removeWritten: true, stopReads: true })).rejects.toThrow('incomplete')
    expect(file()).toMatchObject({
      on: false,
      removing: true,
      removingReads: true,
      error: 'permission',
      readHr: false,
      readWeight: false,
      readBody: false,
      readVitals: false,
      readSport: false,
    })

    // Recovery via enableHealth completes cleanup and stays disconnected with reads off.
    h.grantHr = true
    h.left = null
    const rec = await hs.enableHealth(state([w1WithHr]))
    expect(rec.ok).toBe(true)
    expect(file()).toMatchObject({
      on: false,
      removing: false,
      removingReads: false,
      written: {},
      error: null,
      readHr: false,
      readWeight: false,
      readBody: false,
      readVitals: false,
      readSport: false,
    })

    // 2. Contrast: export-only Settings disconnect (`stopReads: false`) preserves enabled reads after retry/recovery.
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      totalKcalAsked: true,
      hrAsked: true,
      readHr: true,
      readWeight: true,
      readBody: true,
      readVitals: true,
      readSport: true,
      written: {},
      hrSamples: { w1: { src: 'watch', n: 2, samples: [[at(17, 18), 130], [at(17, 18) + 5e3, 134]], at: at(17, 19) } },
    }))
    vi.resetModules()
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    await hs.syncHealth(state([w1WithHr]))

    h.removeFail = 'failed'
    await expect(hs.disableHealth({ removeWritten: true })).rejects.toThrow('refused')
    expect(file()).toMatchObject({ on: false, removing: true, removingReads: false, error: 'failed' })

    // If the final disconnect file write fails, disableHealth rejects and preserves removing: true for retry.
    h.removeFail = null
    h.fileWriteFail = true
    await expect(hs.disableHealth({ removeWritten: true })).rejects.toThrow('disk full')
    expect(file()).toMatchObject({ on: false, removing: true })

    h.fileWriteFail = false
    await hs.disableHealth({ removeWritten: true })
    expect(file()).toMatchObject({
      on: false,
      removing: false,
      removingReads: false,
      written: {},
      error: null,
      readHr: true,
      readWeight: true,
      readBody: true,
      readVitals: true,
      readSport: true,
    })
  })

  it('preserves pre-write companion evidence when post-write ledger save fails and retries removal when permission is revoked', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    const w1 = workout('w1', 17)
    const w1Hr = { ...w1, hr: { avg: 132, max: 155, n: 10, src: 'watch' } }
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      totalKcalAsked: true,
      hrAsked: true,
      written: {},
      hrSamples: { w1: { src: 'watch', n: 2, samples: [[at(17, 18), 130], [at(17, 18) + 5e3, 134]], at: at(17, 19) } },
    }))
    await hs.loadHealth()

    // Simulate post-write ledger failure right after HC.write succeeds.
    h.onWrite = () => { h.fileWriteFail = true }
    await hs.syncHealth(state([w1Hr]))
    expect(file().pendingCompanions['opengym-w-w1']).toMatchObject({ hr: true, totalKcal: true })

    // After restart with HR-only revoked permission, disableHealth receives typed hrLeft/totalKcalLeft:
    // keeps only HR pending in both written and pendingCompanions, and reconciles total calories as removed.
    vi.resetModules()
    h.onWrite = null
    h.fileWriteFail = false
    h.removeAnswer = { left: ['opengym-w-w1'], hrLeft: ['opengym-w-w1'], totalKcalLeft: [] }
    hs = await import('./health-sync.js')
    await expect(hs.disableHealth({ removeWritten: true })).rejects.toThrow('incomplete')
    expect(removes()).toEqual([{ sessions: ['opengym-w-w1'], weights: [], hr: ['opengym-w-w1'], totalKcal: ['opengym-w-w1'] }])
    expect(file()).toMatchObject({ on: false, removing: true, error: 'permission' })
    expect(file().written['opengym-w-w1']).toMatchObject({ hr: true })
    expect(file().written['opengym-w-w1'].totalKcal).toBeUndefined()
    expect(file().written['opengym-w-w1'].tkSpan).toBeUndefined()
    expect(file().pendingCompanions['opengym-w-w1']).toMatchObject({ hr: true })
    expect(file().pendingCompanions['opengym-w-w1'].totalKcal).toBeUndefined()
    expect(file().pendingCompanions['opengym-w-w1'].tkSpan).toBeUndefined()
  })

  it('reconciles pendingCompanions per workout and per companion and removes deleted workouts found only in pendingCompanions', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    const w1 = workout('w1', 17)
    const w2 = workout('w2', 18)
    const w1Hr = { ...w1, hr: { avg: 132, max: 155, n: 10, src: 'watch' } }
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      totalKcalAsked: true,
      hrAsked: true,
      written: {},
      pendingCompanions: {
        'opengym-w-w0': { hr: true, span: `${at(16, 18)}-${at(16, 19)}`, totalKcal: true, tkSpan: `${at(16, 18)}-${at(16, 19)}` },
      },
      hrSamples: { w1: { src: 'watch', n: 2, samples: [[at(17, 18), 130], [at(17, 18) + 5e3, 134]], at: at(17, 19) } },
    }))
    await hs.loadHealth()

    // Post-write ledger failure leaves w1 alongside pre-existing w0 in pendingCompanions.
    h.onWrite = () => { h.fileWriteFail = true }
    await hs.syncHealth(state([w1Hr]))
    expect(file().pendingCompanions['opengym-w-w0']).toMatchObject({ hr: true, totalKcal: true })
    expect(file().pendingCompanions['opengym-w-w1']).toMatchObject({ hr: true, totalKcal: true })

    // Restart with HR permission off: syncing w1 + w2 clears only confirmed totalKcal on w1,
    // keeps w1's unconfirmed hr pending, and preserves unrelated w0 in pendingCompanions.
    vi.resetModules()
    h.onWrite = null
    h.fileWriteFail = false
    h.status.heartRate = false
    h.writeAnswer = {
      skipped: [], failed: [],
      hrDenied: true, hrWritten: [], hrSkipped: [], hrFailed: [],
      totalKcalDenied: false, totalKcalWritten: ['opengym-w-w1', 'opengym-w-w2'], totalKcalSkipped: [], totalKcalFailed: [],
    }
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    await hs.syncHealth(state([w1Hr, w2]))
    expect(file().pendingCompanions['opengym-w-w0']).toMatchObject({ hr: true, totalKcal: true })
    expect(file().pendingCompanions['opengym-w-w1']).toEqual({ hr: true, hrReal: true, span: `${w1.start}-${w1.end}` })
    expect(file().pendingCompanions['opengym-w-w2']).toBeUndefined()

    // Deleting w0 (present ONLY in pendingCompanions, never in written) runs HC.remove and reconciles typed left responses.
    h.calls = []
    h.writeAnswer = null
    h.removeAnswer = { left: ['opengym-w-w0'], hrLeft: ['opengym-w-w0'], totalKcalLeft: [] }
    await hs.syncHealth({ ...state([w1Hr, w2]), deleted: { workouts: { w0: at(20, 9) } } })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w0'], weights: [], hr: ['opengym-w-w0'], totalKcal: ['opengym-w-w0'] }])
    expect(file().error).toBe('permission')
    expect(file().written['opengym-w-w0']).toMatchObject({ hr: true })
    expect(file().written['opengym-w-w0'].totalKcal).toBeUndefined()
    expect(file().pendingCompanions['opengym-w-w0']).toEqual({ hr: true, span: `${at(16, 18)}-${at(16, 19)}` })
    expect(file().pendingCompanions['opengym-w-w1']).toEqual({ hr: true, hrReal: true, span: `${w1.start}-${w1.end}` })

    // Once HR permission is restored, retrying removal only asks to remove HR and clears w0 completely.
    h.calls = []
    h.status.heartRate = true
    h.removeAnswer = { left: [], hrLeft: [], totalKcalLeft: [] }
    await hs.syncHealth({ ...state([w1Hr, w2]), deleted: { workouts: { w0: at(20, 9) } } })
    expect(removes()).toEqual([{ sessions: ['opengym-w-w0'], weights: [], hr: ['opengym-w-w0'] }])
    expect(file().error).toBeNull()
    expect(file().written['opengym-w-w0']).toBeUndefined()
    expect(file().pendingCompanions['opengym-w-w0']).toBeUndefined()
    expect(file().pendingCompanions['opengym-w-w1']).toBeUndefined()
  })

  it('retains pendingCompanions when final non-strict ledger save fails and flushes on unchanged subsequent sync without repeating HC.write', async () => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: true, heartRate: true }
    const w1 = workout('w1', 17)
    const w1Hr = { ...w1, hr: { avg: 132, max: 155, n: 10, src: 'watch' } }
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      totalKcalAsked: true,
      hrAsked: true,
      written: {},
      hrSamples: { w1: { src: 'watch', n: 2, samples: [[at(17, 18), 130], [at(17, 18) + 5e3, 134]], at: at(17, 19) } },
    }))
    await hs.loadHealth()

    // Post-write non-strict save fails: disk keeps prePending, in-memory cached also retains pendingCompanions.
    h.onWrite = () => { h.fileWriteFail = true }
    const afterFail = await hs.syncHealth(state([w1Hr]))
    expect(writes()).toHaveLength(1)
    expect(afterFail.pendingCompanions['opengym-w-w1']).toMatchObject({ hr: true, hrReal: true, totalKcal: true })
    expect(file().pendingCompanions['opengym-w-w1']).toMatchObject({ hr: true, hrReal: true, totalKcal: true })
    expect(file().written['opengym-w-w1']).toBeUndefined()

    // Unchanged subsequent sync while write still fails does NOT repeat HC.write and keeps pendingCompanions.
    h.onWrite = null
    h.calls = []
    const stillFail = await hs.syncHealth(state([w1Hr]))
    expect(writes()).toEqual([])
    expect(stillFail.pendingCompanions['opengym-w-w1']).toMatchObject({ hr: true, hrReal: true, totalKcal: true })
    expect(file().written['opengym-w-w1']).toBeUndefined()

    // Once storage recovers, unchanged subsequent sync flushes the dirty ledger and clears pendingCompanions without repeating HC.write.
    h.fileWriteFail = false
    const recovered = await hs.syncHealth(state([w1Hr]))
    expect(writes()).toEqual([])
    expect(recovered.pendingCompanions).toEqual({})
    expect(file().pendingCompanions).toEqual({})
    expect(file().written['opengym-w-w1']).toMatchObject({ k: 'session', hr: true, hrReal: true, totalKcal: true })
  })

  it('waits for store readiness before running pending HR discard retries and runs after boot', async () => {
    const store = new Map()
    const origLsDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)) },
        removeItem: k => { store.delete(k) },
      },
    })
    try {
      await hs.recordWorkoutHrSamples('w-boot', [[at(18, 18), 132], [at(18, 18) + 5e3, 140]], {
        src: 'watch', n: 5, S: () => ({ unit: 'kg', active: { id: 'w-boot' }, workouts: [] }),
      })
      h.fileWriteFail = true
      expect(await hs.dropWorkoutHrSamples('w-boot', { S: () => state([]) })).toBe(false)

      vi.resetModules()
      h.fileWriteFail = false
      h.appListeners = []
      const hsBoot = await import('./health-sync.js')
      let ready = false
      let bootState = state([]) // empty pre-boot state before native mirror restores `w-boot`
      hsBoot.initHealthSync(() => bootState, null, () => ready)
      await vi.waitFor(() => expect(h.appListeners.some(l => l.ev === 'appStateChange')).toBe(true))

      // Foreground while store is NOT ready must not drop `w-boot`.
      h.appListeners.find(l => l.ev === 'appStateChange').cb({ isActive: true })
      await new Promise(r => setTimeout(r, 20))
      expect(file().hrSamples['w-boot']).toBeDefined()
      expect(JSON.parse(store.get('gym_health_pending_hr_drops'))).toEqual(['w-boot'])

      // Boot finishes and restores `w-boot` into saved workouts; retryPendingHrDrops preserves it and clears the pending drop.
      bootState = state([workout('w-boot', 18)])
      ready = true
      await hsBoot.retryPendingHrDrops()
      expect(file().hrSamples['w-boot']).toBeDefined()
      expect(store.has('gym_health_pending_hr_drops')).toBe(false)
    } finally {
      if (origLsDesc) Object.defineProperty(globalThis, 'localStorage', origLsDesc)
      else delete globalThis.localStorage
    }
  })

  it('restores pre-write pendingCompanions when HC.write rejects with unavailable so fallback HR exports after sample eviction', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    const w1 = { ...workout('w-unavail', 17), hr: { avg: 132, max: 155, n: 60, src: 'watch' } }
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      hrAsked: true,
      written: {},
      hrSamples: { 'w-unavail': { src: 'watch', n: 2, samples: [[at(17, 18), 130], [at(17, 18) + 5e3, 134]], at: at(17, 19) } },
    }))
    await hs.loadHealth()

    h.fail = 'unavailable'
    const res1 = await hs.syncHealth(state([w1]))
    expect(res1.error).toBe('unavailable')
    expect(file().pendingCompanions['opengym-w-w-unavail']).toBeUndefined()

    // Evict samples and retry once Health Connect is available: fallback HR must export without hrReal: true.
    h.fail = null
    h.calls = []
    h.files.set('opengym-health.json', JSON.stringify({ ...file(), hrSamples: {} }))
    vi.resetModules()
    hs = await import('./health-sync.js')
    await hs.loadHealth()
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions[0].hr.length).toBeGreaterThan(0)
    expect(file().written['opengym-w-w-unavail'].hrReal).toBeUndefined()
  })

  it('does not mark an unattempted fuller HR companion as hrRefused when the session insert fails transiently', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    const real = [[at(17, 18), 120], [at(17, 18) + 5e3, 145]]
    const w1 = { ...workout('w-sess-fail', 17), hr: { avg: 132, max: 145, src: 'watch', n: 60 } }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: {} }))
    await hs.loadHealth()
    await hs.recordWorkoutHrSamples('w-sess-fail', real, { src: 'watch', n: 60, now: 1 })
    h.writeAnswer = { skipped: [], failed: [], hrDenied: false, hrWritten: ['opengym-w-w-sess-fail'], hrSkipped: [], hrFailed: [] }
    await hs.syncHealth(state([w1]))
    expect(file().written['opengym-w-w-sess-fail']).toMatchObject({ hr: true, hrReal: true })

    // Fuller series arrives; session insert fails transiently -> native skips attempting companion HR.
    const fuller = [...real, [at(17, 18) + 10e3, 155]]
    await hs.recordWorkoutHrSamples('w-sess-fail', fuller, { src: 'watch', n: 90, now: 2 })
    h.calls = []
    h.writeAnswer = { skipped: [], failed: ['opengym-w-w-sess-fail'], hrDenied: false, hrWritten: [], hrSkipped: [], hrFailed: [] }
    await hs.syncHealth(state([w1]))
    expect(file().written['opengym-w-w-sess-fail'].hrRefused).toBeUndefined()

    // Next sync retries the fuller HR companion and commits it cleanly.
    h.calls = []
    h.writeAnswer = { skipped: [], failed: [], hrDenied: false, hrWritten: ['opengym-w-w-sess-fail'], hrSkipped: [], hrFailed: [] }
    await hs.syncHealth(state([w1]))
    expect(writes()).toHaveLength(1)
    expect(writes()[0].sessions[0].hr).toHaveLength(3)
  })

  it('keeps confirmed HR provenance attached to confirmed interval A instead of pending fallback interval B', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    const wA = { ...workout('w-prov', 17), hr: { avg: 132, max: 145, src: 'watch', n: 60 } }
    const spanA = `${wA.start}-${wA.end}`
    const wB = { ...wA, start: at(18, 18), end: at(18, 19) }
    const spanB = `${wB.start}-${wB.end}`
    h.files.set('opengym-health.json', JSON.stringify({
      on: true,
      kcalAsked: true,
      hrAsked: true,
      written: { 'opengym-w-w-prov': { k: 'session', h: 'hA', hr: true, hrReal: true, b: 'bA', span: spanA } },
      pendingCompanions: { 'opengym-w-w-prov': { hr: true, span: spanB } },
    }))
    await hs.loadHealth()

    // Restart with HR permission revoked: stale HR removal returns hrLeft.
    h.status.heartRate = false
    h.removeAnswer = { left: ['opengym-w-w-prov'], hrLeft: ['opengym-w-w-prov'], totalKcalLeft: [] }
    await hs.syncHealth(state([wB]))
    // Confirmed span A must NOT be overwritten with pending span B in written.
    expect(file().written['opengym-w-w-prov']).toMatchObject({ hr: true, hrReal: true, span: spanA })
    expect(file().pendingCompanions['opengym-w-w-prov']).toMatchObject({ hr: true, span: spanB })
  })

  it('notifies listeners when final disconnect save fails after removal intent was committed', async () => {
    h.status = { status: 'available', granted: true, calories: true, heartRate: true }
    const w1 = workout('w-disc-notify', 17)
    h.files.set('opengym-health.json', JSON.stringify({ on: true, kcalAsked: true, hrAsked: true, written: { 'opengym-w-w-disc-notify': { k: 'session', h: 'h1' } } }))
    await hs.loadHealth()

    const seen = []
    const off = hs.onHealthChange(next => seen.push(next))
    try {
      let writeCount = 0
      const { Filesystem } = await import('@capacitor/filesystem')
      const prevWrite = Filesystem.writeFile
      Filesystem.writeFile = async args => {
        writeCount++
        if (writeCount === 2) throw new Error('disk full')
        return prevWrite(args)
      }
      try {
        await expect(hs.disableHealth({ removeWritten: true, stopReads: true })).rejects.toThrow('disk full')
      } finally {
        Filesystem.writeFile = prevWrite
      }
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.at(-1)).toMatchObject({ on: false, removing: true })
    } finally {
      off()
    }
  })

  it('merges non-overlapping watch HR intervals in recordWorkoutHrSamples and skips retry duplicates', async () => {
    h.files.set('opengym-health.json', JSON.stringify({ on: false, written: {}, hrSamples: {} }))
    await hs.loadHealth()
    const t0 = at(17, 18)
    const first = [[t0, 120], [t0 + 5000, 125], [t0 + 10_000, 130], [t0 + 15_000, 135]]
    const second = [[t0 + 60_000, 150], [t0 + 65_000, 155]]
    expect(await hs.recordWorkoutHrSamples('w-multi', first, { src: 'watch', n: 4, now: 1 })).toBe(true)
    expect(await hs.recordWorkoutHrSamples('w-multi', second, { src: 'watch', n: 2, now: 2 })).toBe(true)
    expect(file().hrSamples['w-multi'].samples).toHaveLength(6)
    expect(file().hrSamples['w-multi'].n).toBe(6)
    // Replaying the shorter second interval is deduplicated.
    expect(await hs.recordWorkoutHrSamples('w-multi', second, { src: 'watch', n: 2, now: 3 })).toBe(false)
    expect(file().hrSamples['w-multi'].samples).toHaveLength(6)
  })

  it('persists increased raw source count when averaged samples match, and skips unchanged or smaller counts', async () => {
    h.files.set('opengym-health.json', JSON.stringify({ on: false, written: {}, hrSamples: {} }))
    await hs.loadHealth()
    const t0 = at(17, 18)
    const buckets = [[t0, 130], [t0 + 5000, 140]]
    expect(await hs.recordWorkoutHrSamples('w-cnt', buckets, { src: 'watch', n: 60, now: 1 })).toBe(true)
    expect(file().hrSamples['w-cnt'].n).toBe(60)
    // Same averaged buckets with larger raw reading count must persist.
    expect(await hs.recordWorkoutHrSamples('w-cnt', buckets, { src: 'watch', n: 90, now: 2 })).toBe(true)
    expect(file().hrSamples['w-cnt'].n).toBe(90)
    // Same or smaller raw reading count with identical buckets stays a no-op.
    expect(await hs.recordWorkoutHrSamples('w-cnt', buckets, { src: 'watch', n: 90, now: 3 })).toBe(false)
    expect(await hs.recordWorkoutHrSamples('w-cnt', buckets, { src: 'watch', n: 60, now: 4 })).toBe(false)
    expect(file().hrSamples['w-cnt'].n).toBe(90)
  })

  it('persists watch avg and max with cached samples and preserves weighted summary after restart without w.hr', async () => {
    const { patchWorkoutHrIn, _resetWatchSync } = await import('./watch-sync.ts')
    _resetWatchSync()
    h.files.set('opengym-health.json', JSON.stringify({ on: false, written: {}, hrSamples: {} }))
    await hs.loadHealth()
    const t0 = at(17, 18)
    const first = [[t0, 120], [t0 + 5000, 120]]
    const second = [[t0 + 60_000, 160], [t0 + 65_000, 160]]
    expect(await hs.recordWorkoutHrSamples('w-restart', first, { src: 'watch', n: 8, hr: { avg: 120, max: 185 }, now: 1 })).toBe(true)
    expect(file().hrSamples['w-restart']).toMatchObject({ src: 'watch', n: 8, avg: 120, max: 185 })

    // Simulate restart before debounced workout save: workout in memory has NO w.hr.
    _resetWatchSync()
    vi.resetModules()
    hs = await import('./health-sync.js')
    const priorEntry = (await hs.loadHealth()).hrSamples['w-restart']
    const sRestart = { active: { id: 'w-restart', start: t0, entries: [] }, workouts: [] }
    // Interval 2 has lower peak (165) than durable prior (185) and fewer readings (4 vs 8).
    expect(patchWorkoutHrIn(sRestart, 'w-restart', { avg: 160, max: 165, n: 4 }, null, second)).toBe(true)
    expect(patchWorkoutHrIn(sRestart, 'w-restart', { avg: 160, max: 165, n: 4 }, null, second, priorEntry)).toBe(true)
    expect(sRestart.active.hr).toEqual({ avg: 133, max: 185, src: 'watch', n: 12 })

    // Recording interval 2 in health file also persists weighted avg (133) and higher peak (200).
    expect(await hs.recordWorkoutHrSamples('w-restart', second, { src: 'watch', n: 4, hr: { avg: 160, max: 200 }, now: 2 })).toBe(true)
    expect(file().hrSamples['w-restart']).toMatchObject({ src: 'watch', n: 12, avg: 133, max: 200 })

    // Missing summary on existing cached entry is backfilled only from an identical complete series.
    expect(await hs.recordWorkoutHrSamples('w-backfill', first, { src: 'watch', n: 8, now: 3 })).toBe(true)
    expect(file().hrSamples['w-backfill'].avg).toBeUndefined()
    // Smaller count must NOT backfill summary.
    expect(await hs.recordWorkoutHrSamples('w-backfill', first, { src: 'watch', n: 4, hr: { avg: 120, max: 185 }, now: 4 })).toBe(false)
    expect(file().hrSamples['w-backfill'].avg).toBeUndefined()
    // Matching complete series and count backfills summary.
    expect(await hs.recordWorkoutHrSamples('w-backfill', first, { src: 'watch', n: 8, hr: { avg: 120, max: 185 }, now: 5 })).toBe(true)
    expect(file().hrSamples['w-backfill']).toMatchObject({ src: 'watch', n: 8, avg: 120, max: 185 })
    expect(await hs.recordWorkoutHrSamples('w-backfill', first, { src: 'watch', n: 8, hr: { avg: 120, max: 185 }, now: 6 })).toBe(false)

    // Sparser overlapping series must NOT backfill stale summary onto denser cached samples.
    const dense = [[t0, 100], [t0 + 5000, 200], [t0 + 10_000, 200], [t0 + 15_000, 100]]
    const sparse = [[t0, 100], [t0 + 15_000, 100]]
    expect(await hs.recordWorkoutHrSamples('w-dense', dense, { src: 'watch', n: 4, now: 7 })).toBe(true)
    expect(file().hrSamples['w-dense'].avg).toBeUndefined()
    expect(await hs.recordWorkoutHrSamples('w-dense', sparse, { src: 'watch', n: 2, hr: { avg: 100, max: 100 }, now: 8 })).toBe(false)
    expect(file().hrSamples['w-dense'].avg).toBeUndefined()
    expect(file().hrSamples['w-dense'].max).toBeUndefined()
  })
})

