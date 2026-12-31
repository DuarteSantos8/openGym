// Types for the training libraries (lib/workout-model.ts, format, onerm, progression, history):
// the shapes those files build and read beyond the profile document in model.ts.
import type { Cluster, Drop, SetRow } from './model.ts'

/** A per-side row's two limbs (issue #60). */
export type Side = 'L' | 'R'

/** One limb of a per-side row, as lib/workout-model.ts sideOf normalises it. */
export interface SideRow extends SetRow {
  w: number
  r: number
  done: boolean
  /** 'manual' once the user changed this side's load by hand. */
  weightOrigin?: string
  drops?: Drop[]
  clusters?: Cluster[]
}

/** A row that logs each side on its own: `sides.L` and `sides.R` both present. */
export type SideSetRow = SetRow & { sides: { L: SetRow; R: SetRow } }

/** A row, or nothing at all: what callers hand the row helpers. */
export type MaybeRow = SetRow | null | undefined

/** A drop's weight grid: the exercise's weight step, or a function snapping onto owned plates. */
export type DropGrid = number | ((w: number) => number) | null | undefined

/** An exercise as the name helpers read it (lib/i18n-core.js): its id and stored name. */
export interface ExerciseLike { id?: string; n?: string; [key: string]: unknown }

/** The seven single formulas lib/onerm.ts knows. */
export type OneRmFormulaName = 'epley' | 'brzycki' | 'lombardi' | 'oconner' | 'mayhew' | 'wathan' | 'lander'
/** A formula a profile can pick: one of the seven, or 'weighted' for their blend. */
export type OneRmFormula = OneRmFormulaName | 'weighted'
/** A load and rep count to an estimated one-rep max. */
export type OneRmFn = (w: number, r: number) => number

/** The set an estimate came from (lib/onerm.ts bestSetOf). */
export interface BestSet { est: number; w: number; r: number }
/** One point of the e1RM trend: a workout's best estimate. */
export interface E1rmPoint { t: number; d: string; y: number; w: number; r: number; bw?: number }
/** The all-time best estimate, with when it was set. */
export interface Best1RM extends BestSet { d: string; t: number }
/** A finished entry's estimate that beat history, with the best before it (0 for none). */
export interface OneRmRecord extends BestSet { prev: number }

/** A progression rule (lib/progression.ts POLICIES). */
export type ProgPolicy = 'off' | 'linear' | 'greyskull' | 'double' | 'steady' | 'triple' | 'undulating' | 'density' | 'ladder' | 'time' | 'wendler' | 'accumulation'

/**
 * An exercise's settings as a routine slot, an entry's `target` or a picked config carries them
 * (`cfg` in lib/progression.ts and lib/history.js). Older plans miss most of them.
 */
export interface ExerciseCfg {
  id?: string
  sets?: number
  reps?: number
  repsMin?: number
  /** Bodyweight work: the top of the rep range, where a set is added instead (issue #33). */
  repsMax?: number
  /** Triple progression's set ceiling. */
  setsMax?: number
  sec?: number
  m?: number
  weight?: number | null
  /** The load step (seconds for a hold). */
  inc?: number
  prog?: string
  deloadFactor?: unknown
  restSec?: number
  /** Shorter rests' floor. */
  restMin?: number
  /** Triple progression's per-set aims a session was built with. */
  rowReps?: unknown
  /** A planned intensifier: a drop set (count drops of pct%, on 'last' set only), rest-pause (totalReps of bursts) or clusters (mini-sets of size), restSec between. */
  intensifier?: { type?: string; count?: number; pct?: number; on?: string; size?: number; restSec?: number; totalReps?: number; [key: string]: unknown } | null
  backoffStep?: unknown
  /** The undulating day a session was (0 medium, 1 heavy, 2 light). */
  dup?: unknown
  /** Training-max rules (lib/training-max.ts): the slot's TM, the unit it is stored in, and the step it grows by each cycle. On an entry's target `tm`/`tmU` are the TM the session was built on. */
  tm?: unknown
  tmU?: unknown
  tmInc?: unknown
  /** Accumulation / intensification numbers (lib/training-max.ts tmParams). */
  accPct?: unknown
  intSets?: unknown
  intReps?: unknown
  intPct?: unknown
  intWins?: unknown
  /**
   * Loads as a percentage (lib/load-basis.ts, #2303). `loadGoal`: the target load, a LoadWeight or a
   * LoadShare. `loadStart`: the load it opens at, a LoadShare (`weight` is the kg/lb one).
   * `loadStep`: what a raise adds, a share too, with `of` saying of what: 'load', 'goal' or 'rm'
   * (`inc` is the kg/lb one, and stays what weights round to). `loadRef`: the LoadRef the shares are taken of, typed; on an entry's target the one
   * the session used. Unknown here because they come from plans and files; load-basis.ts reads them.
   */
  loadGoal?: unknown
  loadStart?: unknown
  loadStep?: unknown
  loadRef?: unknown
  /** Stamped by a session: the 5/3/1 week (0 to 3) and the accumulation phase ('acc' or 'int'). */
  wk?: unknown
  ph?: unknown
  /** Stamped by a session: each work row's planned weight. */
  rowWeights?: unknown
  /** Top set then % back-off (lib/backoff.js): the back-off sets' share of the top set, and their reps. */
  backoffPct?: unknown
  backoffReps?: unknown
  /** Sets taken to failure: 'all' or 1-based set numbers. */
  failureSets?: unknown
  bodyweight?: unknown
  side?: unknown
  /** How it is logged: 'reps', 'time', 'cardio' or 'distance' (lib/history/modes.ts modeOf). */
  mode?: string
  /** Cardio: minutes and speed. */
  min?: number | null
  speed?: number | null
  /** Pyramid sets: each set's reps, or 'max' (lib/pyramid.js). */
  pyramid?: unknown
  /** Warm-up sets a session opens with (lib/history/build-sets.ts buildSets). */
  warmupSets?: number
  [key: string]: unknown
}

/** A load in the unit it was typed in. */
export interface LoadWeight { w: number; u: 'kg' | 'lb' }
/** `pct` % of the rep max for `rm` reps: 1 the 1RM, 5 the 5RM. */
export interface LoadShare { pct: number; rm: number }
/** What a raise adds: `pct` % of the load on the bar, of the target load or of a rep max. */
export interface LoadStep { pct: number; of: 'load' | 'goal' | 'rm'; rm?: number }
/** The set a share is taken of, and the day it was logged: '' for one typed in, where the log had none. */
export interface LoadRef extends LoadWeight { reps: number; d: string }
/** A slot's percentage loads as they may be stored (load-basis.ts cleanLoads). */
export interface Loads { loadGoal?: LoadWeight | LoadShare; loadStart?: LoadShare; loadStep?: LoadStep; loadRef?: LoadRef }

/** What a routine's exercise asked for, as stamped on an entry (`entry.planned`, issue #275). */
export interface Planned {
  sets?: number
  reps?: number
  repsMin?: number
  sec?: number
  m?: number
  setsMax?: number
  weight?: unknown
  /** The slot's training max, for a training-max rule: an edit of it starts the rule again. */
  tm?: unknown
  tmU?: unknown
  /** The slot's typed reference (lib/load-basis.ts), so a session's own stamp is told apart from it. */
  loadRef?: unknown
  [key: string]: unknown
}

/** One finished entry as a policy judges it (lib/progression.ts readSession). */
export interface SessionRead {
  mode: string
  target: ExerciseCfg
  goal: number
  weight: number
  ok: boolean
  /** Timed: the seconds each set was held. */
  held?: number[]
  best?: number
  /** Reps: the reps each set counted for. */
  reps?: number[]
  count?: number
  low?: number
  amrap?: number
}

/** A past session for an exercise (lib/progression.ts sessionsFor): its read, day and plan. */
export interface Session extends SessionRead {
  d?: string
  /** The routine it was trained in. */
  rid?: string
  planned?: Planned
}

/** A translatable template and its arguments: why a number is what it is. */
export type Why = [string, ...unknown[]]

/** The next prescription for one exercise (lib/progression.ts nextPrescription). */
export interface Prescription {
  policy: string
  kind: 'first' | 'up' | 'hold' | 'deload' | 'off' | 'ladder'
  weight?: number
  reps?: number
  sets?: number
  sec?: number
  rest?: number
  rowReps?: number[]
  dup?: number
  /** Training-max rules (lib/training-max.ts): the TM, the 5/3/1 week or the phase, each work row's weight and which rows are AMRAP. */
  tm?: number
  wk?: number
  ph?: 'acc' | 'int'
  rowWeights?: number[]
  rowAmrap?: boolean[]
  /** The skill ladder's next rung. */
  next?: unknown
  target1RM?: number | null
  deloadFactor?: number
  why?: Why
}

/** An Epley deload candidate (lib/progression.ts selectDeloadCandidate). */
export interface DeloadCandidate {
  weight: number
  reps: number
  epley: number | null
  error: number
  repChange: number
  fallback: boolean
  target1RM: number
  factor: number
  upper: number
  bottom: number
}
