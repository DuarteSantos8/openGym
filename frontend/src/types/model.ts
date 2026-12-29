// The app's data, as types (docs/dev/TYPESCRIPT.md). This is the shape the profile document has
// on every path: the store, sync, backups, the watch bridge, the MCP server. It grows as files move
// to TypeScript: a field goes in when a converted file reads it, with the meaning the code gives it.
// Older profiles miss newer fields, so almost everything is optional; readers fall back as the
// JavaScript always did. The index signatures keep the parts not described yet usable as `unknown`.

/** A calendar day, 'YYYY-MM-DD', in the profile's own time zone. */
export type ISODate = string
/** Milliseconds since the epoch. */
export type Millis = number
export type WeightUnit = 'kg' | 'lb'

/** Prep or the real thing (lib/workout-model.js phaseForSet). Legacy rows say `warmup: true`. */
export type SetPhase = 'work' | 'warmup'
/** What shape a row is beyond warm-up/work (docs/dev/SET_TYPES.md). */
export type SetShape = 'straight' | 'dropset' | 'restpause'
/** How an exercise is measured: weight × reps, a timed hold, cardio, or a carry over metres. */
export type SetMode = 'reps' | 'time' | 'cardio' | 'distance'

/** A weight drop after a drop set's main set: extra work on top of the row's own w × r. */
export interface Drop { w?: number | null; r?: number | null }
/** A rest-pause burst: a breakdown of the row's own `r`, never extra on top of it. */
export interface Cluster { r?: number | null; restSec?: number | null }

/** One set row in a workout entry. */
export interface SetRow {
  /** Weight in the profile's unit; null for bodyweight or not entered. */
  w?: number | null
  /** Reps. For a rest-pause row the total across every burst. */
  r?: number | null
  /** Seconds, for timed holds (and cardio minutes are stored as seconds too). */
  sec?: number | null
  /** Metres, for carries and sleds. */
  m?: number | null
  done?: boolean
  phase?: SetPhase | string
  /** Legacy warm-up flag, read only when `phase` is missing. */
  warmup?: boolean
  type?: SetShape | string
  drops?: Drop[]
  clusters?: Cluster[]
  /** A cluster set rides on the rest-pause shape with this flag for its name. */
  cluster?: boolean
  rir?: number | null
  rpe?: number | null
  failure?: boolean
  /** A per-side (unilateral) row's two limbs (lib/workout-model.ts isSideSet). */
  sides?: { L?: SetRow | null; R?: SetRow | null } | null
  /** Cardio: minutes, and the speed in km/h (lib/speed.js). */
  min?: number | null
  speed?: number | null
  /** Cardio logged by its distance (lib/distance.js): kilometres. */
  km?: number | null
  /** A timed per-side hold is one plain row per limb, tagged 'L' or 'R' (lib/history/build-sets.ts). */
  side?: string
  /** A planned rest-pause row whose `r` includes its activation set in front of the bursts (#1252). */
  act?: boolean
  /** A pyramid's Max set: as many reps as you can (lib/pyramid.js). */
  max?: boolean
  /** A warm-up you set yourself, which a re-ramp leaves alone (workout-model.ts markWarmupEdited). */
  edited?: boolean
  /** 'manual' once the load was changed by hand, so a weight cascade leaves it (lib/history/row-edit.ts). */
  weightOrigin?: string
  [key: string]: unknown
}

/** One exercise in a workout, with its sets. `id` is the exercise's catalogue or custom id. */
export interface Entry {
  id: string
  sets: SetRow[]
  note?: string
  /** The plan and exercise settings the entry was started with (assisted, dbLoad, …). */
  target?: Record<string, unknown> | null
  /** What the routine asked for when the session was built (lib/progression.ts plannedOf). */
  planned?: Record<string, unknown> | null
  /** The routine this entry was planned by in a combined session (lib/history/lookups.ts entryRoutineId). */
  rid?: string | null
  /** Left out of progression: frozen from its routine's excludeFromProgression (lib/history/lookups.ts entryExcluded). */
  noProg?: boolean
  /** Beside noProg: a deload did it, not a choice by hand, so the statistics count it (lib/counted-log.js). */
  deload?: boolean
  /** The note is pinned: shown again the next time the exercise comes up (pinnedNoteFor). */
  notePin?: unknown
  /** Pinned notes of the exercises swapped away from this slot, `{ id, note }` each (lib/swap-pins.ts). */
  swapPins?: unknown
  /** A superset's id, shared by adjacent entries (lib/history/supersets.ts). */
  sg?: string | number | null
  [key: string]: unknown
}

/** A logged (or running) session. */
export interface Workout {
  id: string
  /** The day it counts for. */
  d: ISODate
  start?: Millis
  end?: Millis
  name?: string
  /** Body weight that day, when known. */
  bw?: number | null
  /** The routines it was started from; empty for freestyle. */
  routineIds?: string[]
  /** Before routineIds (one routine per session). */
  routineId?: string | null
  note?: string
  /** The device's IANA time zone when it was finished. */
  tz?: string
  entries: Entry[]
  /** Volume as Finish stores it. */
  vol?: number
  /** The exercise ids this session set a weight record on (lib/workout-date.ts rebuildPrHistory). */
  prs?: string[]
  /** A whole session left out of progression (a legacy deload or rehab day, lib/history/lookups.ts entryExcluded). */
  excludeFromProgression?: boolean
  [key: string]: unknown
}

/** An exercise in a routine, with its plan. */
export interface RoutineSlot {
  id: string
  sets?: number
  reps?: number
  repsMin?: number
  setsMax?: number
  sec?: number
  secMin?: number
  m?: number
  note?: string
  [key: string]: unknown
}

export interface Routine {
  id: string
  name: string
  emoji?: string | null
  ex: RoutineSlot[]
  /** Plan's folder for it (a block, a goal, or Archive). */
  folder?: string | null
  /** The routine's default progression rule (lib/progression.ts policyFor). */
  prog?: string
  /** A note for the whole routine, shown at the top of its workouts (lib/routine-note.ts). */
  note?: string
  [key: string]: unknown
}

/** 0 (Sunday) to 6, as Date#getDay. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** The profile document (store/useStore.js DEF overlaid with what was saved). */
export interface State {
  unit?: WeightUnit
  /** First day of the week: 1 (Monday, the default) or 0 (Sunday). */
  weekStart?: number
  /** "Ask which gym when I start" (#2014), written only when on. */
  askGym?: boolean
  workouts: Workout[]
  routines: Routine[]
  /** Weekday plan: which routines each weekday holds. Keyed by the weekday as a string (a number
   *  indexes it too): with the numbers in the key union as well, TS 7 refused every index. */
  week?: Partial<Record<`${Weekday}`, string[]>>
  /** The first date a weekday's plan counts for, per weekday (lib/week-from.ts, 1.4.9). */
  weekFrom?: Partial<Record<`${Weekday}`, ISODate>>
  /** Per-date overrides: a routine id, 'rest', or a pinned queue session. */
  dayPlan?: Record<ISODate, string>
  /** A date's whole pick when it holds two or more routines; its first id is dayPlan's (lib/day-pick.ts). */
  dayPlanIds?: Record<ISODate, string[]>
  /** A routine changed for one date only, per date and routine id (lib/day-edit.ts, 1.4.8). */
  dayEdits?: Record<ISODate, Record<string, { ex?: RoutineSlot[]; at: Millis; unit?: 'kg' | 'lb'; reset?: boolean }>>
  /** The running session, if any. */
  active?: Workout | null
  /** The week and month recap card (Settings → Look & Home); false switches it off. */
  recap?: boolean
  /** The recap its × put away, by its key ('w:YYYY-MM-DD' or 'm:YYYY-MM'). */
  recapSeen?: string | null
  /** The one-rep-max formula picked in Settings (lib/onerm.ts formulaOf); unknown reads as Epley. */
  oneRmFormula?: string
  /** The progression rule for a reps exercise whose routine names none (lib/progression.ts profileRule). */
  progDefault?: string
  /** The default rest between sets, in seconds. */
  restSec?: number | null
  /** Your bar weight per exercise id; 0 is "no bar" (lib/bar.ts barWeightFor). */
  barWeights?: Record<string, number>
  /** Your weight per bar type, kept per unit (lib/bar.ts ownBarDefault). */
  barDefaults?: Partial<Record<WeightUnit, Record<string, number>>>
  /** The floating coach week (lib/queue.ts queueOf): its sessions in order, from when it applies. */
  queue?: { ids: string[]; since?: Millis; startsOn?: ISODate; label?: string; strict?: boolean; rotationId?: string; [key: string]: unknown } | null
  /** The in-app rotation's saved loop (lib/rotation.js). */
  rotation?: { sequence?: string[]; [key: string]: unknown } | null
  /** The plates you own per unit: { [size]: pairs, _ts } (lib/plates.ts inventoryFor). */
  plates?: Partial<Record<WeightUnit, Record<string, unknown>>>
  /** An exercise's own loading, stamped: { kind, _ts }, or the bare kind of the first builds (lib/plates.ts loadKindOf). */
  loadKind?: Record<string, { kind?: string | null; _ts?: number } | string | null>
  /** What a dumbbell exercise's weight means by default, stamped: { mode, _ts } (lib/dumbbells.ts dbLoadOf). */
  dbLoad?: Record<string, { mode?: string | null; _ts?: number } | string | null>
  /** The dumbbells you own per unit, and the "none at all" switch (lib/dumbbells.ts dumbbellsOf). */
  dumbbells?: Partial<Record<WeightUnit, { weights?: unknown; _ts?: number }>> & { none?: { on?: boolean; _ts?: number } }
  /** A machine's own weight stack per exercise, in the unit it was typed in (lib/dumbbells.ts stackOf). */
  stackWeights?: Record<string, { unit?: string; weights?: unknown; _ts?: number }>
  /** Exercises merged into another (lib/exercise-merge.js): by id, where each went. */
  exMerged?: Record<string, { into?: string; [key: string]: unknown } | null>
  /** The streak celebration already shown (lib/streak.ts streakCelebration). */
  streakSeen?: { badge?: number; wk?: ISODate | null } | null
  /** The confirmed working weight per exercise id, the fallback with no session to read (lib/history/build-sets.ts). */
  exWeights?: Record<string, { w?: number | null; [key: string]: unknown } | undefined>
  /** Weigh-ins, oldest first (lib/history/volume.ts lastBW). */
  bodyweight?: { d?: ISODate; w?: number | null; [key: string]: unknown }[]
  /** "Last time means": 'any' reads the last session in any workout (lib/history/lookups.ts lastAcrossRoutines). */
  lastFrom?: string
  /** What a newly added exercise starts with (lib/history/new-exercise.ts newExDefaultsOf). */
  newExDefaults?: { sets?: unknown; reps?: unknown; sec?: unknown; [key: string]: unknown } | null
  /** The standing note per exercise id (exNoteFor). */
  exNotes?: Record<string, string | undefined>
  /** The exercises kept per gym and their machine brands (lib/gym-split.js). */
  exGym?: Record<string, { split?: boolean; brands?: Record<string, string>; _ts?: number } | undefined>
  /** The effort scale logged: 'rir', 'rpe' or 'none' (lib/history/effort.ts effortOf). */
  effort?: string
  /** Before `effort`: the RIR column on or off. */
  showRir?: boolean
  /** Rate warm-ups too (#1374); on unless false. */
  warmupEffort?: boolean
  /** Count warm-ups in volume (#719). */
  volumeWarmups?: boolean
  [key: string]: unknown
}
