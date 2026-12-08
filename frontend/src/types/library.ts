// Types for the shared libraries converted in TypeScript round 2 (docs/dev/TYPESCRIPT.md): what
// lib/streak, lib/bar, lib/queue, lib/routines, lib/plates, lib/dumbbells, lib/effort,
// lib/muscles, lib/recovery, lib/exercises and lib/finish-workout hand back and take.
import type { ISODate, State } from './model.ts'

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
  /** Body part: 'chest', 'upper legs', 'cardio', … */
  bp?: string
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
