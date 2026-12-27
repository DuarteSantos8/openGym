// The watch link, the page's side. Two transports, one protocol:
//   iPhone + Apple Watch   native ios/App/App/WatchBridgePlugin.swift (WatchConnectivity), the
//                          watch app ios/App/Watch
//   Android + Wear OS      native android/app/.../WatchBridgePlugin.java (the Wearable Data
//                          Layer), the watch app android/wear (docs/WEAR_OS.md)
//   any + Zepp OS          lib/watch-relay.js: the same calls over the user's own server (the
//                          watch's Side Service lives in the Zepp app), watch-zepp/ (docs/ZEPP_OS.md)
// Both plugins are called WatchBridge and answer the same calls, and both watches read the same
// snapshot and send the same events, so everything below is the same for either.
//
// Phone → watch: while a workout runs, a snapshot of it (each exercise by name, its sets with
// weight, reps and done, the rest, where you are) goes to the watch whenever it changes. The watch
// then runs the session on its own: the phone's page sleeps once the phone is locked in a pocket.
//
// Watch → phone: what happened on the watch comes back as small events ({ id, type: 'setDone',
// wid, exId, entryIdx, setIdx, w, r, at }). They are applied through the workout screen's own
// actions (bindWatchActions), the same ones a tap on the phone runs (rest timer, the high-water
// mark, the end-of-workout sheet), never a second copy of them. Each event is applied once, by its
// id, and only then acknowledged, which takes it out of the native queue; until the workout screen
// is there to apply it, it waits in that queue.
//
// Nothing gets lost, nothing runs twice (the 1.4.5 protocol, docs/WATCH_SYNC.md):
//   - the watch keeps every event in an outbox of its own, numbered (`seq`), and sends it again
//     until the phone says it has it: the snapshot names the ids applied here lately (`acked`);
//   - here each id is applied once (the applied list survives restarts), the events of one drain
//     go in the watch's order (seq), and an event of a workout started on the watch whose start
//     has not arrived yet waits for it instead of being thrown away;
//   - a start for a workout this phone already had (saved or discarded) never starts it again;
//   - a set the watch logged after the phone saved the workout lands in the saved workout, even
//     for an exercise the phone had left empty (and so out of what it saved).
//
// The phone apps only. Without a paired watch with the app on it, nothing is sent and nothing
// arrives: the phone behaves exactly as before.
import { stripBidi } from './bidi.js'
import { ownSetRest, restSecFor, warmupRestSecFor } from './supersetFlow.js'
import { pyramidRestFor } from './pyramid.js'
import { groupRoutines, folderOf, isArchive } from './routine-folders.js'
import { setBandsOf, bandText } from './bands.js'
import { isOn } from './modules.js'
import { MOBILE, nativePlatform, readJsonFileResult, writeJsonFile } from './mobile.js'
import { EXIDX, gifSrc, imgSrc, figureOf, isAssisted } from './exercises.ts'
import { packId, packDrawingId, BUILTIN_PX } from './anim-quality.js'
import { getState as animPacks } from './anim-packs.js'
import { getLang, baseLang, onLangChange, t } from './i18n.js'
import { loadOf, MUSCLES, MUSCLE_NAME } from './muscles.ts'
import { modeOf, setLabel, lastEntryFor, effectiveRoutineIds, isBw, isPerSide, EFFORT, effortOf } from './history.ts'
import { isWarmupRow, isSideSet, syncSideAggregate } from './workout-model.ts'
import { bestSetFor } from './exercise-history.js'
import { weightIncrement } from './progression.ts'
import { sessionHistory } from './backfill.js'
import { buildCombinedEntries, deriveSessionName } from './session-merge.js'
import { stampWorkout } from './sync-merge.ts'
import { todayISO, exerciseNameText } from './format.ts'
import { sanitizeHr, cleanSamples, mergeHrSamples } from './heart-rate.js'
import { noteHeard } from './device-link-live.js'
import { readWatchPrefs, settingsForWatch, writeWatchStatus, readWatchStatus, noteRoutinesSent, onWatchPrefs, writeGarminLink, noteWatchHeard } from './watch-settings.js'
import { forgottenForWatch, readForgottenPrefs, readForgottenState, onForgottenChange, gymReminderOn } from './forgotten-workout.js'
import { garminSnapshot, GARMIN_ACKED_MAX } from './garmin-snapshot.ts'
import { plannedType } from './health-connect.js'
import { exView, exConverted, exUnitOf, viewEntry, viewRow, shownWeight, storedWeight } from './ex-unit.js'
import { streakInfo } from './streak.ts'
import { accentValue, accentPair, customAccentVars } from './accent.js'
import { circuitClock } from './circuit.js'
import { routinesFile } from './watch-routines-file.js'
import { watchCheckinOn, lastFormDay, FORM_KEYS } from './daily-form.js'
import type { ExerciseLike } from '../types/training.ts'
import type { HistoryState } from '../types/history.ts'
import type { MuscleEx } from '../types/library.ts'
import type { ISODate, Millis } from '../types/model.ts'
import type {
  LiveEntry, LiveSetRow, LiveWorkout, ReadySession, SideHalf, RestStep, RestTimer, RestUI, SetWhere, TickFields, WatchActive,
  WatchAppActions, WatchBest, WatchBridgeLink, WatchClip, WatchEntry, WatchEvent, WatchLinkStatus, WatchProfile, WatchReady,
  WatchScreenActions, WatchSet, WatchSnapshot, WatchSnapshotSettings, WatchStore, WatchStreak,
} from '../types/watch.ts'

// A circuit's clock (lib/circuit.js, store/useCircuit.js), when one runs: its rests and its get
// ready go to the watch as the rest it already counts down; the station on now is the current
// exercise (`cur`). The watch apps have no screen for a circuit's work interval or its round, so
// those stay on the phone. The store tells this module, rather than this module importing it.
let circuitRun: () => unknown = () => null
const circuitListeners = new Set<() => void>()
export function bindCircuitSource (get: unknown): void { circuitRun = typeof get === 'function' ? get as () => unknown : () => null }
export function circuitChanged (): void { for (const fn of circuitListeners) { try { fn() } catch { /* the next change tries again */ } } }
/** The rest the watch should count: a circuit's rest when its clock runs, else the rest timer. */
export function watchRestTimer (timer: RestTimer | null, run: unknown = circuitRun()): RestTimer | null {
  const cc = circuitClock(run)
  // A paused rest is said as paused (#1149, #1165): the watch then holds its countdown instead of
  // taking the missing end for a Skip.
  if (cc) return cc.kind === 'rest' ? { endsAt: cc.endsAt, total: cc.total, ...(cc.paused ? { paused: true, left: cc.left } : {}) } : null
  return timer
}

/* ---------- one rest, wherever it is changed (watch-sync round, 1.4.5) ---------- */

// Every change of the rest made on purpose (a start, +15 or −15, Skip, a pause, a resume; on the
// phone, or on a watch, which says so with its `rest` event or the `restEnd` of its tick) has the
// time it was made at, on the phone's clock. The phone keeps the time of the newest one it applied
// (`restAt`, in the snapshot), and so does each watch: a side follows a change newer than its own
// newest and ignores the rest. So a late snapshot, a late event or the phone app coming to the
// front never restarts a rest, and a +15 or a Skip from either side reaches the other. The rest
// running out by itself is not a change. Kept on disk with its workout: a phone app that is opened
// again must not take the rest it restores for a new one.
const REST_CLOCK_KEY = 'gym_watch_rest'
// A rest whose end is this close is taken as run out, not skipped.
const RAN_OUT_SLACK_MS = 1500
interface RestClock { wid: string | null; at: number; shape: string }
let restClock: RestClock | null = null
const noRestClock = (): RestClock => ({ wid: null, at: 0, shape: '' })
function readRestClock (): RestClock {
  if (restClock) return restClock
  try {
    const v = JSON.parse(localStorage.getItem(REST_CLOCK_KEY) as string)
    restClock = v && typeof v.wid === 'string' && num(v.at) ? { wid: v.wid, at: num(v.at)!, shape: typeof v.shape === 'string' ? v.shape : '' } : noRestClock()
  } catch { restClock = noRestClock() }
  return restClock
}
function writeRestClock (c: RestClock): void {
  restClock = c
  try { localStorage.setItem(REST_CLOCK_KEY, JSON.stringify(c)) } catch { /* then a reopened app counts its restored rest as new once */ }
}
/** The rest as the watches see it: '' for none (or its Ready), `r<endsAt>` running, `p<left>` paused. */
export function restShape (t: RestTimer | null | undefined): string {
  if (!t || t.ready) return ''
  if (t.paused) return 'p' + Math.round(num(t.left) || 0)
  return num(t.endsAt) ? 'r' + Math.round(t.endsAt!) : ''
}
/** When the rest of workout `wid` was last changed on purpose (phone clock, ms), else 0. */
export function restAtFor (wid: string | null | undefined): number {
  const c = readRestClock()
  return wid && c.wid === wid ? c.at : 0
}
/**
 * The rest timer changed on this phone (`next` is the timer now). A change made here is stamped
 * with now; one a watch's event made is stamped by that event (applyRestStep), never here. A rest
 * that ran out keeps the stamp of its last change.
 */
export function noteRestChange (wid: string | null | undefined, next: RestTimer | null, now: number = Date.now()): void {
  if (!wid || applyingWatch) return
  const c = readRestClock()
  const shape = restShape(next)
  const own = c.wid === wid
  if (own && shape === c.shape) return
  const ranOut = own && !shape && c.shape.startsWith('r') && Number(c.shape.slice(1)) <= now + RAN_OUT_SLACK_MS
  // Always after the change before it, whatever this phone's clock just did.
  writeRestClock({ wid, at: ranOut ? c.at : Math.max(now, own ? c.at + 1 : 0), shape })
}

/**
 * What the phone's rest does after a set from the watch was ticked here, by the workout screen's
 * own tick, which started the phone's rest for it by the phone's rules. `before` is the timer from
 * before that tick, `timer` the one now, `at` the tick's time and `restEnd` the end of the rest
 * the watch started for it (both on the phone's clock: phoneClock), 0 for none, missing from a
 * watch that does not say (it is then the lag rule: restLagSec).
 *   { keep }   the rest was changed here (or by another watch) after this tick: that stands
 *   { end }    the watch's rest for this set is over already, or the watch started none
 *   { align }  the phone's rest ends when the watch's does
 *   { lag }    seconds to take off (an older watch)
 *   null       nothing to change
 */
export function watchTickRest ({ before = null, timer = null, at = null, restEnd, restAt = 0, now = Date.now() }: { before?: RestTimer | null; timer?: RestTimer | null; at?: number | null; restEnd?: number | null; restAt?: number; now?: number }): RestStep | null {
  if (num(at) && restAt && at! < restAt) return { keep: before }
  if (restEnd === 0) return timer && !timer.ready ? { end: true } : null
  if (num(restEnd)) return restEnd! > now + 500 ? { align: restEnd! } : timer && !timer.ready ? { end: true } : null
  const lag = restLagSec(timer, at, now)
  // restLagSec is 0 without a running timer
  return lag > 0 ? (lag >= timer!.left! ? { end: true } : { lag }) : null
}

/**
 * Does `step` (watchTickRest's, or a watch's `rest` event: { skip: at }, { align }, { end }) to
 * the phone's rest through the timer's own actions (`ui`: the store/useUI.js store, or the
 * simulator's), and, unless it kept what was there, stamps the rest with `at` for workout `wid`.
 */
export function applyRestStep (ui: RestUI | null | undefined, step: RestStep | null, { wid = null, at = Date.now() }: { wid?: string | null; at?: number | null } = {}): void {
  if (!ui?.getState) return
  const s = () => ui.getState()
  if (step && 'keep' in step) {
    // The tick started a rest of its own: what ran before it comes back as it was.
    if (restShape(s().timer) !== restShape(step.keep)) { if (step.keep && !step.keep.ready) s().putRest(step.keep); else s().stopRest() }
    return
  }
  if (step?.skip) s().skipRest(step.skip)
  else if (step?.end) s().stopRest()
  else if (num(step?.align)) s().alignRest(step!.align!)
  else if (num(step?.lag)) s().addRest(-step!.lag!)
  if (wid) writeRestClock({ wid, at: Math.max(num(at) || Date.now(), 1), shape: restShape(s().timer) })
}

/* ---------- the two clocks (watch-sync round) ---------- */

// The watches' clocks are not the phone's. A snapshot says what the phone's clock read when it was
// made (`now`); a watch keeps watchClock − phoneClock as the smallest gap it has seen between that
// and its own clock on arrival (the transport's delay only ever adds to it) and sends it with each
// event (`off`, ms). Here an event's times are moved onto this phone's clock by it, so a rest and
// "the later tick wins" agree across a watch that runs a few seconds off. Beyond this it is a clock
// that is simply wrong, not one that is off: left as it is.
export const MAX_OFF_MS = 12 * 3600e3
/** The event with its times on the phone's clock (`off` taken off `at`, `restEnd`, `endsAt`, `samples`). */
export function phoneClock<E extends { off?: unknown, [key: string]: unknown }> (ev: E): E {
  const off = num(ev?.off)
  if (!off || Math.abs(off) > MAX_OFF_MS) return ev
  const out: Record<string, unknown> = { ...ev }
  for (const k of ['at', 'restEnd', 'endsAt']) { const v = num(out[k]); if (v && v > 0) out[k] = v - off }
  if (Array.isArray(out.samples)) {
    out.samples = out.samples.map((p: unknown) => {
      if (!Array.isArray(p)) return p
      const t = num(p[0])
      if (!(t && t > 0)) return p
      const lo = num(p[2]), hi = num(p[3])
      return lo != null && lo > 0 && hi != null && hi > 0 && lo <= hi && lo - off > 0
        ? [t - off, p[1], lo - off, hi - off]
        : [t - off, p[1]]
    })
  }
  return out as E
}

/* ---------- a set's identity (#1162) ---------- */

// Each set row of the running workout has an id of its own (`sid`), given here and sent with the
// snapshot. A watch names a set by it in its events (and makes one up for a set it adds), so a set
// keeps its identity when rows are added, removed or moved, and the same exercise twice in one
// workout is two exercises. The position (entryIdx, setIdx) still goes along, for a watch or a
// phone that has no ids yet. Saved with the workout like a set's `at`; nothing else reads it.
const SID_RE = /^[A-Za-z0-9_-]{1,40}$/
export const sidOk = (v: unknown): v is string => typeof v === 'string' && SID_RE.test(v)
let sidN = 0
// Short: a Garmin's whole snapshot is 4 KB. Unique within a workout is all it needs to be.
const newSid = () => 's' + Math.floor(Math.random() * 2176782336).toString(36).padStart(6, '0') + (++sidN).toString(36)
/** Whether some row of `A` has no id, or one another row has too. */
export function needsSetIds (A: LiveWorkout | null | undefined): boolean {
  if (!A || !Array.isArray(A.entries) || A.editingWorkoutId || A.backfill) return false
  const seen = new Set<string>()
  for (const e of A.entries) for (const s of e?.sets || []) {
    if (!s || typeof s !== 'object') continue
    if (!sidOk(s.sid) || seen.has(s.sid)) return true
    seen.add(s.sid)
  }
  return false
}
/**
 * Gives every row of the running workout `A` (a draft) an id, and a copied row a new one: of two
 * rows with the same id the first keeps it (a copy goes in after what it copies). Returns whether
 * anything changed.
 */
export function ensureSetIds (A: LiveWorkout | null | undefined): boolean {
  if (!needsSetIds(A)) return false
  const seen = new Set<string>()
  for (const e of A!.entries) for (const s of e?.sets || []) {
    if (!s || typeof s !== 'object') continue
    if (!sidOk(s.sid) || seen.has(s.sid)) s.sid = newSid()
    seen.add(s.sid!)
  }
  return true
}
/**
 * When a set was last ticked or changed by hand: its tick (`at`), or a later edit of its numbers on
 * the phone (`eat`). Of two changes of the same set, here or on a watch, the later wins by this: a
 * weight corrected on the phone after the tick is not undone by an older correction from the wrist.
 */
export const setStamp = (s: { at?: unknown; eat?: unknown } | null | undefined): number => Math.max(num(s?.at) || 0, num(s?.eat) || 0)
/**
 * The rows of the running workout whose numbers were changed on the phone while they were done
 * (`prev` → `next`, the same row by its id, else its place): [entry, set] each.
 */
export function editedDoneRows (prev: LiveWorkout | null | undefined, next: LiveWorkout | null | undefined): [number, number][] {
  const out: [number, number][] = []
  if (!prev || !next || prev.id !== next.id || !Array.isArray(next.entries) || !Array.isArray(prev.entries)) return out
  const nums = (s: LiveSetRow) => JSON.stringify([s.w, s.r, s.sec, s.sides?.L?.w, s.sides?.L?.r, s.sides?.R?.w, s.sides?.R?.r, s.rpe, s.rir])
  next.entries.forEach((e, i) => (e?.sets || []).forEach((s, j) => {
    if (!s?.done) return
    const hit = sidOk(s.sid) ? rowBySid(prev, s.sid) : (prev.entries[i]?.id === e.id ? [i, j] as [number, number] : null)
    const p = hit ? prev.entries[hit[0]]?.sets?.[hit[1]] : null
    if (p?.done && p !== s && nums(p) !== nums(s)) out.push([i, j])
  }))
  return out
}
/** [entry index, set index] of the row with id `sid` in workout `w`, else null. */
export function rowBySid (w: { entries?: LiveEntry[] } | null | undefined, sid: unknown): [number, number] | null {
  if (!sidOk(sid) || !Array.isArray(w?.entries)) return null
  for (let i = 0; i < w!.entries!.length; i++) {
    const sets = w!.entries![i]?.sets || []
    for (let j = 0; j < sets.length; j++) if (sets[j]?.sid === sid) return [i, j]
  }
  return null
}

export const SNAPSHOT_VERSION = 1
const APPLIED_KEY = 'gym_watch_applied'
const APPLIED_MAX = 1000
// The workouts started on the watch that this phone has met (started, run or ended): a late copy
// of their start is not a new workout, and their late events are not waited on.
const SEEN_KEY = 'gym_watch_wids'
const SEEN_MAX = 60
const ACCEPTED_FINISHES_KEY = 'gym_watch_accepted_finishes'
const REJECTED_FINISHES_KEY = 'gym_watch_rejected_finishes'
const FINISH_OUTCOMES_MAX = APPLIED_MAX
// How many of the applied ids the snapshot carries back to the watch (its outbox lets go of them).
export const ACKED_MAX = 80
// How long an event of a watch-started workout waits for that workout's start to arrive.
export const DEFER_MAX_MS = 48 * 3600e3
const SEND_DEBOUNCE_MS = 400
// A watch report this long after the routines file went that still names another file: it was lost.
const ROUTINES_GRACE_MS = 2 * 60e3

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
// A body weight from the watch that holds up (kg or lb, whatever the profile uses).
const okBw = (v: unknown): boolean => { const n = num(v); return n != null && n > 0 && n < 700 }
// One side of a per-side set, from the watch: 'L', 'R', or none (the whole set).
const sideOf = (v: unknown): 'L' | 'R' | null => (v === 'L' || v === 'R' ? v : null)
// What a tick of a hold (`sec`) or of one side carries besides the numbers; nothing for a plain set.
const extraOf = (ev: WatchEvent) => ({ ...(num(ev.sec) != null ? { sec: num(ev.sec) } : {}), ...(sideOf(ev.side) ? { side: sideOf(ev.side) } : {}), ...effortFrom(ev) })
// The effort the watch logged on a set: { rpe } or { rir } on the half-point grid, inside the
// phone's own scale (lib/history.js EFFORT); nothing for none, or for a number that does not hold up.
export function effortFrom (ev: { rpe?: unknown; rir?: unknown; [key: string]: unknown } | null | undefined): { rpe?: number; rir?: number } {
  for (const k of ['rpe', 'rir']) {
    const v = num(ev?.[k])
    if (v == null) continue
    const e = EFFORT[k as 'rpe' | 'rir']
    const snapped = Math.round(v * 2) / 2
    return snapped >= (k === 'rpe' ? 1 : e.min) && snapped <= e.max ? { [k]: snapped } : {}
  }
  return {}
}

/* ---------- the snapshot ---------- */

// The best set before today, per exercise and mode, for the watch's PRs at the finish. Worked out
// once per history (S.workouts), not on every tick of the running session.
let bestCache: { workouts: unknown; map: Map<string, WatchBest | null> } = { workouts: null, map: new Map() }
function bestFor (S: WatchProfile, id: string, mode: string): WatchBest | null | undefined {
  if (mode !== 'reps' && mode !== 'time') return null
  if (bestCache.workouts !== S?.workouts) bestCache = { workouts: S?.workouts, map: new Map() }
  const key = id + '|' + mode
  if (!bestCache.map.has(key)) {
    let b = null
    try { b = bestSetFor(S, id, mode)?.set || null } catch { b = null }
    bestCache.map.set(key, b ? (mode === 'time' ? { sec: num(b.sec), w: num(b.w) } : { w: num(b.w), r: num(b.r) }) : null)
  }
  return bestCache.map.get(key)
}

// The watch's weight wheel moves 1.25 kg (2.5 lb) at most: a heavy lift's 5 kg default skipped
// the weights between (#1284). A finer step of the exercise's own (0.5 kg) is kept.
const stepOf = (cfg: Record<string, unknown>, S: WatchProfile | null | undefined): number | null => {
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  try { const s = num(weightIncrement(cfg, unit)); return s ? Math.min(s, unit === 'lb' ? 2.5 : 1.25) : s } catch { return null }
}

const sideRow = (v: { w?: unknown; r?: unknown; done?: unknown } | null | undefined) => ({ w: num(v?.w), r: num(v?.r), done: v?.done === true })

// One set as the watch shows it. A per-side set (a unilateral exercise) carries its two sides,
// each ticked on its own; `done` is both.
function watchSet (s: LiveSetRow, rest: number | null = null): WatchSet {
  return {
    w: num(s.w), r: num(s.r), sec: num(s.sec), done: !!s.done, warmup: !!isWarmupRow(s),
    // the row's own id (#1162): what the watch names it by in its events
    ...(sidOk(s.sid) ? { sid: s.sid } : {}),
    // when it was ticked (or its numbers changed here since): of two changes of the same set
    // (phone and watch), the later wins
    ...(setStamp(s) ? { at: setStamp(s) } : {}),
    ...(isSideSet(s) ? { sides: { L: sideRow(s.sides!.L), R: sideRow(s.sides!.R) } } : {}),
    // Its bands by name (lib/bands.js), shown as text; a watch app that does not know it ignores it.
    ...(setBandsOf(s).length ? { band: bandText(setBandsOf(s)) } : {}),
    ...((num(s.m) ?? 0) > 0 ? { m: num(s.m)! } : {}),
    // The rest after this set when it is not the exercise's (a warm-up's, a pyramid step's, the
    // set's own from its menu): the watches rested the work rest after every set (#1839).
    ...(rest != null ? { rest } : {}),
  }
}

// The rest after each set as the phone would run it (auto-holds.js restAfterRow), or null where
// the watch's own reading (the exercise's rest, else the profile's) already says it. Not for a
// superset: its rests are the round's, which the watches work out themselves.
function setRests (e: LiveEntry, S: WatchProfile | null | undefined): (number | null)[] {
  const rows = Array.isArray(e.sets) ? e.sets : []
  if (!S || e.sg || !rows.length) return rows.map(() => null)
  const base = num(e.target?.restSec) ?? (num(S.restSec) || 0)
  return rows.map((row, i) => {
    try {
      // @ts-expect-error restSecFor's JS default (setRest = null) infers the option as null only
      const work = restSecFor([e], [0], S.restSec, { idx: 0, sec: pyramidRestFor(e.target, rows, i) })
      const r = ownSetRest(row) ?? warmupRestSecFor(e, i, work, S.warmupRestSec)
      return Number.isFinite(r) && r !== base ? r : null
    } catch { return null }
  })
}

// One exercise as the watch shows it. Only optional fields were added over time (bodyweight,
// perSide, group, best, assisted), so an older watch app reads a newer phone's snapshot.
// An exercise in a weight unit of its own (#657) goes to the watch in that unit, its weights, last
// time, best and step converted and `unit` saying which; the watch's numbers come back in it too
// (the workout screen's mutEntry and patchSetIn store them in the profile's unit).
function watchEntry (stored: LiveEntry, H: HistoryState | null, S: WatchProfile | null | undefined): WatchEntry {
  const e = S ? viewEntry(S, stored) : stored
  const ex = (EXIDX as Record<string, ExerciseLike | undefined>)[e.id]
  const target: NonNullable<LiveEntry['target']> = e.target || {}
  const cfg = { ...target, id: e.id }
  const mode = modeOf(cfg)
  const own = S && exConverted(S, e.id) ? exUnitOf(S, e.id) : null
  let last = null
  try {
    const l = H ? lastEntryFor(H, e.id, e.rid) : null
    if (l && Array.isArray(l.sets) && l.sets.length) last = l.sets.map(s => stripBidi(setLabel(e.id, own ? viewRow(S, e.id, s) : s, l.target))).join(', ')
  } catch { last = null }
  const stBest = S ? bestFor(S, e.id, mode) : null
  const best = stBest && own && stBest.w != null ? { ...stBest, w: shownWeight(S, e.id, stBest.w) } : stBest
  const V = own ? exView(S, e.id) : S
  return {
    // A string always: the watch reads the whole snapshot or nothing (WatchCore Model.swift), and
    // one id that came in as a number (an import) would leave it with nothing at all.
    id: String(e.id),
    // Title-cased as on the phone; the watch has no CSS to do it (lib/format.js exerciseNameText).
    name: ex ? exerciseNameText(ex) : String(target.name || e.name || e.id),
    // A carry or a sled in metres (Reddit, #1011) goes to the watches as one logged on the phone,
    // the way cardio does: no watch app knows metres yet, and none may log it as reps.
    mode: mode === 'distance' ? 'cardio' : mode,
    ...(mode === 'distance' ? { track: 'distance' } : {}),
    restSec: num(target.restSec),
    last,
    sets: (rests => (e.sets || []).map((s: LiveSetRow, i: number) => watchSet(s, rests[i])))(setRests(e, S)),
    ...(isBw(cfg) ? { bodyweight: true } : {}),
    ...(isPerSide(cfg) ? { perSide: true } : {}),
    // a superset: the exercises next to each other with the same group, done in turns
    ...(e.sg ? { group: String(e.sg) } : {}),
    ...(best ? { best } : {}),
    ...(mode === 'reps' && isAssisted(e.id) ? { assisted: true } : {}),
    // the step the weight moves in, as on the phone (this exercise's own, else its plates' default);
    // a hold too: a weighted plank's wheel fell back to the watch's 2.5 kg without it
    ...(stepOf(cfg, V) ? { step: stepOf(cfg, V)! } : {}),
    ...(own ? { unit: own } : {}),
  }
}

/**
 * What the watch can start by itself, the phone asleep: today's planned session and the other
 * routines (by folder, none archived), each with its exercises built exactly as starting it on the phone builds them
 * (buildCombinedEntries, as sheets.jsx beginWorkout does).
 */
export function buildReady (S: WatchProfile, today: ISODate = todayISO()): WatchReady {
  let H: HistoryState | null = null
  try { H = sessionHistory(S) } catch { H = null }
  // One routine that cannot be built is left out, not the whole list with it.
  const session = (ids: string[]): ReadySession | null => {
    try {
      const { entries, routineIds, routines } = buildCombinedEntries(S, ids)
      if (!routines.length) return null
      const healthType = plannedType(entries)
      return {
        routineIds: routineIds.map(String),
        name: String(deriveSessionName(routines.map((r: { name?: string }) => r.name)) || ''),
        // with their muscles, so a workout the watch starts offline fills its Muscles page too
        entries: entries.filter((e: LiveEntry) => e && e.id != null).map((e: LiveEntry) => ({ ...watchEntry(e, H, S), ...musclesFor(e) })),
        ...muscleNames(entries),
        // Apple Health's workout type on the watch: a run is a run (#799)
        ...(healthType ? { healthType } : {}),
      }
    } catch { return null }
  }
  // Archived routines stay on the phone, even one the week still names.
  const archived = new Set((S.routines || []).filter(r => r && (r.archived === true || isArchive(folderOf(r)))).map(r => r.id))
  let todayIds: string[] = []
  try { todayIds = (effectiveRoutineIds({ ...S, routines: S.routines || [], week: S.week || {}, dayPlan: S.dayPlan || {} }, today, today) || []).filter((id: string) => !archived.has(id)) } catch { todayIds = [] }
  const planned = todayIds.length ? session(todayIds) : null
  // By folder like the phone's Plan (no folder first).
  const shown = (S.routines || []).filter(r => r && !archived.has(r.id) && !todayIds.includes(r.id))
  const others = groupRoutines(shown).flatMap((g: { folder?: string | null; routines: { id: string }[] }) => g.routines.map(r => {
    const s = session([r.id])
    return s && g.folder ? { ...s, folder: g.folder } : s
  })).filter((s): s is ReadySession => Boolean(s))
  return { today: planned, others }
}

// What one exercise trains, with the phone's own weights (helpers count 0.4): the watch adds up the
// sets it logs into its Muscles page, offline too. loadOf of one set resolves the exercise as the phone's map does.
// Only the muscles the phone's map draws: a burpee's "cardiovascular system" is no row on the watch either.
const musclesFor = (e: { id: string; exercise?: unknown; [key: string]: unknown }): { muscles?: Record<string, number> } => {
  let m: Record<string, number> = {}
  try { m = loadOf([{ id: e.id, ex: (e.exercise as MuscleEx | undefined) || e, sets: 1 }]) } catch { m = {} }
  const out = Object.fromEntries(Object.entries(m).filter(([k, w]) => w > 0 && (MUSCLES.includes(k) || k === 'deltoids')).map(([k, w]) => [k, Math.round(w * 100) / 100]))
  return Object.keys(out).length ? { muscles: out } : {}
}
const muscleNames = (entries: { id: string }[] | null | undefined): { muscleNames?: Record<string, string> } => {
  const names: Record<string, string> = {}
  for (const e of entries || []) for (const slug in musclesFor(e).muscles || {}) names[slug] = t((MUSCLE_NAME as Record<string, string | undefined>)[slug] || slug)
  return Object.keys(names).length ? { muscleNames: names } : {}
}

/** What the watch needs to run the session: plain data, no media (licence: text only). */
export function buildSnapshot(S: WatchProfile | null | undefined, { timer = null, ready = null, activeAt = null, restAt = 0 }: { timer?: RestTimer | null; ready?: WatchReady | null; activeAt?: number | null; restAt?: number } = {}): WatchSnapshot {
  const A = S && S.active
  const unit = S && S.unit === 'lb' ? 'lb' : 'kg'
  const restSec = num(S && S.restSec) || 0
  if (!A || !Array.isArray(A.entries)) return { v: SNAPSHOT_VERSION, unit, restSec, active: null, ready }
  let H: HistoryState | null = null
  try { H = sessionHistory(S) } catch { H = null }
  const healthType = plannedType(A.entries)
  return {
    v: SNAPSHOT_VERSION,
    unit,
    restSec,
    ready,
    active: {
      id: A.id || null,
      name: A.name || '',
      // the session note (cut): the Overview's "Add note" shows it; `was` of the watch's edit
      ...(typeof A.note === 'string' && A.note ? { note: A.note.slice(0, WATCH_NOTE_MAX) } : {}),
      // when it started (ms), for the watch's summary at the finish
      ...(num(A.start) ? { start: num(A.start)! } : {}),
      // paused on the phone (#976): the watch's clock stands at this moment (ms) until it resumes
      ...(num(A.pausedAt) ? { pausedAt: num(A.pausedAt)! } : {}),
      unit,
      cur: Math.max(0, Math.min(A.entries.length - 1, A.cur || 0)),
      restSec: num(S!.restSec) || 0,
      // a rest running on the phone, so the watch counts down the same one
      rest: timer && !timer.paused && !timer.ready && num(timer.endsAt) ? { endsAt: timer.endsAt!, ...((num(timer.total) ?? 0) > 0 ? { total: num(timer.total)! } : {}) } : null,
      // Paused, not over (#1149, #1165): `rest` is null then, and a watch must not take that for a
      // Skip. The seconds it holds at, for a watch that shows the pause.
      ...(timer && timer.paused && !timer.ready ? { restPaused: true as const, ...((num(timer.left) ?? 0) > 0 ? { restLeft: num(timer.left)! } : {}) } : {}),
      // When the rest was last changed on purpose (phone clock): a watch follows only a change
      // newer than its own newest, so a Skip here (rest null, this newer) ends the watch's too.
      ...((num(restAt) ?? 0) > 0 ? { restAt: num(restAt)! } : {}),
      entries: A.entries.filter(e => e && e.id != null).map(e => ({ ...watchEntry(e, H, S), ...musclesFor(e) })),
      // The names of those muscles in the app's language, for the watch's Muscles page.
      ...muscleNames(A.entries),
      // Apple Health's workout type on the watch: a run is a run (#799)
      ...(healthType ? { healthType } : {}),
      // The last thing done in it on the phone (#904): the watch's forgotten-workout clock
      // counts from it, so sets ticked on the phone keep the watch from ending the workout.
      ...(num(activeAt) ? { activeAt: num(activeAt)! } : {}),
    },
  }
}

/* ---------- what happened on the phone, for the watch's forgotten-workout check (#904) ---------- */

// The watch asks "All done?" after 20 idle minutes and ended a workout after 45 (#790), counting
// from the last set it knew of. Its copy of the workout can be stale (snapshots that did not
// reach it), and it ended a workout somebody was logging on the phone, set by set. So the phone
// says when it was last used in the workout (activeAt in the snapshot, which the watch also reads
// back from the native side when it asks before ending), and checks an idle finish against its
// own log before it saves anything.
export const IDLE_GUARD_MS = 20 * 60 * 1000
// Clocks of a phone and its watch agree to well within this.
const CLOCK_SLACK_MS = 60 * 1000
// The workout last changed by hand here (ticks, edits), and the app last brought to the front
// with it running. Not what the watch's own events change (applyingWatch).
let editedHere: { wid: string | null; at: number } = { wid: null, at: 0 }
let openedHere: { wid: string | null; at: number } = { wid: null, at: 0 }
let applyingWatch = false
export function notePhoneEdit (wid: string | null | undefined, now: number = Date.now()): void { if (wid && !applyingWatch) editedHere = { wid, at: now } }
export function notePhoneOpen (wid: string | null | undefined, now: number = Date.now()): void { if (wid) openedHere = { wid, at: now } }
/** The newest set ticked in the running workout (either side's tick counts), else 0. */
export function lastTickIn (A: LiveWorkout | null | undefined): number {
  let last = 0
  for (const e of A?.entries || []) for (const s of e?.sets || []) { const at = num(s?.at); if (at && (s.done || s.sides?.L?.done || s.sides?.R?.done) && at > last) last = at }
  return last
}
/** When the running workout was last worked on here: a set ticked or an edit made. */
export function phoneWorkedAt (A: LiveWorkout | null | undefined): number {
  if (!A) return 0
  return Math.max(lastTickIn(A), editedHere.wid === A.id ? editedHere.at : 0)
}
/** What the watch hears: the above, or the app opened with the workout on screen, whichever is later. */
export function phoneActiveAt (A: LiveWorkout | null | undefined): number {
  if (!A) return 0
  return Math.max(phoneWorkedAt(A), openedHere.wid === A.id ? openedHere.at : 0)
}
/**
 * Whether a finish from the watch is stale: the phone has logged the workout past the moment the
 * watch ended it (its `at`, the last set the watch knew of for an idle finish), or, for an idle
 * finish (`idle: true`), the phone was worked on in the last 20 minutes. The phone keeps the
 * workout running then, and for any idle finish of a workout paused here. A watch built before
 * `idle` existed sends an idle finish at its last set, which the first rule catches too.
 */
export function staleWatchFinish (A: LiveWorkout | null | undefined, ev: WatchEvent | null | undefined, now: number = Date.now()): boolean {
  // Paused here on purpose (#1449): never forgotten, even by a watch that missed the pause.
  if (ev?.idle === true && num(A?.pausedAt)) return true
  const worked = phoneWorkedAt(A)
  if (!worked) return false
  const at = num(ev?.at)
  if (at && worked > at + CLOCK_SLACK_MS) return true
  // Ended because the lifter left the gym, which this phone saw too, after the last work here: not stale.
  if (ev?.idle === true && ev?.left === true && A!.id) {
    const left = num(readForgottenState(A!.id)?.leftAt)
    if (left && worked <= left) return false
  }
  return ev?.idle === true && now - worked < IDLE_GUARD_MS
}

function staleSavedWatchFinish (w: LiveWorkout, ev: WatchEvent | null | undefined): boolean {
  const at = num(ev?.at)
  if (at == null) return ev?.idle === true
  const start = num(w.start)
  if (start != null && start > 0 && at < start) return true
  const worked = lastTickIn(w)
  if (worked > at + CLOCK_SLACK_MS) return true
  const end = num(w.end)
  if (ev?.idle === true && end != null && end > at + CLOCK_SLACK_MS) return true
  return false
}

/**
 * The running workout's animations for the watch, from what this phone itself shows for each
 * exercise: the smallest downloaded animation pack of the figure (240 px, `packId` + `drawing`, read
 * through Background Assets on the phone) when there is one, else the app's built-in clip (`path` inside the app package:
 * the 180 px animated WebP of the store build, an MP4 loop in other builds). The native side makes
 * each into a small GIF and sends it as a file; the watch deletes them when the workout ends.
 * Each also names the exercise's 180 px still of the same figure in the app package (`still`): a
 * Wear OS watch gets that for its Overview, and for its set page the built-in clip (`wear`) when
 * it is a 180 px animated WebP: the Plus and HD APKs keep bigger ones at the same path, and only
 * 180 px may leave the package (the media licence). Nothing is ever fetched.
 */
export const WATCH_PACK_PX = 240
// A file inside the app package: relative, no way out of it, and of the expected kind.
const inPackage = (p: unknown, kind: RegExp): p is string => typeof p === 'string' && kind.test(p) && !/^[a-z]+:|^\//i.test(p) && !p.includes('..')
// The built-in clip a Wear OS watch may get: an animated WebP of a 180 px build only.
export const wearClip = (path: unknown, builtin: number = BUILTIN_PX): boolean => builtin === 180 && inPackage(path, /\.webp$/i)
export function clipsFor (S: WatchProfile | null | undefined, packs: Record<string, { state?: string } | undefined> = animPacks().packs || {}): WatchClip[] {
  const A = S && S.active
  if (!A || !Array.isArray(A.entries)) return []
  const figure = figureOf(S)
  const pid = packId(WATCH_PACK_PX, figure)
  const pack = packs[pid] && packs[pid].state === 'ready' ? pid : null
  const out: WatchClip[] = [], seen = new Set<string>()
  for (const e of A.entries) {
    const ex = e && EXIDX[e.id]
    if (!ex || seen.has(e.id) || !ex.gif) continue
    seen.add(e.id)
    const s = imgSrc(ex, figure)
    const still = inPackage(s, /\.(webp|jpe?g|png)$/i) ? { still: s } : {}
    const drawing = packDrawingId(ex, figure)
    const path = gifSrc(ex, figure)
    const wear = wearClip(path) ? { wear: path } : {}
    // a pack's files are read through Background Assets on the phone, never by a path
    if (pack && drawing && /^[A-Za-z0-9_-]+$/.test(drawing)) { out.push({ exId: e.id, packId: pack, drawing, ...still, ...wear }); continue }
    if (!inPackage(path, /\.(webp|mp4|gif)$/i)) continue
    out.push({ exId: e.id, path, ...still, ...wear })
  }
  return out
}

/* ---------- applying the watch's events ---------- */

// A run that stopped for something that settles by itself in a moment (an action that threw
// because its screen was between two workouts): drainWatchEvents drains once more shortly (RERUN_MS).
let rerunSoon = false
let rerunDelayMs: number | null = null
export const RERUN_MS = 250
export const STORAGE_RETRY_BASE_MS = 1000
export const STORAGE_RETRY_MAX_MS = 60_000
// How often an event's action threw (this run of the page).
const failedTries = new Map<string, number>()
const storageRetry = new Map<string, { tries: number; nextAt: number }>()
export const POISON_TRIES = 3
let handlers: WatchScreenActions | null = null      // the workout screen's: setDone, finish, discard
let appHandlers: WatchAppActions | null = null   // the app's: start
const readList = (key: string): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(key) as string); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } }
const pendingFinishDecisions = new Map<string, { accepted: boolean; wid: string | null; idleKept?: boolean }>()
const WATCH_HR_SERIES_MAX = 150
const watchHrSeries = new Map<string, { samples: [number, number][]; n: number; sum: number | null; max: number | null }>()
const WATCH_FINISH_IDS_MAX = 8
const acceptedFinishesMem = new Map<string, string>()
const rejectedFinishesMem = new Set<string>()
const rememberAcceptedMem = (finishId: string | null | undefined, wid: string | null | undefined): void => {
  if (!finishId || !wid) return
  acceptedFinishesMem.delete(finishId)
  acceptedFinishesMem.set(finishId, wid)
  while (acceptedFinishesMem.size > FINISH_OUTCOMES_MAX) {
    const oldest = acceptedFinishesMem.keys().next().value
    if (oldest === undefined) break
    acceptedFinishesMem.delete(oldest)
  }
}
const rememberRejectedMem = (id: string): void => {
  rejectedFinishesMem.delete(id)
  rejectedFinishesMem.add(id)
  while (rejectedFinishesMem.size > FINISH_OUTCOMES_MAX) {
    const oldest = rejectedFinishesMem.values().next().value
    if (oldest === undefined) break
    rejectedFinishesMem.delete(oldest)
  }
}
const workoutHasAcceptedFinish = (w: LiveWorkout | null | undefined, finishId: string | null | undefined, wid?: string | null): boolean =>
  Boolean(w && finishId && (!wid || w.id === wid) && Array.isArray(w.watchFinishIds) && w.watchFinishIds.includes(finishId))
const recordWorkoutFinishIn = (s: WatchProfile, wid: string | null | undefined, finishId: string | null | undefined): boolean => {
  if (!wid || !finishId || !Array.isArray(s?.workouts)) return false
  const w = s.workouts.find(x => x && x.id === wid)
  if (!w) return false
  const cur = Array.isArray(w.watchFinishIds) ? w.watchFinishIds.filter((x): x is string => typeof x === 'string' && !!x) : []
  if (cur.includes(finishId)) return false
  w.watchFinishIds = [...cur, finishId].slice(-WATCH_FINISH_IDS_MAX)
  stampWorkout(w, Math.max(Date.now(), (Number(w._ts) || 0) + 1))
  return true
}
const linkAcceptedFinishInWorkout = (
  finishId: string | null | undefined,
  wid: string | null | undefined,
  getState: () => { S?: WatchProfile | null } | null | undefined,
): boolean => {
  if (!finishId || !wid) return false
  if (workoutHasAcceptedFinish(targetWorkoutForHr(getState()?.S, wid), finishId, wid)) return true
  appHandlers?.edit?.(s => recordWorkoutFinishIn(s, wid, finishId))
  return workoutHasAcceptedFinish(targetWorkoutForHr(getState()?.S, wid), finishId, wid)
}
const WATCH_FINISHES_FILE = 'opengym-watch-finishes.json'
let watchFinishesLoaded = false
let watchFinishesFileOk = false
let watchFinishesLoadP: Promise<boolean> | null = null
const acceptedFinishesFile = new Map<string, string>()
const rejectedFinishesFile = new Set<string>()
const ensureWatchFinishesLoaded = async (): Promise<boolean> => {
  if (!MOBILE) return true
  if (watchFinishesLoaded) return watchFinishesFileOk
  if (watchFinishesLoadP) return watchFinishesLoadP
  watchFinishesLoadP = (async () => {
    const r = await readJsonFileResult(WATCH_FINISHES_FILE)
    if (r.status === 'ok') {
      acceptedFinishesFile.clear()
      rejectedFinishesFile.clear()
      const data = r.data && typeof r.data === 'object' ? r.data as { accepted?: unknown; rejected?: unknown } : {}
      if (Array.isArray(data.accepted)) {
        for (const item of data.accepted) {
          if (Array.isArray(item) && typeof item[0] === 'string' && item[0] && typeof item[1] === 'string' && item[1]) {
            acceptedFinishesFile.set(item[0], item[1])
          }
        }
      }
      if (Array.isArray(data.rejected)) {
        for (const item of data.rejected) if (typeof item === 'string' && item) rejectedFinishesFile.add(item)
      }
      watchFinishesLoaded = true
      watchFinishesFileOk = true
      return true
    }
    if (r.status === 'missing') {
      watchFinishesLoaded = true
      watchFinishesFileOk = true
      return true
    }
    watchFinishesLoaded = false
    watchFinishesFileOk = false
    return false
  })().finally(() => { watchFinishesLoadP = null })
  return watchFinishesLoadP
}
const capAcceptedEntries = <T extends string | null>(
  entries: [string, T][],
  finishId: string,
  wid: T,
  S: WatchProfile | null | undefined,
): [string, T][] => {
  const keptWids = new Set<string>()
  if (S?.active && S.active.editingWorkoutId == null && S.active.id) keptWids.add(S.active.id)
  if (Array.isArray(S?.workouts)) {
    for (const w of S!.workouts) if (w?.id) keptWids.add(w.id)
  }
  const existing = entries.filter(([id]) => id !== finishId)
  existing.push([finishId, wid])
  const pinnedIndices: number[] = []
  const unpinnedIndices: number[] = []
  existing.forEach(([, entryWid], idx) => {
    if (entryWid && keptWids.has(entryWid)) pinnedIndices.push(idx)
    else unpinnedIndices.push(idx)
  })
  const keptPinned = new Set(pinnedIndices.slice(-FINISH_OUTCOMES_MAX))
  const unpinnedBudget = Math.max(0, FINISH_OUTCOMES_MAX - keptPinned.size)
  const keptUnpinned = new Set(unpinnedBudget > 0 ? unpinnedIndices.slice(-unpinnedBudget) : [])
  return existing.filter((_, idx) => keptPinned.has(idx) || keptUnpinned.has(idx))
}
const workoutHrSourceState = (ev: WatchEvent): 'allowed' | 'unverified' | 'denied' => {
  const src = typeof ev._src === 'string' && ev._src ? ev._src : null
  if (src === 'wear') return 'allowed'
  if (src != null) return 'denied'
  return MOBILE ? 'unverified' : 'allowed'
}
const isAllowedWorkoutHrSource = (ev: WatchEvent): boolean => workoutHrSourceState(ev) === 'allowed'
const watchSyncEnabled = (S: WatchProfile | null | undefined): boolean => (S ? isOn(S, 'watch') : true) && readWatchPrefs().enabled
const readAcceptedEntries = (): [string, string | null][] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ACCEPTED_FINISHES_KEY) as string)
    if (!Array.isArray(v)) return []
    const out: [string, string | null][] = []
    for (const item of v) {
      if (typeof item === 'string' && item) out.push([item, null])
      else if (Array.isArray(item) && typeof item[0] === 'string' && item[0]) {
        out.push([item[0], typeof item[1] === 'string' && item[1] ? item[1] : null])
      }
    }
    return out
  } catch { return [] }
}
const readRejectedFinishes = () => readList(REJECTED_FINISHES_KEY)
const isAcceptedFinish = (id: string | null | undefined, wid: string | null | undefined, target?: LiveWorkout | null): boolean => {
  if (!id || !wid) return false
  if (workoutHasAcceptedFinish(target, id, wid)) return true
  if (acceptedFinishesFile.get(id) === wid) return true
  if (acceptedFinishesMem.get(id) === wid) return true
  return readAcceptedEntries().some(([entryId, entryWid]) => entryId === id && entryWid === wid)
}
const isAcceptedFinishForOtherWorkout = (id: string | null | undefined, wid: string | null | undefined): boolean => {
  if (!id || !wid) return false
  const fileWid = acceptedFinishesFile.get(id)
  if (fileWid && fileWid !== wid) return true
  const memWid = acceptedFinishesMem.get(id)
  if (memWid && memWid !== wid) return true
  return readAcceptedEntries().some(([entryId, entryWid]) => entryId === id && entryWid != null && entryWid !== wid)
}
const isRejectedFinish = (id: string): boolean => rejectedFinishesFile.has(id) || rejectedFinishesMem.has(id) || readRejectedFinishes().includes(id)
const noteAcceptedFinish = (finishId: string | null | undefined, wid: string | null | undefined, S: WatchProfile | null | undefined): boolean => {
  if (!finishId) return true
  const next = capAcceptedEntries(readAcceptedEntries(), finishId, typeof wid === 'string' && wid ? wid : null, S)
  const serialized = next.map(([id, entryWid]) => (entryWid ? [id, entryWid] : id))
  try {
    localStorage.setItem(ACCEPTED_FINISHES_KEY, JSON.stringify(serialized))
    return true
  } catch {
    return false
  }
}
const noteAcceptedFinishFile = async (finishId: string | null | undefined, wid: string | null | undefined, S: WatchProfile | null | undefined): Promise<boolean> => {
  if (!MOBILE || !finishId || !wid) return false
  if (!(await ensureWatchFinishesLoaded())) return false
  const nextAccepted = capAcceptedEntries([...acceptedFinishesFile.entries()], finishId, wid, S)
  const ok = await writeJsonFile(WATCH_FINISHES_FILE, { accepted: nextAccepted, rejected: [...rejectedFinishesFile] })
  if (ok) {
    acceptedFinishesFile.clear()
    for (const [id, entryWid] of nextAccepted) acceptedFinishesFile.set(id, entryWid)
  }
  return ok
}
const noteRejectedFinishFile = async (finishId: string | null | undefined): Promise<boolean> => {
  if (!MOBILE || !finishId) return false
  if (!(await ensureWatchFinishesLoaded())) return false
  const nextRejected = [...[...rejectedFinishesFile].filter(x => x !== finishId), finishId].slice(-FINISH_OUTCOMES_MAX)
  const ok = await writeJsonFile(WATCH_FINISHES_FILE, { accepted: [...acceptedFinishesFile.entries()], rejected: nextRejected })
  if (ok) {
    rejectedFinishesFile.clear()
    for (const id of nextRejected) rejectedFinishesFile.add(id)
  }
  return ok
}
const persistAcceptedFinishSync = (
  finishId: string | null | undefined,
  wid: string | null | undefined,
  getState: () => { S?: WatchProfile | null } | null | undefined,
): boolean => {
  if (!finishId) return true
  linkAcceptedFinishInWorkout(finishId, wid, getState)
  return noteAcceptedFinish(finishId, wid, getState()?.S)
}
const persistAcceptedDecisionAsync = async (
  finishId: string | null | undefined,
  wid: string | null | undefined,
  getState: () => { S?: WatchProfile | null } | null | undefined,
): Promise<boolean> => {
  if (!finishId) return true
  const lsOk = noteAcceptedFinish(finishId, wid, getState()?.S)
  const fileOk = MOBILE ? await noteAcceptedFinishFile(finishId, wid, getState()?.S) : false
  if (lsOk || fileOk) {
    if (!lsOk && wid) rememberAcceptedMem(finishId, wid)
    return true
  }
  return false
}
const noteRejectedFinish = (finishId: string | null | undefined): boolean => {
  if (!finishId) return true
  const next = [...readList(REJECTED_FINISHES_KEY).filter(x => x !== finishId), finishId].slice(-FINISH_OUTCOMES_MAX)
  try {
    localStorage.setItem(REJECTED_FINISHES_KEY, JSON.stringify(next))
    return true
  } catch {
    return false
  }
}
const persistRejectedFinishAsync = async (finishId: string | null | undefined): Promise<boolean> => {
  if (!finishId) return true
  const lsOk = noteRejectedFinish(finishId)
  const fileOk = MOBILE ? await noteRejectedFinishFile(finishId) : false
  if (lsOk || fileOk) {
    if (!lsOk) rememberRejectedMem(finishId)
    return true
  }
  return false
}
const PENDING_HR_FINISHES_KEY = 'gym_watch_pending_hr_finishes'
const pendingHrFinishesMem = new Map<string, [string | null, string]>()
const readPendingHrFinishes = (): Record<string, [string | null, string]> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PENDING_HR_FINISHES_KEY) as string)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Record<string, [string | null, string]> = {}
    for (const [k, entry] of Object.entries(v)) {
      if (Array.isArray(entry) && (entry[0] === null || (typeof entry[0] === 'string' && entry[0])) && typeof entry[1] === 'string' && entry[1]) {
        out[k] = [entry[0] === null ? null : entry[0], entry[1]]
      }
    }
    return out
  } catch { return {} }
}
const notePendingSavedHr = (hrId: string | null | undefined, finishId: string | null | undefined, wid: string | null | undefined): void => {
  if (!hrId || !wid) return
  const pending: [string | null, string] = [finishId || null, wid]
  pendingHrFinishesMem.set(hrId, pending)
  const next = { ...readPendingHrFinishes(), [hrId]: pending }
  try { localStorage.setItem(PENDING_HR_FINISHES_KEY, JSON.stringify(next)) } catch { /* in-memory pin still holds */ }
}
const notePendingHrFinish = (hrId: string | null | undefined, finishId: string | null | undefined, wid: string | null | undefined): void => {
  if (!finishId) return
  notePendingSavedHr(hrId, finishId, wid)
}
const hasPendingHrFinish = (hrId: string | null | undefined, finishId: string | null | undefined, wid: string | null | undefined): boolean => {
  if (!hrId || !finishId || !wid) return false
  const mem = pendingHrFinishesMem.get(hrId)
  if (mem && mem[0] === finishId && mem[1] === wid) return true
  const stored = readPendingHrFinishes()[hrId]
  return Boolean(stored && stored[0] === finishId && stored[1] === wid)
}
const hasPendingSavedHr = (hrId: string | null | undefined, wid: string | null | undefined): boolean => {
  if (!hrId || !wid) return false
  const mem = pendingHrFinishesMem.get(hrId)
  if (mem && mem[1] === wid) return true
  return readPendingHrFinishes()[hrId]?.[1] === wid
}
const clearPendingHrFinish = (hrId: string | null | undefined): void => {
  if (!hrId) return
  pendingHrFinishesMem.delete(hrId)
  const cur = readPendingHrFinishes()
  if (!Object.prototype.hasOwnProperty.call(cur, hrId)) return
  delete cur[hrId]
  try {
    if (Object.keys(cur).length) localStorage.setItem(PENDING_HR_FINISHES_KEY, JSON.stringify(cur))
    else localStorage.removeItem(PENDING_HR_FINISHES_KEY)
  } catch { /* best-effort */ }
}
const pendingFinishIdOf = (ev: WatchEvent, fallbackId?: string | null): string | null =>
  (typeof ev.finishId === 'string' && ev.finishId ? ev.finishId : fallbackId || null)
const readApplied = () => readList(APPLIED_KEY)
const writeApplied = (ids: string[]): void => { try { localStorage.setItem(APPLIED_KEY, JSON.stringify(ids.slice(-APPLIED_MAX))) } catch { /* the queue's ack is what counts */ } }
const readSeen = () => readList(SEEN_KEY)
const noteSeen = (seen: string[], wid: string | null | undefined): void => {
  if (!wid || seen.includes(wid)) return
  seen.push(wid)
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-SEEN_MAX))) } catch { /* only a guard */ }
}
/** The ids of the events applied here lately, newest last: the watch's outbox lets go of them. */
export function ackedIds (max: number = ACKED_MAX): string[] { return readApplied().slice(-max) }

/**
 * The events in the order the watch made them: those that carry the watch's `seq` are sorted by it
 * among themselves (they can arrive out of order: a fast message overtaking a queued transfer), the
 * others keep their places.
 */
export function inWatchOrder<E extends { seq?: unknown } | null | undefined> (events: E[]): E[] {
  const at: number[] = [], withSeq: E[] = []
  events.forEach((ev, i) => { if (num(ev?.seq) != null) { at.push(i); withSeq.push(ev) } })
  if (withSeq.length < 2) return events
  withSeq.sort((a, b) => num(a!.seq)! - num(b!.seq)!)
  const out = events.slice()
  at.forEach((i, k) => { out[i] = withSeq[k]! })
  return out
}

// A tick as the fields of a set, for a set that is written directly (a saved workout's, or a row
// the running workout had to be given): what the workout screen's own tick would have put there.
function tickFields (ev: WatchEvent): TickFields {
  const fields: TickFields = { done: true, ...(num(ev.w) != null ? { w: num(ev.w) } : {}), ...(num(ev.r) != null ? { r: num(ev.r) } : {}), ...(num(ev.sec) != null ? { sec: num(ev.sec) } : {}), ...(num(ev.at) ? { at: num(ev.at) } : {}), ...effortFrom(ev) }
  const hr = sanitizeHr(ev.hr)
  if (hr) fields.hr = hr
  return fields
}
const whereOf = (ev: WatchEvent, wid: string | null | undefined = ev.wid): SetWhere => ({ wid, exId: ev.exId, entryIdx: ev.entryIdx, setIdx: ev.setIdx, ...(sideOf(ev.side) ? { side: sideOf(ev.side) } : {}), ...(sidOk(ev.sid) ? { sid: ev.sid } : {}) })

/** The entry an event means: by position when it still holds that exercise, else by the exercise. */
function entryIndexOf (A: LiveWorkout, ev: WatchEvent): number {
  // entryIdx can be missing: no entry at undefined
  if (A.entries[ev.entryIdx!] && A.entries[ev.entryIdx!]!.id === ev.exId) return ev.entryIdx!
  return A.entries.findIndex(e => e.id === ev.exId)
}

/**
 * The row an event means in the running workout: [entry, set], or null when it has none. By the
 * set's id when the event has one (#1162: wherever the row is now, also in the second copy of an
 * exercise that is in the workout twice); a row with that id that is gone is no other row. Else
 * by position, as watches without ids name it.
 */
function rowOf (A: LiveWorkout, ev: WatchEvent): [number, number] | null {
  if (sidOk(ev.sid)) return rowBySid(A, ev.sid)
  const idx = entryIndexOf(A, ev)
  return idx >= 0 && A.entries[idx]!.sets?.[ev.setIdx!] ? [idx, ev.setIdx!] : null
}

/** The most of the workout's note the watch carries and sends (the snapshot stays small; the phone's own limit is NOTE_MAX). */
export const WATCH_NOTE_MAX = 280

/**
 * The watch's `workoutNote` onto the running workout. The note is only replaced when the phone's is still
 * the one the watch last saw (`was`, '' for none): the phone wins a clash, and a phone note longer than
 * the watch carries never matches, so the wrist cannot cut it. Cleaned as the session note sheet does.
 */
export function setWatchNote (s: WatchProfile | null | undefined, ev: WatchEvent | null | undefined): boolean {
  const A = s?.active
  if (!A || A.editingWorkoutId || ev?.wid !== A.id || typeof ev.note !== 'string') return false
  if ((A.note || '') !== (typeof ev!.was === 'string' ? ev!.was : '')) return false
  const text = (ev!.note as string).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, WATCH_NOTE_MAX)
  if (text) A.note = text; else delete A.note
  return true
}

/**
 * A set the watch added (#1139, #1185: its set menu), with the id the watch gave it: a row like the
 * last one of that exercise, after the row named `after` (an id) or at the end, with the numbers
 * the watch gave. Once only: a row with that id already there is left as it is. Returns whether
 * the workout changed.
 */
export function addWatchSet (s: WatchProfile | null | undefined, ev: WatchEvent | null | undefined): boolean {
  const A = s?.active
  if (!A || !Array.isArray(A.entries) || A.editingWorkoutId || !sidOk(ev?.sid) || rowBySid(A, ev!.sid)) return false
  const after = rowBySid(A, ev!.after)
  const idx = after ? after[0] : entryIndexOf(A, ev!)
  const e = idx >= 0 ? A.entries[idx] : null
  if (!e) return false
  if (!Array.isArray(e.sets)) e.sets = []
  const at = after ? after[1] + 1 : e.sets.length
  if (e.sets.length >= 100) return false
  const row: LiveSetRow = { ...rowLike(e.sets[Math.min(at, e.sets.length) - 1] || e.sets[e.sets.length - 1]), sid: ev!.sid as string }
  if (num(ev!.w) != null) row.w = storedWeight(s, e.id, num(ev!.w), row.w)
  if (num(ev!.r) != null) row.r = num(ev!.r)
  if (num(ev!.sec) != null) row.sec = num(ev!.sec)
  e.sets.splice(at, 0, row)
  return true
}

/**
 * A set the watch took out (its set menu), by its id. A set that is done is never taken out from
 * the wrist (what was logged stays), nor one that is gone already. Returns whether it changed.
 */
export function removeWatchSet (s: WatchProfile | null | undefined, ev: WatchEvent | null | undefined): boolean {
  const A = s?.active
  if (!A || A.editingWorkoutId) return false
  const hit = rowBySid(A, ev?.sid)
  if (!hit) return false
  const sets = A.entries[hit[0]]!.sets
  const row = sets[hit[1]]!
  if (row.done || row.sides?.L?.done || row.sides?.R?.done || sets.length <= 1) return false
  sets.splice(hit[1], 1)
  return true
}

/* ---------- which workouts the watch has (lib/phone-workout.js) ---------- */

// Workouts the watch said it runs: it sent a heart rate for them, or anything at all about them
// while its Apple Health is on (its workout session then runs). The iPhone's own session (#818)
// leaves those to the watch, so Apple Health gets one workout, not two.
const claimedByWatch = new Set<string>()
const claimListeners = new Set<(wid: string) => void>()
/** Whether the watch runs this workout's session (as far as its events tell). */
export const watchClaimed = (wid: string | null | undefined): boolean => !!wid && (claimedByWatch.has(wid!) || (startedOnWatch.has(wid!) && readWatchStatus()?.health === 'on'))
export function onWatchClaim (fn: (wid: string) => void): () => boolean { claimListeners.add(fn); return () => claimListeners.delete(fn) }
function claim (ev: WatchEvent): void {
  const wid = typeof ev.wid === 'string' && ev.wid ? ev.wid : null
  if (!wid || claimedByWatch.has(wid)) return
  const measured = !!(sanitizeHr(ev.hr) || sanitizeHr(ev.restHr))
  if (!measured && readWatchStatus()?.health !== 'on') return
  claimedByWatch.add(wid)
  for (const fn of claimListeners) { try { fn(wid) } catch { /* a listener's problem */ } }
}

/**
 * Applies the events not applied yet, in order. Returns the ids that are done with: applied now,
 * applied before, or about a workout that is not running any more. An event whose actions are not
 * there yet (a set before the workout screen is open) stops the run: it and everything after it
 * stay queued, in order, for the next drain.
 *
 *   start   { routineIds, wid, at }  the app starts that session with the watch's id and start
 *   setDone { wid, exId, entryIdx, setIdx, w, r, at, rpe?|rir? }   the workout screen's own tick
 *   finish  { wid, at, idle?, kcal? } the workout screen's own Finish and save; not when it is stale.
 *                                    kcal: the calories a Wear OS watch measured (Health Connect, #724)
 *                                    (staleWatchFinish: the phone logged it after `at`, #904)
 *            idle: ended as forgotten, saved ending at `at` (last set + rest) and offered for
 *            Reopen; `left: true` when the watch ended it because the phone left the gym
 *   discard { wid, at }              the workout screen's own Discard (confirmed on the watch)
 *   stillHere { wid, at }            "Keep going" on the watch's "Still training?" (1.4.5)
 *   setHr   { wid, exId, entryIdx, setIdx, hr?, restHr?, at? }   heart rate on a set (lib/heart-rate.js)
 *   workoutNote { wid, note, was, at }   the running workout's note from the watch's Overview (setWatchNote)
 *
 * A tick for a workout already saved (finished on the phone while the watch was away) is written
 * into that saved workout, stamped so the next sync keeps it. A tick while the workout screen is
 * not open opens it (appHandlers.openWorkout), and the queue drains once it is there. Of two
 * changes of the same set, the later one (`at`) wins.
 */
// The events about one workout: they wait for a watch-started workout's start, and they tell that
// the watch runs that workout.
const WORKOUT_EVENTS = ['setDone', 'setHr', 'workoutHr', 'finish', 'discard', 'rest', 'addSet', 'removeSet', 'workoutNote']
type FinishArgs = { end?: number; auto?: 'left' | 'idle'; kcal?: number }
type RunOutcome =
  | { kind: 'skip' }
  | { kind: 'already'; id: string }
  | { kind: 'break' }
  | { kind: 'done'; ev: WatchEvent; alsoDone?: WatchEvent[] }
  | { kind: 'pending'; ev: WatchEvent; promise: Promise<unknown> }
  | { kind: 'storageRetry'; ev: WatchEvent }
  | { kind: 'workoutHr'; ev: WatchEvent; target: LiveWorkout; savedTarget: boolean }
  | { kind: 'rejectFinish'; ev: WatchEvent; alsoDone?: WatchEvent[]; targetWid: string | null; notifyIdleKept?: boolean }
  | { kind: 'finishWithHr'; ev: WatchEvent; hrEvents: WatchEvent[]; finishArgs: FinishArgs; targetWid: string | null; saveWorkout: boolean }
  | { kind: 'error'; ev: WatchEvent }

function finishEvent (ev: WatchEvent, applied: string[], done: string[], now: number): void {
  // Applied, or meaningless now (another workout, a set that is gone): either way it is done.
  storageRetry.delete(ev.id)
  clearPendingHrFinish(ev.id)
  applied.push(ev.id)
  done.push(ev.id)
  // The watch was heard from then (Settings → Apple Watch / Wear OS watch: "Last heard", #1151).
  if (num(ev.at)) noteWatchHeard(num(ev.at), now)
}

function handleEventError (ev: WatchEvent, applied: string[], done: string[], now: number): boolean {
  const n = (failedTries.get(ev.id) || 0) + 1
  failedTries.set(ev.id, n)
  if (n < POISON_TRIES) { rerunSoon = true; return true }
  finishEvent(ev, applied, done, now)
  return false
}

// A valid HR event whose samples did not persist (temporary storage failure) stays unacknowledged
// and backs off retries on the next pass; unrelated events carry on, and it never counts toward POISON_TRIES.
function isStorageBackedOff (ev: WatchEvent, now: number): boolean {
  const retry = storageRetry.get(ev.id)
  if (!retry || now >= retry.nextAt) return false
  const rem = Math.max(1, retry.nextAt - now)
  rerunDelayMs = rerunDelayMs == null ? rem : Math.min(rerunDelayMs, rem)
  return true
}

function holdEventForRetry (ev: WatchEvent, now: number): void {
  const tries = (storageRetry.get(ev.id)?.tries || 0) + 1
  const delay = Math.min(STORAGE_RETRY_BASE_MS * Math.pow(2, tries - 1), STORAGE_RETRY_MAX_MS)
  storageRetry.set(ev.id, { tries, nextAt: now + delay })
  rerunDelayMs = rerunDelayMs == null ? delay : Math.min(rerunDelayMs, delay)
}

function savedWorkoutForHr (S: WatchProfile | null | undefined, wid: string | null | undefined): LiveWorkout | null {
  if (!S || !wid || !Array.isArray(S.workouts)) return null
  return S.workouts.find(x => x && x.id === wid) ?? null
}

function targetWorkoutForHr (S: WatchProfile | null | undefined, wid: string | null | undefined): LiveWorkout | null {
  const saved = savedWorkoutForHr(S, wid)
  if (saved) return saved
  if (S?.active && S.active.editingWorkoutId == null && S.active.id === wid) return S.active
  return null
}

function invokeFinish (
  targetWid: string | null | undefined,
  finishArgs: FinishArgs,
  getState: () => { S?: WatchProfile | null } | null | undefined,
): boolean {
  const curA = getState()?.S?.active
  if (!curA || curA.editingWorkoutId || (targetWid && curA.id !== targetWid)) return false
  const ret = handlers!.finish(finishArgs)
  if (ret === false) return false
  if (ret === true) return true
  const afterS = getState()?.S
  if (targetWid) {
    return Boolean(Array.isArray(afterS?.workouts) && afterS.workouts.some(w => w && w.id === targetWid))
  }
  return !afterS?.active
}

function applyWorkoutHrEvent (ev: WatchEvent, target: LiveWorkout | null = null): RunOutcome {
  const wid = typeof ev.wid === 'string' && ev.wid ? ev.wid : null
  const hr = sanitizeHr(ev.hr) as { avg: number; max: number } | null
  const ranged = rangedSamples(ev.samples)
  const rawHr = ev.hr && typeof ev.hr === 'object' ? ev.hr as { n?: unknown } : null
  const start = num(target?.start)
  const pausedAt = num(target?.pausedAt)
  const end = num(target?.end) ?? (pausedAt != null && pausedAt > 0 ? pausedAt : null)
  const hasWindow = start != null && start > 0 && end != null && end >= start
  let samples: [number, number][] = ranged.map(([t, bpm]) => [t, bpm])
  let nextHr: { avg: number; max: number; src: 'watch'; n: number } | null = null
  if (hasWindow && ranged.length) {
    samples = samplesInWindow(ranged, start!, end!)
    if (!samples.length) return { kind: 'done', ev }
    const agg = hrAggregateFrom(ranged, samples, ev.hr)
    if (agg) {
      const n = Math.max(agg.n || 0, samples.length)
      nextHr = { avg: agg.avg, max: agg.max, src: 'watch', n }
    }
  } else {
    const n = Math.max(Math.round(num(rawHr?.n) || 0), samples.length)
    if (hr) nextHr = { ...hr, src: 'watch', n }
  }
  const n = nextHr ? nextHr.n : Math.max(Math.round(num(rawHr?.n) || 0), samples.length)
  if (wid && (nextHr || samples.length)) {
    if (!appHandlers) return { kind: 'break' }
    const res = appHandlers.workoutHr?.({ wid, hr: nextHr, samples, n })
    if (res && typeof (res as PromiseLike<unknown>).then === 'function') {
      return { kind: 'pending', ev, promise: Promise.resolve(res) }
    }
  }
  return { kind: 'done', ev }
}

function finishArgsOf (ev: WatchEvent, now: number): FinishArgs {
  const kcal = (num(ev.kcal) ?? 0) > 0 ? { kcal: num(ev.kcal)! } : {}
  if (ev.idle === true && num(ev.at)) return { end: num(ev.at)!, auto: ev.left === true ? 'left' : 'idle', ...kcal }
  // Finish tapped at the wrist: the workout ended then, not when the phone hears of it (a
  // workout done with the phone in the locker, merged an hour later).
  if (num(ev.at) && num(ev.at)! < now) return { end: num(ev.at)!, ...kcal }
  return kcal
}

function runEvent (
  raw: WatchEvent | null | undefined,
  getState: () => { S?: WatchProfile | null } | null | undefined,
  applied: string[],
  seen: string[],
  startWaits: Set<string | null | undefined>,
  waited: Set<string>,
  batchFinishes: WatchEvent[],
  pendingFinishHr: Map<string, WatchEvent[]>,
  now: number,
  finishesLoadedOk: boolean = true,
): RunOutcome {
  if (!raw || typeof raw.id !== 'string') return { kind: 'skip' }
  // Its times on this phone's clock (the watch says how far off its own is).
  const ev = phoneClock(raw)
  // Applied before and sent again (the watch had not heard yet): named as the newest again, so the
  // next snapshot's `acked` carries it even when many came after it (a Garmin's list is short).
  if (applied.includes(ev.id)) return { kind: 'already', id: ev.id }
  const S = getState()?.S
  const A = S?.active
  const ours = A && Array.isArray(A.entries) && (!ev.wid || ev.wid === A.id)
  // A workout finished on the phone while the watch was away: its later ticks still count.
  const saved = !ours && ev.wid && Array.isArray(S?.workouts) ? S.workouts.find(w => w && w.id === ev.wid) : null
  const wid = typeof ev.wid === 'string' && ev.wid ? ev.wid : null
  const finishId = typeof ev.finishId === 'string' && ev.finishId ? ev.finishId : null
  const retainSavedHr = ev.type === 'workoutHr' && (hasPendingSavedHr(ev.id, wid) || Boolean(finishId && isAcceptedFinish(finishId, wid)))
  if (ours && wid) noteSeen(seen, wid)
  // A workout the watch started whose start has not got here yet (it overtook it, or the start is
  // still on its way): the event waits in the queue, unacknowledged, until it has. Not forever:
  // after two days (or for a workout this phone met and let go of) it is meaningless.
  // While its start is here and waiting (below: another workout runs on the phone), it waits
  // with it however old it is, a heart rate without a time of its own too.
  if (ev.type !== 'start' && wid && wid.startsWith('watch-') && !ours && !saved && WORKOUT_EVENTS.includes(ev.type) &&
      !seen.includes(wid) && !discardedFor(now).includes(wid) && (startWaits.has(wid) || (ev.type === 'setHr' && num(ev.at) == null) || (num(ev.at) && now - num(ev.at)! < DEFER_MAX_MS))) { waited.add(wid); return { kind: 'skip' } }
  // A copy of a start for a workout this phone already had (saved, discarded, or running) is
  // not a new workout: nothing starts again (no zombie session after a resend).
  const had = ev.type === 'start' && wid && (seen.includes(wid) || saved || discardedFor(now).includes(wid))
  // Started on the watch while another workout runs here: it waits (its sets with it) until that
  // one is saved or discarded, then starts, so what was logged at the wrist is never thrown away.
  // However long that takes: a workout left open on the phone for days (forgotten workouts
  // switched off) used to cost every workout done at the wrist meanwhile once two days had passed.
  if (ev.type === 'start' && !had && A && wid && A.id !== wid) return { kind: 'skip' }
  if (ev.type === 'start' || (WORKOUT_EVENTS.includes(ev.type) && (ev.type !== 'workoutHr' || (isAllowedWorkoutHrSource(ev) && (saved || watchSyncEnabled(S) || retainSavedHr))))) claim(ev)
  // An action that throws (a screen caught between two workouts, a state nobody foresaw) must
  // not stop the queue for good: the event is tried again on the next drains, and after
  // POISON_TRIES it is let go of, so the sets behind it still get through.
  // What the watch's events change in the workout is the watch's activity, not the phone's.
  applyingWatch = true
  try {
    if (ev.type === 'start') {
      if (!A && !had) {
        if (!appHandlers) return { kind: 'break' }
        // Started at the wrist: the watch app is open already, nothing to open there (startWatchSync).
        if (wid) startedOnWatch.add(wid)
        if (wid && waited.has(wid)) rerunSoon = true
        appHandlers.start(Array.isArray(ev.routineIds) ? ev.routineIds : [], { id: wid, start: num(ev.at), ...(okBw(ev.bw) ? { bw: num(ev.bw) } : {}) })
      }
      if (wid && (!A || A.id === wid)) noteSeen(seen, wid)
      // A workout already running on the phone is kept; one with the watch's id is this one.
    } else if (ev.type === 'setDone' && saved) {
      if (!appHandlers) return { kind: 'break' }
      appHandlers.patchSet(whereOf(ev), tickFields(ev), { ifNewer: num(ev.at) })
    } else if (ev.type === 'setDone' && ours) {
      if (!handlers) {
        // The tick is the workout screen's to apply: open it, and the queue drains when it binds.
        if (appHandlers?.openWorkout) appHandlers.openWorkout()
        return { kind: 'break' }
      }
      const hit = rowOf(A!, ev)
      // `restEnd`: the end of the rest the watch started for this set (0: none), for the phone's
      // to end with it (watchTickRest).
      if (hit) handlers.setDone(hit[0], hit[1], { w: num(ev.w), r: num(ev.r), at: num(ev.at), hr: sanitizeHr(ev.hr), ...extraOf(ev), ...(ev.restEnd === 0 || num(ev.restEnd) ? { restEnd: num(ev.restEnd) } : {}) })
      // The workout here has no such row: the exercise was taken out on the phone while the watch
      // logged it, a row was removed, or the watch started a routine the phone has changed (or
      // deleted) since the watch last heard. A set done at the wrist is never thrown away: the
      // workout gets the row with the set in it, in one change (ensureWatchSet), as a set for a
      // workout already saved does. Only an exercise this phone does not know is let go of.
      else if (!A!.editingWorkoutId && appHandlers?.ensureSet) {
        appHandlers.ensureSet(whereOf(ev, A!.id), tickFields(ev))
        // The rest the watch started for it is the phone's too, as for a set the screen ticks.
        if (uiRef && (ev.restEnd === 0 || num(ev.restEnd))) {
          const t = uiRef.getState().timer
          applyRestStep(uiRef, watchTickRest({ before: t, timer: t, at: num(ev.at), restEnd: num(ev.restEnd), restAt: restAtFor(A!.id), now }), { wid: A!.id, at: num(ev.at) || now })
        }
      }
    } else if (ev.type === 'rest' && ours) {
      // +15, −15 or Skip on the watch (`endsAt` the rest's new end, null for Skip): the phone's
      // rest follows when this is newer than its own last change, through the timer's own
      // actions (a Skip counts the next hold in, as the phone's own Skip does). Needs no screen.
      if (!uiRef) return { kind: 'break' }
      const at = num(ev.at) || now
      if (at > restAtFor(A!.id) && !A!.editingWorkoutId) {
        const end = num(ev.endsAt)
        applyRestStep(uiRef, end == null ? { skip: Math.min(at, now) } : end > now + 500 ? { align: end } : { end: true }, { wid: A!.id, at })
      }
    } else if ((ev.type === 'addSet' || ev.type === 'removeSet') && ours) {
      // The watch's set menu (#1139, #1185), by the set's id (#1162).
      if (!appHandlers?.edit) return { kind: 'break' }
      if (!A!.editingWorkoutId) appHandlers.edit(s => (ev.type === 'addSet' ? addWatchSet(s, ev) : removeWatchSet(s, ev)))
    } else if (ev.type === 'workoutNote' && ours) {
      // The Overview's "Add note": the running workout's own note (A.note), the phone's text wins a clash.
      if (!appHandlers?.edit) return { kind: 'break' }
      appHandlers.edit(s => setWatchNote(s, ev))
    } else if (ev.type === 'weighIn') {
      // The weigh-in the watch asks for before a workout it starts: a body weight entry on its
      // day, as the phone's own check-in makes one (today's replaces today's).
      if (okBw(ev.w)) {
        if (!appHandlers?.weighIn) return { kind: 'break' }
        appHandlers.weighIn({ w: num(ev.w), at: num(ev.at) || Date.now() })
      }
    } else if (ev.type === 'dailyForm') {
      // The daily check-in the watch asks before a workout it starts (#1535): stored on its day as
      // the phone's own check-in is, unless that day has one already. Nothing to store: done.
      const form = formFromWatch(ev)
      if (form) {
        if (!appHandlers?.dailyForm) return { kind: 'break' }
        appHandlers.dailyForm({ form, at: num(ev.at) || now })
      }
    } else if (ev.type === 'healthDeleted') {
      // The watch took its copies of deleted workouts out of Apple Health: the phone's own removal
      // (which kept retrying the ones it could not delete) runs again and now finds them gone.
      if (appHandlers?.healthDeleted) appHandlers.healthDeleted(Array.isArray(ev.ids) ? ev.ids.filter(x => typeof x === 'string') : [])
    } else if (ev.type === 'stillHere' && ours) {
      // "Keep going" on the watch's "Still training?" (forgotten workouts): the phone stops asking too.
      appHandlers?.stillHere?.(num(ev.at) || now)
    } else if (ev.type === 'watchStatus') {
      // What the watch says about itself, for Settings → Apple Watch. Never queued behind anything.
      // An older one that arrives late (a transfer overtaken by a message) does not undo a newer one.
      if (!(num(ev.at) && (num(readWatchStatus()?.at) ?? 0) > num(ev.at)!)) writeWatchStatus(ev)
    } else if (ev.type === 'setHr') {
      // The rest's heart rate comes once the rest is over, maybe after the workout was saved:
      // a field on that set, wherever the set is now. Nothing for a reading that does not hold up.
      const fields: TickFields = {}
      const hr = sanitizeHr(ev.hr), restHr = sanitizeHr(ev.restHr)
      if (hr) fields.hr = hr
      if (restHr) fields.restHr = restHr
      if (Object.keys(fields).length) {
        if (!appHandlers) return { kind: 'break' }
        appHandlers.patchSet({ wid: ev.wid, exId: ev.exId, entryIdx: ev.entryIdx, setIdx: ev.setIdx, ...(sidOk(ev.sid) ? { sid: ev.sid } : {}) }, fields)
      }
    } else if (ev.type === 'workoutHr') {
      // Session heart rate and 5-second averaged samples from the watch when a workout ends (#1370):
      // only verified Wear OS Data Layer events may alter session HR; finish-paired HR is staged
      // until its finish saves (or validates against an already-saved workout) so a rejected/unsaved
      // finish never promotes partial watch HR, while delayed HR for a phone-saved workout still lands.
      const hrSrc = workoutHrSourceState(ev)
      if (hrSrc === 'denied') return { kind: 'done', ev }
      if (!wid) return { kind: 'done', ev }
      const liveOurs = Boolean(ours && !A!.editingWorkoutId)
      const savedWorkout = !liveOurs && Array.isArray(S?.workouts) ? S!.workouts.find(w => w && w.id === wid) : null
      const target = liveOurs ? A : savedWorkout
      if (!target) return { kind: 'done', ev }
      if (!savedWorkout && !watchSyncEnabled(S) && !retainSavedHr) return { kind: 'done', ev }
      if (liveOurs && retainSavedHr && !finishId) return { kind: 'skip' }
      if (hrSrc === 'unverified') return { kind: 'skip' }
      if (finishId) {
        const pendingDecision = pendingFinishDecisions.get(finishId)
        if (pendingDecision) {
          if (pendingDecision.wid !== wid) return { kind: 'done', ev }
          const paired = batchFinishes.find(f => f.id === finishId && !applied.includes(f.id) && (!f.wid || f.wid === wid))
          if (paired) {
            const list = pendingFinishHr.get(paired.id)
            if (list) list.push(ev)
            else pendingFinishHr.set(paired.id, [ev])
          }
          return { kind: 'skip' }
        }
        if (isRejectedFinish(finishId)) return { kind: 'done', ev }
        if (savedWorkout && (isAcceptedFinish(finishId, wid, savedWorkout) || hasPendingHrFinish(ev.id, finishId, wid))) {
          if (isStorageBackedOff(ev, now)) return { kind: 'skip' }
          notePendingSavedHr(ev.id, finishId, wid)
          return { kind: 'workoutHr', ev, target: savedWorkout, savedTarget: true }
        }
        if (isAcceptedFinishForOtherWorkout(finishId, wid)) return { kind: 'done', ev }
        const sameIdFinish = batchFinishes.find(f => f.id === finishId && !applied.includes(f.id))
        if (sameIdFinish) {
          if (sameIdFinish.wid && sameIdFinish.wid !== wid) return { kind: 'done', ev }
          const list = pendingFinishHr.get(sameIdFinish.id)
          if (list) list.push(ev)
          else pendingFinishHr.set(sameIdFinish.id, [ev])
          return { kind: 'skip' }
        }
        if (!finishesLoadedOk) return isStorageBackedOff(ev, now) ? { kind: 'skip' } : { kind: 'storageRetry', ev }
        return { kind: 'skip' }
      }
      const reopenedAt = liveOurs ? num(A!.reopenedAt) : null
      const hrAt = num(ev.at)
      if (liveOurs && reopenedAt != null && (hrAt == null || reopenedAt >= hrAt)) return { kind: 'skip' }
      const pairedFinish = batchFinishes.find(f => f.wid === wid && !applied.includes(f.id))
      if (pairedFinish) {
        const list = pendingFinishHr.get(pairedFinish.id)
        if (list) list.push(ev)
        else pendingFinishHr.set(pairedFinish.id, [ev])
        return { kind: 'skip' }
      }
      if (isStorageBackedOff(ev, now)) return { kind: 'skip' }
      if (savedWorkout) notePendingSavedHr(ev.id, finishId, wid)
      return { kind: 'workoutHr', ev, target, savedTarget: Boolean(savedWorkout) }
    } else if (ev.type === 'finish') {
      if (isStorageBackedOff(ev, now)) return { kind: 'skip' }
      const deferred = pendingFinishHr.get(ev.id)
      pendingFinishHr.delete(ev.id)
      const priorDecision = pendingFinishDecisions.get(ev.id)
      if (priorDecision) {
        if (!priorDecision.accepted) {
          return { kind: 'rejectFinish', ev, alsoDone: deferred, targetWid: priorDecision.wid, notifyIdleKept: priorDecision.idleKept }
        }
        return { kind: 'finishWithHr', ev, hrEvents: deferred || [], finishArgs: {}, targetWid: priorDecision.wid || wid, saveWorkout: false }
      }
      const liveOurs = Boolean(ours && !A!.editingWorkoutId)
      const savedWorkout = !liveOurs && wid && Array.isArray(S?.workouts) ? S!.workouts.find(w => w && w.id === wid) : null
      if (isRejectedFinish(ev.id)) return { kind: 'done', ev, alsoDone: deferred }
      if (liveOurs) {
        if (staleWatchFinish(A, ev, now)) {
          // The watch took the workout for forgotten while it was being logged here (#904): it keeps
          // running, and the phone says why the watch has let go of it.
          return { kind: 'rejectFinish', ev, alsoDone: deferred, targetWid: A!.id || wid, notifyIdleKept: true }
        }
        if (!handlers) {
          if (appHandlers?.openWorkout) appHandlers.openWorkout()
          return { kind: 'break' }
        }
        const targetWid = A!.id || wid
        return { kind: 'finishWithHr', ev, hrEvents: deferred || [], finishArgs: finishArgsOf(ev, now), targetWid, saveWorkout: true }
      }
      if (savedWorkout) {
        if (staleSavedWatchFinish(savedWorkout, ev)) {
          return { kind: 'rejectFinish', ev, alsoDone: deferred, targetWid: savedWorkout.id }
        }
        return { kind: 'finishWithHr', ev, hrEvents: deferred || [], finishArgs: {}, targetWid: savedWorkout.id, saveWorkout: false }
      }
      return { kind: 'done', ev, alsoDone: deferred }
    } else if (ev.type === 'discard' && ours) {
      if (!handlers) {
        if (appHandlers?.openWorkout) appHandlers.openWorkout()
        return { kind: 'break' }
      }
      handlers.discard?.()
    }
    return { kind: 'done', ev }
  } catch {
    return { kind: 'error', ev }
  } finally {
    applyingWatch = false
  }
}

export function applyEvents (events: unknown, getState: () => { S?: WatchProfile | null } | null | undefined, now: number = Date.now()): string[] {
  if (!Array.isArray(events)) return []
  const list = events as (WatchEvent | null | undefined)[]
  const applied = readApplied()
  const seen = readSeen()
  const done: string[] = []
  // The workouts whose start is in this very queue and not applied yet: what belongs to them
  // waits for it, whatever its age. And those something waited for in this run: when their start
  // is applied later in the same run (it came after them), one more drain follows by itself.
  const ordered = inWatchOrder(list)
  const batchFinishes = ordered.filter((e): e is WatchEvent => Boolean(e && e.type === 'finish' && typeof e.id === 'string' && !applied.includes(e.id)))
  const pendingFinishHr = new Map<string, WatchEvent[]>()
  const startWaits = new Set(list.filter(e => e && e.type === 'start' && typeof e.id === 'string' && typeof e.wid === 'string' && e.wid && !applied.includes(e.id)).map(e => e!.wid))
  const waited = new Set<string>()
  for (const raw of ordered) {
    const res = runEvent(raw, getState, applied, seen, startWaits, waited, batchFinishes, pendingFinishHr, now)
    if (res.kind === 'skip') continue
    if (res.kind === 'already') { applied.splice(applied.indexOf(res.id), 1); applied.push(res.id); done.push(res.id); continue }
    if (res.kind === 'break') break
    if (res.kind === 'storageRetry') { holdEventForRetry(res.ev, now); rerunSoon = true; continue }
    if (res.kind === 'pending') { if (res.ev.type === 'workoutHr') notePendingHrFinish(res.ev.id, pendingFinishIdOf(res.ev), typeof res.ev.wid === 'string' && res.ev.wid ? res.ev.wid : null); void res.promise.catch(() => {}); rerunSoon = true; break }
    if (res.kind === 'error') { if (handleEventError(res.ev, applied, done, now)) break; continue }
    if (res.kind === 'workoutHr') {
      applyingWatch = true
      let hrRes: RunOutcome
      try { hrRes = applyWorkoutHrEvent(res.ev, res.target) } catch { hrRes = { kind: 'error', ev: res.ev } } finally { applyingWatch = false }
      if (hrRes.kind === 'break') break
      if (hrRes.kind === 'pending') { notePendingHrFinish(res.ev.id, pendingFinishIdOf(res.ev), typeof res.ev.wid === 'string' && res.ev.wid ? res.ev.wid : null); void hrRes.promise.catch(() => {}); rerunSoon = true; break }
      if (hrRes.kind === 'error') { if (handleEventError(res.ev, applied, done, now)) break; continue }
      finishEvent(res.ev, applied, done, now)
      continue
    }
    if (res.kind === 'rejectFinish') {
      let notified = false
      if (res.notifyIdleKept && handlers?.idleKept) { handlers.idleKept(); notified = true }
      const stored = noteRejectedFinish(res.ev.id)
      if (!stored) {
        pendingFinishDecisions.set(res.ev.id, { accepted: false, wid: res.targetWid, idleKept: Boolean(res.notifyIdleKept && !notified) })
        holdEventForRetry(res.ev, now)
        rerunSoon = true
        continue
      }
      pendingFinishDecisions.delete(res.ev.id)
      if (res.alsoDone?.length) for (const extra of res.alsoDone) finishEvent(extra, applied, done, now)
      finishEvent(res.ev, applied, done, now)
      continue
    }
    if (res.kind === 'finishWithHr') {
      let stopped = false
      let deferFinishHr = false
      let canPublishHr = false
      applyingWatch = true
      try {
        try {
          if (res.saveWorkout) {
            const saved = invokeFinish(res.targetWid, res.finishArgs, getState)
            const stored = saved ? persistAcceptedFinishSync(res.ev.id, res.targetWid, getState) : noteRejectedFinish(res.ev.id)
            if (!stored) {
              pendingFinishDecisions.set(res.ev.id, { accepted: saved, wid: res.targetWid })
              holdEventForRetry(res.ev, now)
              rerunSoon = true
              deferFinishHr = true
            } else {
              pendingFinishDecisions.delete(res.ev.id)
              finishEvent(res.ev, applied, done, now)
              canPublishHr = saved
            }
          } else {
            const stored = persistAcceptedFinishSync(res.ev.id, res.targetWid, getState)
            if (!stored) {
              pendingFinishDecisions.set(res.ev.id, { accepted: true, wid: res.targetWid })
              holdEventForRetry(res.ev, now)
              rerunSoon = true
              deferFinishHr = true
            } else {
              pendingFinishDecisions.delete(res.ev.id)
              finishEvent(res.ev, applied, done, now)
              canPublishHr = true
            }
          }
        } catch {
          applyingWatch = false
          if (handleEventError(res.ev, applied, done, now)) stopped = true
          else if (res.hrEvents.length) for (const hrEv of res.hrEvents) finishEvent(hrEv, applied, done, now)
        }
        if (!stopped && !deferFinishHr && canPublishHr) {
          applyingWatch = true
          for (const hrEv of res.hrEvents) {
            if (!res.targetWid || hrEv.wid !== res.targetWid) { finishEvent(hrEv, applied, done, now); continue }
            if (isStorageBackedOff(hrEv, now)) continue
            const curS = getState()?.S
            const target = savedWorkoutForHr(curS, res.targetWid)
            if (!target) {
              if (curS?.active && !curS.active.editingWorkoutId && curS.active.id === res.targetWid) {
                notePendingHrFinish(hrEv.id, pendingFinishIdOf(hrEv, res.ev.id), res.targetWid)
                stopped = true
                break
              }
              finishEvent(hrEv, applied, done, now)
              continue
            }
            let hrRes: RunOutcome
            try { hrRes = applyWorkoutHrEvent(hrEv, target) } catch { hrRes = { kind: 'error', ev: hrEv } }
            if (hrRes.kind === 'break') { stopped = true; break }
            if (hrRes.kind === 'pending') { notePendingHrFinish(hrEv.id, pendingFinishIdOf(hrEv, res.ev.id), res.targetWid); void hrRes.promise.catch(() => {}); rerunSoon = true; stopped = true; break }
            if (hrRes.kind === 'error') {
              applyingWatch = false
              if (handleEventError(hrEv, applied, done, now)) { stopped = true; break }
              applyingWatch = true
              continue
            }
            finishEvent(hrEv, applied, done, now)
          }
        } else if (!stopped && !deferFinishHr && res.hrEvents.length) {
          for (const hrEv of res.hrEvents) finishEvent(hrEv, applied, done, now)
        }
      } finally {
        applyingWatch = false
      }
      if (stopped) break
      continue
    }
    if (res.alsoDone?.length) for (const extra of res.alsoDone) finishEvent(extra, applied, done, now)
    finishEvent(res.ev, applied, done, now)
  }
  writeApplied(applied)
  return done
}

async function applyEventsAsyncInner (
  events: unknown,
  getState: () => { S?: WatchProfile | null } | null | undefined,
  now: number = Date.now(),
  commitApplied: boolean = true,
  persistBeforeHr: boolean = false,
): Promise<string[]> {
  if (!Array.isArray(events)) return []
  const finishesLoadedOk = await ensureWatchFinishesLoaded()
  const list = events as (WatchEvent | null | undefined)[]
  const applied = readApplied()
  const seen = readSeen()
  const done: string[] = []
  const ordered = inWatchOrder(list)
  const batchFinishes = ordered.filter((e): e is WatchEvent => Boolean(e && e.type === 'finish' && typeof e.id === 'string' && !applied.includes(e.id)))
  const pendingFinishHr = new Map<string, WatchEvent[]>()
  const startWaits = new Set(list.filter(e => e && e.type === 'start' && typeof e.id === 'string' && typeof e.wid === 'string' && e.wid && !applied.includes(e.id)).map(e => e!.wid))
  const waited = new Set<string>()
  for (const raw of ordered) {
    const res = runEvent(raw, getState, applied, seen, startWaits, waited, batchFinishes, pendingFinishHr, now, finishesLoadedOk)
    if (res.kind === 'skip') continue
    if (res.kind === 'already') { applied.splice(applied.indexOf(res.id), 1); applied.push(res.id); done.push(res.id); continue }
    if (res.kind === 'break') break
    if (res.kind === 'storageRetry') { holdEventForRetry(res.ev, Date.now()); continue }
    if (res.kind === 'error') { if (handleEventError(res.ev, applied, done, now)) break; continue }
    if (res.kind === 'workoutHr') {
      if (persistBeforeHr && !(await saveStoreNow())) {
        rerunDelayMs = rerunDelayMs == null ? STORAGE_RETRY_BASE_MS : Math.min(rerunDelayMs, STORAGE_RETRY_BASE_MS)
        continue
      }
      const curS = getState()?.S
      const evWid = typeof res.ev.wid === 'string' && res.ev.wid ? res.ev.wid : null
      const finishId = typeof res.ev.finishId === 'string' && res.ev.finishId ? res.ev.finishId : null
      const curLive = Boolean(evWid && curS?.active && !curS.active.editingWorkoutId && curS.active.id === evWid)
      const curSaved = evWid && !curLive && Array.isArray(curS?.workouts) ? curS!.workouts.find(w => w && w.id === evWid) ?? null : null
      if (res.savedTarget && curLive) continue
      if (finishId) {
        if (!curSaved) {
          // Workout was reopened as active while waiting on saveStoreNow: keep HR pending.
          if (curLive) continue
          // Workout was genuinely deleted or discarded: drop HR cleanly.
          finishEvent(res.ev, applied, done, now)
          continue
        }
      } else {
        if (!curSaved && !curLive) {
          finishEvent(res.ev, applied, done, now)
          continue
        }
        if (!curSaved && !watchSyncEnabled(curS)) {
          finishEvent(res.ev, applied, done, now)
          continue
        }
      }
      const freshTarget = curSaved ?? curS!.active!
      applyingWatch = true
      let hrRes: RunOutcome
      try { hrRes = applyWorkoutHrEvent(res.ev, freshTarget) } catch { hrRes = { kind: 'error', ev: res.ev } } finally { applyingWatch = false }
      if (hrRes.kind === 'break') break
      if (hrRes.kind === 'error') { if (handleEventError(res.ev, applied, done, now)) break; continue }
      if (hrRes.kind === 'pending') {
        notePendingHrFinish(res.ev.id, pendingFinishIdOf(res.ev), evWid)
        try {
          await hrRes.promise
          finishEvent(res.ev, applied, done, now)
        } catch {
          holdEventForRetry(res.ev, Date.now())
        }
        continue
      }
      finishEvent(res.ev, applied, done, now)
      continue
    }
    if (res.kind === 'rejectFinish') {
      let notified = false
      if (res.notifyIdleKept && handlers?.idleKept) { handlers.idleKept(); notified = true }
      const stored = await persistRejectedFinishAsync(res.ev.id)
      if (!stored) {
        pendingFinishDecisions.set(res.ev.id, { accepted: false, wid: res.targetWid, idleKept: Boolean(res.notifyIdleKept && !notified) })
        holdEventForRetry(res.ev, Date.now())
        continue
      }
      pendingFinishDecisions.delete(res.ev.id)
      if (res.alsoDone?.length) for (const extra of res.alsoDone) finishEvent(extra, applied, done, now)
      finishEvent(res.ev, applied, done, now)
      continue
    }
    if (res.kind === 'pending') {
      if (res.ev.type === 'workoutHr') notePendingHrFinish(res.ev.id, pendingFinishIdOf(res.ev), typeof res.ev.wid === 'string' && res.ev.wid ? res.ev.wid : null)
      try {
        await res.promise
        finishEvent(res.ev, applied, done, now)
      } catch {
        holdEventForRetry(res.ev, Date.now())
      }
      continue
    }
    if (res.kind === 'finishWithHr') {
      let stopped = false
      let deferFinishHr = false
      let canPublishHr = false
      try {
        try {
          if (res.saveWorkout) {
            applyingWatch = true
            let saved = false
            try {
              saved = invokeFinish(res.targetWid, res.finishArgs, getState)
              if (saved) linkAcceptedFinishInWorkout(res.ev.id, res.targetWid, getState)
            } finally {
              applyingWatch = false
            }
            const stored = saved ? await persistAcceptedDecisionAsync(res.ev.id, res.targetWid, getState) : await persistRejectedFinishAsync(res.ev.id)
            if (!stored) {
              pendingFinishDecisions.set(res.ev.id, { accepted: saved, wid: res.targetWid })
              holdEventForRetry(res.ev, Date.now())
              deferFinishHr = true
            } else {
              pendingFinishDecisions.delete(res.ev.id)
              finishEvent(res.ev, applied, done, now)
              canPublishHr = saved
            }
          } else {
            applyingWatch = true
            try {
              linkAcceptedFinishInWorkout(res.ev.id, res.targetWid, getState)
            } finally {
              applyingWatch = false
            }
            const stored = await persistAcceptedDecisionAsync(res.ev.id, res.targetWid, getState)
            if (!stored) {
              pendingFinishDecisions.set(res.ev.id, { accepted: true, wid: res.targetWid })
              holdEventForRetry(res.ev, Date.now())
              deferFinishHr = true
            } else {
              pendingFinishDecisions.delete(res.ev.id)
              finishEvent(res.ev, applied, done, now)
              canPublishHr = true
            }
          }
        } catch {
          applyingWatch = false
          if (handleEventError(res.ev, applied, done, now)) stopped = true
          else if (res.hrEvents.length) for (const hrEv of res.hrEvents) finishEvent(hrEv, applied, done, now)
        }
        if (!stopped && !deferFinishHr && canPublishHr) {
          if (persistBeforeHr && res.hrEvents.length && !(await saveStoreNow())) {
            rerunDelayMs = rerunDelayMs == null ? STORAGE_RETRY_BASE_MS : Math.min(rerunDelayMs, STORAGE_RETRY_BASE_MS)
            continue
          }
          applyingWatch = true
          for (const hrEv of res.hrEvents) {
            if (!res.targetWid || hrEv.wid !== res.targetWid) { finishEvent(hrEv, applied, done, now); continue }
            if (isStorageBackedOff(hrEv, now)) continue
            const curS = getState()?.S
            const target = savedWorkoutForHr(curS, res.targetWid)
            if (!target) {
              if (curS?.active && !curS.active.editingWorkoutId && curS.active.id === res.targetWid) {
                notePendingHrFinish(hrEv.id, pendingFinishIdOf(hrEv, res.ev.id), res.targetWid)
                stopped = true
                break
              }
              finishEvent(hrEv, applied, done, now)
              continue
            }
            let hrRes: RunOutcome
            try { hrRes = applyWorkoutHrEvent(hrEv, target) } catch { hrRes = { kind: 'error', ev: hrEv } }
            if (hrRes.kind === 'break') { stopped = true; break }
            if (hrRes.kind === 'error') {
              applyingWatch = false
              if (handleEventError(hrEv, applied, done, now)) { stopped = true; break }
              applyingWatch = true
              continue
            }
            if (hrRes.kind === 'pending') {
              notePendingHrFinish(hrEv.id, pendingFinishIdOf(hrEv, res.ev.id), res.targetWid)
              applyingWatch = false
              try {
                await hrRes.promise
                finishEvent(hrEv, applied, done, now)
              } catch {
                holdEventForRetry(hrEv, Date.now())
              }
              applyingWatch = true
              continue
            }
            finishEvent(hrEv, applied, done, now)
          }
        } else if (!stopped && !deferFinishHr && res.hrEvents.length) {
          for (const hrEv of res.hrEvents) finishEvent(hrEv, applied, done, now)
        }
      } finally {
        applyingWatch = false
      }
      if (stopped) break
      continue
    }
    if (res.alsoDone?.length) for (const extra of res.alsoDone) finishEvent(extra, applied, done, now)
    finishEvent(res.ev, applied, done, now)
  }
  if (commitApplied) writeApplied(applied)
  return done
}

export async function applyEventsAsync (events: unknown, getState: () => { S?: WatchProfile | null } | null | undefined, now: number = Date.now()): Promise<string[]> {
  return applyEventsAsyncInner(events, getState, now, true)
}

// The answers of a watch's dailyForm event, each 1 to 5 (anything else is left out), or null for none.
export function formFromWatch (ev: Record<string, unknown> | null | undefined): Record<string, number> | null {
  const out: Record<string, number> = {}
  for (const k of FORM_KEYS as string[]) { const v = ev?.[k]; if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5) out[k] = v }
  return Object.keys(out).length ? out : null
}

/**
 * How many seconds to take off a rest the phone just started for a set ticked on the watch: the
 * time since that tick (`at`, the watch's). The watch started its rest at the tick; the phone hears
 * of it a moment later, or minutes later when it was asleep in a pocket or out of reach, and used
 * to count the whole rest from then: the wrist buzzed, and the phone rang "rest's over" long after,
 * or ran a rest for a set done half an hour ago. 0 for a rest that is not this tick's own (it did
 * not start just now), one that is paused or over, a tick heard within two seconds, or a tick
 * from a clock ahead of this one. More than is left: the rest is over already.
 */
export function restLagSec (timer: RestTimer | null | undefined, at: unknown, now: number = Date.now()): number {
  if (!timer || timer.ready || timer.paused || !num(at) || !num(timer.endsAt) || !num(timer.total)) return 0
  if (Math.abs(now - (timer.endsAt! - timer.total! * 1000)) > 1500) return 0
  const lag = now - (at as number)
  return lag >= 2000 ? Math.round(lag / 1000) : 0
}

/** The app's own actions, for what needs no screen (starting a session, a set's heart rate). */
export function bindWatchAppActions (h: WatchAppActions): () => void {
  appHandlers = h
  drainWatchEvents()
  return () => { if (appHandlers === h) appHandlers = null }
}

/* ---------- the native plugin ---------- */

let pluginP: Promise<{ WatchBridge: WatchBridgeLink } | null> | null = null
// Inside an object: a Capacitor plugin proxy answers `then`, so a promise must never resolve with
// the bare proxy (lib/rest-alert.js, the Coach hang #42).
// The iPhone's (Apple Watch) or the Android phone's (Wear OS); the web has none.
export const WATCH_PLATFORMS: (string | null)[] = ['ios', 'android']
const watchPlugin = () => pluginP || (pluginP = (async () => {
  if (!MOBILE || !WATCH_PLATFORMS.includes(await nativePlatform())) return null
  const { registerPlugin } = await import('@capacitor/core')
  return { WatchBridge: registerPlugin<WatchBridgeLink>('WatchBridge') }
})().catch(() => null))

let getStateRef: (() => Partial<ReturnType<WatchStore['getState']>> | null | undefined) | null = null
// The rest timer's store (store/useUI.js), for a watch's `rest` event, which needs no screen.
let uiRef: RestUI | null = null
let draining: Promise<string[]> | null = null
let drainAgain = false
let rerunTm: ReturnType<typeof setTimeout> | null = null
const pendingPersistByLink = new Map<WatchBridgeLink, string[]>()
const commitAppliedIds = (ids: string[]): void => {
  if (!ids.length) return
  const applied = readApplied()
  for (const id of ids) {
    const idx = applied.indexOf(id)
    if (idx !== -1) applied.splice(idx, 1)
    applied.push(id)
  }
  writeApplied(applied)
}
const saveStoreNow = async (): Promise<boolean> => {
  try {
    return (await getStateRef?.()?.saveNow?.()) !== false
  } catch {
    return false
  }
}
// The store has its copy back (boot's finishBoot: the file mirror, the server's pull). Before that,
// S can be the empty copy a WebView whose storage was evicted starts with: a tick would find no
// workout, count as meaningless and be acknowledged away, and a "start" would begin a new session
// over it. A store without the flag (a test's) counts as ready.
const storeReady = () => getStateRef?.()?.ready !== false

/**
 * Takes what the watch sent from the native queue, applies it, and acknowledges what is done, but
 * only once the change is on disk (the store's saveNow): the queue is the event's last copy.
 */
export function drainWatchEvents (): Promise<string[]> {
  // Asked while a drain runs (a set from the watch landed meanwhile): one more drain right after,
  // or that set would wait for the next event to be seen (REDDIT-146, "not always syncing").
  if (draining) { drainAgain = true; return draining }
  drainAgain = false
  let run: Promise<string[]> | null = null
  run = (async () => {
    try {
      const native = await watchPlugin()
      if (draining !== run || !getStateRef || !storeReady()) return []
      const all: string[] = []
      // The native link first, then the others (the Zepp watches' relay), each on its own: one
      // that cannot be reached keeps nobody else's events waiting.
      for (const p of [native, ...extraLinks]) {
        if (!p) continue
        try {
          let ackedPending: Set<string> | null = null
          const pending = pendingPersistByLink.get(p.WatchBridge)
          if (pending?.length) {
            if (!(await saveStoreNow())) {
              rerunDelayMs = rerunDelayMs == null ? STORAGE_RETRY_BASE_MS : Math.min(rerunDelayMs, STORAGE_RETRY_BASE_MS)
              continue
            }
            commitAppliedIds(pending)
            pendingPersistByLink.delete(p.WatchBridge)
            await p.WatchBridge.ack({ ids: pending })
            all.push(...pending)
            ackedPending = new Set(pending)
          }
          const { events = [] } = (await p.WatchBridge.drain()) || {}
          // Anything from the watch means it is there: the Devices sheet's "last heard".
          if (p === native && events.length) noteHeard(getStateRef()?.S?.active?.id)
          const rawEvents = ackedPending && Array.isArray(events)
            ? events.filter(ev => !(ev && typeof ev === 'object' && !Array.isArray(ev) && typeof ev.id === 'string' && ackedPending!.has(ev.id)))
            : events
          const drained = p === native
            ? rawEvents
            : (Array.isArray(rawEvents)
              ? rawEvents.map(ev => (ev && typeof ev === 'object' && !Array.isArray(ev) && ev.type === 'workoutHr'
                ? { ...ev, _src: typeof ev._src === 'string' && ev._src !== 'wear' ? ev._src : 'relay' }
                : ev))
              : [])
          const done = await applyEventsAsyncInner(drained, getStateRef, Date.now(), false, true)
          if (done.length) {
            if (!(await saveStoreNow())) {
              pendingPersistByLink.set(p.WatchBridge, done)
              rerunDelayMs = rerunDelayMs == null ? STORAGE_RETRY_BASE_MS : Math.min(rerunDelayMs, STORAGE_RETRY_BASE_MS)
              continue
            }
            commitAppliedIds(done)
            await p.WatchBridge.ack({ ids: done })
          }
          all.push(...done)
        } catch { /* not now: the next drain tries again */ }
      }
      // The watch hears what was applied (the snapshot's `acked`), also when nothing in the workout
      // changed (an event that was meaningless by now): else it would keep sending it.
      if (all.length) for (const fn of ackListeners) { try { fn(all) } catch { /* a link's problem */ } }
      return all
    } catch { return [] } finally {
      if (draining === run) {
        draining = null
        if (drainAgain) { drainAgain = false; rerunSoon = false; rerunDelayMs = null; Promise.resolve().then(() => drainWatchEvents()) }
        else if (rerunSoon) { rerunSoon = false; rerunDelayMs = null; clearTimeout(rerunTm ?? undefined); rerunTm = setTimeout(() => { drainWatchEvents() }, RERUN_MS) }
        else if (rerunDelayMs != null) { const delay = rerunDelayMs; rerunDelayMs = null; clearTimeout(rerunTm ?? undefined); rerunTm = setTimeout(() => { drainWatchEvents() }, delay) }
      }
    }
  })()
  draining = run
  return run
}
const ackListeners = new Set<(ids: string[]) => void>()

/** The workout screen hands over its own actions while it is mounted. Returns the unbind. */
export function bindWatchActions (h: WatchScreenActions): () => void {
  handlers = h
  drainWatchEvents()
  return () => { if (handlers === h) handlers = null }
}

/**
 * Started once by the app. Sends a snapshot whenever the workout or its rest changes (debounced,
 * and only what differs from the last one sent), drains the queue when the app comes back.
 */
// Workouts the watch started, so the phone doesn't open the watch app for them again.
const startedOnWatch = new Set<string>()
/** How long after its start a workout that turns up still opens the watch app (not one restored on launch). */
export const OPEN_ON_WATCH_WINDOW_MS = 2 * 60 * 1000

/**
 * Whether a workout that just appeared on the phone opens the watch app (Settings → Apple Watch,
 * "Open on the watch"): a new live session started here a moment ago, not one the watch started,
 * not a backfilled past one, and not one that came back with the app's saved state.
 */
export function shouldOpenOnWatch (prev: { id?: string | null } | null | undefined, next: { id?: string | null; backfill?: unknown; start?: unknown } | null | undefined, { prefs = readWatchPrefs(), now = Date.now(), fromWatch = startedOnWatch }: { prefs?: { enabled?: boolean; autoShow?: boolean }; now?: number; fromWatch?: Set<string> } = {}): boolean {
  if (!next || !next.id || (prev && prev.id === next.id)) return false
  if (!prefs.enabled || !prefs.autoShow || next.backfill || fromWatch.has(next.id)) return false
  const start = Number(next.start)
  return Number.isFinite(start) && start > 0 && Math.abs(now - start) <= OPEN_ON_WATCH_WINDOW_MS
}

// The application context has a size limit (about 65 KB); a snapshot over it is refused, and then
// the watch would never hear of the workout. Kept well under it, with room for the settings.
export const SNAPSHOT_MAX_BYTES = 48 * 1024
const bytesOf = (v: unknown): number => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)).length

/**
 * The snapshot made small enough to send, dropping first what matters least: the "last time" lines
 * of the routines the watch could start, then those routines from the last one up, then today's own "last
 * time" lines and records, then the "last time" of the running workout, then what is ready
 * altogether. The running workout's sets are never cut: without them the watch has nothing to do.
 */
export function fitSnapshot<T extends WatchSnapshot> (snap: T, max: number = SNAPSHOT_MAX_BYTES, size: (v: unknown) => number = bytesOf): T {
  if (size(snap) <= max) return snap
  const out: T = JSON.parse(JSON.stringify(snap))
  const strip = (entries: WatchEntry[] | null | undefined, ...keys: (keyof WatchEntry)[]) => { for (const e of entries || []) for (const k of keys) delete e[k] }
  const steps = [
    // the muscles first: the Muscles page is extra, it never costs the workout what it had before.
    // The other routines' go first, then today's, the running workout's last, so a lifter with many
    // routines keeps the page of the workout in hand.
    () => { for (const w of out.ready?.others || []) { strip(w.entries, 'muscles'); delete w.muscleNames } },
    () => { const w = out.ready?.today; if (w) { strip(w.entries, 'muscles'); delete w.muscleNames } },
    () => { const w = out.active; if (w) { strip(w.entries, 'muscles'); delete w.muscleNames } },
    () => { for (const r of out.ready?.others || []) strip(r.entries, 'last', 'best') },
    // each routine's bytes once, not the whole snapshot per routine: with no cap there can be many
    () => { const o = out.ready?.others || []; let over = size(out) - max; while (o.length && over > 0) over -= size(o.pop()) + (o.length ? 1 : 0) },
    () => { if (out.ready?.today) strip(out.ready.today.entries, 'last', 'best') },
    () => { if (out.active) strip(out.active.entries, 'last') },
    () => { out.ready = null },
    () => { if (out.active) strip(out.active.entries, 'best') },
  ]
  for (const step of steps) {
    step()
    if (size(out) <= max) return out
  }
  return out
}

const escapeAscii = (json: string): string => json.replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
/**
 * The snapshot's JSON as the iPhone sends it. WatchConnectivity keeps a string with any character
 * beyond ASCII as UTF-16, two bytes a character: the one "×" of a history line doubled the whole
 * snapshot, near or over the limit above. Escaped as \uXXXX it stays one byte a character, and the
 * watch's JSON reader gets the same text back. Left as it is when escaping costs more than UTF-16
 * (a profile mostly in Cyrillic or Chinese, six bytes a character escaped).
 */
export function asciiJson (json: string): string {
  const esc = escapeAscii(json)
  return esc.length < 2 * json.length ? esc : json
}
// What asciiJson's string costs on the iPhone's wire, for fitSnapshot to measure instead of UTF-8.
export const iosBytes = (v: unknown): number => { const json = JSON.stringify(v); return Math.min(escapeAscii(json).length, 2 * json.length) }

// How many deleted workouts the watch is told about at most (the newest deletions).
export const HEALTH_GONE_MAX = 60

/**
 * The Apple Health sync ids of workouts deleted in openGym (S.deleted, newest first), for the watch
 * to take its own copies out of Health: a workout the watch app saved is the watch's, and the phone
 * may not delete it, nor the heart rate and calories saved with it (lib/health-connect.js goneIds
 * names the same ids for the phone's own copies).
 */
export function healthGoneFor (S: WatchProfile | null | undefined, max: number = HEALTH_GONE_MAX): string[] {
  const del: Record<string, unknown> = S?.deleted && typeof S.deleted === 'object' && S.deleted.workouts && typeof S.deleted.workouts === 'object' ? S.deleted.workouts : {}
  return Object.entries(del)
    .filter(([, at]) => Number(at) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, max)
    .map(([id]) => 'opengym-w-' + id)
}

// Workouts discarded on the phone (#776), newest last: the snapshot names them for a while, so a
// watch running one ends its Apple Health workout without saving it. Gone from the snapshot it
// looks the same as a finished one. In localStorage, not S: a fact about this phone and its
// watch, and it has to outlive the reload of "Discard the running workout" (ErrorBoundary).
const DISCARDED_KEY = 'gym_watch_discarded'
const DISCARDED_MAX = 5
// Long enough for a watch out of range (or asleep in a bag) to hear it.
export const DISCARDED_FOR_MS = 12 * 3600e3
const readDiscarded = (): { id: string; at: number }[] => {
  try { const v: unknown = JSON.parse(localStorage.getItem(DISCARDED_KEY) as string); return Array.isArray(v) ? v.filter(x => x && typeof x.id === 'string' && Number(x.at) > 0) : [] } catch { return [] }
}

/** The running workout `wid` is being discarded: call before it leaves S.active. */
export function markDiscarded (wid: unknown, now: number = Date.now()): void {
  if (!wid || typeof wid !== 'string') return
  watchHrSeries.delete(wid)
  const list = [...readDiscarded().filter(x => x.id !== wid), { id: wid, at: now }].slice(-DISCARDED_MAX)
  try { localStorage.setItem(DISCARDED_KEY, JSON.stringify(list)) } catch { /* the watch then saves it, as before */ }
}

/**
 * The ids of the workouts discarded here lately, oldest first. With `S`: never one that runs or is
 * in the history after all (a workout set aside for the tour and back, then finished).
 */
export function discardedFor (now: number = Date.now(), S: WatchProfile | null = null): string[] {
  const kept = (id: string) => !S || (S.active?.id !== id && !(Array.isArray(S.workouts) && S.workouts.some(w => w && w.id === id)))
  return readDiscarded().filter(x => now - Number(x.at) < DISCARDED_FOR_MS && kept(x.id)).map(x => x.id)
}

// Recent saved workouts' end times (ms, phone clock): tells the watch when a workout ended here
// so a late snapshot does not fold post-workout readings into session HR (#1370).
export const ENDED_MAX = 5
export function endedFor (S: WatchProfile | null | undefined, max: number = ENDED_MAX): Record<string, Millis> | null {
  const out: Record<string, Millis> = {}
  const list = (Array.isArray(S?.workouts) ? S.workouts : [])
    .filter((w): w is LiveWorkout => Boolean(w && typeof w.id === 'string' && w.id && (num(w.end) ?? 0) > 0))
    .sort((a, b) => (num(b.end) ?? 0) - (num(a.end) ?? 0))
    .slice(0, max)
  for (const w of list) out[w.id] = Math.round(num(w.end)!)
  return Object.keys(out).length ? out : null
}

/**
 * The running workout left `prev` without being saved (`next` has neither it running nor in its
 * history): discarded, whichever way that happened. The workout screen's Discard and
 * ErrorBoundary name it themselves; this catches the rest (a discard on another device that
 * synced in), so the watch never takes it for finished. Not for the tour's practice workout
 * (the real one is only set aside), a saved workout's editor, or one logged into the past.
 */
export function leftUnsaved (prev: WatchProfile | null | undefined, next: WatchProfile | null | undefined, { tour = false }: { tour?: boolean } = {}): string | null {
  const A = prev?.active
  if (tour || !A || !A.id || A.editingWorkoutId || A.backfill) return null
  if (next?.active?.id === A.id) return null
  if (Array.isArray(next?.workouts) && next.workouts.some(w => w && w.id === A.id)) return null
  return A.id
}

/**
 * What the watch takes from the app beyond its own settings: the app's language (the watch shows
 * its words in it, whatever the watch itself is set to), and whether a workout starts with the
 * weigh-in (Settings → During a workout) with the last body weight to start the crown from, and
 * whether it asks the daily check-in first (#1535).
 */
export function watchExtras (S: WatchProfile | null | undefined, show: { zones?: unknown; [key: string]: unknown } | null | undefined = {}): WatchSnapshotSettings {
  let lang = 'en'
  try { lang = baseLang(getLang()) || 'en' } catch { lang = 'en' }
  const bw = Array.isArray(S?.bodyweight) && S.bodyweight.length ? S.bodyweight[S.bodyweight.length - 1] : null
  return {
    lang,
    weighIn: S?.weighIn !== false,
    // the Overview's "Add note" button: an older phone never says so, and the watch shows no button then
    workoutNote: true,
    ...(bw && num(bw.w) ? { lastBw: num(bw.w)! } : {}),
    // the effort scale the profile logs ('rpe' or 'rir'): the watch's set page offers it then
    ...(EFFORT[effortOf(S) as 'rir' | 'rpe'] ? { effort: effortOf(S) } : {}),
    // Settings → Workout → Daily check-in → "Ask on the watch too" (#1535): a workout started at the
    // wrist asks first, unless `checkinDay` (the newest day answered, the phone's date) is today.
    ...(watchCheckinOn(S) ? { checkin: true as const, ...(lastFormDay(S) ? { checkinDay: lastFormDay(S) } : {}) } : {}),
    // Settings → Workout → "Timed holds start by themselves": the watch's holds count in after a rest too.
    ...(S?.autoHolds === true ? { autoHolds: true as const } : {}),
    // The age for the watch's heart-rate zones (10 to 100 like live-tiles hrZone), only with zones on.
    ...(show?.zones !== false && ageOk(S?.birthYear) ? { birthYear: Math.round(Number(S!.birthYear)) } : {}),
    // The accent the app wears, as the dark theme draws it, and the ink on it: the watch wears it too.
    ...watchAccent(S),
  }
}

function ageOk (y: unknown): boolean {
  const age = new Date().getFullYear() - Math.round(Number(y))
  return age >= 10 && age <= 100
}

/** The app's accent for the watch's black screen: a preset as is, the user's own colour made readable on black. */
export function watchAccent (S: WatchProfile | null | undefined): { accent?: string; onAccent?: string } {
  try {
    const v = accentValue(S)
    const own = customAccentVars(v, 'dark')
    const pair = accentPair(v)
    return { accent: own ? own['--acc'] : pair.accent, onAccent: own ? own['--on-acc'] : pair.ink }
  } catch { return {} }
}

/**
 * The week streak for the watch's Tile and complication (Wear OS; the Apple Watch ignores it):
 * weeks in a row, and whether this week has a workout yet (lib/streak.js).
 */
export function streakFor (S: WatchProfile | null | undefined, today: ISODate = todayISO()): WatchStreak {
  try {
    const st = streakInfo(S, today)
    return { weeks: st.current, thisWeekDone: !!st.thisWeekDone }
  } catch { return { weeks: 0, thisWeekDone: false } }
}

export async function startWatchSync ({ useStore, useUI }: { useStore: WatchStore; useUI: RestUI }): Promise<() => void> {
  const p = await watchPlugin()
  if (!p) return () => {}
  // Only the iPhone's WatchConnectivity stores text as UTF-16; Android sends UTF-8 as it is.
  return runLink(p, { useStore, useUI }, { garmin: true, ascii: (await nativePlatform()) === 'ios' })
}

// Links besides the phone's own WatchBridge, with the same calls (lib/watch-relay.js). Their
// events are drained with the native queue's.
const extraLinks = new Set<{ WatchBridge: WatchBridgeLink }>()

/**
 * Runs the sync below over another link than the native one: `plugin` answers WatchBridge's calls
 * (status, sendSnapshot, drain, ack, addListener). `health: false` for a watch that has no Apple
 * Health, `clips: false` for one that gets no animations. Returns the stop.
 */
export async function startLinkSync (plugin: WatchBridgeLink, { useStore, useUI }: { useStore: WatchStore; useUI: RestUI }, opts: LinkOpts = {}): Promise<() => void> {
  const p = { WatchBridge: plugin }
  extraLinks.add(p)
  let stop = () => {}
  try { stop = await runLink(p, { useStore, useUI }, opts) } catch { /* the link failed to start: nothing runs */ }
  return () => { extraLinks.delete(p); pendingPersistByLink.delete(p.WatchBridge); stop() }
}

interface LinkOpts { health?: boolean; clips?: boolean; garmin?: boolean; ascii?: boolean }
async function runLink (p: { WatchBridge: WatchBridgeLink }, { useStore, useUI }: { useStore: WatchStore; useUI: RestUI }, { health = true, clips: withClips = true, garmin: withGarmin = false, ascii = false }: LinkOpts = {}): Promise<() => void> {
  getStateRef = () => useStore.getState()
  uiRef = useUI
  // `sentAt`: when the last snapshot went, for the next change to go at once (sendSoon).
  let lastSent: string | null = null, lastClips: string | null = null, tm: ReturnType<typeof setTimeout> | null = null, sentAt = 0
  // The routines file: made once per ready list, sent once per change (lastRoutines).
  // `routinesAt`: when it went; `retriedAt`: the watch's report that last had it sent again.
  let fileOf: WatchReady | null | undefined = null, file: { hash: string; json: string } | null = null, lastRoutines: string | null = null, routinesAt = 0, retriedAt: unknown = null
  // The ready sessions only change with the plan, the log or the day: built again only then.
  let readyKey: unknown[] | null = null, ready: WatchReady | null = null
  const readyFor = (S: WatchProfile): WatchReady | null => {
    const key = [S.routines, S.week, S.dayPlan, S.dayPlanIds, S.workouts, S.exWeights, S.unit, todayISO()]
    if (!readyKey || key.some((v, i) => v !== readyKey![i])) {
      readyKey = key
      try { ready = buildReady(S) } catch { ready = null }
    }
    return ready
  }
  // Whether a watch with the app is there: asked at start and when the app comes back, not on every
  // change. Without one nothing below runs at all: no snapshot, no clips, no bridge call per tick.
  // The phone's own link can also reach a Garmin (status `garmin`, docs/GARMIN.md): that watch gets
  // the cut-down snapshot (lib/garmin-snapshot.js) alongside, made here so Java and Swift don't.
  let linked = false, garmin = false
  // A Garmin's `acked` list is short (GARMIN_ACKED_MAX, its messages are small), and a workout
  // logged with the phone away comes back as dozens of events within a second or two. The ids
  // applied since the last snapshot wait here and are named oldest first, a list per snapshot,
  // or the first ones would only be named after the watch sent them a second time a minute later.
  let unnamed: string[] = []
  const onAcked = (ids: string[] = []) => {
    if (garmin && Array.isArray(ids)) unnamed = [...unnamed.filter(id => !ids.includes(id)), ...ids].slice(-ACKED_MAX)
    // Sent again even when nothing differs: an event that came a second time means the watch never
    // got the snapshot that named it (the link dropped it), and the same one again is what it needs.
    lastSent = null
    schedule()
  }
  const checkLink = async () => {
    const was = linked
    try { const st = await p.WatchBridge.status(); linked = !!(st && st.paired && st.installed); garmin = withGarmin && linked && !!st!.garmin } catch { linked = false; garmin = false }
    if (withGarmin) writeGarminLink(garmin)
    // A watch that is new here (the app just installed on it, or reinstalled): it has nothing yet,
    // so the snapshot goes again even when it is the same as the last one sent.
    if (linked && !was) { lastSent = null; lastRoutines = null }
    return linked
  }
  await checkLink()
  // Apple Health on the watch follows the phone's own Apple Health switch (Settings → Data).
  let healthOn = false, offHealth = () => {}
  if (health) try {
    const hs = await import('./health-sync.js')
    healthOn = !!(await hs.loadHealth())?.on
    offHealth = hs.onHealthChange((h: { on?: boolean } | null | undefined) => { if (!!h?.on !== healthOn) { healthOn = !!h?.on; schedule() } })
  } catch { /* no Apple Health here: the watch measures nothing */ }
  const send = async () => {
    tm = null
    if (useStore.getState().tourSandbox) return
    // Not before the store has its copy: an empty one would tell the watch its workout is over.
    if (!linked || !storeReady()) return
    try {
      const S = useStore.getState().S
      // Settings → Modules: the Watch module off pauses the watch the same way as its own switch.
      const prefs = isOn(S, 'watch') ? readWatchPrefs() : { ...readWatchPrefs(), enabled: false }
      // Settings → Apple Watch: off, the watch is told there is nothing (no workout, nothing ready).
      const snap: WatchSnapshot = prefs.enabled
        ? buildSnapshot(S, { timer: watchRestTimer(useUI.getState().timer), ready: readyFor(S), activeAt: phoneActiveAt(S.active), restAt: restAtFor(S.active?.id) })
        : { v: SNAPSHOT_VERSION, unit: S.unit === 'lb' ? 'lb' : 'kg', active: null, ready: null, paused: true }
      // The phone's clock as it made this: each watch works out how far off its own clock is.
      snap.now = Date.now()
      // Every routine goes as a file; the snapshot's own (fitted) list stays for a watch that has no file yet.
      if (snap.ready !== fileOf) { fileOf = snap.ready; file = routinesFile(snap.ready) }
      if (file) snap.routinesHash = file.hash
      // What Settings → Apple Watch compares with the watch's report: today's routines and the others.
      // a file is made only from a ready list with routines in it
      const count = file ? (snap.ready!.today?.routineIds?.length || 0) + snap.ready!.others.length : 0
      noteRoutinesSent(file ? { hash: file.hash, count } : null)
      // Apple Health on the watch pauses with the Health module, as the phone's own sync does.
      const hOn = healthOn && isOn(S, 'health')
      snap.settings = { ...settingsForWatch(prefs, hOn), ...watchExtras(S, prefs.show), forgotten: forgottenForWatch(readForgottenPrefs(), gymReminderOn()) }
      // Forgotten workouts: the phone left the gym during this workout (the watch asks at once).
      if (snap.active?.id) {
        const f = readForgottenState(snap.active.id)
        if (f.leftAt) snap.active.leftGymAt = f.leftAt
      }
      if (prefs.enabled && isOn(S, 'motivation')) snap.streak = streakFor(S)
      // Discarded here: the watch drops its Apple Health workout instead of saving it (#776).
      const discarded = discardedFor(Date.now(), S)
      if (discarded.length) snap.discarded = discarded
      // Recent saved workouts' end times so a late snapshot on the watch caps session HR (#1370).
      const ended = endedFor(S)
      if (ended) snap.ended = ended
      // The events applied here lately: the watch's outbox lets go of them, and its own copy of a
      // set it ticked gives way to the phone's from then on (an untick or edit here sticks).
      const acked = ackedIds()
      if (acked.length) snap.acked = acked
      // With Apple Health on: the deleted workouts, so the watch removes the copies it saved. The
      // discarded ones too: a copy saved before the watch heard (it was away, or ended the workout
      // itself as forgotten) is taken out once it does.
      if (hOn) {
        const gone = [...healthGoneFor(S), ...discarded.map(id => 'opengym-w-' + id).reverse()]
        if (gone.length) snap.healthGone = [...new Set(gone)]
      }
      const fit = JSON.stringify(fitSnapshot(snap, SNAPSHOT_MAX_BYTES, ascii ? iosBytes : undefined))
      const json = ascii ? asciiJson(fit) : fit
      // With the Watch module (or the watch's own switch) off this is the empty snapshot, so the
      // Garmin pauses with the others.
      const naming = garmin && unnamed.length > GARMIN_ACKED_MAX ? unnamed.slice(0, GARMIN_ACKED_MAX) : null
      const g = garmin ? JSON.stringify(garminSnapshot(naming ? { ...snap, acked: naming } : snap)) : null
      const sent = g ? json + '\n' + g : json
      // `now` changes every time: not a change worth sending by itself.
      const same = sent.replace(/"now":\d+,?/g, '')
      if (same !== lastSent) {
        sentAt = Date.now()
        const r = await p.WatchBridge.sendSnapshot(g ? { json, garmin: g } : { json })
        if (r && r.sent) lastSent = same
        // The next list of ids goes with the next snapshot (the newest ones are in every one).
        unnamed = naming ? unnamed.filter(id => !naming.includes(id)) : []
        if (unnamed.length) schedule()
      }
      // The watch reports another file than the one sent, minutes after it went: lost on the way (a
      // transfer the system gave up on) or not kept there. It goes again, once per report, so a
      // watch that cannot keep it is not sent it with every set.
      const ws = readWatchStatus()
      if (lastRoutines && typeof ws?.routinesHash === 'string' && ws.routinesHash !== lastRoutines &&
        (ws.at as number) > routinesAt + ROUTINES_GRACE_MS && ws.at !== retriedAt) { retriedAt = ws.at; lastRoutines = null }
      // Held here: a send that overlaps this one may replace `file` while this upload is on its way.
      const f = file
      if (f && f.hash !== lastRoutines) {
        // An older or F-Droid build has no such call: the snapshot's list is all it gets.
        try { const r = await p.WatchBridge.sendRoutines?.({ json: f.json, hash: f.hash }); if (r?.sent) { lastRoutines = f.hash; routinesAt = Date.now() } } catch { /* tried again with the next snapshot */ }
      }
      // The workout's animations, once per workout and exercise (the native side remembers).
      // Not with the watch's Animation switch off: nothing on the watch would draw them (Wear OS hides them too).
      const clips = prefs.enabled && withClips && (prefs.show as Record<string, unknown>).clip !== false ? clipsFor(S) : []
      const key = S.active ? S.active.id + '|' + clips.map(c => c.exId).join(',') : ''
      if (clips.length && key !== lastClips) {
        await p.WatchBridge.sendClips({ wid: S.active!.id, clips })
        lastClips = key
      } else if (!S.active && lastClips) {
        // The workout is over: animations still on their way to the watch are not wanted any more.
        lastClips = null
        await p.WatchBridge.dropClips?.()
      }
    } catch { /* no watch, or not now: the next change tries again */ }
  }
  // The tour's practice workout (useStore enterTourSandbox) never reaches the watch.
  // A change goes at once (in the next turn, so a tick and the rest it starts go as one) when no
  // snapshot went in the last SEND_DEBOUNCE_MS; inside that, once at its end. A tick on the phone
  // used to wait 400 ms every time, which is what "the watch lags behind" was partly made of (#882).
  const schedule = () => {
    if (!linked || useStore.getState().tourSandbox) return
    if (tm) return
    // (a clock set back since the last one counts as long ago, or nothing would go for a day)
    const since = Date.now() - sentAt
    const wait = since >= 0 && since < SEND_DEBOUNCE_MS ? SEND_DEBOUNCE_MS - since : 0
    tm = setTimeout(send, wait)
  }
  // The app is going to the background or being locked: what waits goes now, not on the next
  // open (a Finish followed at once by the lock button).
  const flush = () => { if (!tm) return; clearTimeout(tm); tm = null; send() }
  let givingIds = false
  const offStore = useStore.subscribe((s, prev) => {
    // Boot done: what the watch sent meanwhile is applied now, and the watch hears the real state.
    if (s.ready && !prev.ready) { drainWatchEvents(); schedule() }
    if (s.S === prev.S) return
    // Not while the store boots (its first copy replaces an empty one).
    if (s.ready !== false && prev.ready !== false && !givingIds) {
      // The running workout changed here (a tick, an edit): the watch's idle clock starts again.
      // Ids given to its rows are nobody's edit.
      if (s.S?.active && s.S.active !== prev.S?.active && s.S.active.id === prev.S?.active?.id && !useStore.getState().tourSandbox) {
        notePhoneEdit(s.S.active.id)
        // A done set's numbers changed by hand here: stamped, so an older change from a watch
        // that arrives later does not undo it (setStamp).
        const edited = applyingWatch ? [] : editedDoneRows(prev.S.active, s.S.active)
        if (edited.length && typeof s.update === 'function') {
          const at = Date.now()
          givingIds = true
          try { s.update(x => { for (const [i, j] of edited) { const r = x.active?.entries?.[i]?.sets?.[j]; if (r) r.eat = Math.max(at, setStamp(r) + 1) } }, false) } catch { /* the tick's time stands */ } finally { givingIds = false }
        }
      }
      const gone = leftUnsaved(prev.S, s.S, { tour: !!(s.tourSandbox || prev.tourSandbox) })
      if (gone && !discardedFor().includes(gone)) {
        markDiscarded(gone)
        if (MOBILE) import('./health-sync.js').then(m => m.dropWorkoutHrSamples(gone, { S: () => useStore.getState().S })).catch(() => {})
      }
    }
    schedule()
    // The running workout ended or changed here: a start from the watch that waited for it applies now.
    if (prev.S?.active?.id && s.S?.active?.id !== prev.S.active.id) drainWatchEvents()
    // A workout started on the phone: the watch app opens with it (HealthKit's startWatchApp).
    if (linked && shouldOpenOnWatch(prev.S?.active, s.S?.active)) Promise.resolve().then(() => p.WatchBridge.openOnWatch({ type: plannedType(s.S.active!.entries) || undefined })).catch(() => {})
    // Every row of the running workout gets its id before the watch hears of it (#1162), in a
    // change of its own that nobody counts as an edit. Not the tour's practice workout.
    const st = useStore.getState()
    if (!givingIds && st.ready !== false && !st.tourSandbox && needsSetIds(st.S?.active) && typeof st.update === 'function') {
      givingIds = true
      try { st.update(x => { ensureSetIds(x.active) }, false) } catch { /* the snapshot goes without ids */ } finally { givingIds = false }
    }
  })
  // The rest as the watch needs it changes when it starts, stops or is paused, not every second.
  const restOf = (t: RestTimer | null) => (t ? `${t.endsAt}|${!!t.paused}|${!!t.ready}` : '')
  const offUI = useUI.subscribe((s, prev) => {
    if (s.timer === prev.timer || restOf(s.timer) === restOf(prev.timer)) return
    // A change of the rest made here gets its time (a watch's event stamps its own: applyRestStep).
    const A = useStore.getState().S?.active
    if (A?.id && !useStore.getState().tourSandbox) noteRestChange(A.id, s.timer)
    schedule()
  })
  const offPrefs = onWatchPrefs(() => schedule())
  const offForgotten = onForgottenChange(() => schedule())
  ackListeners.add(onAcked)
  circuitListeners.add(schedule)
  // The watch speaks the app's language, not its own system's: told again when it changes (the
  // exercise names in the snapshot change with it too).
  let offLang = () => {}
  try { offLang = onLangChange(() => schedule()) } catch { /* a test without i18n */ }
  const sub = await p.WatchBridge.addListener('watchEvent', () => { drainWatchEvents() })
  // The link itself changed (the session finished activating after launch, a watch was paired, the
  // app was installed on it): asked again, and the snapshot sent when there is a watch now.
  // Sent again even when unchanged: a reinstalled watch app starts with nothing.
  const subLink = await Promise.resolve(p.WatchBridge.addListener('watchState', () => { checkLink().then(() => { lastSent = null; schedule() }) })).catch(() => null)
  const onVisible = () => {
    if (document.visibilityState !== 'visible') { flush(); return }
    // The app in front with a workout running counts as using it, for the watch's idle clock.
    notePhoneOpen(useStore.getState().S?.active?.id)
    drainWatchEvents()
    checkLink().then(() => schedule())
  }
  document.addEventListener('visibilitychange', onVisible)
  // Asked once more now that the listeners are there: the link may have come up (watchState) while
  // the first answer above was on its way, and that event had no one to hear it. Without this the
  // watch heard nothing until the app went to the background and came back.
  if (!linked) await checkLink()
  // A workout and a rest that came back with the app: the rows get their ids, and a rest restored
  // as it was is no new change (its stamp is on disk), one that differs is.
  {
    const st = useStore.getState()
    if (st.ready !== false && !st.tourSandbox && needsSetIds(st.S?.active) && typeof st.update === 'function') {
      givingIds = true
      try { st.update(x => { ensureSetIds(x.active) }, false) } catch { /* without ids */ } finally { givingIds = false }
    }
    if (st.S?.active?.id && !st.tourSandbox) noteRestChange(st.S.active.id, useUI.getState().timer)
  }
  schedule()
  drainWatchEvents()
  return () => { ackListeners.delete(onAcked); circuitListeners.delete(schedule); offStore(); offUI(); offPrefs(); offForgotten(); offHealth(); offLang(); sub?.remove?.(); subLink?.remove?.(); document.removeEventListener('visibilitychange', onVisible); clearTimeout(tm ?? undefined) }
}

// Test seams.
export function _setWatchPluginForTest (plugin: WatchBridgeLink | null | undefined, getState?: (() => Partial<ReturnType<WatchStore['getState']>> | null | undefined) | null): void { pluginP = Promise.resolve(plugin ? { WatchBridge: plugin } : null); getStateRef = getState || null }
export function _resetWatchSync (): void { restClock = null; uiRef = null; extraLinks.clear(); pendingPersistByLink.clear(); ackListeners.clear(); startedOnWatch.clear(); claimedByWatch.clear(); handlers = null; appHandlers = null; pluginP = null; getStateRef = null; draining = null; drainAgain = false; rerunSoon = false; rerunDelayMs = null; clearTimeout(rerunTm ?? undefined); rerunTm = null; failedTries.clear(); storageRetry.clear(); pendingHrFinishesMem.clear(); pendingFinishDecisions.clear(); acceptedFinishesMem.clear(); rejectedFinishesMem.clear(); watchFinishesLoaded = false; watchFinishesFileOk = false; watchFinishesLoadP = null; acceptedFinishesFile.clear(); rejectedFinishesFile.clear(); watchHrSeries.clear(); editedHere = { wid: null, at: 0 }; openedHere = { wid: null, at: 0 }; applyingWatch = false; try { localStorage.removeItem(ACCEPTED_FINISHES_KEY); localStorage.removeItem(REJECTED_FINISHES_KEY); localStorage.removeItem(PENDING_HR_FINISHES_KEY) } catch { /* test env */ } }

/**
 * Writes `fields` (heart rate) onto one set: in the running session when it is that workout, else in
 * the saved workout of that id, which is then stamped as edited so the next sync keeps the change
 * (lib/sync-merge.js: of two copies of a workout the one edited last wins). Only these optional
 * fields are ever added; nothing is removed or renamed.
 */
export function patchSetIn (s: WatchProfile, { wid, exId, entryIdx, setIdx, side = null, sid = null }: SetWhere, fields: TickFields, stamp?: ((w: LiveWorkout) => void) | null, { ifNewer = null, recount = null }: { ifNewer?: number | null; recount?: ((w: LiveWorkout) => void) | null } = {}): boolean {
  // One side of a per-side set: that side takes the numbers and the tick, the row's own w/r/done
  // follow from both sides (lib/workout-model.js syncSideAggregate).
  const write = (set: LiveSetRow, given: TickFields) => {
    // A weight from the watch is in the exercise's own unit (#657), the one it was sent in.
    const f: TickFields = given.w != null ? { ...given, w: storedWeight(s, exId, given.w, side && isSideSet(set) ? set.sides![side]?.w : set.w) } : given
    // A warm-up whose numbers the watch changed is set by hand, as on the phone (#525).
    const cur: SideHalf = side && isSideSet(set) ? set.sides![side] || {} : set
    if (isWarmupRow(set) && ((f.w != null && f.w !== cur.w) || (f.r != null && f.r !== cur.r))) set.edited = true
    if (side && isSideSet(set)) {
      const { w, r, done, rpe, rir, ...rest } = f
      const one = { ...set.sides![side] }
      if (w != null) one.w = w
      if (r != null) one.r = r
      if (done) one.done = true
      // a side's effort is that side's (the row's follows from both, as on the phone)
      if (rpe != null) one.rpe = rpe
      if (rir != null) one.rir = rir
      set.sides = { ...set.sides, [side]: one }
      const agg = syncSideAggregate(set)
      for (const k of Object.keys(set)) if (!(k in agg)) delete set[k]
      Object.assign(set, agg, rest)
    } else Object.assign(set, f)
  }
  const find = (w: LiveWorkout | null | undefined): LiveSetRow | null => {
    if (!w || !Array.isArray(w.entries)) return null
    // By the set's own id when the watch sent one (#1162): that row wherever it is, or none.
    if (sidOk(sid)) { const hit = rowBySid(w, sid); return hit ? w.entries[hit[0]]!.sets[hit[1]]! : null }
    const i = w.entries[entryIdx!] && w.entries[entryIdx!]!.id === exId ? entryIdx! : w.entries.findIndex(e => e && e.id === exId)
    return i >= 0 ? w.entries[i]!.sets?.[setIdx!] || null : null
  }
  if (s.active && s.active.id === wid) {
    const set = find(s.active)
    if (set) write(set, fields)
    return !!set
  }
  const w = (s.workouts || []).find(x => x && x.id === wid)
  // A set the watch logged after the phone saved the workout, of an exercise the phone had left
  // without a set done (so not in what it saved), or past its last row: it gets its place there.
  const set = find(w) || (w && Array.isArray(w.entries) && fields.done && exId != null && Number.isInteger(setIdx) && setIdx! >= 0 && setIdx! < 100 ? lateRow(w, exId, setIdx!, sidOk(sid) ? sid : null) : null)
  if (!set) return false
  // Two changes of the same set: the later one wins (a tick from the watch older than an edit
  // made on the phone since keeps the phone's numbers; its heart rate still lands).
  let f: TickFields = fields
  if (ifNewer != null && set.done && setStamp(set) > ifNewer) {
    f = {}
    if (fields.hr) f.hr = fields.hr
    if (fields.restHr) f.restHr = fields.restHr
    // the watch's effort still lands on a set that has none
    if (set.rpe == null && set.rir == null) Object.assign(f, effortFrom(fields))
    if (!Object.keys(f).length) return false
  }
  const before = JSON.stringify(set)
  write(set, f)
  // The same event again (the queue handed it over twice): nothing new, so the saved workout is
  // not stamped as edited now, which would let it win over a later edit made on another device.
  if (JSON.stringify(set) === before) return true
  if (recount) recount(w!)
  if (stamp) stamp(w!)
  return true
}

type HrAggregate = { avg: number; max: number; n?: number }
type RangedSample = [number, number, number | null, number | null]

// Averaged watch buckets may carry the span of the readings they merged ([t, bpm, minT, maxT]);
// plain [t, bpm] points are single readings.
function rangedSamples (samples: unknown): RangedSample[] {
  const out: RangedSample[] = []
  for (const x of Array.isArray(samples) ? samples : []) {
    const [pair] = cleanSamples([x]) as [number, number][]
    if (!pair) continue
    const lo = Array.isArray(x) ? num(x[2]) : null
    const hi = Array.isArray(x) ? num(x[3]) : null
    out.push(lo != null && lo > 0 && hi != null && hi > 0 && lo <= hi ? [pair[0], pair[1], lo, hi] : [pair[0], pair[1], null, null])
  }
  return out.sort((a, b) => a[0] - b[0])
}

// Readings known to lie inside [start, end]. A bucket whose merged readings cross either edge cannot
// be split without the originals, so it is left out; plain readings exactly on an edge stay.
function samplesInWindow (list: RangedSample[], start: number, end: number): [number, number][] {
  return list
    .filter(([t, , lo, hi]) => (lo != null && hi != null
      ? lo >= start && hi <= end && t >= start && t <= end
      : t >= start && t <= end))
    .map(([t, bpm]) => [t, bpm] as [number, number])
}
function hrAggregateFrom (list: RangedSample[], inside: [number, number][], hr: unknown): HrAggregate | null {
  if (!inside.length) return null
  const clean = sanitizeHr(hr) as { avg: number; max: number } | null
  // Retain the supplied aggregate only when every sample lies within the exact [start, end]
  // interval; if any sample falls outside, compute strictly from the in-window readings.
  if (inside.length < list.length || !clean) {
    let sum = 0, max = 0
    for (const [, bpm] of inside) { sum += bpm; if (bpm > max) max = bpm }
    const derived = sanitizeHr({ avg: sum / inside.length, max }) as { avg: number; max: number } | null
    return derived ? { ...derived, n: inside.length } : null
  }
  const rawHr = hr && typeof hr === 'object' ? hr as { n?: unknown } : null
  const n = Math.max(0, Math.round(Number(rawHr?.n) || 0))
  return { ...clean, ...(n > 0 ? { n } : {}) }
}
function hrInWindow (w: LiveWorkout | null | undefined, hr: unknown, samples: unknown): HrAggregate | null {
  const start = num(w?.start)
  const pausedAt = num(w?.pausedAt)
  const end = num(w?.end) ?? (pausedAt != null && pausedAt > 0 ? pausedAt : null)
  const list = rangedSamples(samples)
  if (list.length && start != null && start > 0 && end != null && end >= start) {
    return hrAggregateFrom(list, samplesInWindow(list, start, end), hr)
  }
  const clean = sanitizeHr(hr) as { avg: number; max: number } | null
  if (!clean) return null
  const rawHr = hr && typeof hr === 'object' ? hr as { n?: unknown } : null
  const n = Math.max(0, Math.round(Number(rawHr?.n) || 0))
  return { ...clean, ...(n > 0 ? { n } : {}) }
}

const validBpm = (v: unknown): number => {
  const n = num(v)
  if (n == null) return 0
  return (sanitizeHr({ avg: n, max: n }) as { max: number } | null)?.max ?? 0
}

const samplesDisjoint = (a: [number, number][], b: [number, number][]): boolean =>
  !a.length || !b.length || a[a.length - 1]![0] < b[0]![0] || b[b.length - 1]![0] < a[0]![0]

const samePairs = (a: [number, number][], b: [number, number][]): boolean =>
  a.length === b.length && a.every((p, i) => { const q = b[i]; return q !== undefined && p[0] === q[0] && p[1] === q[1] })

const putWatchHrSeries = (wid: string, samples: [number, number][], n: number, sum: number | null = null, max: number | null = null): void => {
  watchHrSeries.delete(wid)
  watchHrSeries.set(wid, { samples, n, sum, max })
  while (watchHrSeries.size > WATCH_HR_SERIES_MAX) {
    const oldest = watchHrSeries.keys().next().value
    if (oldest === undefined) break
    watchHrSeries.delete(oldest)
  }
}

const summaryFromSamples = (samples: [number, number][], n: number): { avg: number; max: number; src: 'watch'; n: number } | null => {
  if (!samples.length) return null
  let sum = 0, max = 0
  for (const [, bpm] of samples) { sum += bpm; if (bpm > max) max = bpm }
  const derived = sanitizeHr({ avg: sum / samples.length, max }) as { avg: number; max: number } | null
  return derived ? { avg: derived.avg, max: derived.max, src: 'watch', n: Math.max(n, samples.length) } : null
}

/**
 * Reconciles a saved workout's watch HR summary after its `[start, end]` bounds change (e.g. when
 * the user shortens a saved workout). Recomputes strictly from in-window samples if any exist, or
 * clears `w.hr` when none remain. Stamps the saved workout when changed.
 */
export function reconcileWatchHrBounds (s: WatchProfile | null | undefined, wid: string | null | undefined, stamp?: ((w: LiveWorkout) => void) | null, cachedSamples: unknown = null): boolean {
  if (!wid) return false
  const w = (s?.workouts || []).find(x => x && x.id === wid)
  if (!w) return false
  const start = num(w.start)
  const end = num(w.end)
  if (start == null || start <= 0 || end == null || end < start) return false
  const cur = w.hr && typeof w.hr === 'object' ? w.hr as { avg?: number; max?: number; src?: string; n?: unknown } : null
  const mem = watchHrSeries.get(wid)
  const rCached = rangedSamples(cachedSamples)
  const rMem = mem ? rangedSamples(mem.samples) : []
  if (!rCached.length && !rMem.length) {
    if (cur?.src === 'watch') {
      delete w.hr
      watchHrSeries.delete(wid)
      if (stamp) stamp(w)
      return true
    }
    return false
  }
  const cIn = samplesInWindow(rCached, start, end)
  const mIn = samplesInWindow(rMem, start, end)
  let inWin: [number, number][] = mIn
  if (cIn.length && mIn.length) inWin = mergeHrSamples(cIn, mIn, cIn.length, mIn.length).samples
  else if (cIn.length) inWin = cIn
  if (!inWin.length) {
    watchHrSeries.delete(wid)
    if (cur?.src === 'watch') {
      delete w.hr
      if (stamp) stamp(w)
      return true
    }
    return false
  }
  const next = summaryFromSamples(inWin, inWin.length)
  if (!next) return false
  putWatchHrSeries(wid, inWin, next.n, null, null)
  if (cur?.src === 'watch' && cur.avg === next.avg && cur.max === next.max && (Number(cur.n) || 0) === next.n) return false
  w.hr = next
  if (stamp) stamp(w)
  return true
}

/**
 * Writes session-wide watch heart rate (`{ avg, max, src: 'watch', n }`) onto the running or saved
 * workout of id `wid` (#1370). Keeps a watch reading over one from Health Connect, merges
 * non-overlapping watch intervals by time range (retaining reading-count-weighted averages and
 * unclipped raw interval maxima), and skips retry duplicates. When `samples` are given and extend
 * outside the active/paused or saved interval, recomputes the aggregate from samples inside it.
 * Stamps a saved workout when changed.
 */
export function patchWorkoutHrIn (s: WatchProfile | null | undefined, wid: string | null | undefined, hr: unknown, stamp?: ((w: LiveWorkout) => void) | null, samples: unknown = null, priorSamples: unknown = null): boolean {
  if (!wid) return false
  const put = (w: LiveWorkout) => {
    const cur = w?.hr && typeof w.hr === 'object' ? w.hr as { avg?: number; max?: number; src?: string; n?: unknown } : null
    const ranged = rangedSamples(samples)
    if (ranged.length) {
      const start = num(w?.start)
      const pausedAt = num(w?.pausedAt)
      const end = num(w?.end) ?? (pausedAt != null && pausedAt > 0 ? pausedAt : null)
      const hasWindow = start != null && start > 0 && end != null && end >= start
      const filterPrior = (list: unknown): { samples: [number, number][]; clipped: boolean } => {
        const r = rangedSamples(list)
        const inside = hasWindow ? samplesInWindow(r, start!, end!) : r.map(([t, bpm]) => [t, bpm] as [number, number])
        return { samples: inside, clipped: r.length > inside.length }
      }
      const incomingInWin = hasWindow ? samplesInWindow(ranged, start!, end!) : ranged.map(([t, bpm]) => [t, bpm] as [number, number])
      if (!incomingInWin.length) {
        if (cur?.src === 'watch' && hasWindow) {
          const mem = watchHrSeries.get(wid)
          if (mem) {
            const memF = filterPrior(mem.samples)
            if (memF.clipped) {
              if (!memF.samples.length) {
                delete w.hr
                watchHrSeries.delete(wid)
                return true
              }
              const next = summaryFromSamples(memF.samples, memF.samples.length)
              putWatchHrSeries(wid, memF.samples, memF.samples.length, null, null)
              if (!next) { delete w.hr; return true }
              if (cur.avg === next.avg && cur.max === next.max && (Number(cur.n) || 0) === next.n) return false
              w.hr = next
              return true
            }
          }
        }
        return false
      }
      const single = hrInWindow(w, hr, samples)
      if (!single) return false
      const incomingClipped = ranged.length > incomingInWin.length
      const incomingPeak = incomingClipped ? 0 : validBpm(single.max)
      const incN = single.n || incomingInWin.length
      const incomingSum = !incomingClipped && incN > 0 ? single.avg * incN : null
      if (cur?.src === 'watch') {
        const priorObj = priorSamples && typeof priorSamples === 'object' && !Array.isArray(priorSamples)
          ? priorSamples as { samples?: unknown; n?: unknown; avg?: unknown; max?: unknown }
          : null
        const priorRawList = priorObj ? priorObj.samples : priorSamples
        const mem = watchHrSeries.get(wid)
        const priorF = filterPrior(priorRawList)
        const memF = mem ? filterPrior(mem.samples) : { samples: [] as [number, number][], clipped: false }
        const anyClipped = priorF.clipped || memF.clipped || incomingClipped
        const priorArr = priorF.samples
        const memArr = memF.samples
        const priorRawN = Math.max(0, Math.round(Number(priorObj?.n) || 0))
        const priorArrAvg = validBpm(priorObj?.avg)
        const priorArrN = priorF.clipped ? priorArr.length : Math.max(priorRawN, priorArr.length)
        const priorArrSum = !priorF.clipped && priorArrAvg > 0 && priorArrN > 0 ? priorArrAvg * priorArrN : null
        const memN = memF.clipped ? memArr.length : Math.max(mem?.n || 0, memArr.length)
        const memSum = memF.clipped ? null : (mem?.sum ?? null)
        const priorArrPeak = priorF.clipped ? 0 : validBpm(priorObj?.max)
        const memPeak = memF.clipped ? 0 : validBpm(mem?.max)
        let priorInWin: [number, number][] = memArr
        let priorN = memN
        let priorSum: number | null = memSum
        let priorPeak = memPeak
        if (priorArr.length && memArr.length) {
          const combinedPrior = mergeHrSamples(priorArr, memArr, priorArrN, memN)
          priorInWin = combinedPrior.samples
          priorN = combinedPrior.n
          priorPeak = Math.max(priorArrPeak, memPeak)
          if (priorF.clipped || memF.clipped) {
            priorSum = null
          } else if (samplesDisjoint(priorArr, memArr) && priorArrSum != null && memSum != null) {
            priorSum = priorArrSum + memSum
          } else if (samePairs(priorArr, memArr)) {
            priorSum = (memN >= priorArrN && memSum != null) ? memSum : (priorArrSum ?? memSum)
          } else if (samePairs(combinedPrior.samples, memArr) && memSum != null) {
            priorSum = memSum
          } else if (samePairs(combinedPrior.samples, priorArr) && priorArrSum != null) {
            priorSum = priorArrSum
          } else {
            priorSum = null
          }
        } else if (priorArr.length) {
          priorInWin = priorArr
          priorN = priorF.clipped ? priorArr.length : Math.max(priorRawN || (Number(cur.n) || 0), priorArr.length)
          const avg0 = priorF.clipped ? 0 : (priorArrAvg || validBpm(cur.avg))
          priorSum = !priorF.clipped && avg0 > 0 && priorN > 0 ? avg0 * priorN : null
          priorPeak = priorF.clipped ? 0 : (priorArrPeak || validBpm(cur.max))
        } else if (memArr.length) {
          priorN = memF.clipped ? memArr.length : Math.max(memN, Number(cur.n) || 0)
          const avg0 = memF.clipped ? 0 : validBpm(cur.avg)
          priorSum = memF.clipped ? null : (memSum ?? (avg0 > 0 && priorN > 0 ? avg0 * priorN : null))
          priorPeak = memF.clipped ? 0 : (memPeak || (mem?.max === undefined ? validBpm(cur.max) : 0))
        }
        if (priorInWin.length) {
          const merged = mergeHrSamples(priorInWin, incomingInWin, priorN, incN)
          if (!merged.changed && priorSamples == null && !anyClipped) {
            putWatchHrSeries(wid, merged.samples, merged.n, priorSum ?? incomingSum, priorPeak > 0 ? priorPeak : (incomingPeak > 0 ? incomingPeak : null))
            return false
          }
          let next: { avg: number; max: number; src: 'watch'; n: number } | null
          let storedSum: number | null
          let storedMax: number | null
          if (merged.combined) {
            const base = summaryFromSamples(merged.samples, merged.n)
            const peak = base ? Math.max(base.max, priorPeak, incomingPeak) : 0
            let finalSum: number | null = null
            if (!anyClipped) {
              if (merged.changed && samplesDisjoint(priorInWin, incomingInWin) && priorSum != null && incomingSum != null) {
                finalSum = priorSum + incomingSum
              } else if (!merged.changed && priorSum != null) {
                finalSum = priorSum
              }
            }
            if (base && finalSum != null && merged.n > 0) {
              const weighted = sanitizeHr({ avg: finalSum / merged.n, max: peak }) as { avg: number; max: number } | null
              next = weighted ? { avg: weighted.avg, max: weighted.max, src: 'watch' as const, n: merged.n } : { ...base, max: peak }
              storedSum = finalSum
              storedMax = peak
            } else {
              next = base ? { ...base, max: peak } : null
              storedSum = null
              storedMax = (priorPeak > 0 || incomingPeak > 0) ? peak : null
            }
          } else {
            if ((!merged.changed && anyClipped) || incomingClipped) {
              next = summaryFromSamples(merged.samples, merged.n)
              storedSum = null
              storedMax = null
            } else {
              next = { avg: single.avg, max: single.max, src: 'watch' as const, n: merged.n }
              storedSum = merged.changed ? incomingSum : (priorSum ?? incomingSum)
              storedMax = merged.changed
                ? (!incomingClipped ? single.max : null)
                : (priorPeak > 0 ? priorPeak : (!incomingClipped ? single.max : null))
            }
          }
          putWatchHrSeries(wid, merged.samples, merged.n, storedSum, storedMax)
          if (!next) return false
          if (cur.avg === next.avg && cur.max === next.max && (Number(cur.n) || 0) === next.n) return false
          if (!merged.combined && !merged.changed && !anyClipped && (Number(cur.n) || 0) >= next.n) return false
          w.hr = next
          return true
        }
      }
      putWatchHrSeries(wid, incomingInWin, incN, incomingSum, incomingClipped ? null : single.max)
      const next = { avg: single.avg, max: single.max, src: 'watch' as const, ...(incN > 0 ? { n: incN } : {}) }
      if (cur?.src === 'watch' && (Number(cur.n) || 0) >= incN && cur.avg === next.avg && cur.max === next.max) return false
      if (cur?.src === 'watch' && (Number(cur.n) || 0) > incN) return false
      w.hr = next
      return true
    }
    const resolved = hrInWindow(w, hr, samples)
    if (!resolved) return false
    const n = resolved.n || 0
    const next = { avg: resolved.avg, max: resolved.max, src: 'watch', ...(n > 0 ? { n } : {}) }
    if (cur?.src === 'watch' && (Number(cur.n) || 0) >= n && cur.avg === next.avg && cur.max === next.max) return false
    if (cur?.src === 'watch' && (Number(cur.n) || 0) > n) return false
    w.hr = next
    return true
  }
  if (s?.active && s.active.editingWorkoutId == null && s.active.id === wid) return put(s.active)
  const w = (s?.workouts || []).find(x => x && x.id === wid)
  if (!w || !put(w)) return false
  if (stamp) stamp(w)
  return true
}

/**
 * The running workout gets the row a set from the watch names when it has none: the rows up to
 * `setIdx` in its exercise (each like the last one there, not done), and the exercise itself, at
 * the end, when the workout does not have it (`build(exId)` makes it as adding it by hand would;
 * null for an exercise this phone does not know). With `fields`, the set is written into the row
 * in the same change. Returns whether the row is there now.
 */
export function ensureWatchSet (s: WatchProfile | null | undefined, where: SetWhere | null | undefined, build: ((exId: string) => unknown) | null | undefined, fields: TickFields | null = null, stamp: ((w: LiveWorkout) => void) | null = null, opts: { ifNewer?: number | null; recount?: ((w: LiveWorkout) => void) | null } = {}): boolean {
  const { exId, setIdx } = where || {}
  const A = s?.active
  if (!A || !Array.isArray(A.entries) || A.editingWorkoutId || exId == null || !Number.isInteger(setIdx) || setIdx! < 0 || setIdx! >= 100) return false
  // The exercise at the event's place when it is that one (the same exercise can be in twice).
  let e = A.entries[where!.entryIdx!]?.id === exId ? A.entries[where!.entryIdx!] : A.entries.find(x => x && x.id === exId)
  if (!e) {
    let made: unknown = null
    try { made = build ? build(exId) : null } catch { made = null }
    if (!made || typeof made !== 'object') return false
    e = { ...made, id: exId, sets: Array.isArray((made as { sets?: unknown }).sets) ? (made as { sets: LiveSetRow[] }).sets : [] }
    A.entries.push(e)
  }
  if (!Array.isArray(e.sets)) e.sets = []
  // A set named by an id this workout has no row for (#1162): a row of its own at the end of the
  // exercise, with that id, never a place another set holds now.
  if (sidOk(where!.sid)) {
    if (!rowBySid(A, where!.sid)) {
      if (e.sets.length >= 100) return false
      while (e.sets.length < setIdx!) e.sets.push(rowLike(e.sets[e.sets.length - 1]))
      e.sets.push({ ...rowLike(e.sets[e.sets.length - 1]), sid: where!.sid! })
    }
  } else while (e.sets.length <= setIdx!) e.sets.push(rowLike(e.sets[e.sets.length - 1]))
  // The set itself, when given: written as a set from the watch is anywhere else (patchSetIn).
  if (fields) patchSetIn(s!, { ...where, wid: A.id }, fields, stamp, opts)
  return true
}

// One more row after `l`, as the workout screen's "add set" makes one: the same plan, not done,
// nothing of what was logged on `l` (its time, heart rate, effort, note).
function rowLike (l: LiveSetRow | null | undefined): LiveSetRow {
  if (!l) return { w: null, r: null, done: false }
  if (l.min != null) return { min: l.min, ...(l.speed != null ? { speed: l.speed } : {}), done: false }
  if (isSideSet(l)) {
    const side = (v: SideHalf | null | undefined) => ({ w: v?.w ?? null, r: v?.r ?? null, done: false })
    return { w: l.w ?? null, r: l.r ?? null, done: false, sides: { L: side(l.sides!.L), R: side(l.sides!.R) } }
  }
  return { w: l.w ?? null, r: l.r ?? null, ...(l.sec != null ? { sec: l.sec } : {}), done: false }
}

/** The row for set `setIdx` of `exId` in saved workout `w`, made with its entry when missing. */
function lateRow (w: LiveWorkout, exId: string, setIdx: number, sid: string | null = null): LiveSetRow {
  let e = w.entries.find(x => x && x.id === exId)
  if (!e) { e = { id: exId, sets: [], topW: null, target: null }; w.entries.push(e) }
  if (!Array.isArray(e.sets)) e.sets = []
  // A set with an id that is not there gets its own place: its position when that is past the last
  // row, else a row at the end, never a place another set holds.
  if (sid && e.sets.length > setIdx) { e.sets.push({ w: null, r: null, done: false, sid }); return e.sets[e.sets.length - 1]! }
  if (sid) { while (e.sets.length < setIdx) e.sets.push({ w: null, r: null, done: false }); e.sets.push({ w: null, r: null, done: false, sid }); return e.sets[setIdx]! }
  while (e.sets.length <= setIdx) e.sets.push({ w: null, r: null, done: false })
  return e.sets[setIdx]!
}

/** Whether a watch is paired and has the app, for Settings → Apple Watch. */
/**
 * Settings → Garmin (views/GarminSettings.jsx): the native Garmin calls of WatchBridge
 * (garminStatus, garminPick, garminStore; docs/GARMIN.md). No phone app, or a build without them:
 * null.
 */
export async function garminCall (name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (!['garminStatus', 'garminPick', 'garminStore'].includes(name)) return null
  const p = await watchPlugin()
  if (!p) return null
  try { return (await (p.WatchBridge[name] as (a: Record<string, unknown>) => Promise<unknown>)(args)) || null } catch { return null }
}

/**
 * The Wear OS link by itself, for Settings → Wear OS watch (views/WearSettings.jsx, lib/wear-view.js):
 * { supported, paired, installed, reachable, watches }. A phone app from before the plugin said it
 * that way answers with the plain fields, which are the same thing where there is no Garmin.
 */
export async function wearStatus (): Promise<{ supported: boolean; paired: boolean; installed: boolean; reachable: boolean; watches: unknown[] }> {
  const none = { supported: false, paired: false, installed: false, reachable: false, watches: [] }
  const p = await watchPlugin()
  if (!p) return none
  try {
    const st = await p.WatchBridge.status()
    const w = st?.wear && typeof st.wear === 'object' ? st.wear : (st?.garmin ? null : st)
    if (!w) return none
    return { supported: !!w.supported, paired: !!w.paired, installed: !!w.installed, reachable: !!w.reachable, watches: Array.isArray(w.watches) ? w.watches : [] }
  } catch { return none }
}

export async function watchStatus (): Promise<{ supported: boolean; paired: boolean; installed: boolean; activated?: boolean; reachable?: boolean; wear?: WatchLinkStatus['wear'] }> {
  const p = await watchPlugin()
  if (!p) return { supported: false, paired: false, installed: false }
  try {
    const st = await p.WatchBridge.status()
    // `activated` false: the link is still starting (right after launch), paired/installed not known yet.
    // `reachable`: the watch app is there right now (open, or running its workout session).
    return { supported: true, paired: !!st?.paired, installed: !!st?.installed, activated: st?.activated !== false, reachable: !!st?.reachable, ...(st?.wear && { wear: st.wear }) }
  } catch { return { supported: true, paired: false, installed: false } }
}

/** A round trip to the watch app: { ok, ms }. Only for the Devices sheet and the workout's link check. */
export async function pingWatch (): Promise<{ ok: boolean; ms?: number }> {
  const p = await watchPlugin()
  try { return (await p?.WatchBridge.ping?.()) || { ok: false } } catch { return { ok: false } }
}

/** The Zepp relay's link, when one runs: { linked, reachable }, else null. */
export async function relayStatus (): Promise<{ linked: boolean; reachable: boolean } | null> {
  for (const p of extraLinks) {
    try { const st = await p.WatchBridge.status(); if (st?.paired) return { linked: true, reachable: !!st.reachable } } catch { /* not now */ }
  }
  return null
}

/** The store's state, for the Devices sheet's live signals. */
export const watchState = (): Partial<ReturnType<WatchStore['getState']>> | null => getStateRef?.() ?? null
