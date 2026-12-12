// Replacement lineage: which workout replaced which, and what a merge does about it.
//
// Two defects live here (docs/next/DEFECT-CROSS-TAB-REPLACEMENT.md):
//
//   A-1  Two devices each re-log the same day and each choose "Replace". Nothing says the two
//        new sessions are rivals, so the merge keeps both: one training day, two records, the
//        volume counted twice.
//   A-2  A device that had been away edits the ORIGINAL record after the replacement was filed.
//        The removal model keeps any record edited after its removal, so the original comes
//        back and the history holds the old session and its replacement.
//
// The fix is a durable record of the replacement itself, and a merge step that reads it.
//
// ---- The representation -----------------------------------------------------------------------
//
// One map, `S.replaceLineage`, keyed by the REPLACEMENT:
//
//     S.replaceLineage = { "<replacementKey>": { replaces: "<replacedKey>", at: <stamp> } }
//
// Each entry names ONE immediate predecessor: the replacement's own key, the key it replaced,
// and when the replacement was filed. The map is the marker; there is no second lineage field
// on the workout record, so nothing is written twice and no record needs migrating.
//
// The map is durable where the workout record is not. A replacement of a replacement drops the
// middle record from the workout list (it is replaced, not deleted), and a field on that record
// would go with it. The map keeps the edge, so the chain A -> B -> C still says that C descends
// from A even though B is no longer in the list. Transitive resolution therefore walks the
// map, not the workout list.
//
// The key of a workout is the one the sync already uses: its id, or its day and start when it
// has none (a record from before ids existed). A replacement of such a record is named the
// same way, so an old record can be superseded too.
//
// ---- The conflict record --------------------------------------------------------------------
//
// When two versions of one original disagree, the merge keeps BOTH in `S.replaceConflicts`,
// each whole, so nothing is silently lost:
//
//     S.replaceConflicts = {
//       "<replacedKey>": {
//         target: "<replacedKey>",
//         at: <stamp>,
//         winner: "<key>",            // the version that stays in the history
//         kept: "<key>" | null,       // what the person chose; null while unresolved
//         resolvedAt: <stamp> | null,
//         versions: [ { key, at, workout } ],
//       },
//     }
//
// One record per FAMILY: the original and everything that descends from it, so a chain A -> B ->
// C and a pair of rivals A -> B, A -> C are both one record about one original. The person is
// asked about the family, and the answer settles all of it.
//
// A second device that knows nothing of the conflict cannot erase it (the merge unions the
// records) and a resolved conflict cannot come back because a stale device re-asserts the old
// version (the resolution is kept: `kept` and `resolvedAt`).
//
// ---- The choice is the answer ------------------------------------------------------------------
//
// `kept` is not a note about what happened: it decides. The version the person chose is the
// one that stays in the history, whatever the claims say and whatever a stale device still
// holds, and it is put back into the history when the merge had dropped it and only the
// record still holds it. The claims of the versions that were not chosen STAY in the map: a
// claim says what was filed, the record says which version won, and a claim that is deleted
// comes back from the copy that still holds it.
//
// The choice holds until a replacement filed after it supersedes the version that was chosen:
// that one is a genuinely new replacement and it wins. A rival filed later that the person
// never saw does not: it does not supersede the version they chose, and their answer stands.
//
// ---- What a version is -----------------------------------------------------------------------
//
// A version is one workout as it was at one time. Two versions of one workout that hold
// different training are two versions and not one written twice, so the identity of a version
// carries a digest of what it holds: the same training written the same way has the same
// digest, and two versions that differ in anything that was trained do not. The time alone was
// not enough: a winner edited after its claim kept the claim's time, so the later edit had the
// identity of the earlier one and was thrown away as a duplicate.
//
// ---- What this module does not do --------------------------------------------------------------
//
// It never evicts. The retention limits below are measured and reported, and the person is
// told when the map is over them; the eviction itself is a later, separately approved step.
// See docs/next/REPLACEMENT-LINEAGE-RETENTION.md.

import { isFailureSet, isMissedAttempt, isRecoveryBlockEntry, isSideSet, isWarmupRow, modeForSet } from './workout-model.js'
import { setTagOf } from './set-tags.js'
import { tempoOf } from './tempo.js'
import { entryDbLoad } from './dumbbells.js'
import { cleanBrand } from './gym-split.js'
import { workoutVolume } from './history.js'

const clone = o => JSON.parse(JSON.stringify(o))
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const list = v => (Array.isArray(v) ? v : [])

// ---- The limits -------------------------------------------------------------------------------
//
// The conflict map is the only unbounded thing this feature adds, and it holds whole workouts,
// so its size is measured in bytes and not in records alone. The sync body is capped at 5 MiB
// on the client (store/useStore.js MAX_SYNC_BODY) and on the server, and the profile itself has
// to fit in it too; a conflict map may therefore take at most a fifth of the budget before it
// is a problem. Nothing is evicted at the limit in this phase: the person is told the map is
// over its limit, and every version stays recoverable. The order a later eviction would use is
// written down in docs/next/REPLACEMENT-LINEAGE-RETENTION.md.
export const REPLACEMENT_CONFLICT_MAX = 200
export const REPLACEMENT_CONFLICT_MAX_BYTES = 1024 * 1024

// How much room a chain walk may take. A document nobody controls can hold a cycle, and a walk
// that never ends is worse than a walk that stops: the bound is far above any real chain.
const MAX_CHAIN_DEPTH = 64

/** The key a workout is known by: its id, or its day and start when it has none. */
export function workoutKeyOf(w) {
  if (!isMap(w)) return null
  if (w.id != null) return String(w.id)
  if (w.d == null && w.start == null) return null
  return `${w.d ?? ''}|${w.start ?? ''}`
}

/** When a workout was last changed: its own stamp, or its end, or its start. */
export const workoutTimeOf = w => Number(w?._ts) || Number(w?.end) || Number(w?.start) || 0

// ---- What counts as the same session (Q1) ------------------------------------------------------
//
// Two versions of one original are compared on what was TRAINED, not on how they are stored:
// the exercises and their sets, the loads, reps and measurements, the note, the media, the
// timing, and the other fields the person wrote. Identity (the id), sync stamps (_ts, _f, _u)
// and the derived values (vol, prs, routineIds) are left out: two claimants of one original
// always differ in the id and the stamp, and a comparison that included the derived values
// would call every replacement a conflict.
//
// The order of the exercises and of the sets is kept: which exercise came first, and how many
// sets of it, is what the person did. Two copies of one session that list the same exercises in
// a different order are different sessions, and are treated as such.
const SET_NUMBERS = ['w', 'r', 'sec', 'min', 'm', 'km', 'dist', 'speed']

const phaseOf = set => {
  const p = set?.phase
  if (p === 'warmup' || p === 'warm-up' || p === 'warm_up') return 'warmup'
  if (p === 'work') return 'work'
  return set?.warmup === true ? 'warmup' : 'work'
}

const typeOf = set => (set?.type === 'dropset' || set?.type === 'restpause' ? set.type : 'straight')

// Preserve optional logged settings without changing the digest of legacy flat/plain sets.
function addMachineSettings(out, set) {
  for (const field of ['incline', 'level']) {
    const value = Number(set[field])
    if (Number.isFinite(value) && value > 0) out[field] = value
  }
  // A band selection is a combination, not a sequence of clicks.
  const bands = [...new Set(list(set.bands).filter(id =>
    typeof id === 'string' && /^[\w.-]{1,40}$/.test(id) && !(id in Object.prototype)))].slice(0, 4).sort()
  if (bands.length) out.bands = bands
}

function canonicalSide(side, target, warmup) {
  if (!isMap(side)) return null
  const out = {}
  for (const f of SET_NUMBERS) out[f] = Number(side[f]) || 0
  addMachineSettings(out, side)
  out.done = side.done === true
  if (!warmup && isMissedAttempt(side, target)) out.missed = true
  out.rir = side.rir == null ? null : Number(side.rir)
  out.rpe = side.rpe == null ? null : Number(side.rpe)
  out.note = side.note ? String(side.note) : null
  // The intensifiers of one side (lib/workout-model.js sideOf): a drop set's weight drops and a
  // rest-pause set's bursts ride on the side itself, and the volume of the session counts them.
  // Without them two sides that differ only in their drops compared as one training, and the
  // version that held them was dropped as a copy of the other one.
  out.type = typeOf(side)
  if (Array.isArray(side.drops)) out.drops = side.drops.map(d => [Number(d?.w) || 0, Number(d?.r) || 0])
  if (Array.isArray(side.clusters)) out.clusters = side.clusters.map(c => [Number(c?.r) || 0, Number(c?.restSec) || 0])
  return out
}

/** The hashes of a set's own media: the form video filmed for it (lib/set-videos.js). */
const setMediaHashes = set => {
  const seen = new Set()
  for (const m of list(set?.media)) if (isMap(m) && typeof m.hash === 'string' && m.hash) seen.add(m.hash)
  return [...seen].sort()
}

function canonicalSet(set, entry) {
  if (!isMap(set)) return null
  const target = entry.target || entry
  const out = { media: setMediaHashes(set) }
  for (const f of SET_NUMBERS) out[f] = Number(set[f]) || 0
  addMachineSettings(out, set)
  out.done = set.done === true
  if (!isSideSet(set) && isMissedAttempt(set, target)) out.missed = true
  const mode = modeForSet(set, target)
  // Keep the previous digest when the existing canonical numbers already imply the mode.
  const implied = out.min || out.speed ? 'cardio' : out.sec ? 'time' : out.m && !out.r ? 'distance' : 'reps'
  if (mode !== implied) out.mode = mode
  out.rir = set.rir == null ? null : Number(set.rir)
  out.rpe = set.rpe == null ? null : Number(set.rpe)
  out.note = set.note ? String(set.note) : null
  out.phase = phaseOf(set)
  if (isFailureSet(set)) out.failure = true
  const tag = setTagOf(set)
  if (tag) out.tag = tag.id
  const tempo = tempoOf(entry.target, set)
  if (tempo) out.tempo = tempo
  out.type = typeOf(set)
  if (isMap(set.sides)) {
    const warmup = isWarmupRow(set)
    out.sides = { L: canonicalSide(set.sides.L, target, warmup), R: canonicalSide(set.sides.R, target, warmup) }
  }
  if (Array.isArray(set.drops)) out.drops = set.drops.map(d => [Number(d?.w) || 0, Number(d?.r) || 0])
  if (Array.isArray(set.clusters)) out.clusters = set.clusters.map(c => [Number(c?.r) || 0, Number(c?.restSec) || 0])
  return out
}

function canonicalEntry(entry) {
  if (!isMap(entry)) return null
  // Brand determines which gym history applies. Case is immaterial, and the digest must agree
  // across environments independently of their locale.
  const brand = cleanBrand(entry.brand).toLowerCase()
  return {
    id: entry.id == null ? null : String(entry.id),
    note: entry.note ? String(entry.note) : null,
    ...(brand ? { brand } : {}),
    // Whether the exercise was prep or recovery (lib/workout-model.js isRecoveryBlockEntry):
    // work in a mobility or a cool-down block counts for no volume, no record and no
    // progression, so the same sets in that block and in the main work are two trainings and
    // not one session written twice.
    block: isRecoveryBlockEntry(entry) ? 'recovery' : 'work',
    // What a dumbbell weight meant when it was logged (lib/dumbbells.js entryDbLoad): "each" is
    // one bell in each hand and the volume counts both, "total" is both together and counts
    // once. The same number means two different loads.
    dbLoad: entryDbLoad(entry),
    sets: list(entry.sets).map(set => canonicalSet(set, entry)),
  }
}

/**
 * A circuit's result as what was run (lib/circuit.js runResult): the stations, the rounds
 * done, the reps of the round after them (the AMRAP score) and the time each round took.
 * A session that ran on the clock is not a session of weighed sets, and its score is what it
 * trained.
 */
function canonicalCircuit(c) {
  if (!isMap(c)) return null
  return {
    mode: c.mode ?? null,
    ids: list(c.ids).map(id => String(id)),
    rounds: Number(c.rounds) || 0,
    extra: Number(c.extra) || 0,
    roundTimes: list(c.roundTimes).map(t => Number(t) || 0),
    sec: Number(c.sec) || 0,
  }
}

/**
 * The hashes of a workout's photos and videos: which media, not in which order.
 *
 * The session's own list and the form video of each of its sets (lib/set-videos.js): a form
 * video is media of the session too, so two versions that differ only in one are two
 * trainings and not one written twice. Without the sets a conflict-only form video was
 * invisible to the comparison, and the version that held it was dropped as a copy of the
 * other one.
 */
export function mediaHashesOf(w) {
  const seen = new Set()
  const add = m => { if (isMap(m) && typeof m.hash === 'string' && m.hash) seen.add(m.hash) }
  for (const m of list(w?.media)) add(m)
  for (const e of list(w?.entries)) for (const s of list(e?.sets)) for (const m of list(s?.media)) add(m)
  return [...seen].sort()
}

/**
 * A workout as what was trained, on a canonical form: the same training written two ways (key
 * order, a stamp, a derived volume) is the same training, and two trainings that differ are
 * different. Pure, and the same form on the client and on the server.
 */
export function canonicalWorkout(w) {
  if (!isMap(w)) return null
  return {
    d: w.d ?? null,
    start: Number(w.start) || 0,
    end: Number(w.end) || 0,
    name: w.name ?? null,
    note: w.note ? String(w.note) : null,
    bw: w.bw ?? null,
    gym: isMap(w.gym) ? (w.gym.id ?? null) : (w.gym ?? null),
    autoEnded: w.autoEnded === true,
    media: mediaHashesOf(w),
    entries: list(w.entries).map(canonicalEntry),
    circuits: list(w.circuits).map(canonicalCircuit),
  }
}

/** Whether two versions of one original differ in what was trained. */
export function materiallyDifferent(a, b) {
  return JSON.stringify(canonicalWorkout(a)) !== JSON.stringify(canonicalWorkout(b))
}

// ---- The lineage map --------------------------------------------------------------------------

/** A claim as it is stored, or null when it is not a claim at all. */
export function normalizeClaim(c) {
  if (!isMap(c) || c.replaces == null) return null
  return { replaces: String(c.replaces), at: Number(c.at) || 0 }
}

/**
 * Both copies' lineage: every replacement either copy knows, and for a replacement both know
 * the later claim. The tie-break is the replaced key, so the answer is the same whichever copy
 * is merged into which.
 */
export function mergeReplaceLineage(a, b) {
  const x = isMap(a) ? a : {}, y = isMap(b) ? b : {}
  const out = {}
  for (const [k, v] of Object.entries(x)) { const c = normalizeClaim(v); if (c) out[k] = c }
  for (const [k, v] of Object.entries(y)) {
    const c = normalizeClaim(v)
    if (!c) continue
    const cur = out[k]
    if (!cur || c.at > cur.at || (c.at === cur.at && c.replaces > cur.replaces)) out[k] = c
  }
  return Object.keys(out).length ? out : null
}

// ---- The conflict records ---------------------------------------------------------------------

function normalizeVersion(v) {
  if (!isMap(v) || v.key == null || !isMap(v.workout)) return null
  return { key: String(v.key), at: Number(v.at) || 0, workout: clone(v.workout) }
}

// ---- The identity of a version ----------------------------------------------------------------
//
// A version is one workout as it was at one time. Two versions of one workout that hold
// different training are two versions and not one written twice, so the identity carries a
// digest of what the version holds: the same training written the same way has the same
// digest, and two versions that differ in anything that was trained do not. The time alone
// was not enough: a winner edited after its claim kept the claim's time, so the later edit
// had the identity of the earlier one and was thrown away as a duplicate.
//
// The digest is short and stable (FNV-1a over the canonical form, twice with different
// seeds), so it says nothing about the files and does not grow with them.
const FNV0 = 0x811c9dc5
const fnv = (h, s) => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 } return h }
const digestCache = new WeakMap()
const digestOf = w => {
  if (isMap(w)) {
    const hit = digestCache.get(w)
    if (hit != null) return hit
  }
  const s = JSON.stringify(canonicalWorkout(w)) ?? ''
  const d = `${fnv(FNV0, s).toString(36)}.${fnv(0x1b873593, s).toString(36)}`
  if (isMap(w)) digestCache.set(w, d)
  return d
}

/** The identity of a version: the workout it is, and what it holds. */
const versionId = v => `${v.key}#${digestOf(v.workout)}`

/** The versions of one record in a fixed order: by workout, then by time, then by digest. */
const versionSort = (a, b) => {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1
  if (a.at !== b.at) return a.at - b.at
  const da = digestOf(a.workout), db = digestOf(b.workout)
  return da < db ? -1 : da > db ? 1 : 0
}

/** The payload of a version in a fixed order: the same copy written two ways gives one text. */
const stableJson = o => JSON.stringify(o, (_k, v) => (isMap(v) && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
  : v))

/** The version of one identity that is kept: the later one, and on a tie the greater payload. */
const betterVersion = (a, b) => (b.at > a.at || (b.at === a.at && stableJson(b.workout) > stableJson(a.workout)) ? b : a)

/** One version of one identity in a map, the better of the two kept. */
const putVersion = (map, nv) => {
  const id = versionId(nv)
  const cur = map.get(id)
  map.set(id, cur ? betterVersion(cur, nv) : nv)
}

/**
 * Both copies' conflict records: one record per original, the versions of both unioned, and the
 * resolution taken from the side that resolved it later. A stale device that knows nothing of
 * the conflict therefore cannot erase it, and two devices that resolved it differently settle
 * on the same answer: the later resolution wins, and a tie goes to the greater key.
 *
 * The whole record is compared, not only the choice in it, so the answer does not depend on
 * which copy was merged into which: the winner is the one the record written later names, and
 * a tie goes to the greater key; two versions of one workout that hold different training are
 * two versions and neither is dropped.
 */
export function mergeReplaceConflicts(a, b) {
  const x = isMap(a) ? a : {}, y = isMap(b) ? b : {}
  const out = {}
  for (const target of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
    const versions = new Map()
    let at = 0
    let winner = null
    let winnerAt = -1
    let kept = null
    let keptAt = -1
    for (const src of [x[target], y[target]]) {
      if (!isMap(src)) continue
      for (const v of list(src.versions)) {
        const nv = normalizeVersion(v)
        if (!nv) continue
        putVersion(versions, nv)
      }
      at = Math.max(at, Number(src.at) || 0)
      // The version the rules pick: the record written later names it, and a tie goes to the
      // greater key. Which copy is merged into which cannot change the answer.
      const w = src.winner != null ? String(src.winner) : null
      if (w != null) {
        const sa = Number(src.at) || 0
        if (winner == null || sa > winnerAt || (sa === winnerAt && w > winner)) { winner = w; winnerAt = sa }
      }
      // What the person chose: the later resolution wins, and a tie goes to the greater key.
      // A record that resolves nothing never erases one that did.
      const k = src.kept != null ? String(src.kept) : null
      if (k != null) {
        const sa = Number(src.resolvedAt) || 0
        if (kept == null || sa > keptAt || (sa === keptAt && k > kept)) { kept = k; keptAt = sa }
      }
    }
    if (!versions.size && !winner) continue
    out[target] = {
      target,
      at,
      winner: winner ?? null,
      kept,
      resolvedAt: kept ? keptAt : null,
      versions: [...versions.values()].sort(versionSort),
    }
  }
  return Object.keys(out).length ? out : null
}

// ---- The merge step ----------------------------------------------------------------------------

const claimAt = (claims, key) => Number(claims?.[key]?.at) || 0

/** The version that wins: the later replacement, and the greater key on a tie. */
function pickWinner(keys, claims) {
  let best = null
  for (const k of keys) {
    if (best == null) { best = k; continue }
    const a = claimAt(claims, k), b = claimAt(claims, best)
    if (a > b || (a === b && k > best)) best = k
  }
  return best
}

/**
 * The families of the lineage: one original and everything that descends from it.
 *
 * Two records are one family when the map links them, whichever way the link points: a chain
 * A -> B -> C and a pair of rivals A -> B, A -> C are both one family of one original, and a
 * family is settled as a whole, so a choice made about one of them settles all of them. The
 * grouping is a union over the undirected relation, so it does not depend on the order the
 * claims were read in.
 */
function familyGroups(pred) {
  const up = new Map()
  const find = k => {
    let r = k
    while (up.has(r)) r = up.get(r)
    let c = k
    while (up.has(c)) { const n = up.get(c); up.set(c, r); c = n }
    return r
  }
  const union = (a, b) => {
    const ra = find(a), rb = find(b)
    if (ra === rb) return
    if (ra < rb) up.set(ra, rb); else up.set(rb, ra)
  }
  const nodes = new Set()
  for (const [k, p] of pred) { nodes.add(k); nodes.add(p); union(k, p) }
  const groups = new Map()
  for (const n of [...nodes].sort()) {
    const r = find(n)
    const arr = groups.get(r) || []
    arr.push(n)
    groups.set(r, arr)
  }
  return [...groups.values()].map(m => m.slice().sort())
}

/**
 * The original of a family: the member that replaces nothing. A family whose members all
 * replace something is a cycle (a document nobody controls), and the earliest claim names it.
 */
function familyRoot(members, pred, claims) {
  const tops = members.filter(m => !pred.has(m))
  const pool = tops.length ? tops : members
  let best = null
  let bestAt = 0
  for (const m of pool) {
    const at = claimAt(claims, m)
    if (best == null || at < bestAt || (at === bestAt && m > best)) { best = m; bestAt = at }
  }
  return best
}

/** Whether `m` descends from `ancestor` in the map, without looping forever. */
function descendsFrom(m, ancestor, pred) {
  let cur = m
  let steps = 0
  while (cur != null && steps++ < MAX_CHAIN_DEPTH) {
    if (cur === ancestor) return true
    cur = pred.get(cur)
  }
  return false
}

/**
 * What the person chose for a family, and when: the record of the original decides, and the
 * record of one of its branches is used when the original has none. The later resolution wins,
 * and a tie goes to the greater key.
 */
function familyResolution(members, recs, root) {
  let best = null
  for (const m of members) {
    const rec = recs.get(m)
    if (!isMap(rec) || rec.kept == null) continue
    const kept = String(rec.kept)
    const at = Number(rec.resolvedAt) || 0
    const rank = m === root ? 1 : 0
    if (!best || rank > best.rank || (rank === best.rank && (at > best.at || (at === best.at && kept > best.kept)))) {
      best = { kept, at, rank, from: m }
    }
  }
  return best
}

/**
 * The version of a family that stays in the history.
 *
 * The person's explicit choice decides, and it decides until a replacement filed after it
 * supersedes the version they chose: that one is a genuinely new replacement, and it wins.
 * Without a choice the rules pick: the end of the latest branch.
 */
function familyWinner(members, pred, claims, res) {
  // The ends of the branches: the members nothing else in the family replaces.
  const tips = members.filter(m => !members.some(o => o !== m && pred.get(o) === m))
  const pool = tips.length ? tips : members
  if (res && members.includes(res.kept)) {
    const kept = res.kept
    if (res.at > 0) {
      const after = pool.filter(m => m !== kept && claimAt(claims, m) > res.at && descendsFrom(m, kept, pred))
      if (after.length) return pickWinner(after, claims)
    }
    return kept
  }
  return pickWinner(pool, claims)
}

/** The newest version of one workout the family's records still hold. */
function latestVersionOf(records, key) {
  let best = null
  for (const rec of records) {
    if (!isMap(rec)) continue
    for (const v of list(rec.versions)) {
      const nv = normalizeVersion(v)
      if (!nv || nv.key !== key) continue
      if (!best || nv.at > best.at) best = nv
    }
  }
  return best
}

/** Where a workout belongs in a list ordered by day and start. */
const insertSorted = (list, w) => {
  const key = x => [x?.d || '', Number(x?.start) || 0]
  const [d, s] = key(w)
  let i = list.length
  while (i > 0) {
    const [pd, ps] = key(list[i - 1])
    if (pd < d || (pd === d && ps <= s)) break
    i--
  }
  list.splice(i, 0, w)
  return list
}

/**
 * The key a removal of a workout is recorded under (lib/sync-merge.js workoutKey): its id, or
 * its day and start when it has none.
 */
const removalKeyOf = w => (w?.id != null ? String(w.id) : `${w?.d}|${w?.start}`)

function removedAfterChoice(v, deleted, chosen) {
  const removed = Number((isMap(deleted) ? deleted : {})[removalKeyOf(v.workout)]) || 0
  return removed > 0 && removed >= v.at && removed > chosen
}

/**
 * What a merge does with the lineage it holds.
 *
 * For every original that a replacement claims: the replacements that descend from it are
 * found (through the map, so a middle record that is no longer in the list still counts), the
 * live ones are compared, and exactly one of them survives. The original itself is dropped
 * whatever its own edit stamp says, which is what closes A-2; a stale edit of it is kept as a
 * recoverable version instead of being thrown away.
 *
 * The removals the merge recorded (`deleted`, the stamps of the workouts taken out) are read
 * too: a workout the person deleted is not put back by a merge. An explicit choice
 * (store/useStore.js resolveReplacementConflict) still restores it.
 *
 * Pure: no clock is read here, and every value it writes is a function of what it was given.
 *
 * Returns the workout list to keep, the conflict records, and the workouts that were dropped.
 */
export function lineagePlan(workouts, lineage, conflicts, deleted) {
  const claims = isMap(lineage) ? lineage : {}
  const byKey = new Map()
  for (const w of list(workouts)) {
    const k = workoutKeyOf(w)
    if (k == null || byKey.has(k)) continue
    byKey.set(k, w)
  }
  // The claim graph: who replaces whom.
  const pred = new Map()
  for (const [k, raw] of Object.entries(claims)) {
    const c = normalizeClaim(raw)
    if (!c) continue
    pred.set(k, c.replaces)
  }
  const recs = new Map()
  for (const [target, rec] of Object.entries(isMap(conflicts) ? conflicts : {})) {
    if (isMap(rec)) recs.set(target, rec)
  }
  // The families, each settled as a whole: the choice the person made about an original is the
  // choice about everything that descends from it.
  const dropped = new Set()
  const restored = new Map()
  const families = []
  for (const members of familyGroups(pred)) {
    const root = familyRoot(members, pred, claims)
    const res = familyResolution(members, recs, root)
    let winner = familyWinner(members, pred, claims, res)
    // The chosen version has to be somewhere: in the history, or in the record that holds it.
    // A choice that names a version nobody holds any more cannot empty the history, so the
    // rules pick instead and the record keeps saying what the person chose.
    const records = members.map(m => recs.get(m))
    let archived = winner != null ? latestVersionOf(records, winner) : null
    if (winner != null && !byKey.has(winner) && !archived) {
      winner = familyWinner(members, pred, claims, null)
      archived = winner != null ? latestVersionOf(records, winner) : null
    }
    if (winner == null) continue
    families.push({ root, members, res, winner })
    for (const m of members) if (m !== winner) dropped.add(m)
    // A newer archived edit outranks the live payload for the same winning identity.
    const live = byKey.get(winner)
    const v = archived
    if (v && (!live || v.at > workoutTimeOf(live))) {
      // A workout the person deleted is not put back: the removal is newer than the version the
      // record holds, so the version goes no further than the record. The record keeps it, so
      // nothing is lost and an explicit choice can still restore it.
      //
      // A removal that is not newer than a choice of this version is the drop of the round
      // before (the version that was not kept leaves a removal stamp as well): the person chose
      // this version afterwards, and that choice wins. A removal of the same time as the choice
      // is the choice too.
      const chosen = res && res.kept === winner ? Number(res.at) || 0 : 0
      if (!removedAfterChoice(v, deleted, chosen)) {
        const w = withVolume(v.workout)
        if (!live) byKey.set(winner, w)
        restored.set(winner, w)
      }
    }
  }
  // The conflict records: the ones already there, plus a record for every family whose
  // versions disagree.
  const out = {}
  for (const [target, rec] of recs) out[target] = clone(rec)
  for (const fam of families) {
    const { root, members, res, winner } = fam
    const versions = []
    for (const m of members) {
      const w = byKey.get(m)
      if (!w) continue
      // The record's own stamp, the time the version was edited: the winner included. A winner
      // edited after its claim is a version of its own, and the one before it stays in the
      // record instead of being overwritten by it.
      versions.push({ key: m, at: workoutTimeOf(w), workout: clone(w) })
    }
    const merged = new Map()
    let prev = null
    for (const m of members) {
      const rec = recs.get(m)
      if (!isMap(rec)) continue
      if (!prev) prev = rec
      for (const v of list(rec.versions)) {
        const nv = normalizeVersion(v)
        if (nv) putVersion(merged, nv)
      }
    }
    for (const v of versions) putVersion(merged, v)
    const all = [...merged.values()].sort(versionSort)
    const winnerRecord = all.find(v => v.key === winner)
    const differs = all.some(v => v.key !== winner && materiallyDifferent(v.workout, winnerRecord?.workout))
    const at = Math.max(Number(prev?.at) || 0, ...all.map(v => v.at || 0), claimAt(claims, winner))
    if (!differs && !prev) continue
    // One record for the family: the original's. The records of its branches are folded in, so
    // nothing they held is lost and nothing is shown twice.
    for (const m of members) if (m !== root) delete out[m]
    out[root] = {
      target: root,
      at,
      winner,
      kept: res ? res.kept : null,
      resolvedAt: res ? res.at : null,
      versions: all,
    }
  }
  const kept = []
  for (const w of list(workouts)) {
    const k = workoutKeyOf(w)
    if (k == null || (!dropped.has(k) && !restored.has(k))) kept.push(w)
  }
  for (const w of restored.values()) {
    if (dropped.has(workoutKeyOf(w))) continue
    insertSorted(kept, w)
  }
  return { workouts: kept, conflicts: Object.keys(out).length ? out : null, dropped: [...dropped] }
}

/**
 * Whether a choice still decides: the version the person chose is the one the rules keep for its
 * family. False once a replacement filed after the choice supersedes it, so the choice can be
 * made again (review of PR #269). A record no claim describes still stands: nothing supersedes it.
 */
/**
 * A version that came from another unit may arrive without its cached volume: the server cannot
 * add one up (it has no exercise catalogue), so a converted snapshot drops the cache of the unit
 * it was written in rather than carry a wrong number (review of PR #269). The volume is derived
 * from the sets, so it is added back here when the version goes into the history.
 */
export function withVolume(w) {
  if (!isMap(w) || Number.isFinite(w.vol)) return w
  return { ...w, vol: workoutVolume(w) }
}

export function choiceStands(S, target, key) {
  const rec = isMap(S?.replaceConflicts) ? S.replaceConflicts[target] : null
  const chosen = String(key)
  if (!rec || rec.kept == null || String(rec.kept) !== chosen) return false
  const deleted = S.deleted?.workouts
  const plan = lineagePlan(S.workouts, S.replaceLineage, S.replaceConflicts, deleted)
  const out = plan.conflicts?.[target] ?? rec
  if (out.winner != null && String(out.winner) !== chosen) return false
  const planned = plan.workouts.find(w => workoutKeyOf(w) === chosen)
  if (planned) {
    const live = list(S.workouts).find(w => workoutKeyOf(w) === chosen)
    return !live || live === planned
  }

  // A tombstone keeps an inactive winner out of history until explicitly chosen again.
  const v = latestVersionOf([out], chosen)
  return !v || !removedAfterChoice(v, deleted, Number(out.resolvedAt) || 0)
}

// ---- The retention limits ------------------------------------------------------------------------

const byteLength = s => {
  try { return new TextEncoder().encode(s).length } catch { return s.length }
}

/**
 * How much room the conflict records take, and whether they are over the limit. The size is
 * measured on the serialized records, not on the number of them: one conflict holds whole
 * workouts, so a few large ones can weigh more than many small ones.
 */
export function conflictUsage(conflicts) {
  const map = isMap(conflicts) ? conflicts : {}
  const entries = Object.keys(map).length
  const bytes = byteLength(JSON.stringify(map))
  const unresolved = Object.values(map).filter(r => isMap(r) && r.kept == null).length
  return {
    entries,
    bytes,
    unresolved,
    maxEntries: REPLACEMENT_CONFLICT_MAX,
    maxBytes: REPLACEMENT_CONFLICT_MAX_BYTES,
    over: entries > REPLACEMENT_CONFLICT_MAX || bytes > REPLACEMENT_CONFLICT_MAX_BYTES,
  }
}

/**
 * The claim a filed replacement writes: the key it is, the key it replaced, and when it was
 * filed. Null when there was no replacement, or when the record it replaced is not there.
 */
/**
 * The time a newly filed claim carries: after every claim and every resolution this copy knows.
 * A device whose clock runs behind a choice it has already seen would otherwise file a
 * replacement that reads as older than that choice, and the rules would refuse it (review of
 * PR #269). Pure: it is a function of what it is given.
 */
export function claimTime(S, now = Date.now()) {
  let at = Number(now) || 0
  for (const c of Object.values(isMap(S?.replaceLineage) ? S.replaceLineage : {})) at = Math.max(at, Number(c?.at) || 0)
  for (const r of Object.values(isMap(S?.replaceConflicts) ? S.replaceConflicts : {})) at = Math.max(at, Number(r?.resolvedAt) || 0)
  return at + 1
}

export function replacementClaim(replaced, w, at) {
  const key = workoutKeyOf(w)
  const replaces = workoutKeyOf(replaced)
  if (key == null || replaces == null) return null
  // The claim is never older than the change that filed it: `at` is the causal change time
  // (claimTime), and the workout's own time is only the floor.
  return { key, replaces, at: Math.max(workoutTimeOf(w), Number(at) || 0) }
}
