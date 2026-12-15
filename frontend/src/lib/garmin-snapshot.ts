// The snapshot for a Garmin watch (frontend/garmin, docs/GARMIN.md): the very snapshot the Apple
// Watch and Wear OS get (lib/watch-sync.js buildSnapshot), cut down to what a Connect IQ message
// carries. Garmin's link is slow and a watch app has little memory, so it holds a window of the
// running workout instead of all of it, and the routines it can start by name only (today's with
// its exercises when they fit). Same field names, same meaning, so the watch's code reads like the
// other two watches'; what is new:
//
//   active.entries[k].i   where that exercise sits in the whole workout (the events' entryIdx)
//   active.count          how many exercises the whole workout has
//   active.progress       [work sets done, work sets in all], over the whole workout
//   active.volume         the volume so far (weight × reps of work sets done), in active.unit
//   settings.accent       the app's accent as "#rrggbb" (and onAccent, the ink on it), the box
//                         the crown / UP-DOWN starts on (crown), the effort scale (effort: rir or
//                         rpe), autoHolds and askMin (forgotten workouts' minutes before "Still
//                         training?"): each only when the phone has it, so an older watch
//                         app (and the fixture) reads the snapshot as before
//   acked                 the newest ids of the watch's events applied here (GARMIN_ACKED_MAX):
//                         the watch keeps each event until it is named here, so one lost on the
//                         way (the phone app was not running) is sent again
//   now, active.restAt, active.restPaused, active.restLeft, sets' sid
//                         as in every snapshot since the watch-sync round (docs/WATCH_SYNC.md):
//                         the phone's clock, the rest's stamp and pause, each set's id
//   active.circuit, active.clocks
//                         the phone's interval clock and the groups it runs (docs/WATCH_SYNC.md
//                         "A circuit's clock"); `clocks` only for the exercises in the window
//
// Pure: lib/watch-sync.js makes it with every snapshot when the watch link says a Garmin is there
// (status `garmin`), and the native bridge (the Connect IQ Mobile SDK on the phone: GarminLink in
// android/app/src/ciq and ios/App/App) sends it as a Connect IQ dictionary.
import type { GarminActiveIn, GarminEntry, GarminEntryIn, GarminLook, GarminSnapshot, LeanRow, ReadySession, WatchSnapshot, WatchSnapshotSettings } from '../types/watch.ts'

export const GARMIN_SNAPSHOT_VERSION = 1
// Connect IQ hands a message to the app as one object in its memory; older watches give a watch
// app 64 to 128 KB in all. Kept small enough that a parse never runs it out: in the simulator the
// Instinct 2 (92 KB for the app, the 1.4.5 watch round) parses 3.2 KB and runs out of memory at
// 3.5 KB, so 3 KB.
export const GARMIN_MAX_BYTES = 3 * 1024
// How many routines besides today's the watch lists.
export const GARMIN_OTHERS_MAX = 8
// How many of the newest applied event ids go along (the watch's outbox lets go of those). A
// workout logged with the phone away can leave more on the watch than this: the phone names an id
// again whenever the watch sends it again (lib/watch-sync.js applyEach), so they all get through.
export const GARMIN_ACKED_MAX = 16
// How many go when the snapshot is short of room (a long circuit while a workout drains).
export const GARMIN_ACKED_CUT = 8

const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const hex = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null)

/** The watch-redesign settings a Garmin understands, each left out when the phone has none. */
export function garminLook (st: WatchSnapshotSettings = {}): GarminLook {
  return {
    ...(hex(st.accent) ? { accent: hex(st.accent)! } : {}),
    ...(hex(st.accent) && hex(st.onAccent) ? { onAccent: hex(st.onAccent)! } : {}),
    ...(st.crown === 'weight' || st.crown === 'reps' ? { crown: st.crown } : {}),
    ...(st.effort === 'rir' || st.effort === 'rpe' ? { effort: st.effort } : {}),
    ...(st.autoHolds === true ? { autoHolds: true as const } : {}),
    // forgotten workouts: minutes without a set before "Still training?" (0: never by time)
    ...(Number.isFinite(st.forgotten?.askMin) && st.forgotten!.askMin! >= 0 ? { askMin: st.forgotten!.askMin! } : {}),
  }
}

// A set the watch still has to do: not done, or a per-side set with a side to go.
const openRow = (s: { done?: unknown } | null | undefined): boolean => !!s && !s.done
const openEntry = (e: GarminEntryIn | null | undefined): boolean => e?.mode !== 'cardio' && (e?.sets || []).some(openRow)

// The block an exercise belongs to: its whole superset (the exercises next to each other with the
// same group), else just itself, as [first, last].
function blockOf (entries: { group?: unknown }[], at: number): [number, number] {
  let lo = at, hi = at
  const g = entries[at]!.group
  if (g != null) {
    while (lo > 0 && entries[lo - 1]!.group === g) lo--
    while (hi + 1 < entries.length && entries[hi + 1]!.group === g) hi++
  }
  return [lo, hi]
}

/**
 * Where the exercise up now is: the phone's `cur`, or the first after it with a set to do, else
 * the first anywhere; with only cardio left (logged on the phone), the first of that, so the
 * watch says so instead of waiting for a next part that never comes.
 */
export function garminUpNow (active: GarminActiveIn | null | undefined): number {
  const entries = active?.entries || []
  const n = entries.length
  if (!n) return -1
  const cur = Math.max(0, Math.min(n - 1, active!.cur || 0))
  for (let k = 0; k < n; k++) { const i = (cur + k) % n; if (openEntry(entries[i])) return i }
  for (let k = 0; k < n; k++) { const i = (cur + k) % n; if ((entries[i]?.sets || []).some(openRow)) return i }
  return cur
}

/**
 * Which exercises of the running workout go to the watch: the one up now, its whole superset
 * when it has one, and the whole block after that (the next superset, or the next exercise), so
 * the watch moves on into it before the phone's next message (#1295: a superset's last round
 * used to end on "Next exercise is on its way from your phone" until the phone answered, minutes
 * when the link was slow; and a lone first member of the next superset was done as straight sets).
 */
export function garminWindow (active: GarminActiveIn | null | undefined): number[] {
  const entries = active?.entries || []
  const n = entries.length
  if (!n) return []
  const take = new Set<number>()
  // a block and the one after it
  const add = (at: number): void => {
    const [lo, hi] = blockOf(entries, at)
    for (let i = lo; i <= hi; i++) take.add(i)
    if (hi + 1 < n) { const [, hi2] = blockOf(entries, hi + 1); for (let i = hi + 1; i <= hi2; i++) take.add(i) }
  }
  add(garminUpNow(active))
  // The phone looking ahead (#1066 has the watch go along) leaves the exercise being done behind
  // `cur` (or a look back, ahead of it). It stays in the window with the block after it, so a set ticked on it on the phone
  // brings the watch back there (Core.followTick needs it in the window it had), and the watch's
  // own next Done moves on from it, not into the exercise looked at (#1692).
  const doing = garminDoing(active)
  if (doing >= 0 && !take.has(doing)) add(doing)
  return [...take].sort((a, b) => a - b)
}

/**
 * Where the workout really is, whatever the phone shows: the exercise of the newest set done (by
 * its time), or the first after it with a set to do; -1 before the first set.
 */
export function garminDoing (active: GarminActiveIn | null | undefined): number {
  const entries = active?.entries || []
  let at = 0, k = -1
  entries.forEach((e, i) => {
    for (const s of e?.sets || []) {
      const t = num(s?.at)
      if (t != null && t >= at && (s.done || s.sides?.L?.done || s.sides?.R?.done)) { at = t; k = i }
    }
  })
  return k < 0 ? -1 : garminUpNow({ ...active, cur: k })
}

/** Work sets done and in all, and the volume so far, over the whole workout. */
export function garminTotals (active: GarminActiveIn | null | undefined): { progress: [number, number]; volume: number } {
  let done = 0, all = 0, volume = 0
  for (const e of active?.entries || []) {
    const f = !e.unit || e.unit === active!.unit ? 1 : (e.unit === 'lb' ? 0.45359237 : 1 / 0.45359237)
    for (const s of e.sets || []) {
      if (s.warmup) continue
      all++
      if (!s.done) continue
      done++
      if (e.mode === 'reps') volume += (num(s.w) || 0) * (num(s.r) || 0) * f
    }
  }
  return { progress: [done, all], volume: Math.round(volume * 10) / 10 }
}

const slim = <T extends object>(e: T, ...keys: string[]): T => { const o = { ...e } as Record<string, unknown>; for (const k of keys) delete o[k]; return o as T }
// A routine's row as the watch reads it: a missing key is null or no, so nulls and noes stay home
// (the bridges leave nulls out anyway; counted here they cost a long routine its exercises).
const leanRow = (row: object | null | undefined): LeanRow => Object.fromEntries(Object.entries(row || {}).filter(([, v]) => v != null && v !== false))
const nameOnly = (r: { routineIds?: string[]; name?: string }): ReadySession => ({ routineIds: r.routineIds || [], name: r.name || '', entries: [] })
// A running workout's exercise as the watch reads it: the same lean rows (a set not done and not a
// warm-up goes without `done: false`, `warmup: false`, `sec: null`), and the exercise without its
// nulls and noes, without `mode` when it is reps and without `step` when it is the watch's own
// default (2.5 kg, 5 lb: Core.stepOf). Half the bytes: a six-exercise circuit fits (#1471).
const leanEntry = (e: GarminEntryIn, unit: string): GarminEntry => {
  const out: GarminEntry = { ...(leanRow(e) as Omit<GarminEntry, 'sets'>), sets: (e.sets || []).map(r => (r && typeof r === 'object' && !Array.isArray(r) ? leanRow(r) : r)) }
  if (out.mode === 'reps') delete out.mode
  if (out.step === ((e.unit || unit) === 'lb' ? 5 : 2.5)) delete out.step
  return out
}
// A name cut for room, at a space, to at most this long (the watch shows two lines of it at the
// most, and cuts what is longer itself).
const NAME_MAX = 32
const cutName = (n: string | undefined): string | undefined => {
  if (typeof n !== 'string' || n.length <= NAME_MAX) return n
  const at = n.lastIndexOf(' ', NAME_MAX)
  return n.slice(0, at > NAME_MAX / 2 ? at : NAME_MAX).trimEnd()
}
const shortName = <E extends { name?: string }>(e: E): E => ({ ...e, name: cutName(e.name) })

/**
 * The snapshot (buildSnapshot's, with settings, streak and discarded as startWatchSync adds them)
 * made into what a Garmin watch gets. Under `max` bytes as JSON, cutting first what matters least:
 * the other routines' count, the records, the "last time" lines, today's exercises (the watch then
 * asks the phone to start it), then the block after the one up now (whole: half a superset would
 * be done in the wrong order), long names, and last of all the members of the superset up now
 * that come furthest after it (#1471: a six-exercise circuit did not fit). The exercise up now
 * always stays, with every set.
 */
export function garminSnapshot (snap: WatchSnapshot | null | undefined, { max = GARMIN_MAX_BYTES }: { max?: number } = {}): GarminSnapshot {
  const st: WatchSnapshotSettings = snap?.settings || {}
  const show: NonNullable<WatchSnapshotSettings['show']> = st.show || {}
  const out: GarminSnapshot = {
    v: GARMIN_SNAPSHOT_VERSION,
    unit: snap?.unit === 'lb' ? 'lb' : 'kg',
    restSec: num(snap?.restSec) || 0,
    settings: {
      restHaptics: st.restHaptics !== false,
      lang: typeof st.lang === 'string' ? st.lang : 'en',
      show: { hr: show.hr !== false, last: show.last !== false, next: show.next !== false },
      ...garminLook(st),
    },
    streak: snap?.streak ? { weeks: snap.streak.weeks || 0, thisWeekDone: !!snap.streak.thisWeekDone } : null,
    ...(Array.isArray(snap?.discarded) && snap.discarded.length ? { discarded: snap.discarded.slice(-5) } : {}),
    ...(Array.isArray(snap?.acked) && snap.acked.length ? { acked: snap.acked.filter(x => typeof x === 'string').slice(-GARMIN_ACKED_MAX) } : {}),
    // the phone's clock as it made this (docs/WATCH_SYNC.md: the watch's clock offset, `off`)
    ...(num(snap?.now) ? { now: num(snap!.now)! } : {}),
    active: null,
    ready: null,
  }
  const A = snap?.active
  // where the exercise up now is in the whole workout (its `i`): never cut
  let upNow = -1
  if (A && Array.isArray(A.entries)) {
    // The exercise the phone's clock shows now (active.circuit.i): its interval screen names it, so
    // it goes along even outside the window, and no cut for room takes it.
    const cIdx = A.circuit?.i
    const ci = typeof cIdx === 'number' && Number.isInteger(cIdx) && A.entries[cIdx] ? cIdx : -1
    const win0 = garminWindow(A)
    const win = ci >= 0 && !win0.includes(ci) ? [...win0, ci].sort((a, b) => a - b) : win0
    const { progress, volume } = garminTotals(A)
    // The Garmin watch has no Muscles page and shows no session note: both would only cost bytes
    // (a long note filled the snapshot the watch has little room for, #1729).
    const { entries, muscleNames, note: _note, clocks, ...rest } = A
    // The clock's groups (the ready page) only for the exercises in the window: by their `i`.
    const near = Array.isArray(clocks) ? clocks.filter(c => Array.isArray(c?.at) && c.at.some(i => win.includes(i))) : []
    out.active = { ...rest, ...(near.length ? { clocks: near } : {}), count: entries.length, progress, volume, entries: win.map(i => ({ ...leanEntry(slim(entries[i]!, 'muscles'), A.unit), i })) }
    upNow = garminUpNow(A)
  }
  const R = snap?.ready
  if (R) {
    out.ready = {
      // While a workout runs today's exercises are not needed (the watch starts one only when none
      // runs; the snapshot after the workout brings them again): by name, so the snapshots that go
      // with every set stay small.
      today: R.today ? (out.active ? nameOnly(R.today) : { ...slim(R.today, 'muscleNames'), entries: (R.today.entries || []).map(e => ({ ...slim(e, 'last', 'best', 'muscles'), sets: (e.sets || []).map(leanRow) })) }) : null,
      others: (R.others || []).slice(0, GARMIN_OTHERS_MAX).map(nameOnly),
    }
  }
  const steps = [
    () => { if (out.ready) out.ready.others = out.ready.others.slice(0, 4) },
    () => { if (out.active) out.active.entries = out.active.entries.map(e => slim(e, 'best')) },
    () => { if (out.active) out.active.entries = out.active.entries.map(e => (e.i === upNow ? e : slim(e, 'last'))) },
    () => { if (out.ready?.today) out.ready.today = nameOnly(out.ready.today) },
    () => { if (out.active) out.active.entries = out.active.entries.map(e => slim(e, 'last')) },
    () => { if (out.ready) out.ready.others = [] },
    // the block after the one up now, all of it (the block being done, when the phone looks
    // ahead of it, stays: #1692; so does the exercise of the clock's step now)
    () => { if (out.active && upNow >= 0) out.active.entries = out.active.entries.filter(e => inBlock(e.i) || inDoing(e.i) || e.i === circuitAt) },
    () => { if (out.active) out.active.entries = out.active.entries.map(shortName) },
    () => { if (out.ready?.today) out.ready.today = shortName(out.ready.today) },
    // what the watch takes as said when it is missing: every line shown, the language (unused)
    () => { const sh = out.settings.show; for (const k of Object.keys(sh)) if (sh[k]) delete sh[k]; delete out.settings.lang },
    // fewer of the applied ids, rather than an exercise of the superset up now: the phone names
    // one again whenever the watch sends it again (otherwise they always go whole)
    () => { if (out.acked && (out.active?.entries.length ?? 0) > 1) out.acked = out.acked.slice(-GARMIN_ACKED_CUT) },
  ]
  // the exercise of the clock's step now, kept through every cut (or -1)
  const cAt = out.active?.circuit?.i
  const circuitAt = typeof cAt === 'number' && Number.isInteger(cAt) ? cAt : -1
  // whether the exercise at `i` (in the whole workout) is of the block up now
  const inBlock = (i: number | undefined) => { const [lo, hi] = blockOf(A!.entries, upNow); return i! >= lo && i! <= hi }
  const doing = A && Array.isArray(A.entries) ? garminDoing(A) : -1
  const inDoing = (i: number | undefined) => { if (doing < 0) return false; const [lo, hi] = blockOf(A!.entries, doing); return i! >= lo && i! <= hi }
  for (const step of steps) {
    if (bytesOf(out) <= max) break
    step()
  }
  // Still too big (a circuit of many exercises with long names): the superset's exercises that
  // come furthest after the one up now go, one by one. The phone's next snapshot, a set later,
  // brings them again.
  if (out.active && upNow >= 0 && bytesOf(out) > max) {
    const [lo, hi] = blockOf(A!.entries, upNow)
    const turn: number[] = []
    for (let i = upNow + 1; i <= hi; i++) turn.push(i)
    for (let i = lo; i < upNow; i++) turn.push(i)
    while (turn.length && bytesOf(out) > max) {
      const drop = turn.pop()
      if (drop === circuitAt) continue
      out.active.entries = out.active.entries.filter(e => e.i !== drop)
    }
  }
  // The ready page's groups only for the exercises that went (a cut for room may have taken some).
  const act = out.active
  if (act && Array.isArray(act.clocks)) {
    const have = new Set(act.entries.map(e => e.i))
    const kept = act.clocks.filter(c => c.at.some(i => have.has(i)))
    if (kept.length) act.clocks = kept
    else delete act.clocks
  }
  return out
}
