// Extra sets (docs/dev/EXTRA_SETS.md): a block of work outside a workout. It has an exercise,
// a day, one or more plain work sets, and an optional time and note. It is deliberately not a
// workout and not an activity: session readers never see it, work readers opt in explicitly.
//
// Stored once in S.extraLogs, keyed by a stable client id, like S.activities and
// S.recoverySessions. A cleared block is a stamped empty entry ({ _ts }), never a deleted key.
// The stored shape is:
//
//   S.extraLogs = { '<id>': { d, exId, sets: [{ w, r }] | [{ sec }], at?, n?, note?, src?, _ts } }
//
// Per-side rows keep the workout shape ({ w, r, sides: { L, R } }), with no done field: every
// stored row is work. The exercise's mode (reps or timed hold) comes from the exercise, so a
// block never carries a stale independent mode.
import { NOTE_MAX } from './history.ts'
import { LOG_LIMITS } from './log-limits.ts'
import { EXIDX, isAssisted, isBodyweightEq, isCardio, isHold, isOneLimb } from './exercises.ts'
import { exerciseNameText } from './format.ts'
import { setLabel } from './history.ts'
import { speedUnitOf } from './speed.js'
import { exerciseMuscleSnapshot } from './muscles.ts'

export const EXTRA_SOURCES = ['manual', 'import', 'mcp']
export const EXTRA_SETS_MAX = LOG_LIMITS.maxSets
export const EXTRA_NOTE_MAX = NOTE_MAX
export const EXTRA_NAME_MAX = 200
// Profiles store loads in their own unit; the same ceiling as log-workout, converted for lb.
const EXTRA_WEIGHT_MAX = LOG_LIMITS.maxKg * 2.2046226218

const isMap = (v: any): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const ISO = /^\d{4}-\d{2}-\d{2}$/
const number = (v: any): number | null => (v === null || v === undefined || v === '' || typeof v === 'boolean' ? null : Number(v))
const isoLocal = (ms: number): string => {
  const d = new Date(ms)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
const validIso = (d: any): boolean => {
  if (!ISO.test(String(d || ''))) return false
  const date = new Date(String(d) + 'T12:00:00')
  return Number.isFinite(date.getTime()) && isoLocal(date.getTime()) === d
}
const localNoon = (d: any): number => new Date(String(d) + 'T12:00:00').getTime()
const cleanNote = (v: any): string => (typeof v === 'string' ? v.trim().slice(0, EXTRA_NOTE_MAX) : '')
const cleanName = (v: any): string => (typeof v === 'string' ? v.trim().slice(0, EXTRA_NAME_MAX) : '')

/** The profile's exercise object (catalogue or own), or null when it was deleted. */
export function extraExercise(S: any, id: any): any {
  if (!id) return null
  if (Object.hasOwn(EXIDX, id)) return EXIDX[id]
  return (Array.isArray(S?.customEx) ? S.customEx : []).find((c: any) => c && c.id === id) || null
}

/** The exercise's mode for an extra block: timed holds get seconds, everything else reps. */
export function extraExerciseMode(ex: any): string | null {
  if (!ex || isCardio(ex)) return null
  return isHold(ex) ? 'time' : 'reps'
}

/** The mode of a stored exercise id, or null when that exercise no longer exists. */
export function extraLogMode(S: any, log: any): string {
  const ex = extraExercise(S, log?.exId)
  const mode = extraExerciseMode(ex)
  if (mode) return mode
  // A deleted custom exercise keeps its log; read the rows themselves so it still displays.
  return (log?.sets || []).some((s: any) => Number(s?.sec) > 0 && !(Number(s?.r) > 0)) ? 'time' : 'reps'
}

export function readExtraSet(raw: any, mode: any = null): any {
  if (!isMap(raw)) return null
  const note = cleanNote(raw.note)
  const finish = (set: any): any => (note ? { ...set, note } : set)
  if (mode === 'time' || (!mode && Number(raw.sec) > 0 && !(Number(raw.r) > 0))) {
    const sec = number(raw.sec)
    if (sec == null || !Number.isFinite(sec) || sec < 1 || sec > LOG_LIMITS.maxSec) return null
    return finish({ sec: Math.round(sec * 10) / 10 })
  }
  // Per-side rows: both sides required, aggregate r = L + R and w = max(L, R), no done flag.
  if (isMap(raw.sides) && isMap(raw.sides.L) && isMap(raw.sides.R)) {
    const side = (x: any): any => {
      const r = number(x.r), w = number(x.w)
      if (r == null || !Number.isFinite(r) || r < 1 || r > LOG_LIMITS.maxReps) return null
      if (w != null && (!Number.isFinite(w) || w < 0 || w > EXTRA_WEIGHT_MAX)) return null
      return { w: w == null ? 0 : Math.round(w * 100) / 100, r: Math.round(r) }
    }
    const L = side(raw.sides.L), R = side(raw.sides.R)
    if (!L || !R) return null
    return finish({ w: Math.max(L.w, R.w), r: L.r + R.r, sides: { L, R } })
  }
  const r = number(raw.r)
  if (r == null || !Number.isFinite(r) || r < 1 || r > LOG_LIMITS.maxReps) return null
  const w = number(raw.w)
  if (w != null && (!Number.isFinite(w) || w < 0 || w > EXTRA_WEIGHT_MAX)) return null
  return finish({ w: w == null ? 0 : Math.round(w * 100) / 100, r: Math.round(r) })
}

/**
 * One stored extra-set entry read back, or null for a cleared or broken one. `mode` comes from the
 * exercise when the caller knows it; otherwise the rows' own seconds/reps say which it was.
 */
export function readExtraLog(entry: any, { mode = null }: { mode?: any } = {}): any {
  if (!isMap(entry) || !validIso(entry.d) || typeof entry.exId !== 'string' || !entry.exId) return null
  const rows = (Array.isArray(entry.sets) ? entry.sets : [])
    .slice(0, EXTRA_SETS_MAX)
    .map(s => readExtraSet(s, mode))
    .filter(Boolean)
  if (!rows.length) return null
  const at = number(entry.at)
  const atOk = at != null && Number.isFinite(at) && at > 0 && isoLocal(at) === entry.d ? at : null
  const out: any = { d: entry.d, exId: entry.exId, sets: rows }
  if (atOk != null) out.at = atOk
  const n = cleanName(entry.n)
  if (n) out.n = n
  const note = cleanNote(entry.note)
  if (note) out.note = note
  // A deleted custom exercise keeps the muscle metadata it had when its block was saved or when
  // the exercise was removed. Live custom metadata stays authoritative in extraWorkout below.
  if (isMap(entry.muscleSnapshot)) {
    const snap = exerciseMuscleSnapshot(entry.muscleSnapshot)
    if (Object.keys(snap).length > 1) out.muscleSnapshot = snap
  }
  if (EXTRA_SOURCES.includes(entry.src)) out.src = entry.src
  return out
}

/** Every extra block, newest day first, as { id, d, exId, sets, ... }. */
export function extraLogsOf(S: any): any[] {
  const map: Record<string, any> = isMap(S?.extraLogs) ? S.extraLogs : {}
  const out = []
  for (const [id, e] of Object.entries(map) as [string, any][]) {
    const mode = extraExerciseMode(extraExercise(S, e?.exId))
    const log = readExtraLog(e, { mode })
    if (log) out.push({ id, ...log, _ts: Number(e._ts) || 0 })
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : (b.at || 0) - (a.at || 0) || b._ts - a._ts))
}

/** The extra blocks on one local day. */
export const extraLogsOn = (S: any, iso: any): any[] => extraLogsOf(S).filter(x => x.d === iso)

/** One exercise's extra blocks, newest first. */
export const extraLogsForExercise = (S: any, exId: any): any[] => extraLogsOf(S).filter(x => x.exId === exId)

/** The days that hold an extra block. */
export const extraDays = (S: any): Set<any> => new Set(extraLogsOf(S).map(x => x.d))

/** The current display name, or the saved fallback when the exercise was deleted. */
export function extraLogName(S: any, log: any, tr: (s: string) => string = (s: string) => s): string {
  const ex = extraExercise(S, log?.exId)
  if (ex) return exerciseNameText(ex)
  return cleanName(log?.n) || tr('Deleted exercise')
}

/** One block's sets as the existing workout formatter renders them. */
export function extraLogSetLabels(S: any, log: any): string[] {
  const mode = extraLogMode(S, log)
  const cfg = { id: log.exId, mode, ...(log.sets?.some((s: any) => s.sides) ? { side: true } : {}) }
  return (log.sets || []).map((s: any) => setLabel(log.exId, s, cfg, speedUnitOf(S)))
}

/** The timestamp a block contributes to recovery: its optional time, else local noon. */
export const extraLogTimestamp = (log: any): number => (Number(log?.at) > 0 ? Number(log.at) : localNoon(log?.d))

/**
 * A block as a transient workout for the recovery model's existing set weighting. Never stored in
 * S.workouts. Its rows are done work rows; the model's per-session cap then applies to the block.
 */
export function extraWorkout(log: any, S: any = null): any {
  const mode = extraLogMode(S, log)
  const sets = (log?.sets || []).map((s: any) => ({
    ...s,
    done: true,
    // Per-side work readers check the limbs' own done flags. The stored row stays flag-free; only
    // this transient workout copy marks both completed limbs so they count as one set unit each.
    ...(s?.sides ? { sides: { L: { ...s.sides.L, done: true }, R: { ...s.sides.R, done: true } } } : {}),
  }))
  const ex = extraExercise(S, log?.exId)
  const entry: any = { id: log?.exId, target: { id: log?.exId, mode, ...(sets.some((s: any) => s.sides) ? { side: true } : {}) }, sets }
  if (!ex && log?.n) entry.n = log.n
  // A custom exercise's muscle metadata travels with the transient entry, so a deleted custom still
  // contributes the muscles the log was saved with; the catalogue resolves by id on its own.
  if (ex && !Object.hasOwn(EXIDX, ex.id)) Object.assign(entry, ex, entry)
  if (ex) entry.exercise = ex
  else if (log?.muscleSnapshot) entry.muscleSnapshot = log.muscleSnapshot
  return { id: 'extra-' + (log?.id || ''), d: log?.d, start: extraLogTimestamp(log), _extra: true, entries: [entry] }
}

/** The transient workout forms of every extra block, for work-lens readers. Never stored. */
export const extraWorkoutsForWork = (S: any): any[] => extraLogsOf(S).map(log => extraWorkout(log, S))

/** Recovery includes extra blocks only while the recovery switch is on. */
export const extraWorkoutsOf = (S: any): any[] => (S?.activityRecovery === false ? [] : extraWorkoutsForWork(S))

/**
 * A shallow state for work-lens readers: the same profile with extra blocks appended as transient
 * workouts. Session and plan readers must keep reading S itself; no caller stores this copy.
 */
export function workState(S: any): any {
  if (!S) return S
  const extra = extraWorkoutsForWork(S)
  if (!extra.length) return S
  return { ...S, workouts: [...(Array.isArray(S.workouts) ? S.workouts : []), ...extra] }
}

/**
 * S.extraLogs with `id` set to `log`, stamped `now`. Null (or an unusable one) clears it with a
 * stamped empty entry, so the removal syncs and a stale device cannot recreate it.
 */
export function withExtraLog(map: any, id: any, log: any, now: number = Date.now()): any {
  const clean = log ? readExtraLog(log) : null
  return { ...(isMap(map) ? map : {}), [id]: clean ? { ...clean, _ts: now } : { _ts: now } }
}

/** A default row for a fresh block, in the exercise's mode and the user's side setting. */
export function extraDefaultSet(mode: any = 'reps', perSide: any = false): any {
  return mode === 'time'
    ? { sec: 30 }
    : perSide
      ? { w: 0, r: 16, sides: { L: { w: 0, r: 8 }, R: { w: 0, r: 8 } } }
      : { w: 0, r: 8 }
}

/** Whether an exercise is offered in the extra-set editor (cardio belongs in Log activity). */
export const extraExerciseAllowed = (ex: any): boolean => !!ex && !isCardio(ex)

/** A display hint for the editor: loaded, bodyweight or assistance. */
export function extraExerciseKind(S: any, id: any): any {
  const ex = extraExercise(S, id)
  if (!ex) return { allowed: false, assisted: false, bodyweight: false, perSide: false, mode: 'reps' }
  return { allowed: !isCardio(ex), assisted: isAssisted(ex), bodyweight: isBodyweightEq(ex), perSide: isOneLimb(ex), mode: extraExerciseMode(ex) || 'reps' }
}
