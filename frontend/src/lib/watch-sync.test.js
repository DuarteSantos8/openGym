// @vitest-environment happy-dom
// The Apple Watch link, the page's side: the snapshot the watch runs a session from, and the
// watch's events applied once each through the workout screen's own actions, drained from the
// native queue and acknowledged only when done.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSnapshot, buildReady, applyEvents, applyEventsAsync, phoneClock, bindWatchActions, bindWatchAppActions, drainWatchEvents, _setWatchPluginForTest, _resetWatchSync, SNAPSHOT_VERSION, watchExtras, POISON_TRIES, STORAGE_RETRY_BASE_MS, ackedIds } from './watch-sync.ts'
import { readWatchPrefs } from './watch-settings.js'
import { mergeStates, stampChange } from './sync-merge.ts'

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
    const { clipsFor } = await import('./watch-sync.ts')
    const { EXIDX } = await import('./exercises.ts')
    const clips = clipsFor(state(), {})
    expect(clips.map(c => c.exId)).toEqual(['0025', '0001'].filter(id => EXIDX[id]?.gif))
    for (const c of clips) {
      expect(c.path).toMatch(/^exercise-media\/clip\/[^/]+\.(mp4|webp)$/)
      expect(c.packId).toBeUndefined()
    }
    expect(clipsFor({ active: null }, {})).toEqual([])
  })

  it('names a clip for Wear OS only from a 180 px build, and only an animated WebP in the package', async () => {
    const { wearClip } = await import('./watch-sync.ts')
    expect(wearClip('exercise-media/clip/0001.webp', 180)).toBe(true)
    expect(wearClip('exercise-media/clip/0001.webp', 240)).toBe(false)   // the Plus APK
    expect(wearClip('exercise-media/clip/0001.webp', 360)).toBe(false)   // the HD APK
    expect(wearClip('exercise-media/clip/0001.mp4', 180)).toBe(false)
    expect(wearClip('../secret.webp', 180)).toBe(false)
    expect(wearClip('https://example.com/a.webp', 180)).toBe(false)
  })

  it('or the downloaded 240 px pack of the figure, when it is there', async () => {
    const { clipsFor } = await import('./watch-sync.ts')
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
    const { clipsFor } = await import('./watch-sync.ts')
    const { EXIDX, imgSrc } = await import('./exercises.ts')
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
    const { patchSetIn } = await import('./watch-sync.ts')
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

describe('session heart rate from the watch (#1370)', () => {
  it('phoneClock shifts workoutHr sample timestamps onto the phone clock', async () => {
    const { phoneClock } = await import('./watch-sync.ts')
    const shifted = phoneClock({ type: 'workoutHr', at: 5000, off: 1000, samples: [[2000, 120], [3000, 140]] })
    expect(shifted.at).toBe(4000)
    expect(shifted.samples).toEqual([[1000, 120], [2000, 140]])
  })

  it('applyEvents delivers workoutHr to appHandlers for active and saved workouts', () => {
    const S = { active: null, workouts: [{ id: 'w-old', entries: [] }] }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    const ev = { id: 'whr1', type: 'workoutHr', wid: 'w-old', at: 5000, off: 1000, hr: { avg: 132, max: 160, n: 60 }, samples: [[2000, 125], [62000, 140], [70000, 5]] }
    expect(applyEvents([ev], () => ({ S }))).toEqual(['whr1'])
    expect(workoutHr).toHaveBeenCalledWith({
      wid: 'w-old',
      hr: { avg: 132, max: 160, src: 'watch', n: 60 },
      samples: [[1000, 125], [61000, 140]],
      n: 60,
    })
  })

  it('patchWorkoutHrIn updates active or saved workout, beats hc, and keeps fuller watch HR', async () => {
    const { patchWorkoutHrIn } = await import('./watch-sync.ts')
    const stamp = vi.fn()
    const s = {
      active: { id: 'a1', entries: [] },
      workouts: [{ id: 'w1', hr: { avg: 120, max: 130, src: 'hc', n: 50 }, entries: [] }],
    }
    expect(patchWorkoutHrIn(s, 'a1', { avg: 135, max: 162, n: 45 }, stamp)).toBe(true)
    expect(s.active.hr).toEqual({ avg: 135, max: 162, src: 'watch', n: 45 })
    expect(stamp).not.toHaveBeenCalled()
    // Beats Health Connect on a saved workout and stamps it.
    expect(patchWorkoutHrIn(s, 'w1', { avg: 140, max: 170, n: 30 }, stamp)).toBe(true)
    expect(s.workouts[0].hr).toEqual({ avg: 140, max: 170, src: 'watch', n: 30 })
    expect(stamp).toHaveBeenCalledTimes(1)
    // Shorter or duplicate watch reading does not overwrite or re-stamp.
    expect(patchWorkoutHrIn(s, 'w1', { avg: 125, max: 150, n: 10 }, stamp)).toBe(false)
    expect(patchWorkoutHrIn(s, 'w1', { avg: 140, max: 170, n: 30 }, stamp)).toBe(false)
    expect(s.workouts[0].hr.avg).toBe(140)
    expect(stamp).toHaveBeenCalledTimes(1)
  })

  it('patchWorkoutHrIn recomputes saved workout HR from in-interval samples when late readings extend past w.end', async () => {
    const { patchWorkoutHrIn, endedFor } = await import('./watch-sync.ts')
    const stamp = vi.fn()
    const t0 = 1_700_000_000_000
    const end = t0 + 30 * 60e3
    // 30 min at 150 bpm inside the workout, plus 10 min at 90 bpm after the phone saved it.
    const samples = []
    for (let s = 0; s < 30 * 60; s += 5) samples.push([t0 + s * 1000, 150])
    for (let s = 30 * 60 + 5; s <= 40 * 60; s += 5) samples.push([t0 + s * 1000, 90])
    const s = { active: null, workouts: [{ id: 'w1', start: t0, end, entries: [] }] }
    expect(patchWorkoutHrIn(s, 'w1', { avg: 135, max: 150, n: 2400 }, stamp, samples)).toBe(true)
    expect(s.workouts[0].hr).toEqual({ avg: 150, max: 150, src: 'watch', n: 360 })
    expect(stamp).toHaveBeenCalledTimes(1)

    // When all samples lie inside [start, end], the watch's exact raw aggregate is preserved.
    const s2 = { active: null, workouts: [{ id: 'w2', start: t0, end, entries: [] }] }
    expect(patchWorkoutHrIn(s2, 'w2', { avg: 148, max: 175, n: 1800 }, stamp, [[t0, 145], [end, 151]])).toBe(true)
    expect(s2.workouts[0].hr).toEqual({ avg: 148, max: 175, src: 'watch', n: 1800 })

    // Samples strictly outside [start, end] do not pollute w.hr.
    const s3 = { active: null, workouts: [{ id: 'w3', start: t0, end, entries: [] }] }
    expect(patchWorkoutHrIn(s3, 'w3', { avg: 90, max: 95, n: 60 }, stamp, [[end + 60e3, 90], [end + 120e3, 95]])).toBe(false)
    expect(s3.workouts[0].hr).toBeUndefined()

    // endedFor exposes the most recent saved workout end timestamps for snapshots.
    const recent = Array.from({ length: 7 }, (_, i) => ({ id: 'w' + i, end: t0 + (i + 1) * 1000 }))
    expect(endedFor({ workouts: recent })).toEqual({
      w6: t0 + 7000, w5: t0 + 6000, w4: t0 + 5000, w3: t0 + 4000, w2: t0 + 3000,
    })
  })

  it('patchWorkoutHrIn applies pausedAt boundary to active workout HR and preserves it on finish', async () => {
    const { patchWorkoutHrIn } = await import('./watch-sync.ts')
    const { buildCompletedWorkout } = await import('./finish-workout.ts')
    const t0 = 1_700_000_000_000
    const pausedAt = t0 + 30 * 60e3
    const samples = []
    for (let s = 0; s < 30 * 60; s += 5) samples.push([t0 + s * 1000, 150])
    for (let s = 30 * 60 + 5; s <= 40 * 60; s += 5) samples.push([t0 + s * 1000, 90])

    const active = { id: 'a1', d: '2026-10-13', name: 'Push', start: t0, pausedAt, entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }] }] }
    const S = { active, workouts: [] }
    expect(patchWorkoutHrIn(S, 'a1', { avg: 135, max: 150, n: 2400 }, null, samples)).toBe(true)
    expect(S.active.hr).toEqual({ avg: 150, max: 150, src: 'watch', n: 360 })

    const done = buildCompletedWorkout(S.active, { end: t0 + 40 * 60e3, prs: [] })
    expect(done.end).toBe(pausedAt)
    expect(done.hr).toEqual({ avg: 150, max: 150, src: 'watch', n: 360 })
  })

  it('patchWorkoutHrIn updates and stamps saved workout when active holds an editing draft', async () => {
    const { patchWorkoutHrIn } = await import('./watch-sync.ts')
    const stamp = vi.fn()
    const saved = { id: 'w1', entries: [] }
    const s = {
      active: { id: 'w1', editingWorkoutId: 'w1', entries: [] },
      workouts: [saved],
    }
    expect(patchWorkoutHrIn(s, 'w1', { avg: 138, max: 164, n: 50 }, stamp)).toBe(true)
    expect(s.active.hr).toBeUndefined()
    expect(saved.hr).toEqual({ avg: 138, max: 164, src: 'watch', n: 50 })
    expect(stamp).toHaveBeenCalledTimes(1)
  })

  it('drainWatchEvents saves finish before persisting paired workoutHr and acknowledges only after persistence settles', async () => {
    let S = state()
    let testReady = false
    let releaseHr
    let signalHrStarted
    let releaseSave
    let signalSaveStarted
    const hrGate = new Promise(resolve => { releaseHr = resolve })
    const hrStarted = new Promise(resolve => { signalHrStarted = resolve })
    const saveGate = new Promise(resolve => { releaseSave = resolve })
    const saveStarted = new Promise(resolve => { signalSaveStarted = resolve })
    const order = []
    let queue = [
      { id: 'whr1', type: 'workoutHr', wid: 'w-1', finishId: 'f1', at: 5000, hr: { avg: 132, max: 160, n: 2 }, samples: [[1000, 130], [6000, 134]] },
      { id: 'f1', type: 'finish', wid: 'w-1', at: 6000 },
    ]
    const p = {
      drain: vi.fn(async () => ({ events: queue })),
      ack: vi.fn(async ({ ids }) => { queue = queue.filter(e => !ids.includes(e.id)); order.push(['ack', ...ids]) }),
    }
    const saveNow = async () => {
      order.push('startSave')
      signalSaveStarted()
      await saveGate
      order.push('savedNow')
    }
    _setWatchPluginForTest(p, () => ({ S, ready: testReady, saveNow }))
    bindWatchAppActions({
      start: vi.fn(),
      patchSet: vi.fn(),
      workoutHr: async () => {
        order.push('startHr')
        signalHrStarted()
        await hrGate
        order.push('persistedHr')
      },
    })
    bindWatchActions({
      setDone: vi.fn(),
      finish: () => {
        order.push('finish')
        S = { ...S, active: null, workouts: [{ id: 'w-1', start: 1000, end: 6000, entries: [] }] }
        return true
      },
    })
    await drainWatchEvents()
    testReady = true

    const drainP = drainWatchEvents()
    try {
      await saveStarted
      expect(order).toEqual(['finish', 'startSave'])
      expect(p.ack).not.toHaveBeenCalled()
      expect(ackedIds()).toEqual([])

      releaseSave()
      await hrStarted
      expect(order).toEqual(['finish', 'startSave', 'savedNow', 'startHr'])
      expect(p.ack).not.toHaveBeenCalled()
      expect(ackedIds()).toEqual([])

      releaseHr()
      expect(await drainP).toEqual(['f1', 'whr1'])
      expect(ackedIds()).toEqual(['f1', 'whr1'])
      expect(order).toEqual(['finish', 'startSave', 'savedNow', 'startHr', 'persistedHr', 'startSave', 'savedNow', ['ack', 'f1', 'whr1']])
      expect(queue).toEqual([])
    } finally {
      releaseHr()
      releaseSave()
    }
  })

  it('patchWorkoutHrIn rejects series with zero in-window readings, keeps pure pause-boundary aggregates, and recomputes mixed-window series', async () => {
    const { patchWorkoutHrIn } = await import('./watch-sync.ts')
    const t0 = 1_700_000_000_000
    const pausedAt = t0 + 30 * 60e3
    // All samples are 2 s past pausedAt (inside 5 s slack, zero readings inside [start, pausedAt]).
    const afterPause = [[pausedAt + 2000, 118], [pausedAt + 4000, 122]]
    const sPast = { active: { id: 'a1', start: t0, pausedAt, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sPast, 'a1', { avg: 120, max: 122, n: 2 }, null, afterPause)).toBe(false)
    expect(sPast.active.hr).toBeUndefined()

    // Pure exact pause-boundary series lies wholly in [start, pausedAt] and retains the supplied aggregate.
    const boundaryOnly = [[pausedAt, 140]]
    const sExact = { active: { id: 'a2', start: t0, pausedAt, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sExact, 'a2', { avg: 142, max: 165, n: 300 }, null, boundaryOnly)).toBe(true)
    expect(sExact.active.hr).toEqual({ avg: 142, max: 165, src: 'watch', n: 300 })

    // Mixed series with any sample past pausedAt (even inside 5 s) recomputes strictly from in-window readings.
    const mixed = [[pausedAt, 140], [pausedAt + 2000, 130]]
    const sMixed = { active: { id: 'a3', start: t0, pausedAt, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sMixed, 'a3', { avg: 142, max: 165, n: 300 }, null, mixed)).toBe(true)
    expect(sMixed.active.hr).toEqual({ avg: 140, max: 140, src: 'watch', n: 1 })

    // A bucket whose merged readings reach past the edge is omitted; one fully inside stays.
    const ranged = [[pausedAt - 8000, 130, pausedAt - 10000, pausedAt - 6000], [pausedAt, 150, pausedAt - 2000, pausedAt + 2000]]
    const sRanged = { active: { id: 'a4', start: t0, pausedAt, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sRanged, 'a4', { avg: 140, max: 150, n: 300 }, null, ranged)).toBe(true)
    expect(sRanged.active.hr).toEqual({ avg: 130, max: 130, src: 'watch', n: 1 })
  })

  it('phoneClock preserves ranged bounds across clock offsets and applyEventsAsync uses the same filtered bounds for samples and summary', async () => {
    const t0 = 1_700_000_000_000
    const end = t0 + 30 * 60e3
    const off = 5000
    const ev = {
      id: 'whr-off',
      type: 'workoutHr',
      wid: 'w-off',
      at: end + off,
      off,
      hr: { avg: 140, max: 150, n: 300 },
      samples: [
        [end - 8000 + off, 130, end - 10_000 + off, end - 6000 + off],
        [end + off, 150, end - 2000 + off, end + 2000 + off],
      ],
    }
    expect(phoneClock(ev).samples).toEqual([
      [end - 8000, 130, end - 10_000, end - 6000],
      [end, 150, end - 2000, end + 2000],
    ])
    expect(phoneClock({ off, samples: [[end + off, 145]] }).samples).toEqual([[end, 145]])

    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    const savedProfile = { unit: 'kg', active: null, workouts: [{ id: 'w-off', start: t0, end, entries: [] }] }
    expect(await applyEventsAsync([ev], () => ({ S: savedProfile }), end + 10_000)).toEqual(['whr-off'])
    expect(workoutHr).toHaveBeenCalledWith({
      wid: 'w-off',
      hr: { avg: 130, max: 130, src: 'watch', n: 1 },
      samples: [[end - 8000, 130]],
      n: 1,
    })

    // Plain points sitting directly on the start or end boundary remain valid.
    workoutHr.mockClear()
    const edgeEv = {
      id: 'whr-edge',
      type: 'workoutHr',
      wid: 'w-off',
      at: end + off,
      off,
      hr: { avg: 125, max: 140, n: 2 },
      samples: [[t0 + off, 110], [end + off, 140]],
    }
    expect(await applyEventsAsync([edgeEv], () => ({ S: savedProfile }), end + 10_000)).toEqual(['whr-edge'])
    expect(workoutHr).toHaveBeenCalledWith({
      wid: 'w-off',
      hr: { avg: 125, max: 140, src: 'watch', n: 2 },
      samples: [[t0, 110], [end, 140]],
      n: 2,
    })
  })

  it('backs off repeated workoutHr storage failures without delaying unrelated events', async () => {
    const T0 = 1_700_000_000_000
    vi.useFakeTimers({ now: T0 })
    try {
      let S = {
        unit: 'kg',
        restSec: 90,
        workouts: [],
        routines: [],
        active: {
          id: 'w-1',
          start: T0 - 60_000,
          pausedAt: T0,
          entries: [{ id: '0025', target: { sets: 2, reps: 8 }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }],
        },
      }
      let shouldFail = true
      const hrAttempts = []
      const setDone = vi.fn()
      let queue = [{ id: 'whr-bo', type: 'workoutHr', wid: 'w-1', at: T0, hr: { avg: 132, max: 150, n: 1 }, samples: [[T0 - 5000, 132]] }]
      const p = {
        drain: vi.fn(async () => ({ events: queue })),
        ack: vi.fn(async ({ ids }) => { queue = queue.filter(e => !ids.includes(e.id)) }),
      }
      _setWatchPluginForTest(p, () => ({ S, ready: true }))
      bindWatchAppActions({
        start: vi.fn(),
        patchSet: vi.fn(),
        workoutHr: async () => {
          hrAttempts.push(Date.now())
          if (shouldFail) throw new Error('disk full')
        },
      })
      bindWatchActions({ setDone, finish: vi.fn() })

      // 1st failure schedules base backoff (1000 ms), not a 250 ms hot loop.
      expect(await drainWatchEvents()).toEqual([])
      expect(hrAttempts).toEqual([T0])
      expect(p.ack).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(250)
      expect(hrAttempts).toEqual([T0])

      // Unrelated event arriving during backoff runs and acknowledges immediately without invoking backed-off HR.
      queue = [queue[0], { id: 'set-u1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at: T0 + 300 }]
      await vi.advanceTimersByTimeAsync(50)
      expect(await drainWatchEvents()).toEqual(['set-u1'])
      expect(setDone).toHaveBeenCalledTimes(1)
      expect(p.ack).toHaveBeenCalledWith({ ids: ['set-u1'] })
      expect(hrAttempts).toEqual([T0])

      // Backoff expires at T0 + 1000 -> 2nd failure doubles delay to 2000 ms (T0 + 3000).
      await vi.advanceTimersByTimeAsync(STORAGE_RETRY_BASE_MS - 300)
      expect(hrAttempts).toEqual([T0, T0 + 1000])
      await vi.advanceTimersByTimeAsync(STORAGE_RETRY_BASE_MS)
      expect(hrAttempts).toEqual([T0, T0 + 1000])

      // At T0 + 3000 -> 3rd failure (at POISON_TRIES) doubles delay to 4000 ms (T0 + 7000) and still stays unacked.
      await vi.advanceTimersByTimeAsync(STORAGE_RETRY_BASE_MS)
      expect(hrAttempts).toEqual([T0, T0 + 1000, T0 + 3000])
      expect(p.ack).toHaveBeenCalledTimes(1)

      // Storage recovers at T0 + 5000; backoff fires at T0 + 7000, persists, and acknowledges `whr-bo`.
      await vi.advanceTimersByTimeAsync(2000)
      expect(hrAttempts).toHaveLength(3)
      shouldFail = false
      await vi.advanceTimersByTimeAsync(2000)
      expect(hrAttempts).toEqual([T0, T0 + 1000, T0 + 3000, T0 + 7000])
      expect(queue).toEqual([])
      expect(p.ack).toHaveBeenLastCalledWith({ ids: ['whr-bo'] })
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps finish acceptance pinned while a paired workoutHr event is pending persistence across many newer finishes', async () => {
    const T0 = 1_700_000_000_000
    vi.useFakeTimers({ now: T0 })
    try {
      let S = { unit: 'kg', restSec: 90, workouts: [], routines: [], active: { id: 'w-pin', start: T0 - 60_000, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }] }] } }
      let failWrite = true
      const hrCalls = []
      const order = []
      let queue = [
        { id: 'whr-pin', type: 'workoutHr', wid: 'w-pin', finishId: 'f-pin', at: T0, hr: { avg: 136, max: 158, n: 2 }, samples: [[T0 - 20_000, 130], [T0 - 5000, 142]] },
        { id: 'f-pin', type: 'finish', wid: 'w-pin', at: T0 },
      ]
      const p = {
        drain: vi.fn(async () => ({ events: queue })),
        ack: vi.fn(async ({ ids }) => { queue = queue.filter(e => !ids.includes(e.id)); order.push(['ack', ...ids]) }),
      }
      _setWatchPluginForTest(p, () => ({ S, ready: true }))
      bindWatchAppActions({
        start: vi.fn(),
        patchSet: vi.fn(),
        workoutHr: async payload => {
          hrCalls.push(payload)
          if (failWrite) throw new Error('disk full')
          order.push('persistedHr')
        },
      })
      bindWatchActions({
        setDone: vi.fn(),
        finish: () => {
          S = { ...S, active: null, workouts: [{ id: 'w-pin', start: T0 - 60_000, end: T0, entries: [] }] }
          return true
        },
      })

      // Drain 1 accepts and acks finish `f-pin`, while `whr-pin` fails persistence and stays queued.
      expect(await drainWatchEvents()).toEqual(['f-pin'])
      expect(queue.map(e => e.id)).toEqual(['whr-pin'])
      expect(ackedIds()).toContain('f-pin')

      // Simulate newer finishes evicting older entries from ACCEPTED_FINISHES_KEY while `f-pin` stays in applied.
      localStorage.setItem('gym_watch_accepted_finishes', JSON.stringify(Array.from({ length: 50 }, (_, i) => `newer-${i}`)))

      // Advance fake clock to retry deadline so drainWatchEvents performs recovery and native ack.
      failWrite = false
      await vi.advanceTimersByTimeAsync(STORAGE_RETRY_BASE_MS)
      expect(hrCalls).toHaveLength(2)
      expect(order.indexOf('persistedHr')).toBeGreaterThan(-1)
      expect(order.indexOf('persistedHr')).toBeLessThan(order.findIndex(x => Array.isArray(x) && x.includes('whr-pin')))
      expect(p.ack).toHaveBeenCalledWith({ ids: ['whr-pin'] })
      expect(queue).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('computes storage backoff deadline from write failure time rather than drain start time', async () => {
    const T0 = 1_700_000_000_000
    vi.useFakeTimers({ now: T0 })
    try {
      const S = { unit: 'kg', active: null, workouts: [{ id: 'w-lat', start: T0 - 60_000, end: T0, entries: [] }] }
      const attempts = []
      bindWatchAppActions({
        start: vi.fn(),
        patchSet: vi.fn(),
        workoutHr: () => {
          attempts.push(Date.now())
          if (attempts.length === 1) {
            return new Promise((_, reject) => setTimeout(() => reject(new Error('slow disk full')), 1500))
          }
          return Promise.resolve()
        },
      })
      const ev = { id: 'whr-lat', type: 'workoutHr', wid: 'w-lat', at: T0, hr: { avg: 130, max: 145, n: 1 }, samples: [[T0 - 5000, 130]] }
      const p = applyEventsAsync([ev], () => ({ S }), T0)
      await vi.advanceTimersByTimeAsync(1500)
      expect(await p).toEqual([])
      expect(attempts).toEqual([T0])

      // Failure happened at T0 + 1500, so deadline is T0 + 1500 + STORAGE_RETRY_BASE_MS (T0 + 2500),
      // NOT T0 + 1000. Before T0 + 2500 it must still be skipped; at T0 + 2500 one retry succeeds.
      expect(await applyEventsAsync([ev], () => ({ S }), T0 + 2000)).toEqual([])
      expect(await applyEventsAsync([ev], () => ({ S }), T0 + 2499)).toEqual([])
      expect(attempts).toEqual([T0])

      await vi.advanceTimersByTimeAsync(1000)
      expect(await applyEventsAsync([ev], () => ({ S }), T0 + 2500)).toEqual(['whr-lat'])
      expect(attempts).toEqual([T0, T0 + 2500])
    } finally {
      vi.useRealTimers()
    }
  })

  it('holds finish-paired workoutHr until finish validation and drops partial HR when finish is rejected', async () => {
    const T = 1_700_000_000_000
    const phoneTick = T + 10 * 60e3
    const A = {
      id: 'w-stale', d: '2026-10-13', name: 'Push', start: T,
      entries: [{ id: '0025', target: { sets: 2, reps: 8 }, sets: [{ w: 60, r: 8, done: true, at: phoneTick }, { w: 60, r: 8, done: false }] }],
    }
    let S = { unit: 'kg', active: A, workouts: [] }
    const workoutHr = vi.fn()
    const finish = vi.fn()
    const idleKept = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    bindWatchActions({ setDone: vi.fn(), finish, idleKept })

    // 1. Same-batch stale idle finish + paired workoutHr: drops HR, keeps workout running, acks both.
    const done1 = applyEvents([
      { id: 'whr-s1', type: 'workoutHr', wid: 'w-stale', finishId: 'fin-s1', at: T + 2 * 60e3, hr: { avg: 125, max: 140, n: 10 }, samples: [[T, 125]] },
      { id: 'fin-s1', type: 'finish', wid: 'w-stale', at: T + 2 * 60e3, idle: true },
    ], () => ({ S }), phoneTick + 60e3)
    expect(done1).toEqual(['whr-s1', 'fin-s1'])
    expect(workoutHr).not.toHaveBeenCalled()
    expect(finish).not.toHaveBeenCalled()
    expect(idleKept).toHaveBeenCalledTimes(1)

    // Same-batch legacy workoutHr without finishId paired with stale finish is also suppressed.
    const doneLegacy = applyEvents([
      { id: 'whr-leg', type: 'workoutHr', wid: 'w-stale', at: T + 2 * 60e3, hr: { avg: 124, max: 138, n: 8 }, samples: [[T, 124]] },
      { id: 'fin-leg', type: 'finish', wid: 'w-stale', at: T + 2 * 60e3, idle: true },
    ], () => ({ S }), phoneTick + 60e3)
    expect(doneLegacy).toEqual(expect.arrayContaining(['fin-leg', 'whr-leg']))
    expect(workoutHr).not.toHaveBeenCalled()

    // 2. Remove only fin-s1 from applied list so replay must rely on the persisted rejection record.
    const appliedWithoutFinS1 = JSON.parse(localStorage.getItem('gym_watch_applied') || '[]').filter(id => id !== 'fin-s1')
    localStorage.setItem('gym_watch_applied', JSON.stringify(appliedWithoutFinS1))
    S = { unit: 'kg', active: null, workouts: [{ id: 'w-stale', start: T, end: phoneTick + 120e3, entries: [{ id: '0025', sets: [{ done: true, at: phoneTick }] }] }] }
    expect(applyEvents([
      { id: 'whr-s1-late', type: 'workoutHr', wid: 'w-stale', finishId: 'fin-s1', at: T + 2 * 60e3, hr: { avg: 125, max: 140, n: 10 }, samples: [[T, 125]] },
    ], () => ({ S }), phoneTick + 180e3)).toEqual(['whr-s1-late'])
    expect(workoutHr).not.toHaveBeenCalled()

    // Valid matching finish/workoutHr pair arriving after phone already saved the workout validates against saved workout and clips out-of-window HR without re-finishing.
    expect(applyEvents([
      { id: 'whr-saved-ok', type: 'workoutHr', wid: 'w-stale', finishId: 'fin-saved-ok', at: phoneTick + 120e3, hr: { avg: 145, max: 162, n: 20 }, samples: [[T, 140], [phoneTick + 120e3, 150], [phoneTick + 300e3, 80]] },
      { id: 'fin-saved-ok', type: 'finish', wid: 'w-stale', at: phoneTick + 120e3 },
    ], () => ({ S }), phoneTick + 180e3)).toEqual(['fin-saved-ok', 'whr-saved-ok'])
    expect(finish).not.toHaveBeenCalled()
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenLastCalledWith({
      wid: 'w-stale',
      hr: { avg: 145, max: 150, src: 'watch', n: 2 },
      samples: [[T, 140], [phoneTick + 120e3, 150]],
      n: 2,
    })

    // Stale idle finish + workoutHr arriving after phone already saved stays rejected and does not apply partial HR.
    expect(applyEvents([
      { id: 'whr-saved-stale', type: 'workoutHr', wid: 'w-stale', finishId: 'fin-saved-stale', at: T + 2 * 60e3, hr: { avg: 118, max: 122, n: 5 }, samples: [[T, 118]] },
      { id: 'fin-saved-stale', type: 'finish', wid: 'w-stale', at: T + 2 * 60e3, idle: true },
    ], () => ({ S }), phoneTick + 180e3)).toEqual(['whr-saved-stale', 'fin-saved-stale'])
    expect(workoutHr).toHaveBeenCalledTimes(1)

    // Delayed watch workoutHr without finishId after a normal phone finish is still accepted.
    expect(applyEvents([
      { id: 'whr-delay', type: 'workoutHr', wid: 'w-stale', at: phoneTick + 120e3, hr: { avg: 136, max: 162, n: 120 }, samples: [[T, 136]] },
    ], () => ({ S }), phoneTick + 180e3)).toEqual(['whr-delay'])
    expect(workoutHr).toHaveBeenCalledTimes(2)

    // 3. Cross-batch workoutHr(finishId) waits until its finish arrives, saves first, and promotes staged HR against the saved workout.
    _resetWatchSync()
    const callOrder = []
    const workoutHr2 = vi.fn(() => callOrder.push('workoutHr'))
    const finish2 = vi.fn(() => {
      callOrder.push('finish')
      S2 = { unit: 'kg', active: null, workouts: [{ id: 'w-ok', start: T, end: T + 5 * 60e3, entries: [] }] }
      return true
    })
    let S2 = { unit: 'kg', active: { id: 'w-ok', d: '2026-10-13', name: 'Push', start: T, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true, at: T + 60e3 }] }] }, workouts: [] }
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHr2 })
    bindWatchActions({ setDone: vi.fn(), finish: finish2 })
    const whrCross = { id: 'whr-c1', type: 'workoutHr', wid: 'w-ok', finishId: 'fin-c1', at: T + 5 * 60e3, hr: { avg: 140, max: 165, n: 60 }, samples: [[T, 140]] }
    expect(applyEvents([whrCross], () => ({ S: S2 }), T + 5 * 60e3)).toEqual([])
    expect(workoutHr2).not.toHaveBeenCalled()
    expect(applyEvents([whrCross, { id: 'fin-c1', type: 'finish', wid: 'w-ok', at: T + 5 * 60e3 }], () => ({ S: S2 }), T + 5 * 60e3)).toEqual(['fin-c1', 'whr-c1'])
    expect(callOrder).toEqual(['finish', 'workoutHr'])
  })

  it('guards finish execution when workout is replaced, edited, or returns false, and drops staged HR', async () => {
    const T = 1_700_000_000_000
    // 1a. Stage whr-A before whr-prev swaps active A -> B: staged HR is cleaned up and B stays untouched.
    let S = {
      unit: 'kg',
      active: { id: 'w-A', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
      workouts: [{ id: 'w-prev', start: T - 3600e3, end: T - 1800e3, entries: [] }],
    }
    const finishSpy = vi.fn(() => true)
    const workoutHr = vi.fn()
    bindWatchAppActions({
      start: vi.fn(),
      patchSet: vi.fn(),
      workoutHr: ({ wid }) => {
        if (wid === 'w-prev') {
          S = { ...S, active: { id: 'w-B', start: T + 120e3, entries: [{ id: '0025', sets: [] }] } }
          return Promise.resolve()
        }
        workoutHr(wid)
      },
    })
    bindWatchActions({ setDone: vi.fn(), finish: finishSpy })
    const done = await applyEventsAsync([
      { id: 'whr-A', seq: 1, type: 'workoutHr', wid: 'w-A', finishId: 'fin-A', at: T + 60e3, samples: [[T, 140]] },
      { id: 'whr-prev', seq: 2, type: 'workoutHr', wid: 'w-prev', at: T - 1800e3, samples: [[T - 3000e3, 130]] },
      { id: 'fin-A', seq: 3, type: 'finish', wid: 'w-A', at: T + 60e3 },
    ], () => ({ S }), T + 90e3)
    expect(done).toEqual(['whr-prev', 'whr-A', 'fin-A'])
    expect(finishSpy).not.toHaveBeenCalled()
    expect(S.active.id).toBe('w-B')
    expect(workoutHr).not.toHaveBeenCalled()

    // 1b. Final guard inside invokeFinish: state switches A -> B between runEvent classification and invokeFinish.
    _resetWatchSync()
    let readCount = 0
    const sA = { unit: 'kg', active: { id: 'w-A', start: T, entries: [{ id: '0025', sets: [] }] }, workouts: [] }
    const sB = { unit: 'kg', active: { id: 'w-B', start: T + 120e3, entries: [{ id: '0025', sets: [] }] }, workouts: [] }
    const finishGuardSpy = vi.fn(() => true)
    const hrGuardSpy = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: hrGuardSpy })
    bindWatchActions({ setDone: vi.fn(), finish: finishGuardSpy })
    const doneGuard = await applyEventsAsync([
      { id: 'whr-g', seq: 1, type: 'workoutHr', wid: 'w-A', finishId: 'fin-g', at: T + 60e3, samples: [[T, 140]] },
      { id: 'fin-g', seq: 2, type: 'finish', wid: 'w-A', at: T + 60e3 },
    ], () => {
      readCount++
      // runEvent reads for whr-g (1) and fin-g (2) see A; invokeFinish read (3) sees B.
      return { S: readCount >= 3 ? sB : sA }
    }, T + 90e3)
    expect(doneGuard).toEqual(['fin-g', 'whr-g'])
    expect(finishGuardSpy).not.toHaveBeenCalled()
    expect(hrGuardSpy).not.toHaveBeenCalled()
    expect(sB.active.id).toBe('w-B')

    // 1c. Editing draft fixture: finish leaves editing draft untouched.
    _resetWatchSync()
    const sEdit = { unit: 'kg', active: { id: 'w-edit', editingWorkoutId: 'w-edit', start: T, entries: [{ id: '0025', sets: [] }] }, workouts: [] }
    const finishEditSpy = vi.fn(() => true)
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn() })
    bindWatchActions({ setDone: vi.fn(), finish: finishEditSpy })
    expect(await applyEventsAsync([
      { id: 'fin-edit', type: 'finish', wid: 'w-edit', at: T + 60e3 },
    ], () => ({ S: sEdit }), T + 90e3)).toEqual(['fin-edit'])
    expect(finishEditSpy).not.toHaveBeenCalled()
    expect(sEdit.active.editingWorkoutId).toBe('w-edit')

    // 2. False result through applyEventsAsync records rejection directly and blocks late HR even without applied entry.
    _resetWatchSync()
    let S3 = { unit: 'kg', active: { id: 'w-no', start: T, entries: [{ id: '0025', sets: [] }] }, workouts: [] }
    const workoutHr3 = vi.fn()
    const finishFalse = vi.fn(() => false)
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHr3 })
    bindWatchActions({ setDone: vi.fn(), finish: finishFalse })
    expect(await applyEventsAsync([
      { id: 'whr-no', type: 'workoutHr', wid: 'w-no', finishId: 'fin-no', at: T + 60e3, samples: [[T, 135]] },
      { id: 'fin-no', type: 'finish', wid: 'w-no', at: T + 60e3 },
    ], () => ({ S: S3 }), T + 90e3)).toEqual(['fin-no', 'whr-no'])
    expect(finishFalse).toHaveBeenCalledTimes(1)
    expect(workoutHr3).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('gym_watch_rejected_finishes') || '[]')).toContain('fin-no')
    // Remove fin-no from applied so replay depends on the recorded rejection.
    localStorage.setItem('gym_watch_applied', JSON.stringify(
      JSON.parse(localStorage.getItem('gym_watch_applied') || '[]').filter(id => id !== 'fin-no'),
    ))
    S3 = { unit: 'kg', active: null, workouts: [{ id: 'w-no', start: T, end: T + 90e3, entries: [] }] }
    expect(await applyEventsAsync([
      { id: 'whr-no-late', type: 'workoutHr', wid: 'w-no', finishId: 'fin-no', at: T + 60e3, samples: [[T, 135]] },
    ], () => ({ S: S3 }), T + 120e3)).toEqual(['whr-no-late'])
    expect(workoutHr3).not.toHaveBeenCalled()
  })

  it('keeps finish unacknowledged when outcome persistence fails and retries without double-invoking finish', async () => {
    const T = 1_700_000_000_000
    vi.useFakeTimers({ now: T + 60e3 })
    let S = { unit: 'kg', active: { id: 'w-dur', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] }, workouts: [] }
    const finishSpy = vi.fn(() => {
      S = { ...S, active: null, workouts: [{ id: 'w-dur', start: T, end: T + 60e3, entries: [] }] }
      return true
    })
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

    const origSetItem = localStorage.setItem.bind(localStorage)
    let blockAccepted = true
    let blockRejected = false
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (blockAccepted && k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      if (blockRejected && k === 'gym_watch_rejected_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      const finEv = { id: 'fin-dur', type: 'finish', wid: 'w-dur', at: T + 60e3 }
      const hrEv = { id: 'whr-dur', type: 'workoutHr', wid: 'w-dur', finishId: 'fin-dur', at: T + 60e3, hr: { avg: 140, max: 160, n: 2 }, samples: [[T, 130], [T + 30e3, 150]] }
      expect(await applyEventsAsync([hrEv, finEv], () => ({ S }), T + 60e3)).toEqual([])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(workoutHr).not.toHaveBeenCalled()

      // Storage recovers: finish persists without re-invoking finishSpy, and paired HR saves.
      blockAccepted = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await applyEventsAsync([hrEv, finEv], () => ({ S }), T + 65e3)).toEqual(['fin-dur', 'whr-dur'])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(workoutHr).toHaveBeenCalledTimes(1)

      // Rejected finish outcome persistence failure stays retryable without re-invoking finishFalse or workoutHr.
      _resetWatchSync()
      const sRej = { unit: 'kg', active: { id: 'w-rej', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] }, workouts: [] }
      const finishFalse = vi.fn(() => false)
      const workoutHrRej = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrRej })
      bindWatchActions({ setDone: vi.fn(), finish: finishFalse })
      blockRejected = true
      const finRejEv = { id: 'fin-rej', type: 'finish', wid: 'w-rej', at: T + 60e3 }
      const hrRejEv = { id: 'whr-rej', type: 'workoutHr', wid: 'w-rej', finishId: 'fin-rej', at: T + 60e3, hr: { avg: 138, max: 155, n: 2 }, samples: [[T, 128], [T + 30e3, 148]] }
      expect(await applyEventsAsync([hrRejEv, finRejEv], () => ({ S: sRej }), T + 60e3)).toEqual([])
      expect(finishFalse).toHaveBeenCalledTimes(1)
      expect(workoutHrRej).not.toHaveBeenCalled()

      blockRejected = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await applyEventsAsync([hrRejEv, finRejEv], () => ({ S: sRej }), T + 70e3)).toEqual(['whr-rej', 'fin-rej'])
      expect(finishFalse).toHaveBeenCalledTimes(1)
      expect(workoutHrRej).not.toHaveBeenCalled()
      expect(JSON.parse(localStorage.getItem('gym_watch_rejected_finishes') || '[]')).toContain('fin-rej')
    } finally {
      setItemSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('preserves accepted finish decisions for still-saved workouts even after >1000 newer finishes', async () => {
    const T = 1_700_000_000_000
    let S = { unit: 'kg', active: { id: 'w-keep', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] }, workouts: [] }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    bindWatchActions({
      setDone: vi.fn(),
      finish: () => {
        S = { ...S, active: null, workouts: [{ id: 'w-keep', start: T, end: T + 60e3, entries: [] }] }
        return true
      },
    })

    // Accept fin-keep for w-keep (which remains in S.workouts).
    expect(await applyEventsAsync([{ id: 'fin-keep', type: 'finish', wid: 'w-keep', at: T + 60e3 }], () => ({ S }), T + 60e3)).toEqual(['fin-keep'])

    // Push 1005 newer finishes for other (non-saved) workouts.
    const filler = Array.from({ length: 1005 }, (_, i) => ['fin-other-' + i, 'w-gone-' + i])
    const prev = JSON.parse(localStorage.getItem('gym_watch_accepted_finishes') || '[]')
    localStorage.setItem('gym_watch_accepted_finishes', JSON.stringify([...prev, ...filler]))
    // Trigger pruning via one more accepted finish.
    S = { ...S, workouts: [...S.workouts, { id: 'w-last', start: T, end: T + 60e3, entries: [] }] }
    await applyEventsAsync([{ id: 'fin-last', type: 'finish', wid: 'w-last', at: T + 60e3 }], () => ({ S }), T + 60e3)

    // Delayed HR for still-saved w-keep still finds fin-keep accepted and saves.
    expect(await applyEventsAsync([
      { id: 'whr-keep-late', type: 'workoutHr', wid: 'w-keep', finishId: 'fin-keep', at: T + 60e3, hr: { avg: 138, max: 155, n: 1 }, samples: [[T + 10e3, 138]] },
    ], () => ({ S }), T + 120e3)).toEqual(['whr-keep-late'])
    expect(workoutHr).toHaveBeenCalledTimes(1)

    // List stays strictly capped at <= 1000 even when >1000 saved workouts exist in S.workouts.
    _resetWatchSync()
    const manyWorkouts = Array.from({ length: 1010 }, (_, i) => ({ id: 'w-saved-' + i, start: T, end: T + 60e3, entries: [] }))
    const manyAccepted = Array.from({ length: 1010 }, (_, i) => ['fin-saved-' + i, 'w-saved-' + i])
    localStorage.setItem('gym_watch_accepted_finishes', JSON.stringify(manyAccepted))
    await applyEventsAsync([{ id: 'fin-saved-new', type: 'finish', wid: 'w-saved-1009', at: T + 60e3 }], () => ({ S: { unit: 'kg', active: null, workouts: manyWorkouts } }), T + 60e3)
    const capped = JSON.parse(localStorage.getItem('gym_watch_accepted_finishes') || '[]')
    expect(capped.length).toBeLessThanOrEqual(1000)
  })

  it('keeps finish unacknowledged when confirmed outcome storage fails and defers missing-decision HR', async () => {
    const T = 1_700_000_000_000
    vi.useFakeTimers({ now: T + 60e3 })
    const origSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_watch_accepted_finishes' || k === 'gym_watch_rejected_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      // 1. Even with edit bound (updating watchFinishIds in RAM), without confirmed durable storage (MOBILE === false) finish stays unacknowledged.
      let S = { unit: 'kg', active: { id: 'w-persist', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] }, workouts: [] }
      const finishSpy = vi.fn(() => {
        S = { ...S, active: null, workouts: [{ id: 'w-persist', start: T, end: T + 60e3, entries: [] }] }
        return true
      })
      const workoutHr = vi.fn()
      const weighIn = vi.fn()
      const edit = fn => {
        const next = JSON.parse(JSON.stringify(S))
        const ok = !!fn(next)
        if (ok) S = next
        return ok
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, weighIn, edit })
      bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

      const finEv = { id: 'fin-persist', type: 'finish', wid: 'w-persist', at: T + 60e3 }
      const hrEv = { id: 'whr-persist', type: 'workoutHr', wid: 'w-persist', finishId: 'fin-persist', at: T + 60e3, hr: { avg: 140, max: 160, n: 2 }, samples: [[T, 130], [T + 30e3, 150]] }
      const unrelated = { id: 'bw-1', type: 'weighIn', w: 80, at: T + 61e3 }
      expect(await applyEventsAsync([hrEv, finEv, unrelated], () => ({ S }), Date.now())).toEqual(['bw-1'])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(workoutHr).not.toHaveBeenCalled()
      expect(weighIn).toHaveBeenCalledTimes(1)
      expect(S.workouts[0].watchFinishIds).toEqual(['fin-persist'])
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(10_000)
        expect(await applyEventsAsync([hrEv, finEv], () => ({ S }), Date.now())).toEqual([])
      }
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(workoutHr).not.toHaveBeenCalled()

      // 2. Unresolved finish-paired HR for an existing workout is NOT discarded even after 48h;
      //    it resolves when its matching finish arrives later, and drops only when the workout is gone.
      _resetWatchSync()
      const sMiss = { unit: 'kg', active: null, workouts: [{ id: 'w-miss', start: T, end: T + 60e3, entries: [] }] }
      const workoutHrMiss = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrMiss })
      const hrMiss = { id: 'whr-miss', type: 'workoutHr', wid: 'w-miss', finishId: 'fin-late-48h', at: T + 60e3, samples: [[T + 10e3, 140]] }
      expect(await applyEventsAsync([hrMiss], () => ({ S: sMiss }), T + 120e3)).toEqual([])
      expect(await applyEventsAsync([hrMiss], () => ({ S: sMiss }), T + 60e3 + 48 * 3600e3)).toEqual([])
      expect(workoutHrMiss).not.toHaveBeenCalled()
      // Matching finish arriving past 48h resolves and saves the deferred HR.
      setItemSpy.mockImplementation((k, v) => {
        if (k === 'gym_watch_rejected_finishes') throw new Error('quota exceeded')
        return origSetItem(k, v)
      })
      const finLate = { id: 'fin-late-48h', type: 'finish', wid: 'w-miss', at: T + 60e3 }
      expect(await applyEventsAsync([hrMiss, finLate], () => ({ S: sMiss }), T + 60e3 + 49 * 3600e3)).toEqual(['fin-late-48h', 'whr-miss'])
      expect(workoutHrMiss).toHaveBeenCalledTimes(1)
      setItemSpy.mockImplementation((k, v) => {
        if (k === 'gym_watch_accepted_finishes' || k === 'gym_watch_rejected_finishes') throw new Error('quota exceeded')
        return origSetItem(k, v)
      })
      // Once the workout no longer exists, unresolved HR drops cleanly.
      const hrGone = { id: 'whr-miss-gone', type: 'workoutHr', wid: 'w-deleted', finishId: 'fin-gone', at: T + 60e3, samples: [[T + 10e3, 140]] }
      expect(await applyEventsAsync([hrGone], () => ({ S: { unit: 'kg', active: null, workouts: [] } }), T + 60e3 + 49 * 3600e3)).toEqual(['whr-miss-gone'])
      expect(workoutHrMiss).toHaveBeenCalledTimes(1)

      // 3. Rejected finish under persistent refusal stays unacknowledged until rejection is durable
      //    (never double-invoking finishRej); once stored, restart drops late paired HR cleanly.
      _resetWatchSync()
      let sRej = { unit: 'kg', active: { id: 'w-rej-p', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] }, workouts: [] }
      const finishRej = vi.fn(() => false)
      const workoutHrRej = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrRej, edit: fn => { const n = JSON.parse(JSON.stringify(sRej)); const ok = !!fn(n); if (ok) sRej = n; return ok } })
      bindWatchActions({ setDone: vi.fn(), finish: finishRej })
      const finRej = { id: 'fin-rej-p', type: 'finish', wid: 'w-rej-p', at: T + 60e3 }
      const hrRej = { id: 'whr-rej-p', type: 'workoutHr', wid: 'w-rej-p', finishId: 'fin-rej-p', at: T + 60e3, samples: [[T + 10e3, 130]] }
      for (let i = 0; i < 4; i++) {
        expect(await applyEventsAsync([hrRej, finRej], () => ({ S: sRej }), Date.now())).toEqual([])
        await vi.advanceTimersByTimeAsync(10_000)
      }
      expect(finishRej).toHaveBeenCalledTimes(1)
      expect(workoutHrRej).not.toHaveBeenCalled()
      setItemSpy.mockImplementation((k, v) => {
        if (k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
        return origSetItem(k, v)
      })
      expect(await applyEventsAsync([hrRej, finRej], () => ({ S: sRej }), Date.now())).toEqual(['whr-rej-p', 'fin-rej-p'])
      expect(finishRej).toHaveBeenCalledTimes(1)
      expect(workoutHrRej).not.toHaveBeenCalled()
      expect(JSON.parse(localStorage.getItem('gym_watch_rejected_finishes') || '[]')).toContain('fin-rej-p')
      const rejApplied = localStorage.getItem('gym_watch_applied')
      const rejSaved = localStorage.getItem('gym_watch_rejected_finishes')
      _resetWatchSync()
      if (rejApplied) origSetItem('gym_watch_applied', rejApplied)
      if (rejSaved) origSetItem('gym_watch_rejected_finishes', rejSaved)
      sRej = { unit: 'kg', active: null, workouts: [{ id: 'w-rej-p', start: T, end: T + 90e3, entries: [] }] }
      const workoutHrRejLate = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrRejLate })
      expect(await applyEventsAsync([
        { id: 'whr-rej-p-late', type: 'workoutHr', wid: 'w-rej-p', finishId: 'fin-rej-p', at: T + 60e3, samples: [[T + 10e3, 130]] },
      ], () => ({ S: sRej }), Date.now())).toEqual(['whr-rej-p-late'])
      expect(workoutHrRejLate).not.toHaveBeenCalled()
    } finally {
      setItemSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('stamps watchFinishIds so it survives sync merges before restart and delayed HR delivery', async () => {
    const T = 1_700_000_000_000
    vi.useFakeTimers({ now: T + 60e3 })
    const origSetItem = localStorage.setItem.bind(localStorage)
    let blockAccepted = false
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (blockAccepted && k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      const baseWorkout = { id: 'w-merge', d: '2026-10-13', start: T, end: T + 60e3, entries: [], _ts: T + 60e3 }
      let S = {
        unit: 'kg',
        _ts: T + 60e3,
        active: { id: 'w-merge', d: '2026-10-13', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
        workouts: [],
      }
      const finishSpy = vi.fn(() => {
        S = { ...S, active: null, workouts: [JSON.parse(JSON.stringify(baseWorkout))] }
        return true
      })
      const edit = fn => {
        const next = JSON.parse(JSON.stringify(S))
        const ok = !!fn(next)
        if (ok) {
          next._ts = stampChange(S, next, Date.now())
          S = next
        }
        return ok
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn(), edit })
      bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

      // Finish runs in the same millisecond as baseWorkout._ts; recordWorkoutFinishIn must still bump _ts so stampChange records _f.watchFinishIds.
      expect(await applyEventsAsync([
        { id: 'fin-merge', type: 'finish', wid: 'w-merge', at: T + 60e3 },
      ], () => ({ S }), Date.now())).toEqual(['fin-merge'])
      expect(S.workouts[0].watchFinishIds).toEqual(['fin-merge'])
      expect(S.workouts[0]._ts).toBeGreaterThan(baseWorkout._ts)
      expect(S.workouts[0]._f?.watchFinishIds).toBe(S.workouts[0]._ts)

      // Merge a newer remote profile that has the pre-watchFinishIds workout plus an unrelated remote update.
      const remoteUnrelated = {
        unit: 'kg',
        _ts: T + 120e3,
        restSec: 120,
        edited: { restSec: T + 120e3 },
        workouts: [JSON.parse(JSON.stringify(baseWorkout))],
      }
      S = mergeStates(S, remoteUnrelated)
      expect(S.workouts[0].watchFinishIds).toEqual(['fin-merge'])

      // Also merge a remote profile with a newer unrelated field edit on the same workout (note).
      const remoteNoteAt = T + 180e3
      const remoteSameWorkout = {
        unit: 'kg',
        _ts: remoteNoteAt,
        workouts: [{
          ...JSON.parse(JSON.stringify(baseWorkout)),
          note: 'remote note',
          _ts: remoteNoteAt,
          _f: { note: remoteNoteAt },
        }],
      }
      S = mergeStates(S, remoteSameWorkout)
      expect(S.workouts[0].note).toBe('remote note')
      expect(S.workouts[0].watchFinishIds).toEqual(['fin-merge'])

      // Simulate restart with gym_watch_accepted_finishes absent/refused; delayed HR still applies via w.watchFinishIds.
      const savedApplied = localStorage.getItem('gym_watch_applied')
      blockAccepted = true
      _resetWatchSync()
      if (savedApplied) origSetItem('gym_watch_applied', savedApplied)
      expect(localStorage.getItem('gym_watch_accepted_finishes')).toBeNull()
      const workoutHrLate = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrLate, edit })
      const samples = [[T + 10e3, 138], [T + 40e3, 154]]
      expect(await applyEventsAsync([
        { id: 'whr-merge-late', type: 'workoutHr', wid: 'w-merge', finishId: 'fin-merge', at: T + 60e3, hr: { avg: 146, max: 154, n: 2 }, samples },
      ], () => ({ S }), T + 200e3)).toEqual(['whr-merge-late'])
      expect(workoutHrLate).toHaveBeenCalledTimes(1)
      expect(workoutHrLate).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-merge', samples }))
    } finally {
      setItemSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('preserves stale-finish idleKept notice across rejected-finish storage retries and keeps other rejections silent', async () => {
    const T = 1_700_000_000_000
    vi.useFakeTimers({ now: T + 120e3 })
    const origSetItem = localStorage.setItem.bind(localStorage)
    let blockRejected = true
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (blockRejected && k === 'gym_watch_rejected_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      // 1. Bound on attempt 1: idleKept fires once immediately and does not repeat on retry.
      const sStale1 = { unit: 'kg', active: { id: 'w-s1', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 90e3 }] }] }, workouts: [] }
      const idleKept1 = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn() })
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn(() => true), idleKept: idleKept1 })
      const staleEv1 = { id: 'fin-s1', type: 'finish', wid: 'w-s1', at: T + 10e3, idle: true }
      expect(await applyEventsAsync([staleEv1], () => ({ S: sStale1 }), Date.now())).toEqual([])
      expect(idleKept1).toHaveBeenCalledTimes(1)
      blockRejected = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await applyEventsAsync([staleEv1], () => ({ S: sStale1 }), Date.now())).toEqual(['fin-s1'])
      expect(idleKept1).toHaveBeenCalledTimes(1)

      // 2. Unbound on attempt 1: pending decision retains idleKept and delivers it once when bound on retry.
      _resetWatchSync()
      blockRejected = true
      const sStale2 = { unit: 'kg', active: { id: 'w-s2', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 90e3 }] }] }, workouts: [] }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn() })
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn(() => true) })
      const staleEv2 = { id: 'fin-s2', type: 'finish', wid: 'w-s2', at: T + 10e3, idle: true }
      expect(await applyEventsAsync([staleEv2], () => ({ S: sStale2 }), Date.now())).toEqual([])
      const idleKept2 = vi.fn()
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn(() => true), idleKept: idleKept2 })
      blockRejected = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await applyEventsAsync([staleEv2], () => ({ S: sStale2 }), Date.now())).toEqual(['fin-s2'])
      expect(idleKept2).toHaveBeenCalledTimes(1)

      // 3. staleSavedWatchFinish and finish() === false stay silent across retries.
      _resetWatchSync()
      blockRejected = true
      const idleKeptSilent = vi.fn()
      const sSaved = { unit: 'kg', active: null, workouts: [{ id: 'w-sv', start: T, end: T + 120e3, entries: [{ id: '0025', sets: [{ done: true, at: T + 90e3 }] }] }] }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn() })
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn(() => false), idleKept: idleKeptSilent })
      const savedStaleEv = { id: 'fin-sv', type: 'finish', wid: 'w-sv', at: T + 10e3, idle: true }
      expect(await applyEventsAsync([savedStaleEv], () => ({ S: sSaved }), Date.now())).toEqual([])
      blockRejected = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await applyEventsAsync([savedStaleEv], () => ({ S: sSaved }), Date.now())).toEqual(['fin-sv'])
      expect(idleKeptSilent).not.toHaveBeenCalled()

      _resetWatchSync()
      blockRejected = true
      const sFalse = { unit: 'kg', active: { id: 'w-f', start: T, entries: [{ id: '0025', sets: [] }] }, workouts: [] }
      const idleKeptFalse = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: vi.fn() })
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn(() => false), idleKept: idleKeptFalse })
      const falseEv = { id: 'fin-f', type: 'finish', wid: 'w-f', at: T + 60e3 }
      expect(await applyEventsAsync([falseEv], () => ({ S: sFalse }), Date.now())).toEqual([])
      blockRejected = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(await applyEventsAsync([falseEv], () => ({ S: sFalse }), Date.now())).toEqual(['fin-f'])
      expect(idleKeptFalse).not.toHaveBeenCalled()
    } finally {
      setItemSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('binds finish acceptance strictly to its workout ID across persisted, same-batch, and retried paths', async () => {
    const T = 1_700_000_000_000
    vi.useFakeTimers({ now: T + 60e3 })
    const origSetItem = localStorage.setItem.bind(localStorage)
    let blockAccepted = false
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (blockAccepted && k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      let S = {
        unit: 'kg',
        active: null,
        workouts: [
          { id: 'w-A', start: T, end: T + 60e3, entries: [], watchFinishIds: ['fin-A'] },
          { id: 'w-B', start: T, end: T + 60e3, entries: [] },
        ],
      }
      const workoutHr = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
      bindWatchActions({ setDone: vi.fn(), finish: vi.fn(() => true) })

      // Persisted via watchFinishIds and gym_watch_accepted_finishes for w-A: w-B drops immediately, unbound legacy stays deferred, w-A is accepted.
      origSetItem('gym_watch_accepted_finishes', JSON.stringify([['fin-A', 'w-A'], 'fin-legacy']))
      expect(await applyEventsAsync([
        { id: 'whr-cross-1', type: 'workoutHr', wid: 'w-B', finishId: 'fin-A', at: T + 60e3, samples: [[T + 10e3, 140]] },
        { id: 'whr-legacy', type: 'workoutHr', wid: 'w-B', finishId: 'fin-legacy', at: T + 60e3, samples: [[T + 10e3, 140]] },
        { id: 'whr-ok-A', type: 'workoutHr', wid: 'w-A', finishId: 'fin-A', at: T + 60e3, samples: [[T + 10e3, 140]] },
      ], () => ({ S }), T + 120e3)).toEqual(['whr-cross-1', 'whr-ok-A'])
      expect(workoutHr).toHaveBeenCalledTimes(1)
      expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-A' }))

      // Same-batch finish with wid = 'w-A' or without wid cannot authorize workoutHr targeting w-B.
      _resetWatchSync()
      workoutHr.mockClear()
      let S2 = {
        unit: 'kg',
        active: { id: 'w-A', start: T, entries: [{ id: '0025', sets: [] }] },
        workouts: [{ id: 'w-B', start: T, end: T + 60e3, entries: [] }],
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
      bindWatchActions({
        setDone: vi.fn(),
        finish: () => {
          S2 = { ...S2, active: null, workouts: [...S2.workouts, { id: 'w-A', start: T, end: T + 60e3, entries: [] }] }
          return true
        },
      })
      expect(await applyEventsAsync([
        { id: 'whr-cross-batch', type: 'workoutHr', wid: 'w-B', finishId: 'fin-batch', at: T + 60e3, samples: [[T + 10e3, 140]] },
        { id: 'fin-batch', type: 'finish', wid: 'w-A', at: T + 60e3 },
      ], () => ({ S: S2 }), T + 60e3)).toEqual(['whr-cross-batch', 'fin-batch'])
      expect(workoutHr).not.toHaveBeenCalled()

      // Finish without f.wid running on active w-A still drops paired workoutHr targeting w-B.
      _resetWatchSync()
      let S3 = {
        unit: 'kg',
        active: { id: 'w-A', start: T, entries: [{ id: '0025', sets: [] }] },
        workouts: [{ id: 'w-B', start: T, end: T + 60e3, entries: [] }],
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
      bindWatchActions({
        setDone: vi.fn(),
        finish: () => {
          S3 = { ...S3, active: null, workouts: [...S3.workouts, { id: 'w-A', start: T, end: T + 60e3, entries: [] }] }
          return true
        },
      })
      expect(await applyEventsAsync([
        { id: 'whr-cross-nowid', type: 'workoutHr', wid: 'w-B', finishId: 'fin-nowid', at: T + 60e3, samples: [[T + 10e3, 140]] },
        { id: 'fin-nowid', type: 'finish', at: T + 60e3 },
      ], () => ({ S: S3 }), T + 60e3)).toEqual(['fin-nowid', 'whr-cross-nowid'])
      expect(workoutHr).not.toHaveBeenCalled()

      // Pending retry decision for w-A drops mismatched workoutHr targeting w-B immediately.
      _resetWatchSync()
      blockAccepted = true
      let S4 = {
        unit: 'kg',
        active: { id: 'w-A', start: T, entries: [{ id: '0025', sets: [] }] },
        workouts: [{ id: 'w-B', start: T, end: T + 60e3, entries: [] }],
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
      bindWatchActions({
        setDone: vi.fn(),
        finish: () => {
          S4 = { ...S4, active: null, workouts: [...S4.workouts, { id: 'w-A', start: T, end: T + 60e3, entries: [] }] }
          return true
        },
      })
      expect(await applyEventsAsync([
        { id: 'fin-retry', type: 'finish', wid: 'w-A', at: T + 60e3 },
      ], () => ({ S: S4 }), T + 60e3)).toEqual([])
      expect(await applyEventsAsync([
        { id: 'whr-cross-retry', type: 'workoutHr', wid: 'w-B', finishId: 'fin-retry', at: T + 60e3, samples: [[T + 10e3, 140]] },
      ], () => ({ S: S4 }), T + 61e3)).toEqual(['whr-cross-retry'])
      expect(workoutHr).not.toHaveBeenCalled()
    } finally {
      setItemSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('rejects workoutHr from non-wear sources without claiming and accepts verified wear source', async () => {
    const { watchClaimed } = await import('./watch-sync.ts')
    const T = 1_700_000_000_000
    const S = { unit: 'kg', active: null, workouts: [{ id: 'w-prov', start: T, end: T + 60e3, entries: [] }] }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })
    for (const src of ['garmin', 'zepp', 'watch', 'notification']) {
      const ev = { id: `whr-${src}`, type: 'workoutHr', _src: src, wid: 'w-prov', at: T + 60e3, hr: { avg: 145, max: 165, n: 1 }, samples: [[T + 10e3, 145]] }
      expect(await applyEventsAsync([ev], () => ({ S }), T + 60e3)).toEqual([ev.id])
      expect(watchClaimed('w-prov')).toBe(false)
      expect(workoutHr).not.toHaveBeenCalled()
    }
    const ok = { id: 'whr-wear-ok', type: 'workoutHr', _src: 'wear', wid: 'w-prov', at: T + 60e3, hr: { avg: 140, max: 160, n: 1 }, samples: [[T + 10e3, 140]] }
    expect(await applyEventsAsync([ok], () => ({ S }), T + 60e3)).toEqual(['whr-wear-ok'])
    expect(workoutHr).toHaveBeenCalledTimes(1)
  })

  it('patchWorkoutHrIn merges non-overlapping watch intervals, deduplicates retries, and recomputes summary', async () => {
    const { patchWorkoutHrIn } = await import('./watch-sync.ts')
    const T = 1_700_000_000_000
    const s = { active: { id: 'w-resume', start: T, entries: [] }, workouts: [] }
    const first = [[T, 120], [T + 5000, 120], [T + 10_000, 120], [T + 15_000, 120]]
    const second = [[T + 60_000, 160], [T + 65_000, 160]]
    expect(patchWorkoutHrIn(s, 'w-resume', { avg: 120, max: 120, n: 4 }, null, first)).toBe(true)
    expect(s.active.hr).toEqual({ avg: 120, max: 120, src: 'watch', n: 4 })
    // Shorter non-overlapping second interval merges instead of being dropped by count.
    expect(patchWorkoutHrIn(s, 'w-resume', { avg: 160, max: 160, n: 2 }, null, second)).toBe(true)
    expect(s.active.hr).toEqual({ avg: 133, max: 160, src: 'watch', n: 6 })
    // Replaying the second interval is a no-op.
    expect(patchWorkoutHrIn(s, 'w-resume', { avg: 160, max: 160, n: 2 }, null, second)).toBe(false)
  })

  it('patchWorkoutHrIn preserves prior raw count across reopen reconciliation and keeps unclipped raw peaks', async () => {
    const { patchWorkoutHrIn, reconcileWatchHrBounds, _resetWatchSync } = await import('./watch-sync.ts')
    const T = 1_700_000_000_000
    // 1. Reopen after restart: prior cache holds 8 raw readings averaging 120 in 2 buckets (peak 185).
    // Incoming interval holds 4 raw readings averaging 160 in 2 buckets (peak 200, bucket values 160).
    // Split delivery must match delivering all 12 readings together: (8*120 + 4*160)/12 = 133.33 -> 133.
    const prior = { samples: [[T, 120], [T + 5000, 120]], n: 8, avg: 120, max: 185 }
    const incoming = [[T + 60_000, 160], [T + 65_000, 160]]
    const combined = [...prior.samples, ...incoming]
    const sTogether = { active: { id: 'w-together', start: T, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sTogether, 'w-together', { avg: 133, max: 200, n: 12 }, null, combined)).toBe(true)

    const sReopen = { active: { id: 'w-reopen', start: T, entries: [] }, workouts: [] }
    // First App patch writes incoming interval into memory (no watchHrSeries entry for prior yet).
    expect(patchWorkoutHrIn(sReopen, 'w-reopen', { avg: 160, max: 200, n: 4 }, null, incoming)).toBe(true)
    // Second App patch reconciles prior cache entry with incoming interval.
    expect(patchWorkoutHrIn(sReopen, 'w-reopen', { avg: 160, max: 200, n: 4 }, null, incoming, prior)).toBe(true)
    expect(sReopen.active.hr).toEqual(sTogether.active.hr)
    expect(sReopen.active.hr).toEqual({ avg: 133, max: 200, src: 'watch', n: 12 })
    // Replaying with matching prior/in-memory series must not reduce n to bucket count or shift avg.
    expect(patchWorkoutHrIn(sReopen, 'w-reopen', { avg: 160, max: 200, n: 4 }, null, incoming, { samples: combined, n: 12, avg: 133, max: 200 })).toBe(false)
    expect(sReopen.active.hr).toEqual({ avg: 133, max: 200, src: 'watch', n: 12 })

    // Reopen after restart with no saved w.hr and lower incoming peak (165) preserves durable prior avg/max (120, 185).
    _resetWatchSync()
    const sNoHr = { active: { id: 'w-nohr', start: T, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sNoHr, 'w-nohr', { avg: 160, max: 165, n: 4 }, null, incoming)).toBe(true)
    expect(patchWorkoutHrIn(sNoHr, 'w-nohr', { avg: 160, max: 165, n: 4 }, null, incoming, prior)).toBe(true)
    expect(sNoHr.active.hr).toEqual({ avg: 133, max: 185, src: 'watch', n: 12 })

    // 2. Same-session complete-interval merge weights by reading count and preserves earlier interval peak.
    _resetWatchSync()
    const sPeak = { active: { id: 'w-peak', start: T, entries: [] }, workouts: [] }
    expect(patchWorkoutHrIn(sPeak, 'w-peak', { avg: 120, max: 185, n: 4 }, null, prior.samples)).toBe(true)
    expect(patchWorkoutHrIn(sPeak, 'w-peak', { avg: 150, max: 165, n: 2 }, null, incoming)).toBe(true)
    // (4*120 + 2*150)/6 = 780/6 = 130.
    expect(sPeak.active.hr).toEqual({ avg: 130, max: 185, src: 'watch', n: 6 })

    // 3. Clipping invalidates aggregate peak so sample-based recomputation applies.
    _resetWatchSync()
    const end = T + 120_000
    const sClip = { active: null, workouts: [{ id: 'w-clip', start: T, end, entries: [] }] }
    expect(patchWorkoutHrIn(sClip, 'w-clip', { avg: 120, max: 150, n: 4 }, null, prior.samples)).toBe(true)
    const clippedIncoming = [[T + 60_000, 160], [end + 30_000, 210]]
    expect(patchWorkoutHrIn(sClip, 'w-clip', { avg: 185, max: 210, n: 2 }, null, clippedIncoming)).toBe(true)
    expect(sClip.workouts[0].hr).toEqual({ avg: 133, max: 160, src: 'watch', n: 5 })

    // 4. Shortening a saved workout invalidates stale aggregate even when redelivered samples match filtered window.
    _resetWatchSync()
    const full = [[T, 120], [T + 30_000, 120], [T + 90_000, 180]]
    const sShort = { active: null, workouts: [{ id: 'w-short', start: T, end: T + 120_000, entries: [] }] }
    expect(patchWorkoutHrIn(sShort, 'w-short', { avg: 140, max: 195, n: 3 }, null, full)).toBe(true)
    expect(sShort.workouts[0].hr).toEqual({ avg: 140, max: 195, src: 'watch', n: 3 })
    // Shorten workout end so [T + 90_000, 180] falls outside [T, T + 60_000].
    sShort.workouts[0].end = T + 60_000
    expect(patchWorkoutHrIn(sShort, 'w-short', { avg: 140, max: 195, n: 3 }, null, full)).toBe(true)
    expect(sShort.workouts[0].hr).toEqual({ avg: 120, max: 120, src: 'watch', n: 2 })

    // Also when a redelivered sub-interval matches the remaining in-window samples, stale aggregate is recomputed.
    _resetWatchSync()
    const sSub = { active: null, workouts: [{ id: 'w-sub', start: T, end: T + 120_000, entries: [] }] }
    expect(patchWorkoutHrIn(sSub, 'w-sub', { avg: 140, max: 195, n: 3 }, null, full)).toBe(true)
    sSub.workouts[0].end = T + 60_000
    const subOnly = [[T, 120], [T + 30_000, 120]]
    expect(patchWorkoutHrIn(sSub, 'w-sub', { avg: 120, max: 120, n: 2 }, null, subOnly)).toBe(true)
    expect(sSub.workouts[0].hr).toEqual({ avg: 120, max: 120, src: 'watch', n: 2 })

    // And when redelivered samples lie entirely outside the shortened window, mem is clipped and recomputed.
    _resetWatchSync()
    const sOut = { active: null, workouts: [{ id: 'w-out', start: T, end: T + 120_000, entries: [] }] }
    expect(patchWorkoutHrIn(sOut, 'w-out', { avg: 140, max: 195, n: 3 }, null, full)).toBe(true)
    sOut.workouts[0].end = T + 60_000
    expect(patchWorkoutHrIn(sOut, 'w-out', { avg: 180, max: 195, n: 1 }, null, [[T + 90_000, 180]])).toBe(true)
    expect(sOut.workouts[0].hr).toEqual({ avg: 120, max: 120, src: 'watch', n: 2 })

    // reconcileWatchHrBounds recomputes from cached samples and clears when none remain in window.
    _resetWatchSync()
    const stamp = vi.fn()
    const sRec = { active: null, workouts: [{ id: 'w-rec', start: T, end: T + 60_000, entries: [], hr: { avg: 140, max: 195, src: 'watch', n: 3 } }] }
    expect(reconcileWatchHrBounds(sRec, 'w-rec', stamp, full)).toBe(true)
    expect(sRec.workouts[0].hr).toEqual({ avg: 120, max: 120, src: 'watch', n: 2 })
    expect(stamp).toHaveBeenCalledTimes(1)
    sRec.workouts[0].end = T - 1000
    expect(reconcileWatchHrBounds(sRec, 'w-rec', stamp, full)).toBe(false)
    sRec.workouts[0].start = T + 100_000
    sRec.workouts[0].end = T + 120_000
    expect(reconcileWatchHrBounds(sRec, 'w-rec', stamp, full)).toBe(true)
    expect(sRec.workouts[0].hr).toBeUndefined()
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
