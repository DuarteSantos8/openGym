// The shapes the sync core works on (lib/sync-merge.ts, lib/gym-marker.ts, lib/gym-inventory.ts).
// The merge reads two copies of the profile document that can come from any app version, a backup
// or the server, so it trusts nothing: every field it reads is checked the way the JavaScript always
// checked it. These types say what it looks for, not what it can count on.
import type { SetRow, Workout } from './model.ts'

/** A JSON object whose fields are not described: an entry, a settings map, a copy. */
export type Bag = Record<string, unknown>

/** An element of a list the merge reads: an object as a rule, but each one is checked first. */
export type Item = Bag | null | undefined

/** Per field, when it was last changed (`_f` of an entry, `S.edited` of a copy). */
export type Stamps = Record<string, number>

/**
 * An Undo's marker of one field (sync-merge.ts "Undo"): `[base, del]` while pending, then
 * `[base, del, at]`: the field's stamp before the removal, the removal's and the Undo's own.
 */
export type UndoMark = number[]

/** What an Undo needs to mark what it put back, per field: `[base, del, the value before]` (undoMarks). */
export type UndoMarks = Record<string, [number, number, string]>

/** An entry merged field by field: a workout, routine, custom exercise, gym or gym card. */
export interface SyncEntry {
  id?: string
  /** When it was last edited. */
  _ts?: number
  /** Per field, when it was last changed (stampEntry). */
  _f?: Stamps
  /** Per field, an Undo's marker (markEntryUndone). */
  _u?: Record<string, UndoMark>
  [key: string]: unknown
}

/** An entry of a gym's list: the plates or dumbbells of a unit, a machine's stack (#1723). */
export interface GymListEntry {
  _ts?: unknown
  /** `[stamp, editedAt, gymId]`, in force while its stamp is the entry's own `_ts`. */
  _l?: unknown
  [key: string]: unknown
}

/** A gym list entry whose marker is in force (gym-marker.ts marked). */
export interface MarkedEntry extends GymListEntry {
  _ts: NonNullable<unknown>
  _l: [unknown, unknown, unknown]
}

/** An equipment profile: a gym, with its own lists, bars and their markers (lib/gym-inventory.ts). */
export interface Gym extends SyncEntry {
  name?: unknown
  /** `[stamp, editedAt]` of the gym's own bars. */
  barsAt?: unknown
  barDefaults?: unknown
}

/** A gym where the code takes whatever it is handed (it checks for null itself). */
export type GymSlot = Gym | null | undefined

/** What the gym code reads of a copy of the profile document. */
export interface GymDoc {
  /** The gyms. A broken copy can hold a null in the list: every reader still checks for one. */
  equipProfiles?: Gym[]
  /** The gym in use. */
  activeEquipId?: unknown
  /** The gym the working copy (top-level plates, dumbbells, bars, stacks) belongs to. */
  invGym?: unknown
  /** `[stamp, editedAt, gymId]` of the working copy's bars. */
  barsAt?: unknown
  barDefaults?: unknown
  edited?: Stamps
  /** The running session; `gym` says where it is done (lib/gym-inventory.ts tagSession). */
  active?: Workout | null
  [key: string]: unknown
}

/** A set row that may be split per side (`sides.L`, `sides.R`, a unilateral set). */
export interface SidedSet extends SetRow {
  sides?: { L?: unknown; R?: unknown; [key: string]: unknown }
}

/** When the working copy's bars were edited, and the gym they are of (undefined: it does not say). */
export interface BarsTime {
  at: number
  gym: unknown
}

/** A saved workout as the merge reads it. */
export interface SyncWorkout extends SyncEntry {
  /** The day. A broken copy can miss it: the code that needs it checks. */
  d: string
  start?: number
  end?: number
  /** The exercises, each with its sets (types/model.ts Entry); checked one by one. */
  entries?: ({ id?: string; [key: string]: unknown } | null | undefined)[]
  /** Photos and videos, by hash (mergeWorkoutMedia). */
  media?: unknown
}

/** A weigh-in or a day's body measurements: one per day, `t` when it was entered. */
export interface DayEntry {
  d?: string
  t?: number
  w?: unknown
  /** The day's readings (lib/weigh-ins.js). */
  ins?: Item[]
  /** The day's readings taken out, by id: when. */
  gone?: Record<string, number>
  [key: string]: unknown
}

/** An exercise's kept load (`exWeights`). */
export interface ExWeight {
  w: number
  d?: unknown
  [key: string]: unknown
}
export type ExWeights = Record<string, ExWeight>

/** Per list, per entry key: when it was removed (positive) or added back (negative). */
export type Deletions = Record<string, Record<string, number>>

/** Per field, the names of the entries a reset wiped (resetIdsOf). */
export type ResetIds = Record<string, string[]>

/** A copy of the profile document, as the merge reads it. */
export interface SyncDoc extends GymDoc {
  _ts?: number
  unit?: unknown
  /** The last unit switch: when, and whether it converted the numbers. */
  unitSet?: { at?: unknown; convert?: unknown; [key: string]: unknown }
  resetAt?: unknown
  resetIds?: ResetIds | null
  /** Per setting or plan day, an Undo's marker. */
  undone?: unknown
  deleted?: Deletions
  workouts?: SyncWorkout[]
  routines?: SyncEntry[]
  customEx?: SyncEntry[]
  gymCards?: SyncEntry[]
  bodyweight?: DayEntry[]
  measurements?: DayEntry[]
  favEx?: unknown[]
  exWeights?: ExWeights
  coach?: unknown
  /** A note per day off (lib/day-notes.js). */
  dayNotes?: Bag
}

/** What a device logged signed out that the server lacks (localExtras). */
export interface LocalExtras {
  workouts: number
  bodyweight: number
  customEx: number
  routines?: number
  setup?: number
}

/** The Coach's namespace (`S.coach`, lib/coach.js): the three lists the merge joins, and the rest. */
export interface CoachNs {
  chat?: Item[]
  log?: Item[]
  snapshots?: Item[]
  [key: string]: unknown
}
