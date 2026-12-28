import { EXDB, EXALIAS } from './exercises-data.js'
import MUSCLE_MAP from './exercise-muscle-map.json' with { type: 'json' }
import V13_IDS from './catalogue-v13-ids.json' with { type: 'json' }
import { t, getLang, getWordsVersion, exerciseNameSearchText, exerciseNamesSearched, bindOwnExercise } from './i18n-core.ts'
import { exerciseAliases, aliasSnapshot } from './exercise-aliases.js'
import { endingsOf, readLocalWords, readUnfinished } from './search-words.ts'
import type { State, WeightUnit } from '../types/model.ts'
import type { CatalogueExercise, ExOrId, Exercise } from '../types/library.ts'

// Vite's `import.meta.env`, written out as is so the build and vitest can replace it (a cast around
// `import.meta` hid it from them). Plain Node has none, hence the guard where ENV is read.
declare global {
  interface ImportMeta { readonly env?: Record<string, string | undefined> }
}

/** What the search keeps per exercise (corpusOf). */
interface CorpusEntry { v: number; s: string; name: string; named: string; aliases: unknown; joined: string; starts: Set<number>; nameWords: string[]; titles: { text: string; bracket: boolean }[] | null; words: number; body: Set<string> | null }
/** Per search, per query word form: the vocabulary words it starts, is near, or is one typo further from. */
type QueryContext = Map<string, { prefix: Set<string>; near: Set<string>; extra: Set<string> }>
/** Anything isAssisted reads: an id, an exercise, a routine slot or an entry with its target. */
type AssistedRef = string | { id?: string; assisted?: unknown; eq?: string; n?: unknown; target?: { assisted?: unknown; [key: string]: unknown } | null; [key: string]: unknown } | null | undefined

export { EXDB }

// EXDB carries each exercise as the catalogue describes it in words (target, secondary muscles).
// Where someone has drawn the muscles more precisely (catalogue "muscleMap": the compound lifts,
// machines and Olympic lifts, ExRx-informed and owner-approved), that layer is applied here, so
// the pickers and every muscle map see the corrected model while EXDB stays the plain list.
const catalogueExercise = (ex: CatalogueExercise): CatalogueExercise => {
  const metadata = (MUSCLE_MAP as Record<string, object | undefined>)[ex?.id]
  if (!metadata) return ex
  const out = { ...ex, ...metadata }
  if (Array.isArray(out.primaries)) out.primaries = [...out.primaries]
  if (Array.isArray(out.secondaries)) out.secondaries = [...out.secondaries]
  return out
}

export const CATALOGUE: CatalogueExercise[] = []
export const EXIDX: Record<string, Exercise> = {}
const bodypartSet = new Set<string>()
const BUILTIN: Set<unknown> = new Set()
const CATALOGUE_BY_ID: Map<string, Exercise> = new Map()
for (let i = 0; i < EXDB.length; i++) {
  const e = catalogueExercise(EXDB[i])
  CATALOGUE.push(e)
  EXIDX[e.id] = e
  BUILTIN.add(e)
  CATALOGUE_BY_ID.set(e.id, e)
  if (e.bp) bodypartSet.add(e.bp)
}
// The id of a drawing that is no exercise of its own (the female figure of a male exercise) looks
// up the exercise it draws. Never stored by the app, but a plan file or an import may carry one.
// Not enumerable, so anything that walks the index still sees every exercise once.
for (const [id, to] of Object.entries<string>(EXALIAS)) {
  if (EXIDX[to]) Object.defineProperty(EXIDX, id, { value: EXIDX[to], enumerable: false, configurable: true })
}
// The exercise a drawing's id stands for; any other id as it is. For ids on their way in (a plan
// file, an import, the Coach's output), so the app goes on storing only exercise ids. An id
// already in state is left alone: rewriting it would move history behind the user's back.
export const canonicalExId = <T>(id: T): T | string => (typeof id === 'string' && Object.hasOwn(EXALIAS, id) && EXIDX[EXALIAS[id]] ? EXALIAS[id] : id)
export const BODYPARTS: string[] = [...bodypartSet].sort()

// Equipment options present in a given list of exercises, most common first (issue #6).
// Deriving them from the *already filtered* list keeps the chip row short and means
// every body-part × equipment combination on screen has results behind it.
export function equipmentOf(list: Exercise[]): string[] {
  const c: Record<string, number> = {}
  list.forEach(e => { if (e.eq) c[e.eq] = (c[e.eq] || 0) + 1 })
  return Object.keys(c).sort((a, b) => c[b]! - c[a]! || (a < b ? -1 : 1))
}

// Kinds of exercise (catalogue "category") present in a list, in a fixed order that reads from
// lifting to everything around it. Custom exercises carry none and only show under "Any type".
export const CATEGORIES: string[] = ['strength', 'calisthenics', 'olympic', 'plyometrics', 'isometric', 'cardio', 'stretching', 'mobility', 'yoga', 'pilates', 'combat', 'rehab']
export function categoriesOf(list: Exercise[]): string[] {
  const have = new Set(list.map(e => e.cat).filter(Boolean))
  return CATEGORIES.filter(c => have.has(c))
}
// The Type chip row's filter, shared by the Library and the exercise picker (issue #521): the
// options left in `list`, the choice still in effect, and the list narrowed to it. A choice the
// search or body part has narrowed away is ignored for now, never a dead end.
export function byCategory<E extends Exercise>(list: E[], cat: string): { opts: string[]; on: string; list: E[] } {
  const opts = categoriesOf(list)
  const on = opts.includes(cat) ? cat : ''
  return { opts, on, list: on ? list.filter(e => e.cat === on) : list }
}

// The same rows with more than one pick (Discord "Pick more than one equipment and type"): an
// exercise passes when it matches any of them (cables or dumbbells). Picks the list has none of
// are ignored for now, never a dead end, and kept, so they come back when the list has them again.
export function byCategories<E extends Exercise>(list: E[], cats: string[] | null | undefined): { opts: string[]; on: string[]; list: E[] } {
  const opts = categoriesOf(list)
  const on = (cats || []).filter(c => opts.includes(c))
  return { opts, on, list: on.length ? list.filter(e => on.includes(e.cat!)) : list }
}
export function byEquipment<E extends Exercise>(list: E[], eqs: string[] | null | undefined): { opts: string[]; on: string[]; list: E[] } {
  const opts = equipmentOf(list)
  const on = (eqs || []).filter(x => opts.includes(x))
  return { opts, on, list: on.length ? list.filter(e => on.includes(e.eq!)) : list }
}
/** A chip of a several-pick row tapped: on if it was off, off if it was on. */
export const togglePick = (picks: string[] | null | undefined, x: string): string[] => ((picks || []).includes(x) ? picks!.filter(p => p !== x) : [...(picks || []), x])

// Custom (user-created) exercises live in synced state S.customEx (issue #11) and are
// merged into the id index here so every EXIDX[id] lookup keeps working unchanged.
const SECONDARY_ADDITIONS: Record<string, string[]> = {
  '0027': ['rear deltoids'], // barbell bent over row
  '0293': ['rear deltoids'], // dumbbell bent over row
  '0499': ['rear deltoids'], // inverted row
  '0861': ['rear deltoids'], // cable seated row
  '4133': ['lower back'], // kettlebell suitcase deadlift (#693)
  '10189': ['lower back'], // weighted plate deadlift rear lunge with overhead press (#693)
}

export const smOf = (ex: { id?: string; sm?: string[] | string } | null | undefined): string[] => {
  const base = Array.isArray(ex?.sm) ? ex.sm : (ex?.sm ? [ex.sm] : [])
  return [...new Set([...base, ...(SECONDARY_ADDITIONS[ex?.id!] || [])])]
}

let customIds: Set<string> = new Set()
export function registerCustom(list: unknown): void {
  customIds.forEach(id => {
    delete EXIDX[id]
    const builtIn = CATALOGUE_BY_ID.get(id)
    if (builtIn) EXIDX[id] = builtIn
  })
  const xs = (Array.isArray(list) ? list : []).filter(e => e && e.id != null)
  customIds = new Set(xs.map(e => e.id))
  xs.forEach(e => { EXIDX[e.id] = e })
}

// A built-in catalogue entry itself (never a copy, a snapshot or a custom one). Those objects never
// change while the app runs, so what is derived from them alone can be remembered (muscles.js).
export const isBuiltinEx = (ex: unknown): boolean => BUILTIN.has(ex)
// The catalogue's own entry for an id, never one of the profile's exercises that shadows it.
export const builtinById = (id: unknown): Exercise | null => (typeof id === 'string' && CATALOGUE_BY_ID.get(id)) || null

// Whether an exercise is one of the user's own (#378, #358). Where it lives decides, not the
// `custom` flag alone: a plan import before 1.3.8 (a shared plan file, a plan from the AI coach)
// stored its exercises without the flag, and those were left with no Edit, no Delete and a
// broken thumbnail. A built-in catalogue entry is never custom, even if a custom one shadows its id.
export const isCustomEx = (ex: Partial<Exercise> | null | undefined): boolean => !!ex && typeof ex === 'object' && !BUILTIN.has(ex) &&
  (ex.custom === true || customIds.has(ex.id!))
// The name of your own exercise is shown as typed (lib/i18n-core.js exerciseNameClass).
bindOwnExercise(isCustomEx)

// The stored list with the flag put back on every entry that lost it — the same array when
// nothing is missing, so a copy that is already right is never rewritten. The entry keeps its own
// `_ts`: the heal is no edit, and a newer stamp would let it win a merge over a real rename made
// on another device that has not healed yet.
export function healCustomEx(list: unknown): unknown {
  if (!Array.isArray(list)) return list
  let changed = false
  const out = list.map(c => {
    if (!c || typeof c !== 'object' || c.custom === true) return c
    changed = true
    return { ...c, custom: true, ...(c.eq == null ? { eq: '' } : {}) }
  })
  return changed ? out : list
}
/**
 * The catalogue exercise whose shipped picture a copy of it shows (lib/exercise-copy.ts), or null:
 * only for your own exercise with no picture of its own, and only an id the catalogue has, so a
 * synced or imported `mediaFrom` can name nothing but a file the app already ships.
 */
export function mediaSourceOf(ex: Exercise | null | undefined): Exercise | null {
  if (!ex || !isCustomEx(ex) || ex.media) return null
  const src = builtinById(ex.mediaFrom)
  return src && (src.img || src.gif) ? src : null
}

// Full searchable catalogue — customs first so your own exercises are easy to find.
// Every exercise you can pick: yours, then the catalogue's, less any merged into another (#656,
// lib/exercise-merge.js): a catalogue exercise cannot be removed, so a merge hides it instead.
export const allExercises = (st: (Partial<State> & { customEx?: Exercise[] }) | null | undefined): Exercise[] => {
  const all = [...(st?.customEx || []), ...CATALOGUE]
  const m = st?.exMerged
  if (!m || typeof m !== 'object') return all
  const away = new Set(Object.keys(m).filter(k => m[k] && m[k].into))
  return away.size ? all.filter(e => !away.has(e.id)) : all
}

function searchableText(value: unknown): string {
  if (Array.isArray(value)) return value.map(searchableText).join(' ')
  if (value == null) return ''
  try { return String(value) } catch { return '' }
}

/** Case-insensitive search over built-in and legacy custom exercise metadata. */
function isSubsequence(needle: string, hay: string): boolean {
  let i = 0
  for (const ch of hay) {
    if (ch === needle[i]) i++
    if (i === needle.length) return true
  }
  return false
}

// Fuzzy match score for one exercise against a query. Best hits: exact field match, then
// field prefix, then word-boundary starts, then substrings (closer to the start scores
// better), and finally typo-tolerant ordered subsequences. Fields are weighted - the name
// dominates, target/equipment matter, muscles and description are supporting evidence.
// 0 means no match, so a filter can test `> 0` while the picker ranks results by score.
export function searchScore(exercise: unknown, query: unknown): number {
  const needle = searchableText(query).toLowerCase().trim()
  if (!needle) return 1
  const ex = exercise && typeof exercise === 'object' ? exercise : {}
  const source: Record<string, unknown> = { ...ex, aliases: exerciseAliases(ex) }
  const fields: [string, number][] = [['n', 100], ['aliases', 100], ['tg', 40], ['eq', 40], ['sm', 30], ['muscleGroups', 30], ['primaries', 30], ['secondaries', 30], ['desc', 10], ['cues', 10]]
  // Token-level matching: every query word must match somewhere (any order), so
  // "press bench" finds "Bench Press". The score sums each token's best hit.
  const tokens = needle.split(/[^a-z0-9]+/).filter(Boolean)
  if (!tokens.length) return 0
  let total = 0
  for (const token of tokens) {
    let best = 0
    for (const [field, weight] of fields) {
      const hay = searchableText(source[field]).toLowerCase()
      if (!hay) continue
      if (hay === token) best = Math.max(best, weight * 4)
      else if (hay.startsWith(token)) best = Math.max(best, weight * 3)
      const idx = hay.indexOf(token)
      if (idx > 0) best = Math.max(best, weight * 2 - Math.min(idx, 20) * 0.5)
      if (hay.split(/[^a-z0-9]+/).some(w => w.startsWith(token))) best = Math.max(best, weight * 2.5)
      if (isSubsequence(token, hay)) best = Math.max(best, weight + Math.max(0, 10 - (hay.length - token.length)))
    }
    if (!best) return 0 // every token must match
    total += best
  }
  return total
}

// Media normally sits next to the app (img/ and gif/, mounted into the web container).
// A build can point them somewhere else — the demo build pulls them off a CDN instead of
// shipping ~140 MB of images into the deployment. `import.meta.env` is undefined in plain
// Node; the guard keeps this module loadable without Vite.
const ENV = import.meta.env || {}
// Under their own folder since v1.4.0: a docker-compose.yml from before then still mounts the old
// dataset's media over img/ and gif/, and would hide the catalogue's files if they lived there.
const IMG_BASE = ENV.VITE_IMG_BASE || 'exercise-media/still/'
const GIF_BASE = ENV.VITE_GIF_BASE || 'exercise-media/clip/'
// The animations are MP4 loops, except in the Android release: there they are animated WebP
// (VITE_CLIP_EXT=webp, staged from APP_MEDIA_DIR), shown as a plain image. The WebView's video
// player stalled at every loop of these 3-second clips on real phones; an image decodes like the
// GIFs the app had before and loops by itself.
const CLIP_EXT = ENV.VITE_CLIP_EXT === 'webp' ? '.webp' : '.mp4'
// About 940 exercises are drawn twice, on a male and on a female figure: `fv` names the female
// drawing of a male exercise, `mv` the male drawing of a female one. Which figure shows is a
// setting (figureOf); the exercise, its id and everything logged against it stay the same either
// way, so switching back and forth is only ever a different picture. An exercise drawn once shows
// that drawing whatever the setting.
export const figureOf = (S: Partial<State> | null | undefined): 'female' | 'male' => (S?.exFigure === 'female' || S?.exFigure === 'male')
  ? S.exFigure
  : (S?.body === 'female' ? 'female' : 'male')
const drawing = (ex: Exercise, figure: string | null | undefined): string | null => (figure === 'female' ? ex.fv : figure === 'male' ? ex.mv : null) || null
export const imgSrc = (ex: Exercise, figure?: string | null): string => IMG_BASE + (drawing(ex, figure) ? drawing(ex, figure) + '.webp' : ex.img)
const clipFile = (f: string) => (CLIP_EXT !== '.mp4' && f.endsWith('.mp4') ? f.slice(0, -4) + CLIP_EXT : f)
export const gifSrc = (ex: Exercise, figure?: string | null): string => GIF_BASE + clipFile(drawing(ex, figure) ? drawing(ex, figure) + '.mp4' : ex.gif!)
// The catalogue's animations are short MP4 loops; a fork's or an older build's may still be GIFs.
export const isVideoSrc = (src: string | null | undefined): boolean => /\.(mp4|webm)(\?|$)/i.test(src || '')

// An exercise from either its id or itself: most helpers below take both.
export const exerciseOf = (idOrEx: ExOrId): Exercise | null | undefined => (typeof idOrEx === 'string' ? EXIDX[idOrEx] : idOrEx)

// Cardio exercises log time + speed instead of weight × reps.
export const isCardio = (idOrEx: ExOrId): boolean => exerciseOf(idOrEx)?.bp === 'cardio'

// Static holds (planks, wall sits, levers, hangs): the catalogue marks the exercises that are only
// ever held ("hold": true), so a freshly added one starts as a timed hold rather than as reps.
export const isHold = (idOrEx: ExOrId): boolean => !!(typeof idOrEx === 'string' ? EXIDX[idOrEx] : idOrEx)?.hd
// Carries, sleds and sprints a plan measures in metres (catalogue "track": "distance", #1011).
export const isDistanceEx = (idOrEx: ExOrId): boolean => !!(typeof idOrEx === 'string' ? EXIDX[idOrEx] : idOrEx)?.ds

// Exercises done one arm or leg at a time: the catalogue marks them ("side": true, a stretch held
// on one leg and then the other), else their name says so: "single leg", "one arm",
// "single-arm", "unilateral". Other stretches and rollers are mobility, not sets, and a single-leg
// push-up or plank is a two-arm exercise with a leg lifted. Like `isBodyweightEq`, this only seeds
// a fresh config (`side: true`); the flag lives on the config, so either way can be switched.
const ONE_LIMB = /\b(single|one)[\s-]+(arm|leg|hand)\b|\bunilateral\b/i
const NOT_ONE_LIMB = /stretch|\broll(er|ball)?\b|two to one|single leg (push|plank)|leg push up/i
export const isOneLimb = (idOrEx: ExOrId): boolean => {
  const ex = typeof idOrEx === 'string' ? EXIDX[idOrEx] : idOrEx
  if (!ex || ex.custom || ex.bp === 'cardio') return false
  if (ex.sd) return true
  return ONE_LIMB.test(ex.n || '') && !NOT_ONE_LIMB.test(ex.n || '')
}

// Exercises the dataset already knows carry no external load (issue #32) — a quarter of the
// catalogue. This seeds the `bw` flag on a fresh config so a push-up never asks for a weight
// nobody was going to enter. It is only the default: the flag lives on the config, so a dip
// done with a belt can turn it off and a custom exercise can turn it on.
// Equipment with no meaningful load in kg: your own body, or a band whose "weight" is a colour.
// Both default to the bodyweight model (one reps stepper, progression in reps then sets); the
// per-exercise Bodyweight switch still overrides it either way (issue #39).
const BODYWEIGHT_EQ: Set<string | undefined> = new Set(['body weight', 'band', 'resistance band'])
export const isBodyweightEq = (idOrEx: ExOrId): boolean =>
  BODYWEIGHT_EQ.has(exerciseOf(idOrEx)?.eq)

// Equipment that is a load in its own right: a bar, a bell, a stack, a sled, a plate, a sandbag.
// A set on one of these logged at 0 kg is a number nobody typed in. The rest of the catalogue that is not
// bodyweight — an ab wheel, a stability ball, a bosu, a rope, a roller, the "assisted" straps —
// often has no load to enter at all, so 0 there is the honest number and progression moves the
// reps instead (lib/progression.js).
const LOADED_EQ: Set<string | undefined> = new Set(['barbell', 'ez barbell', 'olympic barbell', 'trap bar', 'dumbbell', 'kettlebell', 'clubbell', 'macebell', 'cable', 'leverage machine', 'smith machine', 'sled machine', 'weighted', 'weight plate', 'landmine', 'sandbag'])
export const isLoadedEq = (idOrEx: ExOrId): boolean =>
  LOADED_EQ.has(exerciseOf(idOrEx)?.eq)

/* Assistance machines run the other way round: the stack carries part of your body weight, so
 * a smaller number is the harder set and the record (issue #232). Getting the set wrong is
 * worse than not having the feature — inverting a normal lift would hide real progress — so the
 * rule is deliberately narrow: the machine that takes load off you is the leverage machine whose
 * name says "assisted". That is eight exercises in the catalogue (assisted pull-up, chin-up,
 * chest dip, triceps dip and their variants) and nothing else.
 *
 * The name alone is not enough. Twenty-nine catalogue entries say "assisted": partner-assisted
 * stretches, a medicine-ball twist, band and bodyweight leg curls. On those the weight is
 * ordinary load — heavier is harder — and inverting them would be the same bug pointed the
 * other way. Equipment is what separates the two.
 *
 * `assisted: true` (or `false`) on a custom exercise or on a routine's config overrides the
 * rule in either direction, which is how anything the catalogue does not know gets marked.
 */
const ASSISTED_EQ = 'leverage machine'
const assistedName = (n: unknown) => /\bassist(ed)?\b/i.test(String(n || ''))

// The catalogue entry itself carries an `id`, so this never recurses through it — one lookup,
// then the shape is read directly.
const assistedShape = (ex: Exclude<AssistedRef, string>): boolean => (typeof ex?.assisted === 'boolean' ? ex.assisted : ex?.eq === ASSISTED_EQ && assistedName(ex?.n))

// Body parts where a 5 kg jump is normal rather than brutal.
const HEAVY_BP: (string | null | undefined)[] = ['upper legs', 'lower legs', 'back', 'hips', 'glutes']
// Equipment held in the hand, one bell each side (lib/dumbbells.js BELL_EQ, which imports this file).
const BELL_EQ_ID: (string | undefined)[] = ['dumbbell', 'kettlebell']

// Default load step. Lower-body lifts take the bigger jump — that is the "lift-specific
// increment" a linear program lives on; an exercise can override it with cfg.inc.
// (progression.js re-exports this; it lives here so history.js can reach it without a cycle.)
// The profile's own default step (Settings → Weight step, lib/weight-step.js), one per unit, read
// here rather than passed through every caller, the way format.js reads the weight decimals;
// App.jsx pushes it whenever `S.wstep` changes. Nothing set keeps the per-lift default below.
let profileSteps: Partial<Record<WeightUnit, number>> = {}
export const setProfileSteps = (map: Partial<Record<string, unknown>> | null | undefined): void => {
  const out: Partial<Record<WeightUnit, number>> = {}
  for (const u of ['kg', 'lb'] as const) { const v = Number(map?.[u]); if (v > 0 && v <= 50) out[u] = v }
  profileSteps = out
}
export function defaultIncrement(exId: string | undefined, unit?: string): number {
  const own = profileSteps[unit === 'lb' ? 'lb' : 'kg']
  if (own) return own
  const ex = EXIDX[exId!]
  // Dumbbells and kettlebells take the small step on any body part (#1659): 5 kg on a lunge is
  // 5 kg in each hand when the weight is per bell, a rack's two or three bells at once.
  const heavy = ex && HEAVY_BP.includes(ex.bp) && !BELL_EQ_ID.includes(ex.eq)
  if (unit === 'lb') return heavy ? 10 : 5
  return heavy ? 5 : 2.5
}

export function isAssisted(idOrEx: AssistedRef): boolean {
  if (!idOrEx) return false
  if (typeof idOrEx === 'string') return !!assistedShape(EXIDX[idOrEx])
  if (typeof idOrEx.assisted === 'boolean') return idOrEx.assisted
  if (typeof idOrEx.target?.assisted === 'boolean') return idOrEx.target.assisted
  const known = idOrEx.id ? EXIDX[idOrEx.id] : null
  return !!assistedShape(known || idOrEx)
}

/** The better of two loads for this exercise: less assistance, or more weight. */
export const betterWeight = (idOrEx: AssistedRef, a: number, b: number): number => (isAssisted(idOrEx) ? Math.min(a, b) : Math.max(a, b))

/** Is `w` a better load than `prev`? `prev` of 0 means nothing logged yet. */
export const beatsWeight = (idOrEx: AssistedRef, w: number, prev: number): boolean =>
  w > 0 && (prev <= 0 || (isAssisted(idOrEx) ? w < prev : w > prev))

// An id that resolves to nothing — a plan file built against a different exercise dataset,
// a custom exercise deleted on another device before the sync arrived — still has to
// render. A placeholder keeps it visible (and removable) instead of taking the whole view
// down on the first `ex.n`.
export const exOr = (id: string): Exercise => EXIDX[id] ||
  { id, n: t('Unknown exercise'), bp: '', tg: '', eq: '', sm: [], st: [], missing: true }

// Normalizes text by lowercasing and stripping diacritics/accents (e.g. "elevação" -> "elevacao")
export const normalizeStr = (s: string | null | undefined): string => (s || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()

// Multi-token, accent-insensitive and multilingual exercise search.
// Matches when all whitespace-separated words in the query appear anywhere in the exercise's
// name, equipment, target muscle, body part (both in English and translated to active language),
// secondary muscles or description.
//
// The haystack is built once per exercise and cached: NFD-normalising ~1300 catalogue entries
// on every keystroke costs ~8ms on a desktop and several times that on a phone. The cache key
// is the i18n version (bumped by every setLang), so switching language rebuilds the translated
// terms. Custom exercises are re-cached automatically — the store clones state on update, so an
// edited exercise arrives as a new object the WeakMap has never seen.
//
// Each entry keeps the full corpus for substring matching and, separately, the words of the
// name (English and localized) that the typo tolerance below is allowed to compare against.
const corpusCache = new WeakMap<object, CorpusEntry>()
// Every distinct word of every name the search has seen (a few thousand for the whole catalogue).
const VOCAB = new Set<string>()

const wordsOf = (name: string) => name.split(/[\s\-‐-―()/,]+/).filter(Boolean)

// Without its plural s, "press" as it is. No lookbehind: iOS before 16.4 cannot read one.
const singularOf = (word: string) => word.replace(/([^s])s$/, '$1')
// A title or a search as one word in the singular: "pull-up", "pull ups" and "pullups" are one name.
const titleKey = (name: string) => singularOf(joinWords(name))

// Japanese, Chinese and Thai write without spaces: such a name says nothing about its word count.
const UNSPACED = /[\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff]/

// The names one by one, English and the reader's: each without its brackets ("squat (with band)" is
// "squat", with a bracket), and how many words the shorter one has. Run together they would hide
// that "Kniebeuge squat" is an exercise called exactly "Kniebeuge".
// Worked out when a search first ranks the exercise, not for the whole catalogue ahead of it.
function titlesOf(e: Exercise, entry: CorpusEntry): NonNullable<CorpusEntry['titles']> {
  if (entry.titles) return entry.titles
  const raw = exerciseNamesSearched(e)
  if (raw.length < 2) {
    const at = entry.joined.indexOf('(')
    entry.words = entry.nameWords.length
    return entry.titles = [{ text: singularOf(at < 0 ? entry.joined : entry.joined.slice(0, at)), bracket: at >= 0 }]
  }
  const names = raw.map(normalizeStr)
  const spaced = names.filter((n, i) => i === names.length - 1 || !UNSPACED.test(n))
  entry.words = Math.min(...spaced.map(n => wordsOf(n).length))
  return entry.titles = names.map(n => {
    const at = n.indexOf(' (')
    return { text: titleKey(at < 0 ? n : n.slice(0, at)), bracket: at >= 0 }
  })
}

function corpusOf(e: Exercise): CorpusEntry {
  const v = getWordsVersion()
  const hit = corpusCache.get(e)
  if (hit && hit.v === v && hit.aliases === aliasSnapshot()) return hit
  const sm = Array.isArray(e?.sm) ? e.sm : []
  const name = normalizeStr(exerciseNameSearchText(e))
  const s = normalizeStr([
    name, ...exerciseAliases(e),
    e?.tg || '', t(e?.tg || ''),
    e?.eq || '', t(e?.eq || ''),
    e?.bp || '', t(e?.bp || ''),
    ...sm, ...sm.map(m => t(m)),
    e?.desc || ''
  ].join(' '))
  // The name run together, so "benchpress" or "bench-press" finds "bench press" the way "pullup"
  // already found the names that spell it that way (QA 1.3.9). Name only: joined across fields,
  // a body part and an equipment word would start matching as one.
  // The joined form only counts from the start of a name word, or "thigh" would find "sumo
  // deadlift high pull" through "deadlifthighpull".
  // The name and the aliases, without the description and the muscles: where a one-side word counts.
  const others = exerciseAliases(e)
  const named = others.length ? normalizeStr([name, ...others].join(' ')) : name
  const entry: CorpusEntry = { v, s, name, named, aliases: aliasSnapshot(), ...joinedOf(name), nameWords: wordsOf(name), titles: null, words: 0, body: null }
  for (const w of entry.nameWords) VOCAB.add(w)
  corpusCache.set(e, entry)
  return entry
}

// How many single-character edits (insert, delete, substitute, swap two neighbours) apart two
// words are, or `max + 1` as soon as it is clear they are further apart than `max`.
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: number[] | null = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1)
      cur.push(v)
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return prev[b.length]!
}

// Typos allowed in a query word against a name word: none below four letters ("row" and "curl"
// are too common for a neighbour to mean anything), one up to six, two from seven.
const typosFor = (word: string) => (word.length < 4 ? 0 : word.length < 7 ? 1 : 2)

// Allow typos (typosFor) in a query token against one name word, or against its first letters
// once the token is long enough to be a word in progress ("dumbel" for "dumbbell").
//
// Only the exercise's own name words are ever compared this way. Body part, target and
// equipment words are shared by a whole slice of the catalogue, so one accidental neighbour
// ("wrist" ~ "waist", "power" ~ "lower arms", "drucken" ~ "rucken") would list hundreds of
// unrelated exercises ahead of the real hits (QA C26).
function nearWordUncached(a: string, b: string): boolean {
  const max = typosFor(a)
  if (!max) return false
  if (editDistance(a, b, max) <= max) return true
  return a.length >= 5 && b.length > a.length && editDistance(a, b.slice(0, a.length), max) <= max
}

// One search compares the same few query words against the same few thousand distinct name
// words over and over (5,600 exercises share most of their words). Each pair is worked out once
// per search: without this a three-word query took over half a second on a desktop.
let nearCache = new Map<string, boolean>()
const resetNearCache = () => { if (nearCache.size) nearCache = new Map() }
function cached(kind: string, a: string, b: string, fn: () => boolean): boolean {
  const key = kind + a + '\u0000' + b
  let v = nearCache.get(key)
  if (v === undefined) { v = fn(); nearCache.set(key, v) }
  return v
}
const nearWord = (a: string, b: string) => cached('n', a, b, () => nearWordUncached(a, b))

// Gym shorthand and spellings people type, each read as the words the catalogue uses. A query
// token matches when it or any of its expansions does; the expansions are phrases (all words).
const SYNONYMS: Record<string, string[]> = {
  db: ['dumbbell'], dbs: ['dumbbell'], bb: ['barbell'], kb: ['kettlebell'], kbs: ['kettlebell'],
  ez: ['ez barbell'], sm: ['smith'], bw: ['body weight'], bodyweight: ['body weight'],
  ohp: ['overhead press', 'shoulder press', 'military press'], rdl: ['romanian deadlift'],
  sldl: ['stiff leg deadlift'], dl: ['deadlift'], bp: ['bench press'], skullcrusher: ['lying triceps extension', 'skull crusher'],
  skullcrushers: ['lying triceps extension', 'skull crusher'], pulldown: ['pull down', 'pulldown'],
  pullup: ['pull up', 'pull-up'], chinup: ['chin up', 'chin-up'], pushup: ['push up', 'push-up'],
  pressup: ['push up', 'push-up'], situp: ['sit up', 'sit-up'], flye: ['fly'], flyes: ['fly'], flies: ['fly'],
  machine: ['lever', 'machine', 'sled'], lever: ['lever', 'machine'], abs: ['crunch', 'abs'],
  hammy: ['hamstring'], hammies: ['hamstring'], quad: ['quads', 'quadriceps'], tricep: ['triceps'], bicep: ['biceps'],
  delt: ['delts', 'shoulder'], lat: ['lats', 'latissimus', 'pulldown'], trap: ['traps', 'shrug'],
  glute: ['glutes', 'gluteus'], calf: ['calf', 'calves'], hip: ['hip'], rope: ['rope'], trx: ['suspension'],
  ring: ['ring', 'suspension'], rings: ['ring', 'suspension'], kettle: ['kettlebell'], dumbel: ['dumbbell'],
  // One side at a time: the catalogue says "single arm" and "one arm", "single leg" and "one leg"
  // about evenly, so each finds the other, and "unilateral" finds both (a mail, 1.4.7).
  single: ['single', 'one'], one: ['one', 'single'], unilateral: ['single', 'one'],
  // Short forms from training logs, and gym words the catalogue has under another name (1.4.8).
  bss: ['bulgarian split squat'], cgbp: ['close-grip bench press', 'close grip bench press'],
  bor: ['bent over row', 'bent-over row'], ghr: ['glute-ham raise', 'glute ham raise'], ghd: ['glute ham', 'glute-ham'],
  rower: ['rowing'], running: ['run'], stairmaster: ['stepmill'], stairclimber: ['stepmill'],
  core: ['abs'], forearm: ['forearms'],
}
// Names of several words that the catalogue spells differently. The search looks for both, what was
// typed and what it stands for, so an exercise of your own with the typed name is still found.
const PHRASES: [RegExp, string][] = [
  [/\s*&\s*/g, ' and '],
  [/(^|\s)1[\s-]*(arm|leg|hand)(ed)?(?=\s|$)/g, '$1one $2'],
  [/\bpress[\s-]?ups?\b/g, 'push up'],
  [/\bhex[\s-]?bar\b/g, 'trap bar'],
  [/^((barbell|bb) )?back squat/g, 'barbell full squat'],
  [/\bscott curl/g, 'preacher curl'],
  [/\bconventional deadlift/g, 'deadlift'],
  [/\breverse pec[\s-]?de(ck|c|k)\b/g, 'lever reverse fly'],
  [/\bside raise/g, 'lateral raise'],
  [/\bstair[\s-](master|climber)\b/g, 'stepmill'],
  [/\bhammer strength\b/g, 'lever'],
  [/\biso[\s-]?lateral\b/g, 'lever'],
  [/\bcopenhagen (side )?plank/g, 'side plank hip adduction'],
  [/\bbayesian (cable )?curl/g, 'cable one arm curl'],
  [/\bmeadows row/g, 'landmine one arm row'],
  [/\bhelms row/g, 'dumbbell chest supported row'],
]
// The one-side words find their forms only as words of their own (at the start of a word), in the
// name or an alias: "one" inside "prone", "peroneal" or the Spanish "elevaciones" is not one arm,
// and neither is "one" in a description's "hold one dumbbell" (QA 1.4.7).
// "rower" and "running" likewise: "run" is inside "crunch".
const WORD_ONLY = new Set(['single', 'one', 'unilateral', 'rower', 'running'])
// A hyphenated one-side query ("single-arm", "one-leg") is read as its words, so it expands too.
const SPLIT_HYPHEN = /^(single|one)[-‐-―](.+)$/

// The forms a token may take: as typed, the shorthand it stands for, and the singular of a plural
// ("curls" finds "curl", "raises" finds "raise", "presses" finds "press").
const formsCache = new Map<string, string[]>()
function formsOf(tok: string): string[] {
  const hit = formsCache.get(tok)
  if (hit) return hit
  const forms = formsOfUncached(tok)
  if (formsCache.size > 500) formsCache.clear()
  formsCache.set(tok, forms)
  return forms
}
function formsOfUncached(tok: string): string[] {
  const out = [tok]
  for (const s of SYNONYMS[tok] || []) out.push(s)
  if (tok.length >= 4 && tok.endsWith('es') && !tok.endsWith('ses')) out.push(tok.slice(0, -2), tok.slice(0, -1))
  else if (tok.length >= 4 && tok.endsWith('ses')) out.push(tok.slice(0, -2))
  // Three letters is enough for "ups" ("pull ups" is "pull-up"); "abs" is a word of its own.
  else if (tok.length >= 3 && tok.endsWith('s') && !tok.endsWith('ss') && tok !== 'abs') out.push(tok.slice(0, -1))
  return [...new Set(out)]
}
// The plural of the reader's language: "kniebeugen" is "Kniebeuge", "приседания" is "приседание".
// Unlike the forms above it only counts as a whole word of a name (lib/search-words.ts endingsOf).
let endings = new Map<string, string[]>(), endingsLang = ''
function numbersOf(tok: string): string[] {
  if (endingsLang !== getLang() || endings.size > 500) { endings = new Map(); endingsLang = getLang() }
  let hit = endings.get(tok)
  if (!hit) endings.set(tok, hit = endingsOf(tok, endingsLang))
  return hit
}

const tokensOf = (query: string) => query.split(/\s+/).filter(Boolean)
  .flatMap(tok => { const m = SPLIT_HYPHEN.exec(tok); return m ? [m[1]!, ...m[2]!.split(/[-‐-―]+/).filter(Boolean)] : [tok] })
const readPhrases = (q: string) => PHRASES.reduce((out, [from, to]) => out.replace(from, to), q)
// A search as its words: as typed first, then with the names of PHRASES read as the catalogue's,
// then with the words of the reader's language (lib/search-words.ts); `local` says which one that is.
// The last search is kept: matchExercise asks it again for every exercise of a list.
interface Readings { variants: string[][]; local: number }
let lastQuery: string | null | undefined, lastLang = '', lastRead: Readings = { variants: [], local: -1 }
function readQuery(query: string | null | undefined): Readings {
  if (query === lastQuery && lastLang === getLang()) return lastRead
  lastQuery = query
  lastLang = getLang()
  return lastRead = readingsFor(query)
}
/** The ways a search is read, each as its words: as typed, then by the catalogue's names. Also for lists of routines. */
export const queryVariants = (query: string | null | undefined): string[][] => readQuery(query).variants
function readingsFor(query: string | null | undefined): Readings {
  const typed = normalizeStr(query || '')
  const variants: string[][] = []
  const add = (q: string): boolean => {
    const tokens = tokensOf(q)
    if (!tokens.length || variants.some(v => v.join(' ') === tokens.join(' '))) return false
    variants.push(tokens)
    return true
  }
  if (!add(typed)) return { variants, local: -1 }
  add(readPhrases(typed))
  const own = readLocalWords(typed, getLang(), normalizeStr)
  return { variants, local: own && add(readPhrases(own)) ? variants.length - 1 : -1 }
}
const SEPARATOR = /[\s\-‐-―]/
const WORD_CHAR = /[\p{L}\p{N}]/u
// `needle` in `str` where a word starts, not inside one.
function atWordStart(str: string, needle: string): boolean {
  for (let at = str.indexOf(needle); at !== -1; at = str.indexOf(needle, at + 1)) {
    if (at === 0 || !WORD_CHAR.test(str[at - 1]!)) return true
  }
  return false
}
const joinWords = (str: string) => str.replace(/[\s\-‐-―]+/g, '')

// The name with its spaces and hyphens left out, and where each of its words starts in that.
function joinedOf(name: string): { joined: string; starts: Set<number> } {
  let joined = ''
  const starts = new Set<number>()
  for (let i = 0; i < name.length; i++) {
    if (SEPARATOR.test(name[i]!)) continue
    if (i === 0 || !WORD_CHAR.test(name[i - 1]!)) starts.add(joined.length)
    joined += name[i]
  }
  return { joined, starts }
}

function joinedHit(entry: CorpusEntry, tok: string): boolean {
  const needle = joinWords(tok)
  for (let at = entry.joined.indexOf(needle); at !== -1; at = entry.joined.indexOf(needle, at + 1)) {
    if (entry.starts.has(at)) return true
  }
  return false
}

// A token appears in the corpus as typed, or in the name with its spaces and hyphens left out,
// starting at a word.
const literalHit = (entry: CorpusEntry, tok: string) => entry.s.includes(tok) || (tok.length >= 4 && joinedHit(entry, tok))
const hits = (entry: CorpusEntry, tok: string) => (WORD_ONLY.has(tok)
  ? formsOf(tok).some(form => atWordStart(entry.named, form))
  : formsOf(tok).some(form => literalHit(entry, form)) || numbersOf(tok).some(form => entry.nameWords.includes(form)))

/** Whether `text` (normalised) has a word of a search, its other number, or the short form it stands for ("rdl", "db"). */
export const textHasWord = (text: string, tok: string): boolean => (WORD_ONLY.has(tok)
  ? formsOf(tok).some(form => atWordStart(text, form))
  : formsOf(tok).some(form => text.includes(form)) || numbersOf(tok).some(form => wordsOf(text).includes(form)))

// Every token has to appear in the corpus; a token listed in `fuzzy` may instead be one edit
// away from a name word.
const matchTokens = (e: Exercise, tokens: string[], fuzzy: Set<string>) => {
  const entry = corpusOf(e)
  return tokens.every(tok => hits(entry, tok) || (fuzzy.has(tok) && formsOf(tok).some(f => entry.nameWords.some(word => nearWord(f, word)))))
}

// Single-exercise check, used where the list is filtered one option at a time (the exercise
// progress picker). Every token may fall back to the typo tolerance; lists go through
// searchExercises below, which knows whether a token needs it at all.
export function matchExercise(e: Exercise | null | undefined, query: string | null | undefined): boolean {
  const variants = queryVariants(query)
  if (!variants.length) return true
  if (!e || typeof e !== 'object') return false
  return variants.some(tokens => matchTokens(e, tokens, new Set(tokens)))
}

/**
 * Builds the search words of `list` ahead of the first keystroke (review 1.4.6: on a slow phone
 * the first letter typed in Library or the exercise picker took up to a second, because the
 * words of all 5,600 exercises were made inside that keystroke). A few hundred at a time while
 * the phone is idle; what is already built is skipped, and a search that comes first simply
 * builds the rest itself as before.
 */
export function warmSearch(list: unknown, { chunk = 300 }: { chunk?: number } = {}): void {
  const items = Array.isArray(list) ? list : []
  readLocalWords('', getLang(), normalizeStr)
  let at = 0
  const idle = globalThis.requestIdleCallback || ((fn: (deadline: { timeRemaining: () => number }) => void) => setTimeout(() => fn({ timeRemaining: () => 8 }), 50))
  const step = () => {
    const end = Math.min(items.length, at + chunk)
    for (; at < end; at++) corpusOf(items[at])
    if (at < items.length) idle(step)
  }
  idle(step)
}

// Whether a name you gave an exercise (your own one's, or another name for one) has every word typed.
function namedByYou(e: Exercise, typed: string[]): boolean {
  const names = [...(isBuiltinEx(e) ? [] : exerciseNamesSearched(e)), ...exerciseAliases(e)]
  return names.some(n => { const name = normalizeStr(n); return typed.every(tok => atWordStart(name, tok)) })
}

// Search a list, exact hits first: a token that appears literally in at least one exercise is
// taken at its word for the whole list, and only a token with no exact hit anywhere ("bnech",
// "dumbell", "wirst") is allowed the typo tolerance. Otherwise a correctly spelled query such
// as "squat" or "clean" would also drag in "squad" and "lean", and since the callers keep
// catalogue order those strays would land ahead of the real matches (QA C26).
export function searchExercises<E extends Exercise>(list: E[], query: string | null | undefined): E[] {
  const { variants, local } = readQuery(query)
  if (!variants.length) return list
  resetNearCache()
  const best = new Map<E, Ranked<E>>()
  const rank = (tokens: string[], fuzzy: Set<string>): Ranked<E>[] => {
    const found: { e: E; i: number }[] = []
    list.forEach((e, i) => { if (matchTokens(e, tokens, fuzzy)) found.push({ e, i }) })
    return scoreMatches(found, tokens, fuzzy)
  }
  const keep = (ranked: Ranked<E>[]) => {
    for (const r of ranked) {
      const was = best.get(r.e)
      if (!was || r.score > was.score) best.set(r.e, r)
    }
  }
  // What the words stand for, behind `before`: those are called just what was typed, or have it in
  // their name. Three words that stand for two ("presse à cuisses") count as three. `yours` have it
  // in a name you gave them ("KH Rudern im Stehen"): between the two, in the order they were.
  const keepLocal = (tokens: string[], fuzzy: Set<string>, before: Ranked<E>[], yours: Ranked<E>[] = []) => {
    const first = new Set([...before, ...yours].map(r => r.e))
    const ranked = rank(tokens, fuzzy).filter(r => !first.has(r.e))
    if (!ranked.length) return
    const low = before.reduce((min, r) => Math.min(min, r.score), Infinity), high = ranked.reduce((max, r) => Math.max(max, r.score), -Infinity)
    const add = Math.min(100 * Math.max(0, variants[0]!.length - tokens.length), low - high - 1)
    keep(add ? ranked.map(r => ({ ...r, score: r.score + add })) : ranked)
    yours.sort((a, b) => b.score - a.score || a.len - b.len || a.i - b.i)
      .forEach((r, k) => { if (r.score <= high + add) best.set(r.e, { ...r, score: high + add + 1 - (k + 1) / (yours.length + 1) }) })
  }
  variants.forEach((tokens, n) => {
    // A name the search knows by another word is not a typo, so what was typed is taken literally.
    const guess = n === variants.length - 1
    const fuzzy = new Set(guess ? tokens.filter(tok => !list.some(e => hits(corpusOf(e), tok))) : [])
    if (n === local) {
      const found = [...best.values()]
      return keepLocal(tokens, fuzzy, found.filter(r => r.exact), found.filter(r => !r.exact && namedByYou(r.e, variants[0]!)))
    }
    keep(rank(tokens, fuzzy))
    if (!guess || (!fuzzy.size && best.size > 9)) return
    // Hardly anything has that word: it may be one still being typed, which is likelier than a typo.
    const next = readUnfinished(variants[0]!.join(' '), getLang(), normalizeStr)
    if (next) keepLocal(tokensOf(readPhrases(next)), new Set(), fuzzy.size ? [] : [...best.values()])
  })
  return [...best.values()].sort((a, b) => b.score - a.score || a.len - b.len || a.i - b.i).map(x => x.e)
}

// Per search, for each form of each query word: the vocabulary words it starts, the ones within
// the allowed typos, and the ones one typo further (for the similar list). Worked out once over
// the vocabulary, so scoring an exercise is a handful of set lookups instead of string distance
// against each of its words: 5,600 exercises took a quarter of a second the other way.
// `fuzzy` names the words that may be typos at all: comparing the others would only cost time, and a
// word that is in the catalogue as typed never means its neighbour ("hack squat" is no "back squat").
function queryContext(tokens: string[], fuzzy: Set<string>): QueryContext {
  const ctx: QueryContext = new Map()
  for (const tok of tokens) {
    const guess = fuzzy.has(tok)
    for (const form of formsOf(tok)) {
      if (form.includes(' ') || (ctx.has(form) && !guess)) continue
      // One typo more than the exact search allows, but only for words of six letters and up:
      // "pull" is two letters from "curl", and that is a different exercise, not a typo.
      const extraMax = tok.length >= 6 ? typosFor(tok) + 1 : typosFor(tok)
      const prefix = new Set<string>(), near = new Set<string>(), extra = new Set<string>()
      for (const w of VOCAB) {
        if (w.startsWith(form)) prefix.add(w)
        if (!guess) continue
        if (nearWordUncached(form, w)) near.add(w)
        else if (tok.length >= 4 && editDistance(form, w, extraMax) <= extraMax) extra.add(w)
      }
      ctx.set(form, { prefix, near, extra })
    }
  }
  return ctx
}

// How well one query token sits in an exercise: a whole word of the name beats the start of one,
// which beats anywhere in the name, the name run together, a typo in the name, and last of all
// another field (target, equipment, body part, muscles). Zero when it is not there at all.
function tokenScore(entry: CorpusEntry, tok: string, ctx: QueryContext | null | undefined): number {
  let best = 0
  for (const form of formsOf(tok)) {
    const c = ctx && ctx.get(form)
    // A singular or a spelling variant counts a little less than what was typed; the meaning of
    // a short abbreviation ("rdl", "ohp", "db") is exactly what was meant and counts in full.
    const exact = form === tok || (tok.length <= 4 && SYNONYMS[tok]?.includes(form)) ? 0 : 5
    const words = form.split(' ')
    if (words.length > 1) {
      if (entry.name.includes(form)) best = Math.max(best, 100 - exact)
      else if (entry.s.includes(form)) best = Math.max(best, 20 - exact)
      continue
    }
    if (entry.nameWords.includes(form)) best = Math.max(best, 100 - exact)
    // The word with an ending of one or two letters ("Kurzhantel" in "mit Kurzhanteln") is nearly it.
    else if (form.length >= 5 && entry.nameWords.some(w => w.length <= form.length + 2 && w.startsWith(form))) best = Math.max(best, 95 - exact)
    else if (c ? entry.nameWords.some(w => c.prefix.has(w)) : entry.nameWords.some(w => w.startsWith(form))) best = Math.max(best, 80 - exact)
    else if (WORD_ONLY.has(tok)) { if (atWordStart(entry.named, form)) best = Math.max(best, 60 - exact) }
    else if (entry.name.includes(form)) best = Math.max(best, 60 - exact)
    else if (form.length >= 4 && joinedHit(entry, form)) best = Math.max(best, 55 - exact)
    else if (c ? entry.nameWords.some(w => c.near.has(w)) : entry.nameWords.some(w => nearWord(form, w))) best = Math.max(best, 40 - exact)
    else if (entry.s.includes(form)) best = Math.max(best, 20 - exact)
  }
  if (best < 95 && numbersOf(tok).some(form => entry.nameWords.includes(form))) best = 95
  return best
}

// Among equally good matches, the one people most likely mean: the familiar core of the
// catalogue (the exercises openGym shipped before v1.4.0), the common equipment, and a lift
// before a stretch. Small on purpose: it orders ties, it never beats a better match.
const CLASSIC = new Set(V13_IDS)
const EQ_PRIOR: Record<string, number> = { barbell: 4, dumbbell: 4, cable: 3, 'leverage machine': 3, 'body weight': 3, 'smith machine': 2, kettlebell: 2, 'ez barbell': 2, 'sled machine': 2 }
const CAT_PRIOR: Record<string, number> = { strength: 3, calisthenics: 3, olympic: 2, plyometrics: 1, isometric: 1, stretching: -3, mobility: -3, rehab: -4, yoga: -2, pilates: -2 }
// The one version every gym has, where the catalogue's name hides it: "leg press" means the 45°
// sled, not the Smith machine or a one-leg variant (Discord, 2026-10-09).
const EVERYDAY: Record<string, number> = { '0739': 6 }
// A search that means one exercise in every gym, though no catalogue name is just those words:
// "plank" is the front plank, not the jack plank (Discord, 2026-11-04), "squat" the barbell squat.
// It counts more than any other match, so the everyday one leads and the variations
// follow. Written in the singular: a plural finds its singular (formsOf).
const MEANT: Record<string, string> = {
  plank: '0463', crunch: '0274', row: '0027', 'bent over row': '0027', bor: '0027', 'barbell row': '0027', 'bb row': '0027',
  squat: '0043', 'back squat': '0043', 'bodyweight squat': '1197', bss: '2290', 'bulgarian split squat': '2290',
  curl: '0031', 'bicep curl': '0294', 'biceps curl': '0294', 'db curl': '0294', 'dumbbell curl': '0294',
  ohp: '1162', 'overhead press': '1162', 'military press': '1162', deadlift: '0032', rdl: '0085', shrug: '0095',
  'one arm row': '0292', 'single arm row': '0292', 'one arm dumbbell row': '0292', 'single arm dumbbell row': '0292',
  pulldown: '0198', 'pull down': '0198', 'lat pulldown': '0198', 'lat pull down': '0198',
  'leg curl': '0586', 'hamstring curl': '0586', 'leg extension': '0585', 'quad extension': '0585', 'lateral raise': '0334',
  'incline press': '0047', 'incline dumbbell press': '0314', 'dumbbell incline press': '0314', 'hip thrust': '1060', snatch: '1533',
  cgbp: '0030', ghr: '3193', 'box jump': '3650', running: '0685', rower: '1161', 'farmers walk': '2133', "farmer's walk": '2133', 'farmer walk': '2133',
  forearm: '0126', wrist: '0126',
}
// In Polish "rower" is the bike, and the catalogue's own names answer it.
const meantScore = (e: Exercise, typedForms: string[]) => (typedForms.some(q => MEANT[q] === e.id && !(q === 'rower' && getLang() === 'pl')) ? 200 : 0)
// An exercise of your own that is called just what was typed is the one meant, before any of those.
const OWN_NAME = 300
const priorOf = (e: Exercise) => (CLASSIC.has(e.id) ? 3 : 0) + (EQ_PRIOR[e.eq!] || 0) + (CAT_PRIOR[e.cat!] || 0) + (EVERYDAY[e.id] || 0)

// The lifts most people mean when they search a muscle ("chest", "back", "Beine"): the staples of
// a commercial gym, so a muscle search opens on the bench press and the pulldown instead of the
// alphabetically first stretches (Discord, 2026-10-27).
const STAPLES = new Set([
  '0025', '0047', '0289', '0314', '0251', '0155', '0308', '0662', '0596', '0576',          // chest
  '0652', '1326', '0198', '0027', '0861', '0032', '0292', '0293', '0606',                 // back
  '0043', '3593', '0739', '0585', '0586', '0599', '0085', '0336', '1060', '0605', '1372', // legs, glutes, calves
  '1162', '0405', '0334', '0178',                                                         // shoulders
  '0031', '0294', '0313', '2249', '0060', '0061',                                         // arms
  '0274', '0463', '0472', '0175',                                                         // core
])
// The cardio machines and runs people look for first, for the order of an unsearched list only: they
// are no strength staples, so the session builder must not lean on them.
const CARDIO_FIRST = ['2197', '0798', '1161', '2141', '2311', '0685', '2612', '2259', '2138', '5214']
const STRETCHY: Set<string | undefined> = new Set(['stretching', 'mobility', 'rehab', 'yoga', 'pilates'])
/**
 * How everyday an exercise is: a gym staple, the classic core of the catalogue, the common kit
 * and a lift before a stretch, the same signals the search breaks ties with. Higher is more
 * familiar; the session builder (lib/session-builder.js) leans on it.
 */
export const everydayScore = (e: Exercise | null | undefined): number => (e ? (STAPLES.has(e.id) ? 6 : 0) + priorOf(e) : 0)
/**
 * The same for a list nobody searched (lib/favourites.js): the everyday cardio counts
 * too and no single lift stands above the other staples. From 8 up it is an everyday one.
 */
export const browseScore = (e: Exercise): number => {
  const at = CARDIO_FIRST.indexOf(e.id)
  return at < 0 ? Math.min(16, everydayScore(e)) : 15 - at / 100
}
export const isClassicEx = (e: Exercise | null | undefined): boolean => !!e && CLASSIC.has(e.id)
// Body part and target muscle words of an exercise, in English and in the reader's language.
// The whole catalogue shares a few dozen pairs of them, so each is worked out once per language and
// kept with the exercise's other search words (doing it per search was most of the first letter).
let bodyWords = new Map<string, Set<string>>(), bodyWordsVersion = -1
function bodyWordsOf(e: Exercise): Set<string> {
  const entry = corpusOf(e)
  if (entry.body) return entry.body
  if (bodyWordsVersion !== getWordsVersion()) { bodyWords = new Map(); bodyWordsVersion = getWordsVersion() }
  const key = (e?.bp || '') + '\u0000' + (e?.tg || '')
  let words = bodyWords.get(key)
  if (!words) {
    words = new Set(normalizeStr([e?.bp || '', t(e?.bp || ''), e?.tg || '', t(e?.tg || '')].join(' ')).split(' ').filter(Boolean))
    bodyWords.set(key, words)
  }
  return entry.body = words
}

// A name that is the query itself wins outright: as typed or in the singular 50, with the typos
// the search allows for its length 40 ("sqat" is the exercise called "squat", not "dumbbell squat").
// With something more in brackets it is a variation, behind the plain one.
function wholeNameScore(titles: NonNullable<CorpusEntry['titles']>, typed: string[], guess: boolean): number {
  let best = 0
  for (const { text, bracket } of titles) {
    const score = typed.includes(text) ? 50
      : guess && typed.some(q => { const max = typosFor(q); return max && editDistance(q, text, max) <= max }) ? 40 : 0
    best = Math.max(best, bracket ? score / 5 : score)
  }
  return best
}

/** `exact`: called just what was typed, nothing guessed. */
interface Ranked<E> { e: E; i: number; score: number; len: number; exact: boolean }

// How well each match fits. searchExercises sorts by it, shorter names first among equals (the
// plain "barbell squat" before its six variations), and the list's own order after that: custom
// exercises, which callers put first, stay first among equal matches.
function scoreMatches<E extends Exercise>(found: { e: E; i: number }[], tokens: string[], fuzzy: Set<string>): Ranked<E>[] {
  const ctx = queryContext(tokens, fuzzy)
  // The query as typed, and with each word in its singular: "pull ups" is the name "pull-up".
  const singular = (cut: (tok: string) => string) => tokens.map(tok => (tok.length > 3 || tok === 'ups' ? cut(tok) : tok))
  const typedForms = [...new Set([tokens, tokens.map(tok => formsOf(tok).find(f => f !== tok && !f.includes(' ')) || tok), singular(singularOf), singular(tok => tok.replace(/es$/, '')),
    ...[0, 1, 2, 3].map(n => tokens.map(tok => numbersOf(tok)[n] || tok))]
    .map(list => list.join(' ').replace(/[-‐-―]/g, ' ')))]
  const whole = tokens.join(' ')
  const typedKeys = [...new Set(typedForms.map(titleKey))]
  // A search that is only muscle or body-part words ranks by what the exercise trains and how
  // common it is, not by which names happen to contain the word: otherwise "chest" opens on
  // "above head chest stretch". A stretch only leads when the search asks for one.
  const trained = new Set(found.map(({ e }) => bodyWordsOf(e)))
  const bodyMode = tokens.length > 0 && tokens.every(tok => formsOf(tok).some(f => [...trained].some(words => words.has(f))))
  const wantsStretch = tokens.some(tok => /^(stretch|mobil|yoga|dehn|étir|estir|allung)/.test(tok))
  return found.map(({ e, i }) => {
    const entry = corpusOf(e), titles = titlesOf(e, entry)
    const named = titles.some(({ text, bracket }) => !bracket && typedKeys.includes(text))
    const exact = !fuzzy.size && (named || (whole.includes('(') && exerciseNamesSearched(e).some(n => tokensOf(normalizeStr(n)).join(' ') === whole))), own = named && !isBuiltinEx(e)
    const meant = own ? OWN_NAME : meantScore(e, typedForms)
    if (bodyMode) {
      const bw = bodyWordsOf(e)
      const trains = tokens.every(tok => formsOf(tok).some(f => bw.has(f)))
      const named = Math.min(60, tokens.reduce((sum, tok) => sum + tokenScore(entry, tok, ctx), 0))
      const score = (trains ? 70 : named) + (STAPLES.has(e.id) ? 30 : 0) + priorOf(e) + meant
        + (STRETCHY.has(e.cat) && !wantsStretch ? -25 : 0)
      return { e, i, score, len: entry.words, exact }
    }
    // The name exactly as typed wins outright ("burpee" before "dumbbell burpee"), and every
    // word the name has beyond the query costs a little, more than the equipment preference. A gym
    // staple makes up for one such word, in every language.
    const wholeName = Math.max(wholeNameScore(titles, typedKeys, fuzzy.size > 0), meant)
    const extra = Math.max(0, entry.words - tokens.length) * 3
    const staple = STAPLES.has(e.id) ? 4 : 0
    return { e, i, score: tokens.reduce((sum, tok) => sum + tokenScore(entry, tok, ctx), 0) + priorOf(e) + staple + wholeName - extra, len: entry.words, exact }
  })
}

// Exercises that come close to a query without matching all of it: most of the words found, or
// the words found with more typos than the exact search allows, or the name of something
// similar. For the "Similar exercises" section under the results, so a search almost never ends
// on "No match". `exclude` holds what the exact search already listed. Best first, at most `limit`.
export function similarExercises<E extends Exercise>(list: E[], query: string | null | undefined, exclude: E[] = [], limit: number = 30): E[] {
  const tokens = queryVariants(query).slice(-1)[0]
  if (!tokens) return []
  resetNearCache()
  const skip = new Set(exclude)
  // What the exact hits train most: "similar" leans towards the same muscle, so a curl search
  // offers other biceps work rather than anything else that happens to say "dumbbell".
  const tgCount: Record<string, number> = {}
  for (const e of exclude.slice(0, 8)) if (e?.tg) tgCount[e.tg] = (tgCount[e.tg] || 0) + 1
  const mainTg = Object.keys(tgCount).sort((a, b) => tgCount[b]! - tgCount[a]!)[0]
  for (const e of list) corpusOf(e)   // fills the vocabulary before it is searched
  const ctx = queryContext(tokens, new Set(tokens))
  const out: { e: E; i: number; score: number; len: number }[] = []
  for (let i = 0; i < list.length; i++) {
    const e = list[i]!
    if (skip.has(e)) continue
    const entry = corpusOf(e)
    let score = 0, found = 0
    for (const tok of tokens) {
      let best = tokenScore(entry, tok, ctx)
      // One more typo than the exact search allows, name words only.
      if (!best && formsOf(tok).some(f => { const c = ctx.get(f); return c && entry.nameWords.some(w => c.extra.has(w)) })) best = 25
      if (best) { found++; score += best }
    }
    // Half the words at least (one of one, one of two, two of three...), and for a one-word query
    // a hit in the name, not just a shared body part.
    if (found * 2 < tokens.length || !found || (tokens.length === 1 && score < 25)) continue
    out.push({ e, i, score: score + found * 30 + priorOf(e) + (mainTg && e.tg === mainTg ? 40 : 0), len: entry.nameWords.length })
  }
  out.sort((a, b) => b.score - a.score || a.len - b.len || a.i - b.i)
  return out.slice(0, limit).map(x => x.e)
}