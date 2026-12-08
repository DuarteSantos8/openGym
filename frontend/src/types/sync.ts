// The shapes the sync core works on (lib/sync-merge.ts, lib/gym-marker.ts, lib/gym-inventory.ts).
// The merge reads two copies of the profile document that can come from any app version, a backup
// or the server, so it trusts nothing: every field it reads is checked the way the JavaScript always
// checked it. These types say what it looks for, not what it can count on.
import type { SetRow, Workout } from './model.ts'

/** A JSON object whose fields are not described: an entry, a settings map, a copy. */
export type Bag = Record<string, unknown>

/** Per field, when it was last changed (`_f` of an entry, `S.edited` of a copy). */
export type Stamps = Record<string, unknown>

/**
 * An Undo's marker of one field (sync-merge.ts "Undo"): `[base, del]` while pending, then
 * `[base, del, at]`: the field's stamp before the removal, the removal's and the Undo's own.
 */
export type UndoMark = unknown[]

/** An entry merged field by field: a workout, routine, custom exercise, gym or gym card. */
export interface SyncEntry {
  id?: unknown
  /** When it was last edited. */
  _ts?: unknown
  /** Per field, when it was last changed (stampEntry). */
  _f?: unknown
  /** Per field, an Undo's marker (markEntryUndone). */
  _u?: unknown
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
  _f?: Stamps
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
