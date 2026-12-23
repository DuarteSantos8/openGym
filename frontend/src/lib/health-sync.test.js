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
      if (!h.files.has(path)) throw new Error('File does not exist')
      return { data: h.files.get(path) }
    },
    writeFile: async ({ path, data }) => { h.files.set(path, data) },
  },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: name => (h.plugins.push(name), {
    status: async () => ({ ...h.status }),
    requestPermissions: async arg => {
      h.calls.push(arg ? ['request', arg] : ['request'])
      if (arg?.write?.includes('heartRate')) {
        if (h.whileAsked) await h.whileAsked()
        Object.assign(h.status, h.answer); return { ...h.status }
      }
      if (arg?.write?.includes('basalCalories') && !arg.write.includes('calories')) { h.status.basalCalories = h.grantBasal; return { ...h.status } }
      if (arg?.write?.includes('calories')) { h.status.calories = h.grantKcal; return { granted: h.status.granted, calories: h.grantKcal } }
      h.status.granted = h.grant; return { granted: h.grant }
    },
    write: async arg => {
      h.calls.push(['write', arg])
      if (h.fail) throw Object.assign(new Error('refused'), { code: h.fail })
      return h.writeAnswer || undefined
    },
    remove: async arg => {
      h.calls.push(['remove', arg])
      if (h.removeFail) throw Object.assign(new Error('refused'), { code: h.removeFail })
      return h.left ? { left: h.left } : undefined
    },
    readHeartRate: async () => { await new Promise(r => setTimeout(r, 30)); return { samples: [] } },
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
  h.files.clear(); h.calls = []; h.status = { status: 'available', granted: false }; h.grant = true; h.fail = null; h.removeFail = null; h.left = null; h.writeAnswer = null; h.platform = 'android'; h.plugins = []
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
  // #2109: Apple Health's total was the active calories, as nobody wrote the resting ones.
  it('asks the iPhone once for the resting energy, and writes the workouts again with it', async () => {
    h.status = { status: 'available', granted: true, calories: true, basalCalories: false }
    h.grantBasal = true
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {}, kcalAsked: true }))
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    expect(h.calls.filter(c => c[0] === 'request')).toEqual([['request', { read: [], write: ['basalCalories'] }]])
    const [first] = writes()[0].sessions
    expect(first.basalKcal).toBeGreaterThan(0)
    expect(first.kcal).toBeGreaterThan(0)
    expect(file().basalAsked).toBe(true)
  })
  it('does not ask for it where the calories were refused, nor twice after a no', async () => {
    h.status = { status: 'available', granted: true, calories: false, basalCalories: false }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {}, kcalAsked: true }))
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(0)
    h.status.calories = true
    h.grantBasal = false
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18)]))
    await hs.syncHealth(state([workout('w1', 17), workout('w2', 18), workout('w3', 19)]))
    expect(h.calls.filter(c => c[0] === 'request')).toHaveLength(1)
    expect(writes().flatMap(w => w.sessions).some(s => 'basalKcal' in s)).toBe(false)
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

// #1370: heart rate and total calories on Health Connect, each optional.
describe('heart rate for Health Connect', () => {
  const rated = (id, d) => ({ ...workout(id, d), hr: { avg: 118, max: 150, src: 'hc', n: 60 } })
  const before = extra => {
    h.status = { status: 'available', granted: true, calories: true, totalCalories: false, heartRate: false, ...extra }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, written: {}, kcalAsked: true }))
  }
  const asks = () => h.calls.filter(c => c[0] === 'request')
  it('asks once, when a workout has one, and writes both', async () => {
    before(); h.answer = { totalCalories: true, heartRate: true }
    await hs.loadHealth()
    await hs.syncHealth(state([workout('w1', 17)]))
    expect(asks()).toEqual([])
    await hs.syncHealth(state([workout('w1', 17), rated('w2', 18)]))
    expect(asks()).toEqual([['request', { read: [], write: ['totalCalories', 'heartRate'] }]])
    const sent = writes().at(-1).sessions.find(s => s.id === 'opengym-w-w2')
    expect(sent.hr).toHaveLength(4)
    expect(sent.totalKcal).toBeGreaterThan(sent.kcal)
  })
  it('a no is final, and the workouts go as before', async () => {
    before(); h.answer = {}
    await hs.loadHealth()
    await hs.syncHealth(state([rated('w1', 17)]))
    await hs.syncHealth(state([rated('w1', 17), rated('w2', 18)]))
    expect(asks()).toHaveLength(1)
    expect(file().hrAsked).toBe(true)
    const sent = writes().flatMap(w => w.sessions)
    expect(sent.map(s => s.id)).toEqual(['opengym-w-w1', 'opengym-w-w2'])
    expect(sent.some(s => 'hr' in s || 'totalKcal' in s)).toBe(false)
  })
  it('an app closed on the question does not ask again', async () => {
    before(); h.answer = {}
    let saved = null
    h.whileAsked = async () => { saved = file().hrAsked }
    await hs.loadHealth()
    await hs.syncHealth(state([rated('w1', 17)]))
    h.whileAsked = null
    expect(saved).toBe(true)
  })
  it('a build that does not declare them is not asked', async () => {
    before({ totalCalories: undefined, heartRate: undefined })
    await hs.loadHealth()
    await hs.syncHealth(state([rated('w1', 17)]))
    expect(asks()).toEqual([])
    expect(writes()).toHaveLength(1)
  })
  it('a heart rate it may no longer delete is tried again until it is gone', async () => {
    before({ totalCalories: true, heartRate: true })
    await hs.loadHealth()
    await hs.syncHealth(state([rated('w1', 17)]))
    const gone = { ...state([]), deleted: { workouts: { w1: Date.now() } } }
    h.left = ['opengym-w-w1']
    await hs.syncHealth(gone)
    expect(removes()[0].heartRate).toEqual(['opengym-w-w1'])
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1'])
    h.left = null
    await hs.syncHealth(gone)
    expect(removes()).toHaveLength(2)
    expect(file().written).toEqual({})
    await hs.syncHealth(gone)
    expect(removes()).toHaveLength(2)
  })
  it('the sets as segments can be switched off, which writes the workout again without them', async () => {
    before({ totalCalories: true, heartRate: true })
    await hs.loadHealth()
    const w = workout('w1', 17)
    w.entries[0].sets[0].at = at(17, 18) + 600e3
    await hs.syncHealth(state([w]))
    expect(writes()[0].sessions[0].segments).toHaveLength(1)
    await hs.setSegments(false, state([w]))
    expect(writes()[1].sessions[0]).not.toHaveProperty('segments')
    expect(file().segments).toBe(false)
  })
  it('a write and a read side by side keep what the other noted', async () => {
    before(); h.answer = { totalCalories: true, heartRate: true }
    h.files.set('opengym-health.json', JSON.stringify({ on: true, readHr: true, written: {}, kcalAsked: true }))
    await hs.loadHealth()
    const S = state([rated('w1', 17)])
    await Promise.all([hs.readHealth(() => S, { force: true, now: at(17, 20) }), hs.syncHealth(S)])
    expect(file().hrAsked).toBe(true)
    expect(Object.keys(file().written)).toEqual(['opengym-w-w1'])
    expect(Object.keys(file().hrTried)).toEqual(['w1'])
  })
})
