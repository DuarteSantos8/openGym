// Import a Hevy account through the public API (https://api.hevyapp.com/docs/).
//
// Exercise identity is Hevy's `exercise_template_id`, looked up in the generated
// `hevy-id-map.js` table — never the localized title on a set. Regenerate the map
// with `node scripts/build-hevy-id-map.mjs`. The API key never leaves this module's
// callers: nothing here stores it.

import { EXIDX, canonicalExId } from './exercises.js'
import { uid } from './format.js'
import { isWarmupRow } from './workout-model.js'
import { HEVY_ID_MAP, HEVY_TITLE_MAP } from './hevy-id-map.js'
import { daysBetween, importId, priorCustom, roundWeight } from './import-csv.js'
import { NOTE_MAX } from './history.js'
import { pickFor, nameKey, inRange } from './import-choices.js'

export { HEVY_ID_MAP, HEVY_TITLE_MAP }
export const HEVY_API = 'https://api.hevyapp.com'
export const HEVY_DEV_SETTINGS = 'https://hevy.com/settings?developer'

const LB_TO_KG = 0.45359237

/* --------------------------------------------------------------- auth/fetch -- */

class HevyApiError extends Error {
  constructor(status, message) {
    super(message || `Hevy API error ${status}`)
    this.name = 'HevyApiError'
    this.status = status
  }
}

async function hevyGet(path, apiKey, params = {}) {
  const url = new URL(path, HEVY_API)
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') url.searchParams.set(k, String(v))
  }
  // Hevy publishes no rate limit, but a large account is 100+ sequential page requests; a 429
  // gets a short back-off and one more try before it surfaces as its own error kind.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'api-key': apiKey } })
    if (res.status === 401 || res.status === 403) {
      throw new HevyApiError(res.status, 'auth')
    }
    if (res.status === 429 && attempt < 2) {
      const after = Number(res.headers?.get?.('retry-after'))
      await new Promise(r => setTimeout(r, (after > 0 && after <= 30 ? after : 2 * (attempt + 1)) * 1000))
      continue
    }
    if (res.status === 429) throw new HevyApiError(res.status, 'rate-limit')
    if (!res.ok) throw new HevyApiError(res.status, `http ${res.status}`)
    return res.json()
  }
}

/** Page through a Hevy list endpoint. `pageSize` caps differ per resource. */
export async function fetchHevyPages(path, apiKey, {
  resultKey,
  pageSize = 10,
  onProgress,
} = {}) {
  const items = []
  let page = 1
  let pageCount = 1
  while (page <= pageCount) {
    const data = await hevyGet(path, apiKey, { page, pageSize })
    pageCount = Math.max(1, data.page_count || 1)
    const batch = data[resultKey] || []
    items.push(...batch)
    onProgress && onProgress({ page, pageCount, loaded: items.length, resultKey })
    if (!batch.length) break
    page++
  }
  return items
}

export async function fetchHevyAccount(apiKey, { onProgress } = {}) {
  const key = String(apiKey || '').trim()
  if (!key) throw new HevyApiError(0, 'empty')

  const templates = await fetchHevyPages('/v1/exercise_templates', key, {
    resultKey: 'exercise_templates', pageSize: 100,
    onProgress: p => onProgress && onProgress({ stage: 'templates', ...p }),
  })
  const workouts = await fetchHevyPages('/v1/workouts', key, {
    resultKey: 'workouts', pageSize: 10,
    onProgress: p => onProgress && onProgress({ stage: 'workouts', ...p }),
  })
  const routines = await fetchHevyPages('/v1/routines', key, {
    resultKey: 'routines', pageSize: 10,
    onProgress: p => onProgress && onProgress({ stage: 'routines', ...p }),
  })
  let bodyMeasurements = []
  try {
    bodyMeasurements = await fetchHevyPages('/v1/body_measurements', key, {
      resultKey: 'body_measurements', pageSize: 10,
      onProgress: p => onProgress && onProgress({ stage: 'body', ...p }),
    })
  } catch (e) {
    // Older keys / accounts may lack measurements — workouts still import.
    if (!(e instanceof HevyApiError) || e.message === 'auth') throw e
  }
  return { templates, workouts, routines, bodyMeasurements }
}

/* ---------------------------------------------------------- template → id -- */

// Hevy primary_muscle_group → openGym body-part for exercises we invent. Indexed straight from
// the API's text, so it has no prototype: a plain object answers "constructor" and "__proto__"
// with Object's own machinery, and that would ride into the store as a body part.
const HEVY_BP = Object.assign(Object.create(null), {
  biceps: 'upper arms', triceps: 'upper arms', forearms: 'lower arms',
  chest: 'chest', lats: 'back', upper_back: 'back', lower_back: 'back',
  traps: 'back', shoulders: 'shoulders',
  abdominals: 'waist', abs: 'waist', obliques: 'waist',
  quadriceps: 'upper legs', hamstrings: 'upper legs', glutes: 'upper legs',
  abductors: 'upper legs', adductors: 'upper legs', calves: 'lower legs',
  cardio: 'cardio', full_body: 'upper legs', other: 'upper legs', neck: 'neck',
})

/**
 * Resolve a Hevy exercise template to a catalogue id.
 *
 * Deterministic: only `HEVY_ID_MAP` (generated by scripts/build-hevy-id-map.mjs).
 * No runtime name guessing — unmatched templates become custom exercises.
 */
export function matchHevyTemplate(template) {
  if (!template?.id) return null
  const id = HEVY_ID_MAP[template.id]
  return id && EXIDX[id] ? id : null
}

/** Build templateId → catalogue id (or null) from a templates list. */
export function buildHevyExerciseMap(templates) {
  const map = new Map()
  for (const t of templates || []) {
    if (!t?.id) continue
    map.set(t.id, matchHevyTemplate(t))
  }
  return map
}

/* --------------------------------------------------------------- parse ---- */

const p2 = n => String(n).padStart(2, '0')

/** Hevy ISO timestamps → local calendar date + ms-since-midnight (matches CSV import). */
export function localWhen(iso) {
  // Hevy writes ISO strings. Anything else is not a time — null in particular, which Date
  // reads as the epoch and would file the session under 1970.
  if (typeof iso !== 'string') return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  const day = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  const t = d.getHours() * 3600000 + d.getMinutes() * 60000 + d.getSeconds() * 1000
  return { d: day, t }
}

function bpOfTemplate(t) {
  const g = String(t?.primary_muscle_group || '').toLowerCase()
  return HEVY_BP[g] || 'upper legs'
}

/**
 * Shared resolver: the user's own custom exercise when an earlier import made one (priorCustom,
 * so one exercise keeps one id once the map learns it), else a HEVY_ID_MAP hit, else one custom
 * exercise per Hevy template id. `customEx`: the custom exercises already in state.
 */
function makeResolver(templates, customEx, matches) {
  const byId = new Map((templates || []).map(t => [t.id, t]))
  const created = new Map()
  const titleOf = new Map()      // custom id → the name Hevy showed for it
  const matchedIds = new Set()
  const names = new Map()        // template → { key, name, id, auto } for the summary's choices

  const resolve = (templateId, fallbackTitle) => {
    const key = templateId || String(fallbackTitle || '').toLowerCase()
    if (!key) return null
    const t = templateId ? byId.get(templateId) : null
    const title = String(t?.title || fallbackTitle || '').trim()
    const ownId = importId('im', 'Hevy|' + key)
    const own = priorCustom(customEx, ownId, t?.title || fallbackTitle)
    const pinned = templateId && canonicalExId(HEVY_ID_MAP[templateId])
    const auto = own ? own.id : pinned && EXIDX[pinned] ? pinned : null
    // Your pick on the summary (lib/import-choices.js) beats the table; "keep it as your own"
    // still finds the one an earlier import made.
    const pick = pickFor(matches, title, customEx)
    const id = pick === undefined ? auto : pick === null ? (own ? own.id : null) : pick
    if (!names.has(key) && title) names.set(key, { key: nameKey(title), name: title, id: id || ownId, auto: auto || ownId })
    if (id) {
      if (EXIDX[id] && !EXIDX[id].custom) matchedIds.add(id)
      return id
    }
    let c = created.get(key)
    if (!c) {
      const name = (t?.title || fallbackTitle || 'exercise').toLowerCase()
      c = {
        id: importId('im', 'Hevy|' + key), n: name, custom: true, eq: 'custom', tg: '', desc: '',
        bp: bpOfTemplate(t) || (t?.type === 'distance_duration' || t?.type === 'duration' ? 'cardio' : null)
          || 'upper legs',
      }
      created.set(key, c)
      titleOf.set(c.id, t?.title || fallbackTitle || name)
    }
    return c.id
  }

  // Everything is reported against the ids the parse actually kept: resolve() runs before an
  // exercise's sets are read, so one whose sets all had nothing measured has been resolved and
  // invented but points at nothing — and would otherwise be counted, listed under "added as your
  // own", and (mergeHevyRoutines takes every custom it is given) put in the library on its own.
  const kept = used => [...created.values()].filter(c => used.has(c.id))
  return {
    resolve,
    names: (used, stats) => [...names.entries()].filter(([, x]) => used.has(x.id) || stats?.has(x.key))
      .map(([k, x]) => ({ ...x, sets: stats?.get(x.key)?.sets || 0, workouts: stats?.get(x.key)?.sessions.size || 0 })),
    byId,
    customEx: used => kept(used),
    unmatchedNames: used => [...new Set(kept(used).map(c => titleOf.get(c.id)))].sort(),
    matchedIds: used => [...matchedIds].filter(id => used.has(id)),
    matchedCount: used => [...matchedIds].filter(id => used.has(id)).length,
    createdCount: used => kept(used).length,
  }
}

/**
 * The import sheet's two counts over the parts switched on: each exercise once, by id. An
 * exercise in both the workouts and the routines is one exercise (the same catalogue id, or the
 * same custom one), so adding the two parts' counts would show it twice.
 */
export function hevySummaryCounts(w, r, { workouts = true, routines = true } = {}) {
  const parts = [workouts && w, routines && r].filter(Boolean)
  return {
    matched: new Set(parts.flatMap(p => p.matchedIds || [])).size,
    created: new Set(parts.flatMap(p => (p.customEx || []).map(c => c.id))).size,
  }
}

const toProfileWeight = (wKg, unit) => {
  if (wKg == null || !isFinite(wKg)) return 0
  if (unit === 'lb') return roundWeight(wKg / LB_TO_KG)
  return roundWeight(wKg)
}

/**
 * Turn Hevy API workouts into the same shape `mergeImport` already understands.
 * Mapping is by `exercise_template_id` through `HEVY_ID_MAP` only — localized
 * titles on each set are never used to pick a catalogue entry.
 */
// Hevy's text fields as a note: only text, trimmed, at most NOTE_MAX.
const noteOf = v => (typeof v === 'string' ? v.trim().slice(0, NOTE_MAX) : '')

export function parseHevyWorkouts(workouts, templates, { unit = 'kg', customEx = [], matches, skip, from, to, notes: keepNotes = true, effort: keepEffort = true } = {}) {
  const R = makeResolver(templates, customEx, matches)
  const byDate = new Map()           // Hevy workout -> the session being built
  const stats = new Map()            // name key -> { sets, sessions }, for the summary's choices
  let sets = 0, skipped = 0, matched = 0, warmups = 0, rpeSets = 0
  let excluded = 0, notesSeen = 0, effortSeen = 0

  for (const w of workouts || []) {
    const start = localWhen(w.start_time)
    const end = localWhen(w.end_time)
    if (!start) { skipped++; continue }
    // Sessions outside the days you chose stay in Hevy.
    if (!inRange(start.d, from, to)) {
      excluded += (w.exercises || []).reduce((n, ex) => n + (Array.isArray(ex?.sets) ? ex.sets.length : 0), 0)
      continue
    }
    // The history list renders the name as it is stored, so only text may become one.
    const title = typeof w.title === 'string' ? w.title : ''

    // One workout per Hevy workout, not per day: a morning and an evening session stay two (#505).
    const key = w.id != null ? 'id|' + w.id : start.d + '|' + start.t + '|' + title
    let day = byDate.get(key)
    if (!day) {
      day = { d: start.d, ex: new Map(), name: title, start: start.t, end: end?.t ?? null, note: '', notes: new Map() }
      byDate.set(key, day)
    } else if (!day.name && title) day.name = title
    // The workout's description is its note, the way the Hevy CSV import reads it (#815).
    const desc = noteOf(w.description)
    if (desc) notesSeen++
    if (desc && keepNotes && !day.note) day.note = desc
    // Past midnight the end's clock restarts; count it from the start day's midnight instead.
    if (end?.t != null) day.end = end.t + daysBetween(start.d, end.d) * 86400000

    for (const ex of w.exercises || []) {
      const id = R.resolve(ex.exercise_template_id, ex.title)
      if (!id) { skipped++; continue }
      const nk = nameKey(R.byId.get(ex.exercise_template_id)?.title || ex.title)
      let st = stats.get(nk)
      if (!st) stats.set(nk, st = { sets: 0, sessions: new Set() })
      st.sets += Array.isArray(ex.sets) ? ex.sets.length : 0
      st.sessions.add(key)
      // An exercise you unticked stays out, and so does the exercise of your own it would make.
      if (skip && skip.has(nk)) { excluded += Array.isArray(ex.sets) ? ex.sets.length : 0; continue }
      if (EXIDX[id] && !String(id).startsWith('im')) matched++
      const exNote = noteOf(ex.notes)
      if (exNote) notesSeen++

      // Filed only once a set lands in it: an exercise whose sets all had nothing measured would
      // otherwise import as an entry with no sets, which nothing that reads a session back expects.
      const list = day.ex.get(id) || []

      for (const s of ex.sets || []) {
        const warmup = /warm/i.test(String(s.type || ''))
        if (warmup) warmups++
        const reps = s.reps != null ? Math.round(s.reps) : 0
        const wgt = toProfileWeight(s.weight_kg, unit)
        const secs = s.duration_seconds != null ? Number(s.duration_seconds) : 0
        // A distance that is not a number would otherwise divide into a NaN speed.
        const dist = Number(s.distance_meters)
        const km = isFinite(dist) ? dist / 1000 : 0
        if (!wgt && !reps && !secs && !km) { skipped++; continue }

        const isCardio = (km > 0 || secs > 0) && !reps
        const mins = secs > 0 ? Math.round(secs / 60 * 10) / 10 : 0
        const set = isCardio
          ? { min: mins, speed: mins > 0 ? Math.round(km / (mins / 60) * 10) / 10 : 0, done: true, ...(warmup ? { phase: 'warmup' } : {}) }
          : { w: wgt, r: reps || 0, done: true, ...(warmup ? { phase: 'warmup' } : {}) }
        // Hevy's "failure" set type is the app's set taken to failure (workout-model isFailureSet).
        if (!isCardio && !warmup && /fail/i.test(String(s.type || ''))) set.failure = true

        if (s.rpe != null && isFinite(Number(s.rpe)) && Number(s.rpe) > 0) {
          effortSeen++
          if (keepEffort) {
            set.rpe = Math.min(10, Math.round(Number(s.rpe) * 100) / 100)
            rpeSets++
          }
        }
        list.push(set)
        sets++
      }
      if (list.length && !day.ex.has(id)) day.ex.set(id, list)
      // The exercise's note for that workout is its entry's note.
      if (list.length && exNote && keepNotes) {
        const ns = day.notes.get(id) || []
        if (!ns.includes(exNote)) ns.push(exNote)
        day.notes.set(id, ns)
      }
    }
  }

  // A session in which nothing measurable landed is not a workout — and imported, it would block
  // the real one from a later export, since existing days win in mergeImport.
  const days = [...byDate.values()].filter(day => day.ex.size)
    .sort((a, b) => (a.d === b.d ? (a.start ?? 0) - (b.start ?? 0) : a.d < b.d ? -1 : 1))
  const dates = days.map(day => day.d)
  const outWorkouts = days.map(day => {
    const d = day.d
    const entries = [...day.ex.entries()].map(([id, ss]) => {
      const mx = Math.max(0, ...ss.filter(s => !isWarmupRow(s)).map(s => s.w || 0))
      const note = (day.notes.get(id) || []).join(' · ').slice(0, NOTE_MAX)
      return { id, sets: ss, topW: mx || null, ...(note ? { note } : {}) }
    })
    const base = new Date(d + 'T00:00:00').getTime()
    const startMs = base + (day.start ?? 18 * 3600000)
    const endMs = day.end != null ? base + day.end : startMs
    const workout = {
      // From what it is (importId), so the same import on two devices merges into one.
      id: importId('iw', JSON.stringify(['Hevy', d, startMs, day.name || '', entries.map(e => [e.id, e.sets])])), d, start: startMs, end: endMs > startMs ? endMs : startMs,
      routineId: null, name: day.name || 'Imported', entries, prs: [],
      ...(day.note ? { note: day.note } : {}),
    }
    // Work sets only, the number `workoutVolume` gives a workout finished in the app; it is stored for good.
    workout.vol = entries.reduce((a, e) => a + e.sets.reduce((b, s) => b + (isWarmupRow(s) ? 0 : (s.w || 0) * (s.r || 0)), 0), 0)
    return workout
  })
  const used = new Set(outWorkouts.flatMap(w => w.entries.map(e => e.id)))

  return {
    kind: 'workouts',
    source: 'Hevy',
    workouts: outWorkouts,
    customEx: R.customEx(used),
    matched: R.matchedCount(used),
    matchedIds: R.matchedIds(used),
    matchedSets: matched,
    created: R.createdCount(used),
    unmatchedNames: R.unmatchedNames(used),
    sets, skipped, warmups,
    fileUnit: 'kg',
    mixedUnits: false,
    converted: unit === 'lb',
    rpeSets, rirSets: 0,
    from: dates[0] || null,
    to: dates[dates.length - 1] || null,
    names: R.names(used, stats), excluded, notesSeen, effortSeen,
  }
}

/**
 * Hevy routine → openGym routine config.
 * Work sets become `sets`×`reps`/`weight`; warm-ups become `warmupSets`;
 * supersets keep adjacency via `sg`. Always imported as *new* routines.
 */
// A routine set's rep range ({ start, end }) as whole reps, low to high, or null.
function repRangeOf(set) {
  const rr = set?.rep_range
  if (!rr || typeof rr !== 'object') return null
  const a = Math.round(Number(rr.start)), b = Math.round(Number(rr.end))
  const ok = n => Number.isFinite(n) && n > 0 && n <= 100
  if (ok(a) && ok(b)) return { lo: Math.min(a, b), hi: Math.max(a, b) }
  if (ok(a) || ok(b)) { const n = ok(a) ? a : b; return { lo: n, hi: n } }
  return null
}

// One Hevy routine is one routine here. A list that holds the same Hevy id twice keeps the last
// copy, where that copy stands, and the order of the others is kept; a routine with no Hevy id is
// never joined with another. A new array, the list it is given is not edited.
function lastPerHevyId(routines) {
  const last = new Map()
  routines.forEach((r, i) => { if (r.hevyId) last.set(r.hevyId, i) })
  return routines.filter((r, i) => !r.hevyId || last.get(r.hevyId) === i)
}

export function parseHevyRoutines(routines, templates, { unit = 'kg', customEx = [], matches } = {}) {
  const R = makeResolver(templates, customEx, matches)
  const out = []

  for (const r of routines || []) {
    const ex = []
    const sgMap = new Map() // Hevy superset_id → openGym sg token

    for (const he of r.exercises || []) {
      const id = R.resolve(he.exercise_template_id, he.title)
      if (!id) continue

      const allSets = he.sets || []
      const warm = allSets.filter(s => /warm/i.test(String(s.type || ''))).length
      const work = allSets.filter(s => !/warm/i.test(String(s.type || '')))
      if (!work.length && !warm) continue

      const sample = work[0] || allSets[0]
      // A range ("8 to 12") is double progression in openGym: its top is the reps, its bottom
      // repsMin, and a range of one number is just that many reps (#815).
      const range = repRangeOf(sample)
      const reps = sample?.reps != null ? Math.round(sample.reps) : range ? range.hi : 0
      const secs = sample?.duration_seconds != null ? Number(sample.duration_seconds) : 0
      const km = sample?.distance_meters != null ? Number(sample.distance_meters) / 1000 : 0
      const wgt = toProfileWeight(sample?.weight_kg, unit)
      const nWork = Math.max(1, work.length)

      let cfg
      if (km > 0 && !reps) {
        const mins = secs > 0 ? Math.round(secs / 60 * 10) / 10 : 20
        cfg = {
          id, sets: nWork, min: mins || 20,
          speed: mins > 0 ? Math.round(km / (mins / 60) * 10) / 10 : 0,
        }
      } else if (secs > 0 && !reps && !wgt) {
        cfg = { id, sets: nWork, sec: Math.round(secs), weight: 0, mode: 'time' }
      } else {
        cfg = { id, sets: nWork, reps: reps || 10, weight: wgt || 0, mode: 'reps' }
        if (range && range.hi > range.lo) Object.assign(cfg, { reps: range.hi, repsMin: range.lo, prog: 'double' })
      }
      if (warm > 0) cfg.warmupSets = Math.min(5, warm)
      // The routine's rest after each set of this exercise. Hevy's 0 is "no timer set", which
      // here is the app's default, not a rest of nothing.
      const rest = Math.round(Number(he.rest_seconds))
      if (Number.isFinite(rest) && rest > 0) cfg.restSec = Math.min(rest, 3600)
      if (he.notes) cfg.note = String(he.notes).slice(0, NOTE_MAX)

      if (he.superset_id != null && he.superset_id !== '') {
        const key = String(he.superset_id)
        if (!sgMap.has(key)) sgMap.set(key, 'hs' + uid())
        cfg.sg = sgMap.get(key)
      }
      ex.push(cfg)
    }

    if (!ex.length) continue
    // Drop singleton supersets (partner missing after drops).
    ex.forEach((e, i) => {
      if (e.sg && !(ex[i - 1]?.sg === e.sg || ex[i + 1]?.sg === e.sg)) delete e.sg
    })

    out.push({
      id: 'hr' + uid(),
      name: (r.title || 'Imported').trim() || 'Imported',
      emoji: 'figureStrength',
      hevyId: r.id || null,
      ex,
    })
  }

  // The same routine twice in one account is read once, here, so the sheet's count, the warning
  // (hevyRoutinesHere) and the merge all work from this list, and the exercises below are those of
  // the copies that stay, not of one that was dropped.
  const unique = lastPerHevyId(out)
  const used = new Set(unique.flatMap(r => r.ex.map(e => e.id)))
  return {
    kind: 'routines',
    source: 'Hevy',
    routines: unique,
    customEx: R.customEx(used),
    matched: R.matchedCount(used),
    matchedIds: R.matchedIds(used),
    created: R.createdCount(used),
    unmatchedNames: R.unmatchedNames(used),
    exerciseCount: unique.reduce((n, r) => n + r.ex.length, 0),
    converted: unit === 'lb',
    names: R.names(used),
  }
}

// The routine already here that this Hevy routine would replace: the one imported from the same
// Hevy routine (it carries its Hevy id). A routine with no Hevy id never matches.
const importedBefore = (S, r) => (r.hevyId ? (S.routines || []).find(x => x.hevyId === r.hevyId) : null)

/**
 * How many of the parsed routines `mergeHevyRoutines` would replace rather than add. The sheet says
 * so before Import. A routine listed twice is one (a list that did not come from the parse is read
 * the way the merge reads it).
 */
export function hevyRoutinesHere(S, parsed) {
  return lastPerHevyId((parsed && parsed.routines) || []).filter(r => importedBefore(S || {}, r)).length
}

/**
 * Merge Hevy routines into state: added as new routines (fresh ids), except one imported from the
 * same Hevy routine before, which is replaced in place (name and exercises as Hevy has them now).
 */
export function mergeHevyRoutines(S, parsed) {
  S.customEx = S.customEx || []
  S.routines = S.routines || []
  const exIdMap = {}
  ;(parsed.customEx || []).forEach(c => {
    const same = S.customEx.find(x => (x.n || '').toLowerCase() === (c.n || '').toLowerCase() && x.bp === c.bp)
    if (same) { exIdMap[c.id] = same.id; return }
    // Keep the pre-assigned id from parse so routine configs already point at it.
    if (!S.customEx.some(x => x.id === c.id)) S.customEx.push(c)
  })
  // A second import must not double every plan: a routine that already carries the same Hevy
  // id is replaced in place (its exercises re-read from Hevy), everything else is appended. The
  // parse already lists a Hevy id once; a list that came from elsewhere is read the same way, so
  // one routine is never both added and then replaced, or replaced twice, and counted for it.
  let added = 0, updated = 0
  for (const r of lastPerHevyId(parsed.routines || [])) {
    const ex = (r.ex || []).map(e => ({ ...e, id: exIdMap[e.id] || e.id }))
    const existing = importedBefore(S, r)
    if (existing) {
      existing.name = r.name
      existing.ex = ex
      updated++
      continue
    }
    S.routines.push({
      id: uid(),
      name: r.name,
      emoji: r.emoji || 'figureStrength',
      ...(r.hevyId ? { hevyId: r.hevyId } : {}),
      ex,
    })
    added++
  }
  return { added, updated }
}

/** Body measurements from the Hevy API → `mergeImport` bodyweight shape. */
export function parseHevyBodyweight(measurements, { unit = 'kg' } = {}) {
  const out = new Map()
  for (const m of measurements || []) {
    const d = String(m.date || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue
    let w = Number(m.weight_kg)
    if (!isFinite(w) || w <= 0) continue
    w = roundWeight(unit === 'lb' ? w / LB_TO_KG : w)
    const t = m.created_at ? new Date(m.created_at).getTime() : new Date(d + 'T12:00:00').getTime()
    out.set(d, { d, w, t: isFinite(t) ? t : new Date(d + 'T12:00:00').getTime() })
  }
  const dates = [...out.keys()].sort()
  return {
    kind: 'bodyweight',
    source: 'Hevy',
    bodyweight: dates.map(d => out.get(d)),
    fileUnit: 'kg',
    converted: unit === 'lb',
    from: dates[0] || null,
    to: dates[dates.length - 1] || null,
  }
}

/**
 * Fetch + parse. Returns `{ workouts, routines, bodyweight }` ready to merge,
 * or throws `HevyApiError`. The apiKey is only read here — never written.
 */
export async function importHevyData(apiKey, { unit = 'kg', onProgress, customEx = [], ...choices } = {}) {
  const raw = await fetchHevyAccount(apiKey, { onProgress })
  onProgress && onProgress({ stage: 'parse' })
  return parseHevyAccount(raw, { unit, customEx, ...choices })
}

/**
 * The fetched account read as what it would import, with the summary's choices
 * (lib/import-choices.js). `raw` comes along, so the sheet can read it again when a choice
 * changes, without asking Hevy (or keeping the key) a second time.
 */
export function parseHevyAccount(raw, { unit = 'kg', customEx = [], ...choices } = {}) {
  const { templates = [], workouts = [], routines = [], bodyMeasurements = [] } = raw || {}
  return {
    workouts: parseHevyWorkouts(workouts, templates, { unit, customEx, ...choices }),
    routines: parseHevyRoutines(routines, templates, { unit, customEx, matches: choices.matches }),
    bodyweight: parseHevyBodyweight(bodyMeasurements, { unit }),
    templateCount: templates.length,
    raw,
  }
}

export { HevyApiError }
