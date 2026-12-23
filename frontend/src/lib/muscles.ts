// Which muscles an exercise trains, and how hard — the data behind every muscle map.
//
// The exercise dataset names muscles in free text and is not consistent about it:
// "quads" and "quadriceps" are the same thing, so are "lats" and "latissimus dorsi", "core"
// and "abdominals". Every spelling collapses onto the muscles the body map can draw, via
// ALIAS below. Anything genuinely undrawable (hands, ankles, "cardiovascular system") maps
// to null and is dropped rather than guessed at.
//
// Since 1.4.5 the shoulder is three heads (front, side, rear delts, #638) and the lats are
// their own muscle, apart from the upper back. The catalogue names the head of every exercise.
// A plain "shoulders" (a custom exercise, an older plan, a muscle snapshot from before) is still
// a shoulder: it is the generic `deltoids`, shown as "Shoulders" and credited to all three
// heads, the front most (GENERIC). And "Lats & upper back" was one muscle before: a custom
// exercise or snapshot saved before the split (no `mv: 2`) that names it gets both (LEGACY).

import { isWarmupRow, isSideSet, modeForLoggedSet } from './workout-model.ts'
import { EXIDX, smOf, isBuiltinEx } from './exercises.ts'
import { todayISO, weekKey, MONDAY } from './format.ts'
import { queueOf } from './queue.ts'
import { sequenceOf, REST } from './rotation.js'
import { weekTargetOf } from './week-left.js'
import { workoutAt } from './history.ts'
import type { Entry, ISODate, Millis, Routine, SetRow, State, Workout } from '../types/model.ts'
import type { MuscleEx, MuscleLoadItem, MuscleSnapshot, MuscleWeights } from '../types/library.ts'

// The muscles a map can shade, in head-to-toe order — also the order of any list
// built from them, so "what am I neglecting" reads top-down like a body.
export const MUSCLES: string[] = [
  'trapezius', 'front-delts', 'side-delts', 'rear-delts', 'chest', 'lats', 'upper-back', 'serratus',
  'biceps', 'triceps', 'forearm',
  'abs', 'obliques', 'lower-back',
  'gluteal', 'quadriceps', 'hamstring', 'adductors', 'hip-flexors',
  'calves', 'tibialis',
]

// A picked list in the map's own order rather than the order the chips were tapped in — two
// people building the same exercise get the same exercise. Unknown names keep their place at the end.
export const inMuscleOrder = (list: string[] | null | undefined): string[] => {
  // A generic shoulder sorts where its first head does.
  const at = (m: string) => { const i = MUSCLES.indexOf(GENERIC[m] ? Object.keys(GENERIC[m])[0]! : m); return i < 0 ? MUSCLES.length : i }
  return [...(list || [])].sort((a, b) => at(a) - at(b))
}

// A muscle name that stands for several of the map's muscles, with each one's share. Only the
// shoulder: a generic shoulder exercise is mostly pressing, so the front head leads.
export const GENERIC: Readonly<Record<string, Readonly<MuscleWeights>>> = Object.freeze({
  deltoids: Object.freeze({ 'front-delts': 1, 'side-delts': 0.6, 'rear-delts': 0.4 }),
})
/** The map's muscles a slug stands for: itself, or a generic one's heads. */
export const expandSlug = (slug: string): string[] => (GENERIC[slug] ? Object.keys(GENERIC[slug]) : slug ? [slug] : [])
// What a slug meant before the 1.4.5 split, for data saved before it (no `mv: 2`).
const LEGACY: Record<string, string[]> = { 'upper-back': ['lats', 'upper-back'] }
/** The muscle-model version written on custom exercises and snapshots since the split. */
export const MUSCLE_MODEL: number = 2
// A catalogue exercise is always the current model, also as a copy of its row (a spread of
// EXIDX[id]); only a custom exercise, a plan file's or a history snapshot can be older.
const isCatalogueCopy = (ex: MuscleEx) => !ex.custom && !ex.muscleWeights && !!ex.id && !!EXIDX[ex.id] && isBuiltinEx(EXIDX[ex.id])
const isLegacy = (ex: MuscleEx | null | undefined) => !!ex && typeof ex === 'object' && ex.mv !== MUSCLE_MODEL && !isBuiltinEx(ex) && !isCatalogueCopy(ex)
/** A slug's weight in a weights map: a generic one counts as its strongest head. */
export function slugWeight(weights: MuscleWeights | null | undefined, slug: string): number {
  if (!weights) return 0
  if (GENERIC[slug]) return Math.max(0, ...Object.keys(GENERIC[slug]).map(h => weights[h] || 0))
  return weights[slug] || 0
}

// Drawn as the silhouette, never shaded: they carry no training load.
export const INERT: string[] = ['head', 'hair', 'neck', 'hands', 'feet', 'knees', 'ankles']

// English display names; these strings are the i18n keys (see lib/i18n.js). The packs know
// the cardio pseudo-muscle only under the dataset's own lowercase spelling, and every place
// that shows it capitalises with CSS — a capitalised key here rendered English everywhere.
export const MUSCLE_NAME: Record<string, string> = {
  trapezius: 'Traps', deltoids: 'Shoulders', 'front-delts': 'Front delts', 'side-delts': 'Side delts', 'rear-delts': 'Rear delts',
  chest: 'Chest', lats: 'Lats', 'upper-back': 'Upper back',
  serratus: 'Serratus', biceps: 'Biceps', triceps: 'Triceps', forearm: 'Forearms',
  abs: 'Abs', obliques: 'Obliques', 'lower-back': 'Lower back', gluteal: 'Glutes',
  quadriceps: 'Quads', hamstring: 'Hamstrings', adductors: 'Adductors',
  'hip-flexors': 'Hip flexors', calves: 'Calves', tibialis: 'Shins', 'cardiovascular system': 'cardiovascular system',
}

// Every spelling that occurs in the dataset's `tg` and `sm` fields. null = not drawable.
const ALIAS: Record<string, string | null> = {
  // primaries
  abs: 'abs', pectorals: 'chest', biceps: 'biceps', glutes: 'gluteal', delts: 'deltoids',
  'front delts': 'front-delts', 'side delts': 'side-delts', 'rear delts': 'rear-delts',
  triceps: 'triceps', 'upper back': 'upper-back', lats: 'lats', calves: 'calves',
  quads: 'quadriceps', forearms: 'forearm', hamstrings: 'hamstring', spine: 'lower-back',
  traps: 'trapezius', adductors: 'adductors', 'serratus anterior': 'serratus',
  abductors: 'gluteal', 'levator scapulae': 'trapezius', 'cardiovascular system': 'cardiovascular system',
  // secondaries
  shoulders: 'deltoids', deltoids: 'deltoids', 'rear deltoids': 'rear-delts',
  // The cuff's visible, trainable part is at the back of the shoulder (external rotation).
  'rotator cuff': 'rear-delts', quadriceps: 'quadriceps', core: 'abs', abdominals: 'abs',
  'lower abs': 'abs', chest: 'chest', 'upper chest': 'chest', 'hip flexors': 'hip-flexors',
  obliques: 'obliques', 'lower back': 'lower-back', rhomboids: 'upper-back',
  trapezius: 'trapezius', back: 'upper-back', 'latissimus dorsi': 'lats',
  brachialis: 'biceps', soleus: 'calves', shins: 'tibialis', wrists: 'forearm',
  'wrist flexors': 'forearm', 'wrist extensors': 'forearm', 'grip muscles': 'forearm',
  groin: 'adductors', 'inner thighs': 'adductors',
  ankles: null, feet: null, hands: null, 'ankle stabilizers': null,
  sternocleidomastoid: null,
}

// Custom exercises carry only a body part, so they fall back to it. Weights inside a
// group sum to 1 — "upper legs" spreads over three muscles rather than counting triple.
const BY_BODYPART: Record<string, MuscleWeights> = {
  chest: { chest: 1 },
  back: { lats: 0.4, 'upper-back': 0.4, 'lower-back': 0.2 },
  shoulders: { 'front-delts': 0.4, 'side-delts': 0.4, 'rear-delts': 0.2 },
  'upper arms': { biceps: 0.5, triceps: 0.5 },
  'lower arms': { forearm: 1 },
  waist: { abs: 0.7, obliques: 0.3 },
  'upper legs': { quadriceps: 0.4, hamstring: 0.35, gluteal: 0.25 },
  'lower legs': { calves: 0.8, tibialis: 0.2 },
  neck: { trapezius: 1 },
  'full body': { chest: 0.2, lats: 0.1, 'upper-back': 0.1, gluteal: 0.2, quadriceps: 0.2, hamstring: 0.1, abs: 0.1 },
  cardio: {},
}

const SECONDARY = 0.4   // a supporting muscle counts this much against a primary

const arrayOf = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null || value === '' ? [] : [value]

function firstPresent(object: unknown, keys: string[]): unknown {
  if (!object || typeof object !== 'object') return null
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(object, key)) return (object as Record<string, unknown>)[key]
  }
  return null
}

// Completed history entries may retain a nested snapshot after their custom exercise is
// deleted from the profile catalogue. Prefer that snapshot when the outer entry has no muscle
// metadata of its own, while keeping direct/legacy entry fields authoritative when present.
function metadataOf(ex: MuscleEx | null | undefined): MuscleEx | null | undefined {
  if (!ex || typeof ex !== 'object') return ex
  const DIRECT_KEYS = [
    'muscleGroups', 'muscles', 'targetMuscles', 'muscleWeights',
    'primaries', 'primaryMuscles', 'primary', 'secondaries', 'secondaryMuscles', 'secondary',
  ]
  const hasDirect = DIRECT_KEYS.some(key => Object.prototype.hasOwnProperty.call(ex, key))
    || [ex.tg, ex.mg, ...arrayOf(ex.sm)].some(value => value != null && value !== '')
  return !hasDirect && ex.muscleSnapshot && typeof ex.muscleSnapshot === 'object' && !Array.isArray(ex.muscleSnapshot)
    ? ex.muscleSnapshot as MuscleEx
    : ex
}

function explicitPartsOf(ex: MuscleEx | null | undefined): { primary: unknown[]; secondary: unknown[] } | null {
  if (!ex || typeof ex !== 'object') return null
  const primary = firstPresent(ex, ['primaries', 'primaryMuscles', 'primary'])
  const secondary = firstPresent(ex, ['secondaries', 'secondaryMuscles', 'secondary'])
  if (primary !== null || secondary !== null) return {
    primary: arrayOf(primary), secondary: arrayOf(secondary)
  }
  return null
}

function explicitGroupsOf(ex: MuscleEx | null | undefined): unknown[] | null {
  if (!ex || typeof ex !== 'object') return null
  if (Object.prototype.hasOwnProperty.call(ex, 'muscleGroups')) {
    const groups = arrayOf(ex.muscleGroups)
    return groups.length ? groups : null
  }
  if (Object.prototype.hasOwnProperty.call(ex, 'muscles')) {
    const groups = arrayOf(ex.muscles)
    return groups.length ? groups : null
  }
  if (Object.prototype.hasOwnProperty.call(ex, 'targetMuscles')) {
    const groups = arrayOf(ex.targetMuscles)
    return groups.length ? groups : null
  }
  return null
}

/** True only when the catalogue explicitly supplied muscle groups, not a body-part fallback. */
export function hasExplicitMuscleMetadata(entry: MuscleEx | null | undefined): boolean {
  const ex = metadataOf(entry)
  if (!ex || typeof ex !== 'object') return false
  const parts = explicitPartsOf(ex)
  if (parts && [...parts.primary, ...parts.secondary].some(value => canonicalMuscle(value))) return true
  const groups = explicitGroupsOf(ex)
  if (groups && groups.some(value => canonicalMuscle(value))) return true
  return [ex.tg, ex.mg, ...arrayOf(smOf(ex))].some(value => canonicalMuscle(value))
}

export function canonicalMuscle(value: unknown): string | null {
  const name = String(value || '').toLowerCase().trim()
  if (MUSCLES.includes(name) || GENERIC[name]) return name
  return ALIAS[name] || null
}

// `legacy`: the values come from before the split, so "Lats & upper back" is both again.
function canonicalUnique(values: unknown[] | null | undefined, legacy: boolean = false): string[] {
  const out: string[] = []
  for (const value of values || []) {
    const slug = canonicalMuscle(value)
    for (const s of legacy && LEGACY[slug!] ? LEGACY[slug!]! : [slug]) if (s && !out.includes(s)) out.push(s)
  }
  return out
}

/** Canonical unique muscle groups, accepting new primary/secondary arrays and legacy fields. */
export function muscleGroupsOf(entry: MuscleEx | null | undefined): string[] {
  const ex = metadataOf(entry)
  const parts = explicitPartsOf(ex)
  const explicit = explicitGroupsOf(ex)
  const useParts = parts && [...parts.primary, ...parts.secondary].some(value => canonicalMuscle(value))
  const source = useParts
    ? [...parts.primary, ...parts.secondary]
    : explicit || [ex?.tg, ex?.mg, ...arrayOf(smOf(ex))]
  const out = canonicalUnique(source, isLegacy(ex))
  if (!out.length && !useParts) {
    canonicalUnique(Object.keys(BY_BODYPART[ex?.bp!] || {})).forEach(slug => out.push(slug))
  }
  return out
}

/** True when any requested group matches; an empty request is an intentionally unfiltered query. */
export function matchesMuscleGroups(ex: MuscleEx | null | undefined, requested: unknown): boolean {
  const wanted = arrayOf(requested).map(canonicalMuscle).filter(Boolean) as string[]
  if (!wanted.length) return true
  // A generic shoulder matches every head and each head matches a generic shoulder.
  const groups = new Set(muscleGroupsOf(ex).flatMap(g => [g, ...expandSlug(g)]))
  return wanted.some(group => expandSlug(group).some(g => groups.has(g)) || groups.has(group))
}

// Fatigue, strength and the balance map ask for the muscles of every entry of every workout on
// each Stats render. A catalogue exercise always answers the same, so its answer is kept (and
// handed out as a copy, since callers are free to change what they get).
const builtinWeights = new WeakMap<object, MuscleWeights>()
const builtinMuscles = new WeakMap<object, MuscleWeights>()
const builtinMain = new WeakMap<object, MuscleWeights>()

/** Complete muscle-weight metadata, including explicit zero-credit associations. */
export function muscleWeightsOf(ex: MuscleEx | null | undefined): MuscleWeights {
  if (!ex) return {}
  if (isBuiltinEx(ex)) {
    let w = builtinWeights.get(ex)
    if (!w) builtinWeights.set(ex, w = weightsOf(ex))
    return { ...w }
  }
  return weightsOf(ex)
}

// The map's muscles a list of names stands for: a generic shoulder is its heads, and before the
// split "Lats & upper back" is both.
function slugsOf(names: unknown, legacy: boolean): Set<string> {
  const out = new Set<string>()
  for (const name of arrayOf(names)) {
    const slug = canonicalMuscle(name)
    if (!slug) continue
    for (const s of GENERIC[slug] ? Object.keys(GENERIC[slug]) : legacy && LEGACY[slug] ? LEGACY[slug] : [slug]) out.add(s)
  }
  return out
}
const pickOf = (weights: MuscleWeights, keep: (slug: string, w: number) => boolean): MuscleWeights => Object.fromEntries(Object.entries(weights).filter(([slug, w]) => keep(slug, w as number)))

// A weights snapshot's main muscles only: the ones its primary list names, else all but the ones
// its supporting list names, else those at full credit (a supporting muscle is never at 1). A
// snapshot with none at full credit is a body-part spread with nothing named, kept as it is.
function mainOfSnapshot(ex: MuscleEx, snapshot: MuscleWeights, legacy: boolean): MuscleWeights {
  const parts = explicitPartsOf(ex)
  const primary = slugsOf(parts?.primary, legacy)
  if (primary.size) return pickOf(snapshot, slug => primary.has(slug))
  const secondary = slugsOf(parts?.secondary, legacy)
  if (secondary.size) return pickOf(snapshot, slug => !secondary.has(slug))
  const full = pickOf(snapshot, (slug, w) => w >= 1)
  if (!Object.keys(full).length) return snapshot
  // A generic shoulder as the main muscle was saved as its heads' shares, the front at 1: the
  // other heads at exactly their share are that same main muscle, as a planned set counts them.
  for (const heads of Object.values(GENERIC)) {
    const [first, ...rest] = Object.keys(heads) as [string, ...string[]]
    if (!((full[first] ?? 0) >= 1) || !rest.every(h => snapshot[h] === Math.round(heads[h]! / heads[first]! * 100) / 100)) continue
    for (const h of rest) full[h] = snapshot[h]!
  }
  return full
}

// `main`: credit only the muscles an exercise mainly trains (weekly sets per muscle, counted by
// main muscles, muscle-targets.js). Supporting muscles then get nothing rather than SECONDARY,
// and a primary keeps its own weight (1, or its share of a generic shoulder).
function weightsOf(ex: MuscleEx, main = false): MuscleWeights {
  const sourceEx = metadataOf(ex)
  if (sourceEx !== ex) return main ? mainWeightsOf(sourceEx) : muscleWeightsOf(sourceEx)
  const legacy = isLegacy(ex)
  if (ex.muscleWeights && typeof ex.muscleWeights === 'object' && !Array.isArray(ex.muscleWeights)) {
    const snapshot: MuscleWeights = {}
    const put = (slug: string, weight: number) => { snapshot[slug] = Math.max(snapshot[slug] ?? 0, weight) }
    for (const [key, value] of Object.entries(ex.muscleWeights)) {
      const weight = Number(value)
      if (!Number.isFinite(weight) || weight < 0 || weight > 1) continue
      if (GENERIC[key]) for (const [head, f] of Object.entries(GENERIC[key])) put(head, Math.round(weight * f * 100) / 100)
      else if (legacy && LEGACY[key]) LEGACY[key].forEach(slug => put(slug, weight))
      else if (MUSCLES.includes(key)) put(key, weight)
    }
    if (Object.keys(snapshot).length) return main ? mainOfSnapshot(ex, snapshot, legacy) : snapshot
  }
  // With `main` the supporting muscles go to `support`, which only decides whether anything was
  // named at all: an exercise whose only drawable muscle is a supporting one gets nothing rather
  // than its body part.
  const out: MuscleWeights = {}, support: MuscleWeights = {}
  const put = (into: MuscleWeights, slug: string, w: number) => { into[slug] = Math.max(into[slug] || 0, w) }
  const add = (name: unknown, w: number, into: MuscleWeights = out) => {
    const slug = canonicalMuscle(name)
    if (!slug) return
    if (GENERIC[slug]) for (const [head, f] of Object.entries(GENERIC[slug])) put(into, head, Math.round(w * f * 100) / 100)
    else if (legacy && LEGACY[slug]) LEGACY[slug].forEach(s => put(into, s, w))
    else put(into, slug, w)
  }
  const second = (name: unknown) => add(name, SECONDARY, main ? support : out)
  const parts = explicitPartsOf(ex)
  const explicit = explicitGroupsOf(ex)
  const useParts = parts && [...parts.primary, ...parts.secondary].some(value => canonicalMuscle(value))
  if (useParts) {
    parts.primary.forEach(m => add(m, 1))
    parts.secondary.forEach(second)
  } else if (explicit) explicit.forEach(m => add(m, 1))
  else {
    add(ex.tg, 1)
    second(ex.mg)
    arrayOf(smOf(ex)).forEach(second)
  }
  // Nothing recognised (custom exercises, or a target we don't draw) — use the body part.
  if (!Object.keys(out).length && !Object.keys(support).length) Object.assign(out, BY_BODYPART[ex.bp!] || {})
  return out
}

// muscleWeightsOf with only the main muscles (weightsOf `main`), a catalogue exercise's kept.
function mainWeightsOf(ex: MuscleEx | null | undefined): MuscleWeights {
  if (!ex) return {}
  if (isBuiltinEx(ex)) {
    let w = builtinMain.get(ex)
    if (!w) builtinMain.set(ex, w = weightsOf(ex, true))
    return { ...w }
  }
  return weightsOf(ex, true)
}

/** musclesOf with only the muscles an exercise mainly trains: no credit for supporting ones. */
export const mainMusclesOf = (ex: MuscleEx | null | undefined): MuscleWeights => positiveOf(mainWeightsOf(ex))

/** Muscles one exercise trains: positive effective stimulus only. */
export function musclesOf(ex: MuscleEx | null | undefined): MuscleWeights {
  if (ex && isBuiltinEx(ex)) {
    let m = builtinMuscles.get(ex)
    if (!m) builtinMuscles.set(ex, m = positiveOf(muscleWeightsOf(ex)))
    return { ...m }
  }
  return positiveOf(muscleWeightsOf(ex))
}
const positiveOf = (weights: MuscleWeights): MuscleWeights => Object.fromEntries(Object.entries(weights).filter(([, weight]) => weight > 0))

/** Snapshot display and weighted muscle metadata into a completed history entry. */
export function exerciseMuscleSnapshot(ex: MuscleEx | null | undefined): MuscleSnapshot | Record<string, never> {
  if (!ex || typeof ex !== 'object') return {}
  const out: MuscleSnapshot = { mv: MUSCLE_MODEL }
  if (ex.n != null) out.n = ex.n
  if (ex.bp != null) out.bp = ex.bp
  const weights = muscleWeightsOf(ex)
  if (Object.keys(weights).length) out.muscleWeights = { ...weights }
  const parts = explicitPartsOf(ex)
  if (parts) {
    const primaries = canonicalUnique(parts.primary, isLegacy(ex))
    const secondaries = canonicalUnique(parts.secondary, isLegacy(ex)).filter(slug => !primaries.includes(slug))
    if (primaries.length) out.primaries = primaries
    if (secondaries.length) out.secondaries = secondaries
  }
  if (hasExplicitMuscleMetadata(ex)) out.muscleGroups = [...muscleGroupsOf(ex)]
  // The model version only says something next to something it describes.
  return Object.keys(out).length > 1 ? out : {}
}

interface LoadOpts { main?: unknown }
/**
 * Training load per muscle, in "effective sets".
 * `items` is [{ id, sets }] — sets being a count, so a 4×8 bench press weighs four
 * times a single set. Volume in kg is deliberately not used: 100 kg of leg press
 * against 12 kg of lateral raise says nothing about which muscle worked harder.
 * `opts.main`: only the muscles each exercise mainly trains count (mainMusclesOf), a set 1 for
 * each; loadOfWorkouts, loadOfRoutine and loadOfWeeklyPlan pass it through.
 */
export function loadOf(items: (MuscleLoadItem | null | undefined)[], opts?: LoadOpts): MuscleWeights {
  const main = opts?.main === true
  const load: MuscleWeights = {}
  items.forEach(item => {
    const { id, sets } = item || {}
    if (!sets) return
    const historical = item!.ex || item!.exercise
    const source = historical?.muscleWeights ? historical : (EXIDX[id!] || historical || item)
    const m = main ? mainMusclesOf(source) : musclesOf(source)
    for (const slug in m) load[slug] = (load[slug] || 0) + m[slug]! * sets
  })
  return load
}

/**
 * Load for finished workouts (only sets actually ticked off count). `pick` narrows that
 * further — the map can then answer "where did the *hard* sets go", which is a different
 * question from where the sets went: a muscle can lead on volume and still never be trained
 * near failure.
 */
// A one-arm or one-leg set is one set for the muscle, both sides done; with only one side ticked
// it is half of one (a per-side row is `done` only once both are).
// Timed unilateral sets instead log one flat row per side (history.js buildSets).
const plannedShare = (s: SetRow, target: unknown) => !isSideSet(s) && (s.side === 'L' || s.side === 'R') && modeForLoggedSet(s, target) === 'time' ? 0.5 : 1
const setShare = (s: SetRow, target: unknown, share?: number) => isSideSet(s)
  ? ((s.sides.L?.done ? 1 : 0) + (s.sides.R?.done ? 1 : 0)) / 2
  : (s.done ? (share ?? plannedShare(s, target)) : 0)
export const loadOfWorkouts = (workouts: Workout[] | null | undefined, pick?: ((s: SetRow) => boolean) | null, opts?: LoadOpts): MuscleWeights =>
  loadOf((workouts || []).flatMap(w =>
    (w.entries || []).map(e => ({ id: e.id, ex: (e.exercise as MuscleEx | undefined) || e, sets: (e.sets || []).reduce((n, s) => (s && !isWarmupRow(s) && (!pick || pick(s)) ? n + setShare(s, e.target) : n), 0) }))), opts)

/**
 * Workouts in one existing Muscle balance range, with time injected for deterministic tests.
 *
 * The 7-day range is "this week", not "the last seven days", so it moves with the profile's
 * first weekday — the caller passes it since this takes workouts rather than the whole state.
 */
export function muscleBalanceWindow(workouts: Workout[] | null | undefined, win: number, now: Millis = Date.now(), today: ISODate = todayISO(), ws: number = MONDAY): Workout[] {
  return (workouts || []).filter(workout => win === 0
    ? true
    : win === 7
      ? weekKey(workout.d, ws) === weekKey(today, ws)
      : workoutAt(workout) > now - win * 86400000)
}

/** Load a routine *would* produce, from its planned set counts. */
export const loadOfRoutine = (routine: Routine | null | undefined, exercises: Record<string, MuscleEx> = {}, opts?: LoadOpts): MuscleWeights =>
  loadOf((routine?.ex || []).map(c => ({ id: c.id, ex: exercises[c.id] || c, sets: c.sets || 1 })), opts)

function sessionSetShares({ sets, target }: Pick<Entry, 'sets' | 'target'>): [number, number] {
  let done = 0
  let planned = 0
  for (const row of sets || []) {
    if (!row || isWarmupRow(row)) continue
    const share = plannedShare(row, target)
    done += setShare(row, target, share)
    planned += share
  }
  return [done, planned]
}

/**
 * A running session's muscles (#670): `done` from the sets ticked so far, `planned` from every
 * working set on the screen, done or not. Warm-ups count for neither, as in the finished
 * workout's map, so a session that is all ticked shades exactly like its summary.
 */
export function sessionLoad(entries: Entry[] | null | undefined): { done: MuscleWeights; planned: MuscleWeights } {
  const totals = (entries || []).map(e => {
    const [done, planned] = sessionSetShares(e)
    return { id: e.id, ex: (e.exercise as MuscleEx | undefined) || e, done, planned }
  })
  const of = (key: 'done' | 'planned') => loadOf(totals.map(({ id, ex, [key]: sets }) => ({ id, ex, sets })))
  return { done: of('done'), planned: of('planned') }
}

// Weight and duration magnitudes don't change set credit. Key the live map by the same
// counts it displays so changing side, mode or one limb's completion cannot leave it stale.
export const sessionLoadKey = (entries: Entry[] | null | undefined): string =>
  JSON.stringify((entries || []).map(e => [e.id, ...sessionSetShares(e)]))

/**
 * Shade steps for the live session map. A muscle still to come gets the faintest step (l1); one
 * already worked jumps to l3, so the first set reads as "done" even on a 30px body, and to the
 * full accent (l4) once it has half as many sets as the session's busiest muscle will.
 */
export function sessionLevels({ done, planned }: { done: MuscleWeights; planned: MuscleWeights }): Record<string, number> {
  const max = Math.max(0, ...MUSCLES.map(m => planned[m] || 0), ...MUSCLES.map(m => done[m] || 0))
  const lv: Record<string, number> = {}
  MUSCLES.forEach(m => {
    const d = done[m] || 0
    lv[m] = d > 0 ? (d * 2 >= max ? 4 : 3) : (planned[m] || 0) > 0 ? 1 : 0
  })
  return lv
}

/**
 * Effective sets programmed by the live recurring week; overrides and history are not plans.
 * A floating week or rotation (S.queue, lib/queue.js) is the plan too: each of its sessions once,
 * beside your own weekday routines — the same split the Home streak card tallies (weekTally).
 *
 * Your own rotation with a weekly target (Settings, Workouts per week, lib/week-left.js) is a loop,
 * not a week (#1249): one turn of it, repeats counted, is scaled to the sessions a week holds.
 * A loop of 6 sessions at 4 a week plans 4/6 of the loop's sets. With no target a loop has no week
 * to scale to, and one turn of it counts as the week.
 *
 * Either way the loop is the plan, not the pass that is running (#1418): a loop with a repeat or a
 * rest day runs one segment at a time (lib/rotation.js), so its live queue holds only part of it.
 */
export function loadOfWeeklyPlan(S: (Partial<State> & { customEx?: MuscleEx[] }) | null | undefined, opts?: LoadOpts): MuscleWeights {
  const routines = new Map((S?.routines || []).map(routine => [routine.id, routine]))
  const exercises = Object.fromEntries((S?.customEx || []).map(exercise => [exercise.id, exercise]))
  const q = queueOf(S)
  const target = weekTargetOf(S)
  const loop: string[] = q && S!.rotation && q.rotationId === S!.rotation.id ? sequenceOf(S).filter((id: string) => id !== REST) : []
  if (loop.length && target) {
    const load: MuscleWeights = {}
    for (const id of loop) {
      for (const [slug, sets] of Object.entries(loadOfRoutine(routines.get(id), exercises, opts))) {
        load[slug] = (load[slug] || 0) + sets * target / loop.length
      }
    }
    return load
  }
  const sessions: string[] = loop.length ? loop : (q ? q.ids : [])
  // A weekday routine drops out only for a session counted below. The loop alone, when it is the
  // plan: a queue merged apart from an edited loop can still name a routine the loop dropped.
  const queued = new Set(loop.length ? loop : (q ? (S!.queue!.ids || []) : []))
  const ids = [
    ...Object.values<string[] | undefined>(S?.week || {}).flatMap(value => ([] as string[]).concat(value || [])).filter(id => !queued.has(id)),
    ...sessions,
  ]
  const load: MuscleWeights = {}
  for (const id of ids) {
    const routine = routines.get(id)
    if (!routine) continue
    for (const [slug, sets] of Object.entries(loadOfRoutine(routine, exercises, opts))) {
      load[slug] = (load[slug] || 0) + sets
    }
  }
  return load
}

/**
 * Shade buckets 0–4 per muscle.
 *
 * With no `thresholds`, levels remain relative to the hardest-worked muscle in the same
 * window. This is the original balance-map behavior. When `thresholds` is supplied, levels
 * use an absolute scale instead: it is an ordered array of `{ at, level, exclusive? }` rules,
 * and the last matching rule wins. An exclusive rule matches values strictly greater than
 * `at`; otherwise the boundary is inclusive. Values below the first matching rule are l0.
 * Absolute rules let recovery views keep fixed semantic bands instead of renormalizing to the
 * strongest muscle on screen.
 */
export function levelsOf(load: MuscleWeights, thresholds?: { at: number; level: number; exclusive?: boolean }[] | null): Record<string, number> {
  if (thresholds) {
    const lv: Record<string, number> = {}
    MUSCLES.forEach(m => {
      const value = Number(load[m] || 0)
      let level = 0
      for (const rule of thresholds) {
        const matches = rule.exclusive ? value > rule.at : value >= rule.at
        if (matches) level = Math.max(0, Math.min(4, rule.level))
      }
      lv[m] = level
    })
    return lv
  }

  const max = Math.max(0, ...MUSCLES.map(m => load[m] || 0))
  const lv: Record<string, number> = {}
  MUSCLES.forEach(m => {
    const v = load[m] || 0
    lv[m] = !v ? 0 : max <= 0 ? 0 : Math.max(1, Math.min(4, Math.ceil(v / max * 4)))
  })
  return lv
}

/** Muscles sorted hardest-worked first; untrained ones last, in body order. */
export function rankOf(load: MuscleWeights): { worked: string[]; missed: string[] } {
  const worked = MUSCLES.filter(m => (load[m] || 0) > 0)
    .sort((a, b) => load[b]! - load[a]! || MUSCLES.indexOf(a) - MUSCLES.indexOf(b))
  const missed = MUSCLES.filter(m => !(load[m]! > 0))
  return { worked, missed }
}
