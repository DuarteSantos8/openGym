// Types for the shared libraries converted in TypeScript round 2 (docs/dev/TYPESCRIPT.md): what
// lib/streak, lib/bar, lib/queue, lib/routines, lib/plates, lib/dumbbells, lib/effort,
// lib/muscles, lib/recovery, lib/exercises and lib/finish-workout hand back and take.
import type { Entry, ISODate, Routine, SetRow, State, Weekday, Workout } from './model.ts'

/** What the streak walk decided for one week (lib/streak.ts streakInfo `log`). */
export interface StreakWeekLog {
  s: 'on' | 'frozen' | 'excused' | 'broke' | 'missed' | 'open'
  run: number
  bank: number
  earned: boolean
  rule: string
  /** The day-note tag that excused the week. */
  tag?: string
}

/** The streak as of a day (lib/streak.ts streakInfo, api/coach/core/streak.js streakWalk). */
export interface StreakInfo {
  current: number
  best: number
  freezes: number
  frozen: ISODate[]
  excused: ISODate[]
  excuseCap: number
  excuseLeft: number
  thisWeekDone: boolean
  badges: number[]
  /** The next badge, null past the last one (undefined only to the type checker: STREAK_BADGES[0]). */
  next: number | null | undefined
  toNextFreeze: number
  /** This week's key (its first day). */
  weekKey: ISODate
  rule: string
  max: number
}

/** What S.streakSeen remembers: the top badge shown and the week last celebrated. */
export interface StreakSeen { badge: number; wk: ISODate | null }

export interface StreakCelebration { kind: 'badge' | 'week'; weeks: number; seen: StreakSeen }

/**
 * A catalogue or custom exercise (lib/exercises.ts). The catalogue is generated
 * (scripts/catalogue/build.mjs) and custom ones come from the profile, so only the fields the
 * converted code reads are named.
 */
export interface Exercise {
  id: string
  /** The name, in English (the locale packs translate it). */
  n?: string
  /** Body part: 'chest', 'upper legs', 'cardio', … (a custom exercise may store null) */
  bp?: string | null
  /** Equipment: 'barbell', 'dumbbell', 'body weight', … */
  eq?: string
  /** Target muscle. */
  tg?: string
  /** Main muscle group. */
  mg?: string
  /** Secondary muscles. */
  sm?: string[] | string
  cat?: string
  img?: string
  gif?: string
  /** Female and male drawings' file names, when there are two figures. */
  fv?: string
  mv?: string
  /** A timed hold. */
  hd?: boolean
  /** Measured over a distance. */
  ds?: boolean
  assisted?: boolean
  /** Steps of its own (a custom exercise, an older plan file), when no pack has any. */
  st?: string[]
  /** A description of its own (lib/i18n-core.ts descFor). */
  desc?: string
  /** One of your own (lib/exercises.ts isCustomEx). */
  custom?: boolean
  [key: string]: unknown
}

/** A row of the built-in catalogue: these fields are always there. */
export interface CatalogueExercise extends Exercise { n: string; bp: string; eq: string; tg: string }

/** An exercise, or its id, as most of lib/exercises.ts takes it. */
export type ExOrId = Exercise | string | null | undefined

/** A plural key's forms in a locale pack, by CLDR category (lib/i18n-core.ts tn). */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>>
/** A locale pack: English source string to its translation, or to its plural forms. */
export type LocaleDict = Record<string, string | PluralForms>

/** S.queue as stored (lib/queue.ts). */
export type QueuePlan = NonNullable<State['queue']>
/** S.queue as queueOf reads it: only sessions whose routine exists, and always dated. */
export type ReadQueue = QueuePlan & { startsOn: ISODate }

/** One chip of Home's progress row (lib/queue.ts queueView). */
export interface QueueItem { id: string; name: string; state: 'done' | 'next' | 'pinned' | 'later'; on?: ISODate }
export interface QueueView {
  label: string
  items: QueueItem[]
  remaining: string[]
  complete: boolean
  startsOn: ISODate
  waiting: boolean
}

/** The streak card's fraction (lib/queue.ts weekTally). */
export interface WeekTally { done: number; planned: number }

/** A key of S.week as Object.keys reads it: a weekday's number as a string. */
export type WeekKey = `${Weekday}`

/** What deleteRoutine takes away, for an Undo (lib/routines.ts routineSnapshot). */
export interface RoutineSnapshot {
  routine: Routine
  index: number
  /** Its position on each weekday that held it. */
  week: Partial<Record<WeekKey, number>>
  /** The reschedules that named it. */
  dayPlan: Record<ISODate, string>
  /** The combined picks that held it, whole (lib/day-pick.ts); absent in older snapshots. */
  dayPlanIds?: Record<ISODate, string[]>
  seqAt: number
  queueAt: number
}

/** A warm-up row of a slot's own block (lib/warmup-ramp.js ownRowsOf). */
export type OwnWarmupRow = Record<string, unknown>

/** What a running session's exercise would change in its routine slot (lib/routines.ts). */
export type RoutineChange =
  | { key: 'warmupRows'; from: OwnWarmupRow[] | null; to: OwnWarmupRow[] }
  | { key: 'warmupSets' | 'restSec'; from: number; to: number }
  | { key: 'note'; from: string; to: string }

/** How an exercise's weight is loaded (lib/plates.ts loadKindFor). */
export type LoadKind = 'pairs' | 'single' | 'none'
/** A plate inventory: n pairs of each size w, heaviest first (lib/plates.ts inventoryFor). */
export type PlateInventory = { w: number; n: number }[]
/** The plates for a weight, and what the inventory is short of (lib/plates.ts plateStack). */
export interface PlateStack {
  plates: number[]
  missing: number
  /** Different plate mixtures when shared stacks cannot all use the same one. */
  stacks?: number[][]
  /** Whether an exact cross-stack allocation, rather than equal shares, was used. */
  crossStack?: boolean
}
/** The load line for one set row (lib/plates.ts rowLoad). */
export interface RowLoad extends PlateStack {
  kind: 'pairs' | 'single'
  barOnly: boolean
  /** Lighter than the bar: the log likely counts the plates without it. */
  underBar?: boolean
  bar?: number
  perSide: number
}

/** What a dumbbell exercise's logged weight means (lib/dumbbells.ts): as entered, one bell, or both. */
export type DbLoad = 'as' | 'each' | 'total'

/** A set's RIR as a resolver hands it back: a number, or recovery.ts resolveSetRir's answer. */
export type ResolvedRir = number | { rir?: number | null; source?: string; estimated?: boolean } | null | undefined
/** Maps a finished set to its RIR (lib/effort.ts; recovery.ts builds one with estimates). */
export type RirResolver = (s: SetRow, w: Workout, e: Entry) => ResolvedRir

/**
 * Anything the muscle readers take (lib/muscles.ts): a catalogue exercise, a custom one, a history
 * entry with its snapshot, a routine slot. Every field is checked before it is read. `mv` is the
 * muscle-model version on custom exercises and snapshots (a catalogue row's `mv` is a drawing).
 */
export interface MuscleEx {
  id?: string
  n?: string
  bp?: string | null
  tg?: string
  mg?: string
  sm?: string[] | string
  custom?: boolean
  muscleWeights?: unknown
  muscleSnapshot?: unknown
  mv?: unknown
  [key: string]: unknown
}
/** Load or weight per muscle slug (lib/muscles.ts). */
export type MuscleWeights = Record<string, number>
/** What a completed history entry keeps of its exercise's muscles (lib/muscles.ts exerciseMuscleSnapshot). */
export interface MuscleSnapshot {
  mv: number
  n?: string
  bp?: string
  muscleWeights?: MuscleWeights
  primaries?: string[]
  secondaries?: string[]
  muscleGroups?: string[]
}
/** One exercise's sets for lib/muscles.ts loadOf. */
export interface MuscleLoadItem { id?: string; sets?: number; ex?: MuscleEx; exercise?: MuscleEx; [key: string]: unknown }

/** What the fatigue and strength maps take beside the workouts (lib/recovery.ts fatigueOf). */
export interface FatigueOpts {
  /** The profile unit, for loads without a unit stamp. */
  unit?: string
  profileUnit?: string
  /** The profile bodyweight in kg, for bodyweight exercises. */
  bodyweightKg?: unknown
  /** Or in a display unit, with that unit. */
  bodyweight?: unknown
  bodyweightUnit?: string
  /** Sport outside the gym (lib/activities.js activityStimuli): hard-set equivalents per muscle. */
  activities?: ({ timestamp?: unknown; sets?: Record<string, number> } | null | undefined)[]
  [key: string]: unknown
}
/** One session's stimulus on one muscle (lib/recovery.ts). */
export interface FatigueEvent { slug: string; timestamp: number; stimulus: number }
/** A set's RIR with where it came from (lib/recovery.ts resolveSetRir). */
export interface SetRir { rir: number; source: 'logged' | 'estimated' }

/** A running session's entry as Finish reads it (lib/finish-workout.ts). */
export interface FinishEntry extends Entry {
  /** The routine it came from. */
  rid?: string | null
  noProg?: boolean
  sg?: string | number | null
  swapFrom?: unknown
  brand?: unknown
  notePin?: unknown
}
/** The running session Finish turns into a saved workout (lib/finish-workout.ts buildCompletedWorkout). */
export interface FinishActive extends Workout {
  entries: FinishEntry[]
  /** Renamed by the lifter: the name no longer follows the routines. */
  customName?: unknown
  circuits?: unknown
  gym?: { id?: unknown; name?: unknown } | null
  pauses?: unknown
}
/** A finished session's entry, as buildCompletedWorkout writes it. */
export interface DoneEntry extends FinishEntry { topW?: number | null; swapFrom?: string[]; brand?: string; muscleSnapshot?: object; notePin?: boolean }
