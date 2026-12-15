// The watch link, as types (docs/WATCH_SYNC.md, lib/watch-sync.ts, lib/garmin-snapshot.ts). Two
// halves: the snapshot the phone sends every watch (Apple Watch: WatchCore Model.swift; Wear OS:
// android/wear Model.kt; Zepp through lib/watch-relay.js) with the Garmin's cut-down copy, and the
// events the watches send back. Plus the parts of the profile document the link reads beyond
// types/model.ts (a set's id and tick time, the running workout's place and pause, ...).
// Every field a newer phone added is optional: an older watch app reads a newer phone's snapshot.
import type { Entry, ISODate, Millis, Routine, SetRow, State, WeightUnit, Workout } from './model.ts'

/* ---------- the profile, as the watch link reads it ---------- */

/** One side of a per-side set (a unilateral exercise), each ticked on its own. */
export interface SideHalf {
  w?: number | null
  r?: number | null
  done?: boolean
  rpe?: number | null
  rir?: number | null
  [key: string]: unknown
}

/** A set row of a workout, with what the watch link keeps on it. */
export interface LiveSetRow extends SetRow {
  /** The row's own id (#1162), what a watch names it by. */
  sid?: string
  /** When it was ticked (ms). */
  at?: Millis
  /** When its numbers were last changed by hand on the phone while done (ms). */
  eat?: Millis
  sides?: { L?: SideHalf; R?: SideHalf }
  /** A warm-up whose numbers were set by hand. */
  edited?: boolean
  /** Cardio minutes and speed (a cardio row). */
  min?: number | null
  speed?: number | null
}

/** A workout entry with its plan, as the running workout holds it. */
export interface LiveEntry extends Entry {
  sets: LiveSetRow[]
  /** The plan it was started with (rest, name, sets, ...). */
  target?: { restSec?: number | null; name?: string; [key: string]: unknown } | null
  /** The superset group: the entries next to each other with the same one are done in turns. */
  sg?: string | number | null
  /** The routine it came from. */
  rid?: string | null
  name?: string
  topW?: number | null
}

/** A workout (running or saved) as the watch link reads it. */
export interface LiveWorkout extends Workout {
  entries: LiveEntry[]
  /** The exercise on screen. */
  cur?: number
  /** Paused on the phone at this moment (ms) (#976). */
  pausedAt?: Millis | null
  /** Set when the "running" workout is a saved one opened in the editor. */
  editingWorkoutId?: string | null
  /** Logged into the past, not live. */
  backfill?: unknown
}

/** The profile document, with what the watch link reads from it. */
export interface WatchProfile extends State {
  workouts: LiveWorkout[]
  routines: Routine[]
  active?: LiveWorkout | null
  restSec?: number | null
  warmupRestSec?: number | null
  /** Deleted ids and when (lib/sync-merge.js tombstones). */
  deleted?: { workouts?: Record<string, unknown>; [key: string]: unknown } | null
  bodyweight?: { w?: number | null; [key: string]: unknown }[]
  weighIn?: boolean
  autoHolds?: boolean
  birthYear?: number | string | null
}

/** The rest countdown (store/useUI.js `timer`), or a circuit's rest as watchRestTimer gives it. */
export interface RestTimer {
  left?: number
  total?: number
  endsAt?: Millis
  ready?: boolean
  paused?: boolean
  [key: string]: unknown
}

/** What happens to the phone's rest (watchTickRest, a watch's `rest` event). */
export interface RestStep {
  /** The rest from before the tick comes back as it was. */
  keep?: RestTimer | null
  end?: true
  /** The phone's rest ends then. */
  align?: Millis
  /** Seconds to take off. */
  lag?: number
  /** Skip, at this time. */
  skip?: Millis
}

/** The rest timer's store (store/useUI.js), what the watch link calls on it. */
export interface RestUI {
  getState (): {
    timer: RestTimer | null
    putRest (t: RestTimer): void
    stopRest (): void
    skipRest (at: Millis): void
    alignRest (endsAt: Millis): void
    addRest (sec: number): void
  }
  subscribe (fn: (s: { timer: RestTimer | null }, prev: { timer: RestTimer | null }) => void): () => void
}

/** The app store (store/useStore.js), what the watch link reads and calls. */
export interface WatchStoreState {
  S: WatchProfile
  ready?: boolean
  tourSandbox?: unknown
  saveNow?: () => unknown
  update?: (fn: (S: WatchProfile) => void, sync?: boolean) => void
}
export interface WatchStore {
  getState (): WatchStoreState
  subscribe (fn: (s: WatchStoreState, prev: WatchStoreState) => void): () => void
}

/* ---------- the snapshot, phone → watch ---------- */

export interface WatchSideRow { w: number | null; r: number | null; done: boolean }
export interface WatchBest { w?: number | null; r?: number | null; sec?: number | null }

/** One set as the watch shows it. */
export interface WatchSet {
  w: number | null
  r: number | null
  sec: number | null
  done: boolean
  warmup: boolean
  sid?: string
  at?: Millis
  sides?: { L: WatchSideRow; R: WatchSideRow }
  /** Its bands as text (lib/bands.js). */
  band?: string
  /** Metres. */
  m?: number
  /** The rest after this set when it is not the exercise's. */
  rest?: number
}

/** One exercise as the watch shows it. */
export interface WatchEntry {
  id: string
  name: string
  /** 'reps' | 'time' | 'cardio' ('distance' goes as cardio). */
  mode: string
  track?: 'distance'
  restSec: number | null
  /** The "last time" line. */
  last: string | null
  sets: WatchSet[]
  bodyweight?: true
  perSide?: true
  group?: string
  best?: WatchBest
  assisted?: true
  step?: number
  unit?: WeightUnit
  /** What it trains, muscle slug → weight. */
  muscles?: Record<string, number>
}

/** A session the watch can start by itself. */
export interface ReadySession {
  routineIds: string[]
  name: string
  entries: WatchEntry[]
  muscleNames?: Record<string, string>
  healthType?: string
  folder?: string
}
export interface WatchReady { today: ReadySession | null; others: ReadySession[] }

export interface WatchRest { endsAt: Millis; total?: number }

/** The circuit's step for a watch's interval screen while the phone's clock runs (watchCircuit). */
export interface WatchCircuit {
  /** The step's number in the run: a Skip from the watch moves on from this step only. */
  s: number
  /** The run's id (lib/circuit.js startRun): step numbers start again with each run. */
  run?: number
  /** 'prep' (get ready), 'work' or 'rest' (an EMOM minute finished early is a rest). */
  k: string
  /** 'intervals' | 'emom' | 'amrap' | 'circuit' */
  mode: string
  /** The exercise (its index in the workout): on now for work, up next for get ready and a rest. */
  i: number
  /** Its round, from 1, and how many there are (no `n` for AMRAP). */
  r: number
  n?: number
  /** That work's length in seconds; 0 for an open station. */
  sec: number
  /** Work only: the rest after it (s); `last`: no step after it. */
  rest?: number
  last?: true
  /** When the step ends (ms, the phone's clock) and its length (s). */
  endsAt?: Millis
  total?: number
  /** The phone paused the clock, `left` seconds standing. */
  paused?: true
  left?: number
  /** 'L' or 'R': a per-side hold's side. */
  side?: string
  /** A reps station's target as the player has it now. */
  reps?: number
}

/** A group the phone's circuit player runs, for a watch's ready page (watchClocks). */
export interface WatchClock {
  /** The exercises of the group (their index in the workout). */
  at: number[]
  mode: string
  title: string
  plan: string
  /** "6:05 on the clock"; none when a station has no clock. */
  time?: string
}

/** The running workout as the watch shows it. */
export interface WatchActive {
  id: string | null
  name: string
  note?: string
  start?: Millis
  pausedAt?: Millis
  unit: WeightUnit
  cur: number
  restSec: number
  rest: WatchRest | null
  restPaused?: true
  restLeft?: number
  restAt?: Millis
  /** The circuit's step while the phone's clock runs (watchCircuit). */
  circuit?: WatchCircuit
  /** The groups the phone's clock would run, for the ready page (watchClocks). */
  clocks?: WatchClock[]
  entries: WatchEntry[]
  muscleNames?: Record<string, string>
  healthType?: string
  activeAt?: Millis
  leftGymAt?: Millis
}

export interface WatchStreak { weeks: number; thisWeekDone: boolean }

/** The settings part (lib/watch-settings.js settingsForWatch, watchExtras). */
export interface WatchSnapshotSettings {
  health?: boolean
  restHaptics?: boolean
  crown?: string
  lang?: string
  weighIn?: boolean
  workoutNote?: boolean
  lastBw?: number
  show?: { clip?: boolean; hr?: boolean; last?: boolean; kcal?: boolean; next?: boolean; zones?: boolean; rest?: string; [key: string]: unknown }
  effort?: string
  checkin?: true
  checkinDay?: ISODate | null
  autoHolds?: true
  birthYear?: number
  accent?: string
  onAccent?: string
  forgotten?: { askMin?: number; graceMin?: number; leaveGym?: boolean; [key: string]: unknown }
  [key: string]: unknown
}

/** The snapshot every watch reads (buildSnapshot, with what runLink adds). */
export interface WatchSnapshot {
  v: number
  unit: WeightUnit
  restSec?: number
  active: WatchActive | null
  ready: WatchReady | null
  settings?: WatchSnapshotSettings
  streak?: WatchStreak
  discarded?: string[]
  acked?: string[]
  healthGone?: string[]
  /** The phone's clock as it made it (ms). */
  now?: Millis
  routinesHash?: string
}

/** One animation for the watch (clipsFor). */
export interface WatchClip {
  exId: string
  packId?: string
  drawing?: string
  path?: string
  still?: string
  wear?: string
}

/* ---------- the Garmin's snapshot (lib/garmin-snapshot.ts) ---------- */

/** A set or a routine's row without its nulls and noes. */
export type LeanRow = Partial<WatchSet>
/** A running workout's exercise in the Garmin's window: lean, with its place in the whole workout. */
export type GarminEntry = Omit<Partial<WatchEntry>, 'sets'> & { sets: unknown[]; i?: number }

export interface GarminLook {
  accent?: string
  onAccent?: string
  crown?: 'weight' | 'reps'
  effort?: 'rir' | 'rpe'
  autoHolds?: true
  askMin?: number
}

export interface GarminSnapshot {
  v: number
  unit: WeightUnit
  restSec: number
  settings: { restHaptics: boolean; lang?: string; show: { hr?: boolean; last?: boolean; next?: boolean; [key: string]: boolean | undefined } } & GarminLook
  streak: WatchStreak | null
  discarded?: string[]
  acked?: string[]
  now?: Millis
  active: (Omit<WatchActive, 'entries' | 'muscleNames' | 'note'> & { count: number; progress: [number, number]; volume: number; entries: GarminEntry[] }) | null
  ready: { today: (Omit<ReadySession, 'entries'> & { entries: GarminEntry[] }) | null; others: ReadySession[] } | null
}

/* ---------- the events, watch → phone ---------- */

/**
 * One event from a watch (docs/WATCH_SYNC.md; applyEvents lists the types). Untrusted JSON: what
 * is read as a number goes through num(), the ids are compared, never trusted to be there.
 */
export interface WatchEvent {
  id: string
  type: string
  /** The workout it is about. */
  wid?: string | null
  exId?: string
  entryIdx?: number
  setIdx?: number
  sid?: unknown
  /** Add a set after the row with this id. */
  after?: unknown
  side?: unknown
  /** The watch's outbox number. */
  seq?: unknown
  /** The watch's clock minus the phone's (ms). */
  off?: unknown
  at?: unknown
  restEnd?: unknown
  endsAt?: unknown
  w?: unknown
  r?: unknown
  sec?: unknown
  rpe?: unknown
  rir?: unknown
  hr?: unknown
  restHr?: unknown
  bw?: unknown
  kcal?: unknown
  idle?: unknown
  left?: unknown
  note?: unknown
  was?: unknown
  routineIds?: unknown
  ids?: unknown
  [key: string]: unknown
}

/** Where a set is, for the app's patchSet and ensureSet. */
export interface SetWhere {
  wid?: string | null
  exId?: string
  entryIdx?: number
  setIdx?: number
  side?: 'L' | 'R' | null
  sid?: string | null
}

/** The fields a tick from the watch writes on a set. */
export interface TickFields {
  done?: boolean
  w?: number | null
  r?: number | null
  sec?: number | null
  at?: Millis | null
  rpe?: number
  rir?: number
  hr?: unknown
  restHr?: unknown
  [key: string]: unknown
}

/** The workout screen's actions (views/Workout.jsx bindWatchActions). */
export interface WatchScreenActions {
  setDone (entryIdx: number, setIdx: number, fields: Record<string, unknown>): void
  finish (opts: { end?: Millis; auto?: 'left' | 'idle'; kcal?: number }): void
  discard? (): void
  idleKept? (): void
}

/** The app's actions, for what needs no screen (App.jsx bindWatchAppActions). */
export interface WatchAppActions {
  start (routineIds: unknown[], opts: { id: string | null; start: number | null; bw?: number | null }): void
  patchSet (where: SetWhere, fields: TickFields, opts?: { ifNewer?: number | null }): void
  openWorkout? (): void
  ensureSet? (where: SetWhere, fields: TickFields): void
  edit? (fn: (S: WatchProfile) => boolean): void
  weighIn? (v: { w: number | null; at: number }): void
  dailyForm? (v: { form: Record<string, number>; at: number }): void
  healthDeleted? (ids: string[]): void
  stillHere? (at: number): void
}

/** The native WatchBridge plugin (or a link with the same calls, lib/watch-relay.js). */
export interface WatchBridgeLink {
  status (): Promise<WatchLinkStatus | null | undefined>
  sendSnapshot (v: { json: string; garmin?: string }): Promise<{ sent?: boolean } | null | undefined>
  sendRoutines? (v: { json: string; hash: string }): Promise<{ sent?: boolean } | null | undefined>
  sendClips (v: { wid: string; clips: WatchClip[] }): Promise<unknown>
  dropClips? (): Promise<unknown>
  drain (): Promise<{ events?: WatchEvent[] } | null | undefined>
  ack (v: { ids: string[] }): Promise<unknown>
  openOnWatch (v: { type?: string }): Promise<unknown>
  ping? (): Promise<{ ok: boolean; ms?: number } | null | undefined>
  addListener (name: string, fn: () => void): Promise<{ remove?: () => void } | null | undefined> | { remove?: () => void } | null | undefined
  [name: string]: unknown
}

export interface WatchLinkStatus {
  paired?: boolean
  installed?: boolean
  reachable?: boolean
  activated?: boolean
  supported?: boolean
  garmin?: boolean
  wear?: { supported?: boolean; paired?: boolean; installed?: boolean; reachable?: boolean; watches?: unknown[]; [key: string]: unknown } | null
  watches?: unknown[]
  [key: string]: unknown
}

/** What the Garmin's window and totals read of a running workout (a snapshot's `active`, or the sim's copy). */
export type GarminEntryIn = Partial<WatchEntry>
export interface GarminActiveIn { entries?: GarminEntryIn[]; cur?: number; unit?: string }
