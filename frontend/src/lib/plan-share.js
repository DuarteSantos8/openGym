// Share a weekly plan.
//
// Two jobs:
//  1. A small, self-contained file a friend can import into THEIR openGym — just the
//     routines + the week schedule + the custom exercises those routines use. It never
//     carries workouts, weigh-ins or settings, and importing MERGES (adds routines with
//     fresh ids) so nothing the friend already has is touched.
//  2. A clean, printable page (Save as PDF) where a single exercise never splits across
//     a page break — each exercise, and each routine that fits, stays in one place.

import { cleanCircuit } from './circuit.js'
import { normalizeTempo } from './tempo.js'
import { warmupModeOf, ownRowsOf } from './warmup-ramp.js'
import { EXIDX, canonicalExId, isBodyweightEq, isCustomEx } from './exercises.js'
import { cleanBackups } from './routine-backups.js'
import { cleanUrl } from './media-refs.js'
import { modeOf, exLine, MAX_PLANNED_WARMUPS } from './history.js'
import { blockOf } from './workout-model.js'
import { deriveSessionName } from './session-merge.js'
import { isPyramid, normalizePyramid, normalizePyramidRest, normalizePyramidWeight } from './pyramid.js'
import { isBackoff } from './backoff.js'
import { layoffGapOf } from './layoff.js'
import { dbLoadOf } from './dumbbells.js'
import { MAX_TRIPLE_SETS, maxRpeOf, waveSettingsOf, stageSettingsOf } from './progression.js'
import { uid, todayISO, DAYN, weekOrder, weekStartOf, exCount, routineCount } from './format.js'
import { t, exerciseNameFor, exerciseNameClass } from './i18n-core.js'
import { convertStep, convertWeight } from './units.js'
import { exUnitPin, withExUnit, viewTarget, exUnitOf } from './ex-unit.js'
import { fmtSpeed, speedUnitOf } from './speed.js'
import { clampIncline, hasIncline, clampLevel, hasLevel } from './incline.js'
import { MUSCLES, MUSCLE_MODEL, inMuscleOrder } from './muscles.js'
import { SG_NAME_MAX } from './superset-meta.js'
import { esc, printShell, printDocument, probeMarks } from './print-doc.js'
import { MEDIA_CREDIT, isPrintPicture, loadPrintPictures } from './print-pictures.js'
import { normalizeAliases } from './exercise-aliases.js'
import { cleanKit } from './equipment.js'
import { bundleProgramme, importedProgramme, programmeById, programmeRoutineIds, programmesOf, IMPORT_MAX_PROGRAMMES } from './programmes.js'
import { extraVariants } from './routine-variants.js'

const PLAN_FMT = 1
// Programmes (#159) ride in a plan file as `programmes`, versioned on their own (`programme_fmt`)
// so the file stays a format-1 plan: an older app reads its routines and weekdays and skips them.
const PROGRAMME_FMT = 1
const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0]   // every getDay() index; only the reader's own
                                          // screen puts them in an order (see weekOrder)
const PLAN_UNITS = new Set(['kg', 'lb'])

// A plan's numbers are in the unit that wrote it. Missing unit is deliberately legacy-compatible:
// old files were read as already being in the recipient's unit, so keep their values unchanged.
const planUnit = value => value === 'lbs' ? 'lb' : PLAN_UNITS.has(value) ? value : null
const unitError = () => { throw new Error(t('this isn’t an openGym plan file')) }

function declaredPlanUnit(data) {
  let declared = null
  for (const key of ['unit', 'weightUnit']) {
    if (data[key] == null) continue
    const unit = planUnit(data[key])
    if (!unit || (declared && declared !== unit)) unitError()
    declared = unit
  }
  return declared
}

function convertedExercise(e, sourceUnit, destinationUnit) {
  if (!sourceUnit || sourceUnit === destinationUnit) return e
  const out = { ...e }
  if (out.weight != null) out.weight = convertWeight(out.weight, sourceUnit, destinationUnit)
  if (out.tm > 0) out.tm = convertWeight(out.tm, sourceUnit, destinationUnit)
  // A timed increment is seconds, not a load. Rep-mode increments are load overrides.
  if (modeOf(out) === 'reps' && out.inc > 0) out.inc = convertStep(out.inc, sourceUnit, destinationUnit, 2)
  if (Array.isArray(out.pyramidWeight)) out.pyramidWeight = out.pyramidWeight.map(w => (w > 0 ? convertWeight(w, sourceUnit, destinationUnit) : w))
  return out
}

function convertedBundle(bundle, destinationUnit) {
  const sourceUnit = declaredPlanUnit(bundle)
  if (!sourceUnit || sourceUnit === destinationUnit) return bundle
  return {
    ...bundle,
    unit: destinationUnit,
    routines: (bundle.routines || []).map(r => ({
      ...r,
      ex: (r.ex || []).map(e => convertedExercise(e, sourceUnit, destinationUnit)),
      ...(Array.isArray(r.variants) ? { variants: r.variants.map(v =>
        v && Array.isArray(v.ex) ? { ...v, ex: v.ex.map(e => convertedExercise(e, sourceUnit, destinationUnit)) } : v
      ) } : {}),
    }))
  }
}

// Keep only the meaningful config fields, so the file stays small and readable. `ownIds`: the ids
// of the exercises of your own the file can carry, which may then be backups too.
function cleanEx(e, ownIds) {
  if (!(ownIds instanceof Set)) ownIds = null   // called by .map: the second argument is an index
  const o = { id: e.id, sets: e.sets }
  const mode = modeOf(e)
  if (mode === 'cardio') {
    // Written out for the same reason as 'time' below: swings set to cardio would otherwise
    // arrive as reps with no target (#640).
    o.mode = 'cardio'
    if (e.min != null) o.min = e.min
    if (e.speed != null) o.speed = e.speed
    if (hasIncline(e)) o.incline = clampIncline(e.incline)
    if (hasLevel(e)) o.level = clampLevel(e.level)
  } else if (mode === 'time') {
    // Written out even though 'reps' is the fallback for a non-cardio id: a plan file that
    // dropped the mode would turn a 45-second plank into a 45-rep one at the other end.
    o.mode = 'time'
    if (e.sec != null) o.sec = e.sec
    if (e.weight) o.weight = e.weight
  } else if (mode === 'distance') {
    // A carry or a sled by the metre (#1011): without the mode a shared 3 × 40 m farmer's walk
    // arrived at the default 20 m, and a lift switched to distance as reps with no reps.
    o.mode = 'distance'
    if (e.m != null) o.m = e.m
    // Shown in yards (N18): the metres are the same either way, the choice travels with them.
    if (e.mUnit === 'yd') o.mUnit = 'yd'
    if (e.weight) o.weight = e.weight
  } else {
    if (e.reps != null) o.reps = e.reps
    if (e.weight) o.weight = e.weight
    // Pyramid sets are the prescription itself; without them a "12 · 8 · 6 · Max · 12" arrives as 5 × 12.
    if (isPyramid(e)) {
      o.pyramid = normalizePyramid(e.pyramid)
      const rest = normalizePyramidRest(e.pyramidRest, o.pyramid.length)
      if (rest.length) o.pyramidRest = rest
      const weight = normalizePyramidWeight(e.pyramidWeight, o.pyramid.length)
      if (weight.length) o.pyramidWeight = weight
    }
  }
  // How the exercise is logged travels too (issues #31/#32) — the bodyweight flag only when
  // it disagrees with the catalogue, since agreeing is what the other end already assumes.
  if (e.bodyweight != null && e.bodyweight !== isBodyweightEq(e.id)) o.bodyweight = e.bodyweight
  // Reps work and timed holds (a per-side hold is an L and an R hold per set); never cardio.
  if (e.side && mode !== 'cardio') o.side = true
  // Progression settings travel with the plan — a shared Greyskull routine that arrives
  // without its rule is just a list of weights.
  if (e.prog) o.prog = e.prog
  if (e.inc > 0) o.inc = e.inc
  // Back-off sets step down by that same step; written only when on (lib/backoff.js).
  if (isBackoff(e)) o.backoff = true
  // "Last set to failure" is how the exercise is prescribed too; only when on, never on cardio.
  if (e.lastToFailure === true && mode !== 'cardio') o.lastToFailure = true
  // Epley deload factor is a per-occurrence progression setting. Omit the default so older
  // exports remain compact and importing them preserves the default 90% behaviour.
  if (e.deloadFactor != null && Number(e.deloadFactor) !== 0.9) o.deloadFactor = e.deloadFactor
  // Lighter after a break (lib/layoff.js): written only when on, with its gap kept in range.
  if (mode === 'reps' && layoffGapOf(e) != null) o.layoff = { gapDays: layoffGapOf(e) }
  // The RPE ceiling (progression.js maxRpeOf): only when on, as RPE in half steps.
  if (maxRpeOf(e) != null) o.maxRpe = maxRpeOf(e)
  // What a dumbbell weight means in this slot (lib/dumbbells.js): without it "20 each" arrives
  // as a bare 20 and the other end counts half the volume.
  if (dbLoadOf(e.dbLoad)) o.dbLoad = dbLoadOf(e.dbLoad)
  if (e.repsMin != null) o.repsMin = e.repsMin
  // Triple progression's set ceiling (progression.js tripleSetsOf), rep work only.
  if (mode === 'reps' && e.setsMax > 0) o.setsMax = Math.min(MAX_TRIPLE_SETS, Math.round(e.setsMax))
  // The total a sum-of-reps rule aims at (progression.js sumTargetOf), rep work only.
  if (mode === 'reps' && e.sumReps > 0) o.sumReps = Math.round(e.sumReps)
  if (e.repsMax != null) o.repsMax = e.repsMax
  // The wave's training max and its weeks (progression.js wavePrescription), rep work only.
  if (mode === 'reps' && Number(e.tm) > 0) o.tm = Number(e.tm)
  if (mode === 'reps' && waveSettingsOf(e)) o.wave = waveSettingsOf(e)
  // A slot's own stages (progression.js stagesOf), rep work only; the default ones need no writing.
  if (mode === 'reps' && stageSettingsOf(e)) o.stages = stageSettingsOf(e)
  // Shorter rests' floor (progression.js densityRestOf), rep work only.
  if (mode === 'reps' && e.restMin > 0) o.restMin = Math.round(e.restMin)
  // The exercise's own rest (issue #10) is part of how it is prescribed, so it travels too —
  // only when set, so a plan that never asked for one leaves the recipient's own default
  // timer in charge. parsePlan and mergePlan carry it through by spread.
  if (e.restSec > 0) o.restSec = e.restSec
  else if (e.restOff === true) o.restOff = true   // "No timer" for this exercise
  if (e.warmupRestSec > 0) o.warmupRestSec = e.warmupRestSec   // the ramp's own rest travels with the work rest
  // The warm-ups' "no timer" and the break between sides travel the same way, only when set.
  // Planned substitutes (lib/routine-backups.js): the catalogue's, and your own exercises that the
  // file carries the definition of (`ownIds`, N20), so the other end can create them too.
  const subs = cleanBackups(e.subs, e.id, id => (!!EXIDX[id] && !isCustomEx(EXIDX[id])) || !!ownIds?.has(id))
  if (subs.length) o.subs = subs
  if (e.warmupRestOff === true) o.warmupRestOff = true
  if (e.side && e.sideRestOff === true) o.sideRestOff = true
  else if (e.side && e.sideRestSec > 0) o.sideRestSec = e.sideRestSec
  if (e.sg) {
    o.sg = e.sg
    // A superset's name and its rest between rounds (#292) ride on every member, so they travel
    // with the group; without them a shared "Arms · 90 s" arrives nameless, resting the default.
    const name = cleanSgName(e.sgName), rest = cleanRestSec(e.sgRest)
    if (name) o.sgName = name
    if (rest) o.sgRest = rest
    // A circuit, AMRAP, EMOM or intervals (lib/circuit.js) is how the group is done, so it travels too.
    const circuit = cleanCircuit(e.sgCircuit)
    if (circuit) o.sgCircuit = circuit
  }
  if (e.note) o.note = e.note
  // Its part of the session (N19): a mobility or cool-down block, only when it is in one. An older
  // app reads the slot as main work, which is what it was before blocks existed.
  if (blockOf(e)) o.block = blockOf(e)
  // The lifting tempo (#572) is how the exercise is prescribed too; reps work only.
  if (mode === 'reps' && normalizeTempo(e.tempo)) o.tempo = normalizeTempo(e.tempo)
  const warm = cleanWarmupSets(e.warmupSets)
  if (warm) o.warmupSets = warm
  // The warm-up choice and a block of your own (lib/warmup-ramp.js) travel with the routine: the
  // rows are shares of the work weight, so they mean the same in either unit.
  Object.assign(o, cleanWarmupChoice(e))
  // Drop-sets and rest-pause are part of how the exercise is prescribed, not a logging detail.
  // Without this a shared "3x5 with a double drop" arrived at the other end as a plain 3x5,
  // silently — parsePlan's `dropped` counter only tracks exercises it cannot resolve at all.
  const intens = cleanIntensifier(e.intensifier)
  if (intens) o.intensifier = intens
  return o
}

/** Clamped the same way buildSets clamps it on the way out — the stepper showed a hand-edited
 *  plan file's "999" verbatim, because the clamp only happened when the rows were built. */
function cleanWarmupSets(v) {
  const n = Math.round(Number(v)) || 0
  return n > 0 ? Math.min(MAX_PLANNED_WARMUPS, n) : 0
}

/** The slot's warm-up choice and its own rows, cleaned, as fields to spread (none when it follows Settings). */
function cleanWarmupChoice(e) {
  const mode = warmupModeOf(e)
  if (!mode) return {}
  const rows = mode === 'own' ? ownRowsOf(e) : []
  return { warmup: mode, ...(rows.length ? { warmupRows: rows } : {}) }
}

/** A positive whole number of seconds or nothing — the same gate cleanEx applies on the way
 *  out, so a hand-edited plan file can't hand the rest timer a string or a negative. */
function cleanRestSec(v) {
  const n = Math.round(Number(v)) || 0
  return n > 0 ? n : 0
}

/** A superset name as setSupersetMeta writes it: a trimmed string of at most SG_NAME_MAX, or nothing. */
function cleanSgName(v) {
  return typeof v === 'string' ? v.trim().slice(0, SG_NAME_MAX) : ''
}

/** Keep the floors the config sheet and applyIntensifierPlan already enforce, and nothing else:
 *  a plan file is someone else's data, so anything unrecognised is dropped rather than trusted. */
function cleanIntensifier(x) {
  const type = x && x.type
  if (type === 'dropset') {
    // `on: 'last'`: only the last work set drops (Reddit); left out, every set does, as before.
    return { type, count: Math.max(1, Math.round(Number(x.count)) || 1), pct: Math.max(5, Math.round(Number(x.pct)) || 20), ...(x.on === 'last' ? { on: 'last' } : {}) }
  }
  if (type === 'restpause') {
    return { type, totalReps: Math.max(1, Math.round(Number(x.totalReps)) || 1), restSec: Math.max(5, Math.round(Number(x.restSec)) || 15) }
  }
  if (type === 'cluster') {
    return { type, size: Math.min(50, Math.max(1, Math.round(Number(x.size)) || 3)), restSec: Math.max(5, Math.round(Number(x.restSec)) || 20) }
  }
  return null
}

// The muscles the map can draw, plus the one label the form gives a cardio exercise.
// The whole shoulder ('deltoids') still travels: an exercise nobody split into heads yet (#638).
const CUSTOM_MUSCLES = new Set([...MUSCLES, 'deltoids', 'cardiovascular system'])
const muscleList = v => inMuscleOrder([...new Set((Array.isArray(v) ? v : []).filter(m => CUSTOM_MUSCLES.has(m)))])

/** A custom exercise with its own metadata — equipment, muscles, description — in the shape
 *  CustomExForm writes, minus the recipient-side `custom`/`sm` fields mergePlan adds. The bundle
 *  used to carry only {id, n, bp}, so the exercise arrived with an empty equipment tag, no muscle
 *  credit, and (stored without `custom: true`) no way to edit or delete it (QA C7). The same gate
 *  runs on the way in as on the way out, since a plan file is someone else's data: only muscles the
 *  map can draw, a secondary never repeating a primary, the way the form itself enforces. Fields
 *  that are empty stay absent, so a file written before this change reads the same as one after. */
function cleanCustom(c) {
  const o = { id: c.id, n: c.n, bp: c.bp }
  const aliases = normalizeAliases(c.aliases)
  if (aliases.length) o.aliases = aliases
  if (c.desc) o.desc = c.desc
  // The link to a video or guide travels with a shared plan (#246), cleaned both ways like any
  // other field of someone else's file; the exercise's own photo or video never does — it is a
  // file on the sender's device and server, and a plan file is plain JSON.
  const url = cleanUrl(c.url)
  if (url) o.url = url
  if (typeof c.eq === 'string' && c.eq) o.eq = c.eq
  // Your own kit it needs (#323) and how it is done by default, a hold or by the metre (N20): part
  // of what the exercise is, so it arrives showing at the same gyms and logging the same way.
  const kit = cleanKit(c.kit)
  if (kit.length) o.kit = kit
  if (c.hd === true) o.hd = true
  if (c.ds === true) o.ds = true
  // From before the 1.4.5 split (no `mv: 2`, an older app's file or exercise): "Lats & upper back"
  // was one muscle, so it is both, and what goes on is in the new model and says so.
  const split = list => (c.mv === MUSCLE_MODEL || !Array.isArray(list) ? list : list.flatMap(m => (m === 'upper-back' ? ['lats', 'upper-back'] : [m])))
  const prim = muscleList(split(c.primaries))
  const sm = muscleList(split(c.secondaries)).filter(m => !prim.includes(m))
  // `tg` is the legacy single primary; the form keeps it equal to the first primary.
  const tg = prim[0] || (CUSTOM_MUSCLES.has(c.tg) ? c.tg : '')
  if (tg) o.tg = tg
  if (prim.length) o.primaries = prim
  if (sm.length) o.secondaries = sm
  if (prim.length || sm.length) { o.muscleGroups = [...prim, ...sm]; o.mv = MUSCLE_MODEL }
  return o
}

/** Build the shareable bundle: every routine, the week schedule, referenced customs. */
export function buildPlanBundle(S, name) {
  const unit = planUnit(S.unit == null ? 'kg' : S.unit)
  if (!unit) unitError()
  const ownIds = new Set((S.customEx || []).filter(c => c && c.id).map(c => c.id))
  const routines = (S.routines || []).map(r => ({
    id: r.id, name: r.name, emoji: r.emoji,
    ...(r.prog ? { prog: r.prog } : {}),
    ...(r.excludeFromProgression === true ? { excludeFromProgression: true } : {}),
    ex: (r.ex || []).map(e => cleanEx(e, ownIds)),
    // The routine's other variants ride in the file too, so a round trip keeps them (B09).
    ...(Array.isArray(r.variants) && r.variants.length
      ? { variants: r.variants.map(v => ({ id: v.id, name: v.name, ex: (v.ex || []).map(e => cleanEx(e, ownIds)) })) }
      : {})
  }))
  // An own exercise a variant uses is as much a part of the plan as one the routine itself uses:
  // left out of the file, the variant's slot would not resolve on the way back in.
  const everyEx = routines.flatMap(r => [...r.ex, ...(r.variants || []).flatMap(v => v.ex)])
  const usedIds = new Set(everyEx.map(e => e.id))
  // Your own exercises the plan uses, as a slot or as a backup (N20): their definition, never
  // their photo or video, which stay on your device and server (cleanCustom).
  const carried = new Set([...usedIds, ...everyEx.flatMap(e => e.subs || [])])
  const customEx = (S.customEx || [])
    .filter(c => c && carried.has(c.id))
    .map(cleanCustom)
  // A weekday can hold several routines (merge order preserved). `[].concat` normalises a
  // legacy scalar id to a one-element list, so a bundle written before this change and one
  // written after are read the same way at the other end.
  const week = {}
  WEEK_DAYS.forEach(d => { if (S.week?.[d]?.length) week[d] = [].concat(S.week[d]) })
  const programmes = programmesOf(S).map(bundleProgramme).filter(Boolean)
  // The plan's exercises that are shown in a weight unit of their own (#657), so a shared lb
  // machine arrives as one. The numbers stay in the file's `unit`; an older app skips the map.
  const exUnit = Object.fromEntries([...usedIds].map(id => [id, exUnitPin(S, id)]).filter(([, u]) => u))
  return { opengym_plan: PLAN_FMT, exported: todayISO(), name: name || '', unit, week, routines, customEx,
    ...(Object.keys(exUnit).length ? { exUnit } : {}),
    ...(programmes.length ? { programme_fmt: PROGRAMME_FMT, programmes } : {}) }
}

/**
 * One programme as a plan file: its routines, its weekdays as the file's week (what an older app
 * imports as the schedule), and the programme itself. Null for an unknown id.
 */
export function buildProgrammeBundle(S, id) {
  const p = programmeById(S, id)
  if (!p) return null
  const ids = new Set(programmeRoutineIds(S, p))
  const sub = { ...S, routines: (S.routines || []).filter(r => ids.has(r.id)), week: p.days || {}, programmes: { [p.id]: p } }
  return buildPlanBundle(sub, p.name)
}

/**
 * Validate + normalise an imported file. Throws with a friendly message if it isn't one.
 *
 * Every exercise id has to resolve — either to the built-in library or to a custom
 * exercise carried in the same file. An id that resolves to neither (a hand-edited file,
 * an export from a build with a different exercise dataset) is dropped here: kept, it
 * would sit invisibly in the routine and only surface as a blank screen when the routine
 * is trained.
 */
export function parsePlan(raw, destinationUnit = 'kg') {
  const notPlan = () => Object.assign(new Error(t('this isn’t an openGym plan file')), { code: 'not-plan' })
  let data = raw
  if (typeof raw === 'string') { try { data = JSON.parse(raw) } catch { throw notPlan() } }
  const destination = planUnit(destinationUnit)
  if (!data || typeof data !== 'object' || Array.isArray(data) || !data.opengym_plan || !Array.isArray(data.routines) || !destination) {
    throw notPlan()
  }
  const sourceUnit = declaredPlanUnit(data)
  const customEx = (Array.isArray(data.customEx) ? data.customEx : []).filter(c => c && c.id)
  const known = new Set(customEx.map(c => c.id))
  let dropped = 0
  let droppedVariants = 0
  // One cleaning pass for any exercise list — the routine's own and each variant's — so a variant
  // arrives exactly as the routine does (B09).
  const cleanList = list => (Array.isArray(list) ? list : []).filter(e => {
      const ok = !!e && (known.has(e.id) || !!EXIDX[e.id])
      if (!ok) dropped++
      return ok
    }).map(e => {
      // The exercises pass through as written, so the fields that carry numbers into the
      // planner get the same clamps on the way in that they get on the way out. A drawing's id
      // (the female figure of an exercise) becomes the exercise's own.
      const warm = cleanWarmupSets(e.warmupSets)
      const intens = cleanIntensifier(e.intensifier)
      const rest = cleanRestSec(e.restSec)
      const restOff = e.restOff === true
      const warmRest = cleanRestSec(e.warmupRestSec)
      const warmOff = e.warmupRestOff === true
      const sideRest = cleanRestSec(e.sideRestSec)
      const sideOff = !!e.side && e.sideRestOff === true
      const incline = clampIncline(e.incline)
      const level = clampLevel(e.level)
      // Planned substitutes, as they are exported: the catalogue's, and the file's own exercises
      // (N20). One the file does not define is left out: this profile's exercise of the same id
      // would be a stranger's guess.
      const subs = cleanBackups(Array.isArray(e.subs) ? e.subs.map(x => (typeof x === 'string' && !known.has(x) ? canonicalExId(x) : x)) : [], known.has(e.id) ? e.id : canonicalExId(e.id), x => known.has(x) || (!!EXIDX[x] && !isCustomEx(EXIDX[x])))
      // Superset meta only means something on a member of a superset; on a lone exercise it is dropped.
      const sgName = e.sg ? cleanSgName(e.sgName) : ''
      const sgRest = e.sg ? cleanRestSec(e.sgRest) : 0
      const sgCircuit = e.sg ? cleanCircuit(e.sgCircuit) : null
      const pyramid = normalizePyramid(e.pyramid)
      const pyramidRest = pyramid.length ? normalizePyramidRest(e.pyramidRest, pyramid.length) : []
      const pyramidWeight = pyramid.length ? normalizePyramidWeight(e.pyramidWeight, pyramid.length) : []
      const warmChoice = cleanWarmupChoice(e)
      const { warmupSets, warmup: _warmup, warmupRows: _warmupRows, intensifier, restSec, restOff: _restOff, warmupRestSec, warmupRestOff: _warmOff, sideRestSec: _sideRest, sideRestOff: _sideOff, subs: _subs, subCfg: _subCfg, pyramid: _pyramid, pyramidRest: _pyramidRest, pyramidWeight: _pyramidWeight, sgName: _sgName, sgRest: _sgRest, sgCircuit: _sgCircuit, incline: _incline, level: _level, tempo: _tempo, block: _block, ...passthrough } = e
      if (!known.has(passthrough.id)) passthrough.id = canonicalExId(passthrough.id)
      return convertedExercise({ ...passthrough, ...(pyramid.length ? { pyramid } : {}), ...(pyramidRest.length ? { pyramidRest } : {}), ...(pyramidWeight.length ? { pyramidWeight } : {}), ...(warm ? { warmupSets: warm } : {}), ...warmChoice, ...(intens ? { intensifier: intens } : {}), ...(rest ? { restSec: rest } : restOff ? { restOff: true } : {}), ...(warmOff ? { warmupRestOff: true } : warmRest ? { warmupRestSec: warmRest } : {}), ...(sideOff ? { sideRestOff: true } : sideRest ? { sideRestSec: sideRest } : {}), ...(subs.length ? { subs } : {}), ...(sgName ? { sgName } : {}), ...(sgRest ? { sgRest } : {}), ...(sgCircuit ? { sgCircuit } : {}), ...(incline > 0 ? { incline } : {}), ...(level > 0 ? { level } : {}), ...(normalizeTempo(_tempo) ? { tempo: normalizeTempo(_tempo) } : {}), ...(blockOf(e) ? { block: blockOf(e) } : {}) }, sourceUnit || destination, destination)
    })
  // Every routine with its own exercises and, when the file carries them, its variants — each
  // variant's exercises cleaned by the same pass, so a variant arrives as the routine does (B09).
  // The file's own `variants` never rides through the spread: a malformed value (an object, a
  // string, a number) would survive it and break every reader that walks a routine's variants,
  // taking a perfectly good base routine down with it. A present value that is not a list is
  // reported as one variant that could not be carried; null or absent means the routine has none.
  const routines = data.routines.filter(r => r && Array.isArray(r.ex)).map(r => {
    const { variants, ...rest } = r
    const kept = extraVariants(r)
    droppedVariants += Array.isArray(variants) ? variants.length - kept.length : Number(variants != null)
    return {
      ...rest,
      ex: cleanList(r.ex),
      ...(Array.isArray(variants)
        ? { variants: kept.map(v => ({ ...v, ex: cleanList(v.ex) })) }
        : {}),
    }
  })
  // Exercise units (#657): only kg or lb, and only for exercises the plan still holds.
  const inPlan = new Set(routines.flatMap(r => [...r.ex, ...(r.variants || []).flatMap(v => v.ex)].map(e => e.id)))
  const exUnit = Object.fromEntries(Object.entries(data.exUnit && typeof data.exUnit === 'object' && !Array.isArray(data.exUnit) ? data.exUnit : {})
    .map(([id, u]) => [known.has(id) ? id : canonicalExId(id), u])
    .filter(([id, u]) => (u === 'kg' || u === 'lb') && inPlan.has(id)))
  return {
    name: (data.name || '').trim(),
    routines,
    week: data.week || {},
    exUnit,
    customEx,
    dropped,
    droppedVariants,
    routineCount: routines.length,
    exerciseCount: routines.reduce((n, r) => n + r.ex.length, 0),
    scheduledDays: WEEK_DAYS.filter(d => data.week?.[d]?.length).length,
    // A newer programme format than this app reads is left out rather than half understood.
    programmes: Array.isArray(data.programmes) && !(Number(data.programme_fmt) > PROGRAMME_FMT)
      ? data.programmes.filter(p => p && typeof p === 'object' && !Array.isArray(p)).slice(0, IMPORT_MAX_PROGRAMMES) : [],
    // `unit` is the unit of the returned prescriptions. `sourceUnit` is null for a legacy file;
    // that absence means its numbers were intentionally treated as already in `destination`.
    unit: destination,
    sourceUnit: sourceUnit || null,
    destinationUnit: destination
  }
}

const nameKey = n => String(n || '').trim().toLowerCase()
/** The same name, or a numbered copy of it an earlier import made ("Tower press 2"). */
function sameName(have, want) {
  const h = nameKey(have), w = nameKey(want)
  return h === w || (!!w && h.startsWith(w + ' ') && /^\d+$/.test(h.slice(w.length + 1)))
}
/** `name`, or the first "name 2", "name 3" … not in `taken` (keys from nameKey). */
function freeName(name, taken) {
  if (!taken.has(nameKey(name))) return name
  for (let i = 2; i < 1000; i++) if (!taken.has(nameKey(`${name} ${i}`))) return `${name} ${i}`
  return name
}
const sortedKeys = v => (Array.isArray(v) ? v : []).map(x => String(x).toLowerCase()).sort().join('\n')
/**
 * Whether two custom exercises are the same exercise (N20): body part, equipment, your own kit and
 * the muscles, read the same way on both sides (cleanCustom). Name, description, aliases and the
 * link are words about it, not what it is. A part only one side states does not tell them apart:
 * a file from before the definition travelled has a name and a body part only.
 */
function sameDefinition(a, b) {
  const x = cleanCustom(a || {}), y = cleanCustom(b || {})
  for (const k of ['bp', 'eq', 'tg']) {
    if (x[k] && y[k] && String(x[k]).toLowerCase() !== String(y[k]).toLowerCase()) return false
  }
  for (const k of ['kit', 'primaries', 'secondaries']) {
    if (x[k]?.length && y[k]?.length && sortedKeys(x[k]) !== sortedKeys(y[k])) return false
  }
  return true
}
/** A routine slot of the file with its exercise and its backups pointed at this profile's ids. */
function remapSlot(e, exIdMap) {
  const id = exIdMap[e.id] || canonicalExId(e.id)
  const out = { ...e, id }
  if (Array.isArray(e.subs)) {
    const subs = cleanBackups(e.subs.map(x => exIdMap[x] || x), id)
    if (subs.length) out.subs = subs
    else delete out.subs
  }
  return out
}

/**
 * Merge a parsed bundle into a draft state `s` (call inside store.update).
 *  - customs: reuse one you already have with the same name and definition (N20), else add it
 *    fresh, under a number when the name is taken by a different exercise; yours are never changed
 *  - ordinary imports: add fresh routines and optionally replace the weekly schedule
 *  - additive Coach imports: reuse matching prescriptions and append on the specified days
 */
export function mergePlan(s, bundle, { schedule, additive = false } = {}) {
  const destination = planUnit(s.unit == null ? 'kg' : s.unit)
  if (!destination) unitError()
  const source = convertedBundle(bundle, destination)
  s.customEx = s.customEx || []
  const exIdMap = {}
  const taken = new Set(s.customEx.filter(Boolean).map(x => nameKey(x.n)))
  ;(source.customEx || []).forEach(c => {
    // One you already have, under that name (or a numbered copy an earlier import made) and with
    // the same definition, is used as it is and never changed (N20).
    const same = s.customEx.find(x => x && sameName(x.n, c.n) && sameDefinition(x, c))
    if (same) { exIdMap[c.id] = same.id; return }
    const nid = uid()
    exIdMap[c.id] = nid
    // Stored exactly as the form would have created it — `custom: true` is what lets the recipient
    // edit or delete it, and `sm` mirrors the secondaries the way the form writes them. A name
    // already taken by a different exercise gets a number ("Tower press 2"), as an imported
    // routine does, so neither reads as the other.
    const clean = cleanCustom(c)
    const n = typeof clean.n === 'string' && clean.n.trim() ? freeName(clean.n.trim(), taken) : clean.n
    if (typeof n === 'string') taken.add(nameKey(n))
    s.customEx.push({ ...clean, ...(n !== clean.n ? { n } : {}), id: nid, ...(clean.secondaries ? { sm: clean.secondaries } : {}), custom: true })
  })
  const ridMap = {}
  // What this importer stores on a routine. Anything else a file carries is not written — an
  // unknown field could be one this app stamps itself (_ts, _f), and storing it would corrupt
  // the merge — but it is reported rather than dropped in silence (B09).
  const KEPT = new Set(['id', 'name', 'emoji', 'prog', 'excludeFromProgression', 'ex', 'variants'])
  const droppedFields = new Set()
  let droppedVariants = Number.isSafeInteger(source.droppedVariants) && source.droppedVariants > 0 ? source.droppedVariants : 0
  source.routines.forEach(r => {
    for (const k of Object.keys(r || {})) if (!KEPT.has(k)) droppedFields.add(k)
    // Variants ride through as the routine's own do: each variant's exercises are remapped to this
    // profile's ids exactly like the routine's. A malformed one is counted, never silently lost.
    const keptVariants = extraVariants(r)
    droppedVariants += (Array.isArray(r.variants) ? r.variants.length : 0) - keptVariants.length
    const routine = {
      name: r.name || t('Shared routine'),
      emoji: r.emoji,
      ...(r.prog ? { prog: r.prog } : {}),
      ...(r.excludeFromProgression === true ? { excludeFromProgression: true } : {}),
      ex: (r.ex || []).map(e => remapSlot(e, exIdMap)),
      ...(keptVariants.length ? { variants: keptVariants.map(v => ({ ...v, ex: v.ex.map(e => remapSlot(e, exIdMap)) })) } : {})
    }
    // Ask proposals use fresh source IDs on each visit. Compare the actual prescription
    // in this profile's units and exercise IDs, independent of sync stamps or object key order.
    const mine = new Set(s.customEx.filter(Boolean).map(x => x.id))
    // A routine that carries variants is never taken for one that does not: reusing it would
    // drop them in silence.
    const same = additive && !routine.variants && s.routines.find(existing => existing?.name === routine.name && Array.isArray(existing.ex) &&
      existing.prog === routine.prog && !!existing.excludeFromProgression === !!routine.excludeFromProgression &&
      JSON.stringify(existing.ex.map(e => cleanEx(e, mine))) === JSON.stringify(routine.ex.map(e => cleanEx(e, mine))))
    ridMap[r.id] = same ? same.id : uid()
    if (!same) s.routines.push({ id: ridMap[r.id], ...routine })
  })
  if (schedule) {
    if (!additive) WEEK_DAYS.forEach(d => { delete s.week[d] })
    Object.entries(source.week || {}).forEach(([d, val]) => {
      // `[].concat` tolerates a pre-upgrade scalar bundle value. An element whose routine id
      // didn't survive parsing is dropped, not written as undefined; a day that ends up empty
      // is left absent rather than stored as `[]`.
      const ids = [].concat(val).map(oldId => ridMap[oldId]).filter(Boolean)
      if (additive) {
        const current = [].concat(s.week[d] ?? [])
        const additions = ids.filter(id => !current.includes(id))
        if (additions.length) s.week[d] = current.concat([...new Set(additions)])
      } else if (ids.length) s.week[d] = ids
    })
  }
  // An exercise the plan shows in a unit of its own (#657) is pinned the same here, unless this
  // profile already made its own choice for it.
  for (const [id, u] of Object.entries(source.exUnit || {})) {
    const nid = exIdMap[id] || canonicalExId(id)
    if (s.exUnit && typeof s.exUnit === 'object' && s.exUnit[nid]) continue
    s.exUnit = withExUnit(s.exUnit, nid, u)
  }
  // Programmes, over the routines just added (lib/programmes.js importedProgramme). Never started.
  let programmes = 0
  for (const p of source.programmes || []) {
    const got = importedProgramme(p, ridMap, exIdMap)
    if (!got) continue
    s.programmes = { ...(s.programmes && typeof s.programmes === 'object' ? s.programmes : {}), [got.id]: got }
    programmes++
  }
  // Return destination IDs in proposal order, including any routine an additive import reused,
  // and what the file carried that this app does not store, so no import is silent about it.
  return { routines: source.routines.length, ids: source.routines.map(r => ridMap[r.id]), programmes, droppedFields: [...droppedFields], droppedVariants }
}

/* ------------------------------- printable PDF ------------------------------- */

// One exercise's scheme, e.g. "3 × 8–12 · 60 kg · drop-set 1× −20%", "3 × 0:45" or
// "2 × 20 min @ 8 km/h" — the speed in the profile's unit (lib/speed.js), like the weight. The
// reps half is exLine's, so a double-progression range prints as the range it is ("8–12", not
// the top alone) and a per-side split reads "8/side" exactly as the routine editor shows it.
// As parts: the sets line, then what comes on top of it, each printed on a line of its own so the
// sets line never wraps in the middle of "4 × 12 · 35 kg".
function schemeParts(e, unit, speedUnit) {
  const sets = e.sets || 1
  const mode = modeOf(e)
  if (mode === 'cardio') {
    const body = `${e.min || 20} min @ ${fmtSpeed(e.speed || 8, speedUnit)}`
    return [sets > 1 ? `${sets} × ${body}` : body]
  }
  const line = exLine({ ...e, reps: e.reps ?? 10 }, unit, speedUnit)
  const extras = [intensifierLine(e.intensifier), e.lastToFailure === true ? t('Last set to failure') : ''].filter(Boolean)
  return [line, ...extras]
}
// The extra lines keep their " · " in the text (hidden on paper), so copied text reads as one line.
const schemeHTML = parts => parts.map((p, i) => i === 0
  ? `<span class="s-main">${esc(p)}</span>`
  : `<span class="s-x"><span class="sep"> · </span>${esc(p)}</span>`).join('')

// A drop-set or rest-pause is how the exercise is prescribed, so the printout names it — the
// sheet at the rack otherwise reads as plain straight sets.
function intensifierLine(x) {
  const intens = cleanIntensifier(x)
  if (!intens) return ''
  return intens.type === 'dropset'
    ? `${t('Drop-set')} ${intens.count}× −${intens.pct}%` + (intens.on === 'last' ? ` (${t('last set')})` : '')
    : intens.type === 'cluster'
      ? `${t('Cluster')} ${intens.size} ${t('reps')} · ${intens.restSec}s`
      : `${t('Rest-pause')} ${intens.totalReps} ${t('reps')}`
}

// Group consecutive exercises sharing a superset id into rendered units.
function units(ex) {
  const out = []
  ex.forEach((e, i) => {
    const prev = ex[i - 1]
    if (i > 0 && e.sg && prev?.sg === e.sg) out[out.length - 1].push(e)
    else out.push([e])
  })
  return out
}

/**
 * An exercise's printed name: the display name, and on a line of its own the English title the
 * app adds in parentheses to a translated one ("Bankdrücken mit Langhantel (barbell bench press)"),
 * so a long German name wraps once instead of three times. Shared with the workout printouts.
 */
export function printedName(ex, fallback) {
  if (!ex) return { name: fallback || t('Unknown exercise'), en: '', cls: '' }
  const full = exerciseNameFor(ex)
  const suffix = ` (${ex.n})`
  const split = ex.n && full !== ex.n && full.endsWith(suffix)
  return { name: split ? full.slice(0, -suffix.length) : full, en: split ? ex.n : '', cls: exerciseNameClass(ex) }
}

// One exercise row. `n` is its number in the routine; `ticks` draws a box per set to tick off at
// the gym (the single-routine sheet, which is the one you take with you).
function exerciseHTML(stored, n, profile, { speedUnit, ticks, state }) {
  // In the exercise's own weight unit when it has one (#657).
  const e = state ? viewTarget(state, stored.id, stored) : stored
  const unit = state ? exUnitOf(state, stored.id) : profile
  const ex = EXIDX[e.id]
  const { name, en, cls } = printedName(ex)
  // Translated, and set apart by a real space: glued to the name, "capitalize" read the two as
  // one word and printed "Curlupper Legs".
  const part = ex && ex.bp && ex.bp !== 'cardio' ? ` <span class="part">${esc(t(ex.bp))}</span>` : ''
  const boxes = ticks ? `<div class="ticks">${'<i></i>'.repeat(Math.min(12, Math.max(1, e.sets || 1)))}</div>` : ''
  return `<div class="ex"><div class="ex-num">${n}</div><div class="ex-main">`
    + `<div class="ex-n ${ex ? cls : ''}">${esc(name)}${part}</div>`
    + (en ? `<div class="ex-en">${esc(en)}</div>` : '')
    + (e.note ? `<div class="ex-note">${esc(e.note)}</div>` : '')
    + `</div><div class="ex-s">${schemeHTML(schemeParts(e, unit, speedUnit))}${boxes}</div></div>`
}

// A routine as a run of blocks that each stay whole on a page: one per exercise, one per superset.
// The routine's heading (and, for the first routine, the section heading above it) travels inside
// the first block, so it can never be stranded at the bottom of a page with its exercises overleaf.
// The routine itself may run over a page: holding all of it together left whole pages blank.
function routineHTML(r, unit, { bare = false, speedUnit, ticks = false, lead = '', m, key, state }) {
  let n = 0
  const list = units(r.ex)
  const blocks = list.map((u, bi) => {
    const items = u.map(e => exerciseHTML(e, ++n, unit, { speedUnit, ticks, state })).join('')
    const body = u.length > 1
      ? `<div class="ss"><div class="ss-tag">${esc(t('Superset'))}</div>${items}</div>`
      : items
    const id = `${key}-${bi}`
    const head = bi === 0
      ? lead + (bare ? '' : `${m.h(id)}<div class="r-head"><h2>${esc(r.name)}</h2><span class="r-count">${esc(exCount(r.ex.length))}</span></div>`)
      : ''
    return `<div class="keep">${m.s(id)}${head}${body}${m.e(id)}</div>`
  })
  if (!blocks.length) blocks.push(`<div class="keep">${lead}${bare ? '' : `<div class="r-head"><h2>${esc(r.name)}</h2></div>`}<div class="none">${esc(t('No exercises yet.'))}</div></div>`)
  return `<section class="routine">${blocks.join('')}</section>`
}

function weekHTML(S, m) {
  // The printout is read by whoever exported it, so the week runs in their order.
  const rows = weekOrder(weekStartOf(S)).map(d => {
    const names = [].concat(S.week?.[d] || [])
      .map(id => S.routines.find(x => x.id === id)?.name)
      .filter(Boolean)
    const val = names.length ? esc(deriveSessionName(names)) : `<span class="rest">${esc(t('Rest'))}</span>`
    return `<tr><th scope="row">${esc(t(DAYN[d]))}</th><td>${val}</td></tr>`
  }).join('')
  return `<div class="keep">${m.s('week')}${m.h('week')}<h3 class="sec-h first">${esc(t('Week schedule'))}</h3><table class="week">${rows}</table>${m.e('week')}</div>`
}

const PLAN_CSS = `
  .routine { margin-bottom: 8pt; }
  .r-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10pt; margin: 14pt 0 2pt; padding-bottom: 4pt; border-bottom: 1.5px solid var(--ink); }
  .r-head h2 { font-size: 13pt; letter-spacing: -.01em; margin: 0; overflow-wrap: anywhere; }
  .r-count { font-size: 8pt; color: var(--muted); white-space: nowrap; }

  .ex { display: flex; align-items: flex-start; gap: 8pt; padding: 6pt 0; border-bottom: 1px solid var(--rule-soft); }
  .ex-num { flex: none; width: 14pt; height: 14pt; margin-top: 1pt; border-radius: 50%; background: var(--tint); color: var(--muted);
    font-size: 7pt; font-weight: 700; line-height: 14pt; text-align: center; }
  .ex-main { flex: 1 1 auto; min-width: 0; }
  .ex-n { font-weight: 600; overflow-wrap: anywhere; }
  .ex-n.capitalize { text-transform: capitalize; }
  .ex-n .part { display: inline-block; text-transform: none; color: var(--faint); font-weight: 400; font-size: 8pt; margin-inline-start: 3pt; }
  .ex-n .part::first-letter { text-transform: uppercase; }
  .ex-en { color: var(--faint); font-size: 8pt; text-transform: capitalize; overflow-wrap: anywhere; }
  .ex-note { color: var(--ink-2); font-size: 8.5pt; margin-top: 2pt; font-style: italic; }
  .ex-s { flex: none; max-width: 46%; text-align: end; color: var(--ink-2); font-weight: 500; }
  .ex-s .s-main { display: block; white-space: nowrap; }
  .ex-s .s-x { display: block; font-size: 8pt; font-weight: 400; color: var(--muted); }
  .ex-s .sep { display: none; }
  .ticks { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 3pt; margin-top: 4pt; }
  .ticks i { display: block; width: 9pt; height: 9pt; border: 1px solid #c4c9d2; border-radius: 2pt; }

  .ss { border-inline-start: 2.5pt solid var(--lime); padding-inline-start: 8pt; margin: 4pt 0; }
  .ss-tag { font-size: 7pt; letter-spacing: .1em; text-transform: uppercase; color: var(--lime-ink); font-weight: 700; padding-top: 5pt; }
  .ss .ex:last-child { border-bottom: 0; }

  table.week th { width: 32%; text-transform: none; letter-spacing: 0; font-size: 9pt; color: var(--ink); font-weight: 600; padding: 4pt 8pt 4pt 0; border-bottom: 1px solid var(--rule-soft); }
  table.week td { padding: 4pt 0; }
  table.week tr:last-child th, table.week tr:last-child td { border-bottom: 0; }
  .rest { color: var(--faint); }
`

// ---- with pictures (#817): a grid of cells, two to a row, like the paper plan a gym hands out ----
// Each row is one block that stays whole on a page; the routine's heading travels in its first
// row, as in the list. The row is a CSS table (two cells of equal height), the picture sits on the
// leading side of its cell with the name, sets, rest and note beside it: at 27 mm the picture
// reads at a glance and a cell stays short enough for five or six rows to a page.
const restText = sec => (sec < 60 ? sec + 's' : Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'))

function cellHTML(stored, n, profile, { speedUnit, ticks, state, pictures }) {
  const e = state ? viewTarget(state, stored.id, stored) : stored
  const unit = state ? exUnitOf(state, stored.id) : profile
  const ex = EXIDX[e.id]
  const { name, en, cls } = printedName(ex)
  const part = ex && ex.bp && ex.bp !== 'cardio' ? ` <span class="part">${esc(t(ex.bp))}</span>` : ''
  const pic = pictures[stored.id]
  const rest = Math.round(Number(e.restSec)) > 0 && modeOf(e) !== 'cardio' ? `<div class="gc-rest">${esc(t('Rest'))} ${esc(restText(Math.round(e.restSec)))}</div>` : ''
  const boxes = ticks ? `<div class="ticks">${'<i></i>'.repeat(Math.min(12, Math.max(1, e.sets || 1)))}</div>` : ''
  return `<div class="gc"><div class="gc-in${pic ? '' : ' no-pic'}">`
    + (pic ? `<div class="gc-pic"><img src="${esc(pic)}" alt="" width="180" height="180"></div>` : '')
    + `<div class="gc-txt"><div class="gc-top"><span class="ex-num">${n}</span><div class="ex-n ${ex ? cls : ''}">${esc(name)}${part}</div></div>`
    + (en ? `<div class="ex-en">${esc(en)}</div>` : '')
    + `<div class="gc-s">${schemeHTML(schemeParts(e, unit, speedUnit))}</div>`
    + rest
    + (e.note ? `<div class="ex-note">${esc(e.note)}</div>` : '')
    + boxes
    + `</div></div></div>`
}

// Cells two by two; an odd last one keeps its half of the row.
const gridRows = cells => {
  const rows = []
  for (let i = 0; i < cells.length; i += 2) rows.push(`<div class="g-row">${cells[i]}${cells[i + 1] || '<div class="gc gc-empty"></div>'}</div>`)
  return rows
}

function routineGridHTML(r, unit, { bare = false, speedUnit, ticks = false, lead = '', m, key, state, pictures }) {
  let n = 0
  const opts = { speedUnit, ticks, state, pictures }
  // Single exercises fill rows two at a time; a superset closes the row before it and gets its
  // own framed block, its members two to a row inside it, so the group still reads as one.
  const blocks = []
  let loose = []
  const flush = () => { gridRows(loose).forEach(row => blocks.push(row)); loose = [] }
  for (const u of units(r.ex)) {
    if (u.length > 1) {
      flush()
      const cells = u.map(e => cellHTML(e, ++n, unit, opts))
      blocks.push(`<div class="ss"><div class="ss-tag">${esc(t('Superset'))}</div>${gridRows(cells).join('')}</div>`)
    } else loose.push(cellHTML(u[0], ++n, unit, opts))
  }
  flush()
  const html = blocks.map((body, bi) => {
    const id = `${key}-${bi}`
    const head = bi === 0
      ? lead + (bare ? '' : `${m.h(id)}<div class="r-head"><h2>${esc(r.name)}</h2><span class="r-count">${esc(exCount(r.ex.length))}</span></div>`)
      : ''
    return `<div class="keep">${m.s(id)}${head}${body}${m.e(id)}</div>`
  })
  if (!html.length) html.push(`<div class="keep">${lead}${bare ? '' : `<div class="r-head"><h2>${esc(r.name)}</h2></div>`}<div class="none">${esc(t('No exercises yet.'))}</div></div>`)
  return `<section class="routine grid">${html.join('')}</section>`
}

const GRID_CSS = `
  .g-row { display: table; table-layout: fixed; width: 100%; border-collapse: collapse; }
  .gc { display: table-cell; width: 50%; vertical-align: top; padding: 7pt 0; border-bottom: 1px solid var(--rule-soft); }
  .gc:first-child { padding-inline-end: 9pt; }
  .gc + .gc { padding-inline-start: 9pt; border-inline-start: 1px solid var(--rule-soft); }
  .gc-empty { border-bottom: 0; }
  .gc-in { display: flex; align-items: flex-start; gap: 7pt; }
  .gc-pic { flex: none; width: 27mm; height: 27mm; border: 1px solid var(--rule); border-radius: 3pt; background: #fff; overflow: hidden; }
  /* Paper is never dark: no inversion or tint a dark theme might carry over. */
  .gc-pic img { display: block; width: 100%; height: 100%; object-fit: contain; filter: none !important; mix-blend-mode: normal; }
  .gc-txt { flex: 1 1 auto; min-width: 0; }
  .gc-top { display: flex; align-items: flex-start; gap: 5pt; }
  .gc-top .ex-num { flex: none; }
  .gc-s { margin-top: 3pt; color: var(--ink-2); font-weight: 500; }
  .gc-s .s-main { display: block; }
  .gc-s .s-x { display: block; font-size: 8pt; font-weight: 400; color: var(--muted); }
  .gc-s .sep { display: none; }
  .gc-rest { font-size: 8pt; color: var(--muted); }
  .gc .ticks { justify-content: flex-start; }
  .grid .ss { margin: 4pt 0; }
  .grid .ss .g-row:last-child .gc { border-bottom: 0; }
`

/**
 * Full self-contained HTML for the print/PDF view. With `routineId` it is that one routine on
 * its own page (#282) — the session you take to the gym, not the week around it — so the week
 * schedule is left out and the routine's name is the page title. `probe` is for the layout check
 * (lib/print-doc.js probeMarks), never set in the app.
 * `pictures` ({ [exercise id]: data URL }, lib/print-pictures.js loadPrintPictures) prints the
 * exercises as a grid with a picture each (#817); an exercise without one gets a text-only cell.
 * With no picture for any printed exercise the page is the plain list. The licence's credit line
 * is added only when a catalogue picture is on the page.
 */
export function planPrintHTML(S, owner, { routineId, probe = false, pictures = null } = {}) {
  const m = probeMarks(probe)
  const unit = S.unit || 'kg'
  const speedUnit = speedUnitOf(S)
  const single = routineId ? (S.routines || []).find(r => r.id === routineId) || null : null
  const routines = routineId ? [single].filter(Boolean) : (S.routines || []).filter(r => r.ex && r.ex.length)
  const pics = {}
  if (pictures && typeof pictures === 'object') {
    for (const r of routines) for (const e of r.ex || []) if (isPrintPicture(pictures[e.id])) pics[e.id] = pictures[e.id]
  }
  const grid = Object.keys(pics).length > 0
  const credit = grid && Object.keys(pics).some(id => EXIDX[id] && !isCustomEx(EXIDX[id])) ? MEDIA_CREDIT : ''
  const lead = routineId ? '' : `<h3 class="sec-h">${esc(t('Routines'))}</h3>`
  const one = (r, i) => {
    const o = { bare: !!single, speedUnit, ticks: !!single, lead: i === 0 ? lead : '', m, key: 'r' + i, state: S }
    return grid ? routineGridHTML(r, unit, { ...o, pictures: pics }) : routineHTML(r, unit, o)
  }
  const body = routines.length
    ? routines.map(one).join('')
    : `<p class="none">${esc(t('No routines yet.'))}</p>`
  const title = single ? single.name : t('Weekly Training Plan')
  const facts = single ? [exCount(single.ex.length)] : [routineCount(routines.length)]
  return printShell({
    title, kicker: single ? t('Routine') : t('Training plan'), facts, owner, date: todayISO(),
    body: (routineId ? '' : weekHTML(S, m)) + body,
    css: PLAN_CSS + (grid ? GRID_CSS : ''),
    credit,
  })
}

/**
 * Print the plan: the browser's print dialog (→ Save as PDF) on the web, the phone's print sheet
 * in the app (lib/print-doc.js printDocument). `opts` is planPrintHTML's: `{ routineId }` prints
 * a single routine; `withPictures` loads the exercise pictures first (lib/print-pictures.js),
 * waiting at most a few seconds, and prints whatever made it in. `name` names the print job;
 * `beforePrint` runs once the page is ready, just before the dialog opens; returning false there
 * (the sheet was dismissed while the pictures loaded) prints nothing.
 */
export async function printPlan(S, owner, { withPictures = false, name, beforePrint, loadPictures = loadPrintPictures, ...opts } = {}) {
  let pictures = null
  if (withPictures) {
    try { pictures = await loadPictures(S, { routineId: opts.routineId }) } catch { pictures = null }
  }
  const job = name || (opts.routineId ? (S.routines || []).find(r => r.id === opts.routineId)?.name || t('Routine') : t('Weekly Training Plan'))
  const html = planPrintHTML(S, owner, { ...opts, pictures })
  if (beforePrint && beforePrint() === false) return
  return printDocument(html, job)
}
