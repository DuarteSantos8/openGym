// @vitest-environment happy-dom
// The Apple Watch link, the page's side: the snapshot the watch runs a session from, and the
// watch's events applied once each through the workout screen's own actions, drained from the
// native queue and acknowledged only when done.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ackedIds, buildSnapshot, buildReady, applyEvents, bindWatchActions, bindWatchAppActions, drainWatchEvents, _setWatchPluginForTest, _resetWatchSync, SNAPSHOT_VERSION, watchExtras } from './watch-sync.js'
import { readWatchPrefs } from './watch-settings.js'

const state = (over = {}) => ({
  unit: 'kg', restSec: 90, workouts: [], routines: [],
  active: {
    id: 'w-1', name: 'Push day', cur: 1, d: '2026-10-13',
    entries: [
      { id: '0025', target: { sets: 2, reps: 8, weight: 60 }, sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: false }] },
      { id: '0001', target: { sets: 1, reps: 10, restSec: 120 }, sets: [{ w: 20, r: 10, done: false, phase: 'warmup' }] },
    ],
  },
  ...over,
})

beforeEach(() => { localStorage.clear(); _resetWatchSync() })
afterEach(() => _resetWatchSync())

describe('the snapshot', () => {
  it('carries what the watch needs to run the session, and nothing else', () => {
    const snap = buildSnapshot(state(), { timer: { endsAt: 1760000000000 } })
    expect(snap.v).toBe(SNAPSHOT_VERSION)
    expect(snap.active).toMatchObject({ id: 'w-1', name: 'Push day', unit: 'kg', cur: 1, restSec: 90, rest: { endsAt: 1760000000000 } })
    expect(snap.active.entries).toHaveLength(2)
    const [a, b] = snap.active.entries
    expect(a).toMatchObject({ id: '0025', mode: 'reps', restSec: null, last: null })
    // Title-cased like the phone shows it, not the stored lower-case name.
    expect(a.name).toBe('Barbell Bench Press')
    expect(a.sets).toEqual([{ w: 60, r: 8, sec: null, done: true, warmup: false }, { w: 60, r: 8, sec: null, done: false, warmup: false }])
    expect(b.restSec).toBe(120)
    expect(b.sets[0].warmup).toBe(true)
    // plain data only: no media, no image or animation paths
    expect(JSON.stringify(snap)).not.toMatch(/\.(gif|webp|png|jpg|mp4)|media|img/i)
  })

  it('says there is no workout when none runs, and no rest when it is paused or over', () => {
    expect(buildSnapshot({ unit: 'kg' })).toEqual({ v: SNAPSHOT_VERSION, unit: 'kg', restSec: 0, active: null, ready: null })
    expect(buildSnapshot(state(), { timer: { endsAt: 5, paused: true } }).active.rest).toBeNull()
    expect(buildSnapshot(state(), { timer: { endsAt: 5, ready: true } }).active.rest).toBeNull()
    // #1149: a paused rest says so, so the watch keeps its countdown; a skipped one (no timer) does not
    expect(buildSnapshot(state(), { timer: { endsAt: 5, paused: true } }).active.restPaused).toBe(true)
    expect(buildSnapshot(state(), { timer: null }).active).not.toHaveProperty('restPaused')
    expect(buildSnapshot(state(), { timer: { endsAt: 5, ready: true } }).active).not.toHaveProperty('restPaused')
    expect(buildSnapshot(state({ unit: 'lb' })).active.unit).toBe('lb')
  })

  it('names the last time of an exercise when the history has one', () => {
    const S = state({ workouts: [{ id: 'old', d: '2026-10-01', entries: [{ id: '0025', target: { sets: 2, reps: 8 }, sets: [{ w: 55, r: 8, done: true }, { w: 55, r: 7, done: true }] }] }] })
    expect(buildSnapshot(S).active.entries[0].last).toMatch(/55/)
  })
})

describe('the events from the watch', () => {
  const ev = (id, over = {}) => ({ id, type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, w: 62.5, r: 7, at: 1, ...over })

  it('go through the workout screen\'s own action, once each', () => {
    const S = state()
    const setDone = vi.fn()
    bindWatchActions({ setDone })
    expect(applyEvents([ev('a'), ev('a')], () => ({ S }))).toEqual(['a', 'a'])
    expect(setDone).toHaveBeenCalledTimes(1)
    expect(setDone).toHaveBeenCalledWith(0, 1, { w: 62.5, r: 7, at: 1, hr: null })
    // …and again later (a second drain, a restart of the page): still once
    expect(applyEvents([ev('a')], () => ({ S }))).toEqual(['a'])
    expect(setDone).toHaveBeenCalledTimes(1)
  })

  it('find their exercise when the phone moved it, and drop what no longer exists', () => {
    const S = state()
    S.active.entries.reverse()
    const setDone = vi.fn()
    bindWatchActions({ setDone })
    expect(applyEvents([ev('moved'), ev('gone', { exId: '9999', entryIdx: 5 }), ev('other', { wid: 'w-2' })], () => ({ S }))).toEqual(['moved', 'gone', 'other'])
    expect(setDone).toHaveBeenCalledTimes(1)
    expect(setDone).toHaveBeenCalledWith(1, 1, { w: 62.5, r: 7, at: 1, hr: null })
  })

  it('wait in the queue while the workout screen is not there', () => {
    expect(applyEvents([ev('a')], () => ({ S: state() }))).toEqual([])
  })
})

describe('the native queue', () => {
  const plugin = events => ({ drain: vi.fn(async () => ({ events })), ack: vi.fn(async () => {}) })

  it('is drained when the workout screen binds, and acknowledged only for what was done', async () => {
    const S = state()
    const p = plugin([{ id: 'x1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, w: 60, r: 8 }])
    _setWatchPluginForTest(p, () => ({ S }))
    const setDone = vi.fn()
    bindWatchActions({ setDone })
    await drainWatchEvents()
    expect(setDone).toHaveBeenCalledWith(0, 1, { w: 60, r: 8, at: null, hr: null })
    expect(p.ack).toHaveBeenCalledWith({ ids: ['x1'] })
  })

  it('without the workout screen nothing is acknowledged: the events stay for later', async () => {
    const p = plugin([{ id: 'x1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1 }])
    _setWatchPluginForTest(p, () => ({ S: state() }))
    expect(await drainWatchEvents()).toEqual([])
    expect(p.ack).not.toHaveBeenCalled()
  })

  // Data safety (owner, 10-14): at launch S can be the empty copy of an evicted WebView until boot
  // has the file mirror back. A tick drained then found no workout and was acknowledged away.
  it('waits for the store to have its copy back before it applies or acknowledges anything', async () => {
    let store = { S: { unit: 'kg', workouts: [], active: null }, ready: false }
    const p = plugin([{ id: 'x1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, w: 60, r: 8 }])
    _setWatchPluginForTest(p, () => store)
    const setDone = vi.fn()
    bindWatchActions({ setDone })
    expect(await drainWatchEvents()).toEqual([])
    expect(p.drain).not.toHaveBeenCalled()
    expect(p.ack).not.toHaveBeenCalled()
    store = { S: state(), ready: true }
    expect(await drainWatchEvents()).toEqual(['x1'])
    expect(setDone).toHaveBeenCalledTimes(1)
  })

  it('acknowledges only once the change is saved: the queue is its last copy until then', async () => {
    const order = []
    const p = { drain: async () => ({ events: [{ id: 'x1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1 }] }), ack: async () => { order.push('ack') } }
    const saveNow = vi.fn(async () => { await new Promise(r => setTimeout(r, 5)); order.push('saved') })
    _setWatchPluginForTest(p, () => ({ S: state(), ready: true, saveNow }))
    bindWatchActions({ setDone: () => order.push('applied') })
    await drainWatchEvents()
    expect(order).toEqual(['applied', 'saved', 'ack'])
  })

  it('leaves watch events queued if disconnect begins during a native drain', async () => {
    let mobileDisconnectPending = false
    const S = state()
    const events = [{ id: 'disconnect-watch-tick', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1 }]
    const p = plugin(events)
    p.drain.mockImplementationOnce(async () => { mobileDisconnectPending = true; return { events } })
    _setWatchPluginForTest(p, () => ({ S, ready: true, mobileDisconnectPending }))
    const setDone = vi.fn()
    bindWatchActions({ setDone })
    expect(await drainWatchEvents()).toEqual([])
    expect(setDone).not.toHaveBeenCalled()
    expect(p.ack).not.toHaveBeenCalled()

    mobileDisconnectPending = false
    expect(await drainWatchEvents()).toEqual(['disconnect-watch-tick'])
    expect(setDone).toHaveBeenCalledTimes(1)
  })

  it('discards deferred events from before a deleted account’s cutoff and keeps new and retained-workout events', async () => {
    let mobileDisconnectPending = true
    let watchDeletionCutoff = 0
    const S = state()
    const p = plugin([
      { id: 'deleted-weigh-in', type: 'weighIn', w: 70, at: 1100, off: 200 },
      { id: 'legacy-weigh-in', type: 'weighIn', w: 71 },
      { id: 'old-start', type: 'start', wid: 'watch-old', at: 1000 },
      { id: 'retained-tick', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, at: 900 },
      { id: 'guest-weigh-in', type: 'weighIn', w: 72, at: 1100 },
    ])
    _setWatchPluginForTest(p, () => ({ S, ready: true, mobileDisconnectPending, watchDeletionCutoff }))
    const weighIn = vi.fn(), start = vi.fn(), setDone = vi.fn()
    bindWatchAppActions({ weighIn, start })
    bindWatchActions({ setDone })
    expect(await drainWatchEvents()).toEqual([])
    expect(p.ack).not.toHaveBeenCalled()

    watchDeletionCutoff = 1000
    mobileDisconnectPending = false
    await drainWatchEvents()
    expect(weighIn.mock.calls).toEqual([[{ w: 72, at: 1100 }]])
    expect(start).not.toHaveBeenCalled()
    expect(setDone).toHaveBeenCalledOnce()
    expect(p.ack).toHaveBeenCalledWith({ ids: ['deleted-weigh-in', 'legacy-weigh-in', 'old-start', 'retained-tick', 'guest-weigh-in'] })
  })

  it('does not apply the previous pairing’s drain if the same account has paired on another port', async () => {
    let server = 'https://gym.example.com'
    const { promise: reading, resolve: onRead } = Promise.withResolvers()
    const { promise: read, resolve: finishRead } = Promise.withResolvers()
    const p = plugin([])
    p.drain.mockImplementationOnce(() => { onRead(); return read })
    _setWatchPluginForTest(p, () => ({ S: state(), ready: true, user: { id: 'A' }, sync: { server } }))
    const weighIn = vi.fn()
    bindWatchAppActions({ weighIn })
    const old = drainWatchEvents()
    await reading
    server += ':8443'
    finishRead({ events: [{ id: 'late-weigh-in', type: 'weighIn', w: 70, at: 1000 }] })

    expect(await old).toEqual([])
    expect(weighIn).not.toHaveBeenCalled()
    expect(p.ack).not.toHaveBeenCalled()
  })

  it('does not acknowledge a previous pairing’s save when the app has switched to the guest profile', async () => {
    let user = { id: 'A' }
    const { promise: saving, resolve: onSave } = Promise.withResolvers()
    const { promise: saved, resolve: finishSave } = Promise.withResolvers()
    const p = plugin([])
    p.drain.mockResolvedValueOnce({ events: [{ id: 'saving-weigh-in', type: 'weighIn', w: 70, at: 1000 }] })
    const saveNow = () => { onSave(); return saved }
    _setWatchPluginForTest(p, () => ({ S: state(), ready: true, user, saveNow }))
    bindWatchAppActions({ weighIn: vi.fn() })
    const old = drainWatchEvents()
    await saving
    user = null
    finishSave(true)

    expect(await old).toEqual([])
    expect(p.ack).not.toHaveBeenCalled()
    expect(ackedIds()).toEqual([])
  })

  it('only includes a watch event in outgoing snapshots after its state is durable', async () => {
    const saving = Promise.withResolvers()
    const saved = Promise.withResolvers()
    const p = plugin([{ id: 'durable-watch-event', type: 'weighIn', w: 70, at: 1000 }])
    const saveNow = vi.fn().mockImplementationOnce(() => { saving.resolve(); return saved.promise }).mockResolvedValue(true)
    _setWatchPluginForTest(p, () => ({ S: state(), ready: true, saveNow }))
    const weighIn = vi.fn()
    bindWatchAppActions({ weighIn })
    const pending = drainWatchEvents()
    await saving.promise
    const whileSaving = ackedIds()
    saved.resolve(false)

    expect(await pending).toEqual([])
    expect(whileSaving).toEqual([])
    expect(ackedIds()).toEqual([])
    expect(p.ack).not.toHaveBeenCalled()

    expect(await drainWatchEvents()).toEqual(['durable-watch-event'])
    expect(weighIn).toHaveBeenCalledOnce()
    expect(ackedIds()).toEqual(['durable-watch-event'])
    expect(p.ack).toHaveBeenCalledWith({ ids: ['durable-watch-event'] })
  })

  it('off the iPhone app there is no plugin and nothing happens', async () => {
    _setWatchPluginForTest(null, () => ({ S: state() }))
    bindWatchActions({ setDone: vi.fn() })
    expect(await drainWatchEvents()).toEqual([])
  })
})

describe('starting and finishing on the watch', () => {
  const routines = [
    { id: 'r-push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8, weight: 60 }] },
    { id: 'r-pull', name: 'Pull', ex: [{ id: '0001', sets: 2, reps: 10 }] },
  ]

  it('the phone keeps today\'s session and the other routines ready, built as Start builds them', () => {
    const S = { unit: 'kg', workouts: [], routines, week: { 2: 'r-push' }, dayPlan: {} }
    const ready = buildReady(S, '2026-10-13')   // a Tuesday
    expect(ready.today).toMatchObject({ routineIds: ['r-push'], name: 'Push' })
    expect(ready.today.entries[0].sets).toHaveLength(3)
    expect(ready.others.map(o => o.routineIds)).toEqual([['r-pull']])
    const snap = buildSnapshot(S, { ready })
    expect(snap.active).toBeNull()
    expect(snap.ready.today.name).toBe('Push')
  })

  // A lifter with ten routines saw the tenth missing on the watch: a fixed cap of 8 cut it.
  it('every routine reaches the watch, however many there are', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, name: `R${i}`, ex: [{ id: '0025', sets: 1, reps: 5 }] }))
    const ready = buildReady({ unit: 'kg', workouts: [], routines: many, week: {}, dayPlan: {} }, '2026-10-13')
    expect(ready.others.map(o => o.name)).toEqual(many.map(r => r.name))
  })

  // #799: the watch's Apple Health workout used to be strength training whatever was planned.
  it('tells the watch which Apple Health type each session is', () => {
    const run = { id: 'r-run', name: 'Run', ex: [{ id: '0685', mode: 'cardio', min: 30, speed: 10 }] }
    const S = { unit: 'kg', workouts: [], routines: [...routines, run], week: { 2: 'r-run' }, dayPlan: {} }
    const ready = buildReady(S, '2026-10-13')
    expect(ready.today.healthType).toBe('running')
    expect(ready.others.map(o => o.healthType)).toEqual(['strength_training', 'strength_training'])
    const active = { id: 'w1', name: 'Run', entries: [{ id: '0685', target: { mode: 'cardio', min: 30 }, sets: [{ min: 30, speed: 10 }] }] }
    expect(buildSnapshot({ ...S, active }).active.healthType).toBe('running')
  })

  // The watch reads a snapshot whole or not at all: one odd routine must not cost it the others,
  // and an id that came in as a number must still reach it as text.
  it('one routine that cannot be built is left out, and every id goes as text', () => {
    const odd = [{ id: 'r-odd', name: 'Odd' }, { id: 7, name: 'Imported', ex: [{ id: 25, sets: 1, reps: 5 }] }, ...routines]
    const ready = buildReady({ unit: 'kg', workouts: [], routines: odd, week: { 2: 'r-push' }, dayPlan: {} }, '2026-10-13')
    expect(ready.today).toMatchObject({ routineIds: ['r-push'] })
    expect(ready.others.map(o => o.routineIds)).toEqual([['7'], ['r-pull']])
    expect(ready.others[0].entries[0].id).toBe('25')
  })

  it('a start from the watch starts the session with the watch\'s id and time, once; the sets after it wait for the workout screen', () => {
    let S = { active: null }
    const start = vi.fn((ids, opts) => { S = { active: { id: opts.id, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: false }] }] } } })
    bindWatchAppActions({ start })
    const events = [
      { id: 's1', type: 'start', routineIds: ['r-push'], wid: 'watch-1', at: 1700000000000 },
      { id: 'd1', type: 'setDone', wid: 'watch-1', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at: 1700000100000 },
    ]
    expect(applyEvents(events, () => ({ S }))).toEqual(['s1'])
    expect(start).toHaveBeenCalledWith(['r-push'], { id: 'watch-1', start: 1700000000000 })
    const setDone = vi.fn(), finish = vi.fn()
    bindWatchActions({ setDone, finish })
    expect(applyEvents([...events, { id: 'f1', type: 'finish', wid: 'watch-1', at: 1700000200000, kcal: 312 }], () => ({ S }))).toEqual(['s1', 'd1', 'f1'])
    expect(start).toHaveBeenCalledTimes(1)
    expect(setDone).toHaveBeenCalledWith(0, 0, { w: 60, r: 8, at: 1700000100000, hr: null })
    expect(finish).toHaveBeenCalledTimes(1)
    // A Wear OS watch's measured calories go with it, for Health Connect (#724).
    expect(finish).toHaveBeenCalledWith({ end: 1700000200000, kcal: 312 })
  })

  // The watch's workout waits, however old its start is by now: it used to be let go of after two
  // days, and with it every set logged at the wrist while a workout stayed open on the phone.
  it('a start while another workout runs on the phone keeps that one, and waits for it to end', () => {
    const S = { active: { id: 'phone-1', entries: [] } }
    const start = vi.fn()
    bindWatchAppActions({ start })
    const ev = { id: 's2', type: 'start', routineIds: ['r'], wid: 'watch-2', at: 1 }
    expect(applyEvents([ev], () => ({ S }))).toEqual([])
    expect(start).not.toHaveBeenCalled()
    S.active = null
    expect(applyEvents([ev], () => ({ S }))).toEqual(['s2'])
    expect(start).toHaveBeenCalledWith(['r'], expect.objectContaining({ id: 'watch-2', start: 1 }))
  })
})

describe('heart rate from the watch', () => {
  it('rides on the tick when the reading holds up, and comes late for the rest through the app', () => {
    const S = state()
    const setDone = vi.fn(), patchSet = vi.fn()
    bindWatchActions({ setDone, finish: vi.fn() })
    bindWatchAppActions({ start: vi.fn(), patchSet })
    applyEvents([
      { id: 'h1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, w: 60, r: 8, at: 5, hr: { avg: 131.2, max: 150 } },
      { id: 'h2', type: 'setHr', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, restHr: { avg: 112, max: 128 } },
      { id: 'h3', type: 'setHr', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, restHr: { avg: 9000, max: 1 } },
    ], () => ({ S }))
    expect(setDone).toHaveBeenCalledWith(0, 1, { w: 60, r: 8, at: 5, hr: { avg: 131, max: 150 } })
    expect(patchSet).toHaveBeenCalledTimes(1)
    expect(patchSet).toHaveBeenCalledWith({ wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1 }, { restHr: { avg: 112, max: 128 } })
  })
})

describe('the workout\'s animations for the watch', () => {
  it('are what the phone shows: the built-in clip of each exercise in the app package', async () => {
    const { clipsFor } = await import('./watch-sync.js')
    const { EXIDX } = await import('./exercises.js')
    const clips = clipsFor(state(), {})
    expect(clips.map(c => c.exId)).toEqual(['0025', '0001'].filter(id => EXIDX[id]?.gif))
    for (const c of clips) {
      expect(c.path).toMatch(/^exercise-media\/clip\/[^/]+\.(mp4|webp)$/)
      expect(c.packId).toBeUndefined()
    }
    expect(clipsFor({ active: null }, {})).toEqual([])
  })

  it('names a clip for Wear OS only from a 180 px build, and only an animated WebP in the package', async () => {
    const { wearClip } = await import('./watch-sync.js')
    expect(wearClip('exercise-media/clip/0001.webp', 180)).toBe(true)
    expect(wearClip('exercise-media/clip/0001.webp', 240)).toBe(false)   // the Plus APK
    expect(wearClip('exercise-media/clip/0001.webp', 360)).toBe(false)   // the HD APK
    expect(wearClip('exercise-media/clip/0001.mp4', 180)).toBe(false)
    expect(wearClip('../secret.webp', 180)).toBe(false)
    expect(wearClip('https://example.com/a.webp', 180)).toBe(false)
  })

  it('or the downloaded 240 px pack of the figure, when it is there', async () => {
    const { clipsFor } = await import('./watch-sync.js')
    const packs = { 'anim-240-male': { state: 'ready', base: 'opengym-pack://anim-240-male' } }
    const clips = clipsFor(state(), packs)
    expect(clips.length).toBeGreaterThan(0)
    for (const c of clips) {
      expect(c.packId).toBe('anim-240-male')
      expect(c.drawing).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(c.path).toBeUndefined()
    }
    // a pack that is not ready, or of the other figure, is not used
    expect(clipsFor(state(), { 'anim-240-female': { state: 'ready' } })[0].path).toBeDefined()
    expect(clipsFor(state(), { 'anim-240-male': { state: 'downloading' } })[0].path).toBeDefined()
  })

  it('each with the still of the same figure beside it, for a watch that shows only stills (Wear OS)', async () => {
    const { clipsFor } = await import('./watch-sync.js')
    const { EXIDX, imgSrc } = await import('./exercises.js')
    const packs = { 'anim-240-male': { state: 'ready' } }
    for (const clips of [clipsFor(state(), {}), clipsFor(state(), packs)]) {
      expect(clips.length).toBeGreaterThan(0)
      for (const c of clips) {
        expect(c.still).toMatch(/^exercise-media\/still\/[A-Za-z0-9_-]+\.webp$/)
        expect(c.still).toBe(imgSrc(EXIDX[c.exId], 'male'))
      }
    }
    // the female figure's still for a female profile
    const female = clipsFor({ ...state(), body: 'female' }, {})
    for (const c of female) expect(c.still).toBe(imgSrc(EXIDX[c.exId], 'female'))
  })
})

describe('the sync cases on the phone', () => {
  it('a tick that waits for the workout screen opens it, and stays queued until it is there', () => {
    const S = state()
    const openWorkout = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), openWorkout })
    expect(applyEvents([{ id: 'q1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 1, w: 60, r: 8, at: 5 }], () => ({ S }))).toEqual([])
    expect(openWorkout).toHaveBeenCalledTimes(1)
  })

  it('a tick for a workout the phone already saved goes into that saved workout', () => {
    const S = { active: null, workouts: [{ id: 'w-old', entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: false }] }] }] }
    const patchSet = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet })
    expect(applyEvents([{ id: 'late', type: 'setDone', wid: 'w-old', exId: '0025', entryIdx: 0, setIdx: 0, w: 62.5, r: 7, at: 900, hr: { avg: 120, max: 140 } }], () => ({ S }))).toEqual(['late'])
    expect(patchSet).toHaveBeenCalledWith({ wid: 'w-old', exId: '0025', entryIdx: 0, setIdx: 0 }, { done: true, w: 62.5, r: 7, at: 900, hr: { avg: 120, max: 140 } }, { ifNewer: 900 })
  })

  it('the snapshot carries when each set was ticked, for the later-tick-wins rule on the watch', () => {
    const S = state()
    S.active.entries[0].sets[0].at = 1234
    expect(buildSnapshot(S).active.entries[0].sets[0].at).toBe(1234)
    expect('at' in buildSnapshot(S).active.entries[0].sets[1]).toBe(false)
  })
})

describe('patching a saved workout', () => {
  it('the later change wins; the watch\'s heart rate lands either way; the volume is counted again', async () => {
    const { patchSetIn } = await import('./watch-sync.js')
    const s = { active: null, workouts: [{ id: 'w', vol: 0, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true, at: 2000 }] }] }] }
    const stamp = vi.fn(), recount = vi.fn(w => { w.vol = 1 })
    // the phone's edit (at 2000) is later than the watch's tick (at 1000): numbers stay, hr lands
    expect(patchSetIn(s, { wid: 'w', exId: '0025', entryIdx: 0, setIdx: 0 }, { done: true, w: 50, r: 5, at: 1000, hr: { avg: 110, max: 120 } }, stamp, { ifNewer: 1000, recount })).toBe(true)
    expect(s.workouts[0].entries[0].sets[0]).toEqual({ w: 60, r: 8, done: true, at: 2000, hr: { avg: 110, max: 120 } })
    // a later tick wins
    patchSetIn(s, { wid: 'w', exId: '0025', entryIdx: 0, setIdx: 0 }, { done: true, w: 65, r: 6, at: 3000 }, stamp, { ifNewer: 3000, recount })
    expect(s.workouts[0].entries[0].sets[0]).toMatchObject({ w: 65, r: 6, at: 3000 })
    expect(recount).toHaveBeenCalledTimes(2)
    expect(s.workouts[0].vol).toBe(1)
  })
})

describe('the birth year for the watch zones', () => {
  const y = new Date().getFullYear()
  it('sends a year that gives an age of 10 to 100', () => {
    expect(watchExtras({ birthYear: y - 38 }).birthYear).toBe(y - 38)
    expect(watchExtras({ birthYear: String(y - 10) }).birthYear).toBe(y - 10)
    expect(watchExtras({ birthYear: y - 100 }).birthYear).toBe(y - 100)
  })
  it('sends nothing for no year, a junk year or an age outside 10 to 100', () => {
    for (const birthYear of [undefined, null, 'abc', 0, y - 9, y - 101, y + 1]) expect(watchExtras({ birthYear })).not.toHaveProperty('birthYear')
  })
  it('sends nothing when the zones are off on the watch', () => {
    expect(watchExtras({ birthYear: y - 38 }, { zones: false })).not.toHaveProperty('birthYear')
    expect(watchExtras({ birthYear: y - 38 }, { zones: true }).birthYear).toBe(y - 38)
    // the stored prefs keep the switch, so the off reaches watchExtras
    const off = readWatchPrefs({ getItem: () => JSON.stringify({ show: { zones: false } }) }).show
    expect(watchExtras({ birthYear: y - 38 }, off)).not.toHaveProperty('birthYear')
  })
})

describe('routines on the watch, by folder', () => {
  const ex = [{ id: '0025', sets: 1, reps: 5 }]
  const R = (id, folder, more = {}) => ({ id, name: id, ex, ...(folder ? { folder } : {}), ...more })
  const ready = (routines, week = {}) => buildReady({ unit: 'kg', workouts: [], routines, week, dayPlan: {} }, '2026-10-13')

  it('sends no folder first, then each folder in list order, each tagged with its folder', () => {
    const o = ready([R('a', 'Legs'), R('b'), R('c', 'Push'), R('d', 'Legs'), R('e')]).others
    expect(o.map(x => x.name)).toEqual(['b', 'e', 'a', 'd', 'c'])
    expect(o.map(x => x.folder)).toEqual([undefined, undefined, 'Legs', 'Legs', 'Push'])
  })

  it('one folder spelled two ways is one folder, named as first written', () => {
    expect(ready([R('a', 'Push'), R('b', 'push')]).others.map(x => x.folder)).toEqual(['Push', 'Push'])
  })

  it('leaves out archived routines: the Archive folder and the archived flag', () => {
    const o = ready([R('a', 'Archive'), R('b', 'Legs', { archived: true }), R('c', 'Legs')]).others
    expect(o.map(x => x.name)).toEqual(['c'])
  })

  it('an archived routine the week still names is not Today either', () => {
    expect(ready([R('a', 'Archive'), R('c')], { 2: 'a' }).today).toBe(null)
    const r = ready([R('b', 'Legs', { archived: true }), R('c')], { 2: ['b', 'c'] })
    expect(r.today.routineIds).toEqual(['c'])
  })

  it("today's routine stays Today and is not repeated under its folder", () => {
    const r = ready([R('t', 'Legs'), R('u', 'Legs')], { 2: 't' })
    expect(r.today.name).toBe('t')
    expect(r.others.map(x => x.name)).toEqual(['u'])
  })
})
