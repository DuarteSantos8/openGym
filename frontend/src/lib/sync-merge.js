/* Two copies of the account state, one merged copy.
 *
 * The server refuses a push over a document the device never saw (PUT /api/data with a stale
 * `baseRev` answers 409 and hands back the current document). Before revisions the newer `_ts`
 * simply replaced the other copy wholesale — which is exactly how a desktop tab that sat open
 * all day dropped the workout the phone logged in the meantime. The merge keeps both sides'
 * entries and lets the newer copy decide everything that has no natural union.
 *
 * Rules, by field:
 *   - scalars and settings, `week`, `dayPlan`, `wc`, `reminder`, `queue`, `rotation`, …: each from
 *     the copy that changed it last by its own stamp in `edited` (stampEdits; `week`, `dayPlan`,
 *     exNotes and barWeights per day or per exercise, `programmes` per programme, `modules` per module), from the copy with the newer `_ts` when
 *     neither side stamped it or on a tie
 *   - equipProfiles, gymCards: union by id; of an id that both have, field by field as below
 *   - workouts, routines, customEx, equipProfiles, gymCards: of an id that both have, each field
 *     from the side that changed it last by its own stamp (`_f`, stampEntry / mergeEntry), the
 *     version edited last for every field neither side stamped
 *   - customEx: union by id; of an id that both have, the version edited last by its own `_ts`
 *     (stampCustomEx), the newer copy's on a tie — a photo or link added on one device must not
 *     be lost to the other's copy just because that one logged a set since
 *   - workouts: union by id; of an id that both have, the version edited last by its own `_ts`
 *     (stampWorkout — a workout changed after it was logged: its sets edited, moved to another
 *     day, its length or note corrected), the newer copy's on a tie; sorted by day and start
 *     like every other writer. Its `media` list is the exception: the union by hash of both
 *     copies' lists (the kept version's in its order, then the other's extras), so a photo added
 *     on one device survives the other's edit of the same workout — or its own photo
 *     (mergeWorkoutMedia)
 *   - routines: union by id in the newer copy's order, a routine only the older copy has next to
 *     its neighbour there (unionByNeighbours); of an id that both have, the version
 *     edited last by its own `_ts` (stampRoutines), the newer copy's on a tie
 *   - bodyweight, measurements: union by day, the later-edited (`t`) entry of a day that both have
 *   - favEx: ordered set union, the newer copy first
 *   - exWeights: union by exercise, the better `w` for that exercise — larger for an ordinary
 *     lift, smaller on an assistance machine (a PR logged on the other device must not be
 *     forgotten, whichever way it runs). An exercise in a workout whose edited version was kept
 *     is the exception: the edit may have taken away the set the kept weight came from, so it
 *     is the best of the merged history and of the editing copy's own, and the other copy's
 *     can no longer bring a corrected typo back. exNotes, barWeights: key union
 *   - balanceOverrides, loadKind, plates, dbLoad, dumbbells, stackWeights, stacks, exUnit, dayNotes, dayPhotos, foodLog, exGoals, vitals, periodGoals, exStatsOff, gear: key union; of a key both
 *     have, the entry set last by its own `_ts`, a clear included (mergeStampedMap), the newer
 *     copy's on a tie. For plates and dumbbells the key is the unit, so the inventory of one unit
 *     is kept whole, as last edited; for dayNotes the key is the date, so each day's note is its own
 *   - advent: of the same year, the union of the doors opened and the challenges done (mergeAdvent)
 *   - challenges: per month, the picks made first and the union of the ones done (mergeChallenges)
 *   - `_ts`: the later of the two; `_rev` dropped (the server sets it); `active` left to the caller
 *
 * Two rules come before all of these:
 *
 *   - Units. Every weight in a copy is in its `unit`, so two copies in different units are never
 *     merged number by number: one is brought into the other's unit first (sameUnit). The unit
 *     that stays is the one chosen last — `unitSet.at`, stamped by a unit switch — or, with no
 *     stamp to tell, the newer copy's; with `prefer`, the preferred side's. A switch that only
 *     changed the label (`unitSet.convert === false`: the numbers were in the new unit all along)
 *     relabels the other copy instead of converting it. A copy converted to lb on one device used
 *     to meet the other device's kg copy and come back as kg with lb numbers under it.
 *   - Reset. "Reset everything" stamps the empty copy with `resetAt` and with `resetIds`: the keys
 *     of every entry it wiped — workouts, routines, custom exercises, weigh-ins (day and entry
 *     time), gym cards, equipment profiles, favourites, notes, bar weights and the stamped
 *     settings maps — of this device's copy and of the server's (resetIdsOf). A copy that has not
 *     seen that reset (an older or no `resetAt`) loses exactly those entries and keeps everything
 *     else, whatever its dates say: a CSV or Apple Health import of old sessions, a device whose
 *     clock runs behind, an entry with no date at all (sinceReset). Only a reset stamped before
 *     `resetIds` existed falls back to judging by time. The reset copy's settings and plan win
 *     whatever the `_ts`. `resetAt` only ever moves forward: the merge keeps the later one (with
 *     its ids; the union of both for the same reset; with `prefer`, the preferred side's), and so do a replace in
 *     the store and the server's PUT — a restored backup that carried no stamp would otherwise be
 *     taken for a copy older than the reset and wiped again. Before, a device with an unsent
 *     change got the 409, merged, and its union brought the whole wiped profile back. Not with
 *     `prefer`: a sign-in adds what a device logged signed out, which is not a copy of this
 *     account's history.
 *
 * After all of these, removals: an entry either copy records in `deleted` (stampDeletions) as
 * removed after it was last edited is left out, whatever the other copy still holds. With
 * `prefer` the reset stamp and the removals are the preferred side's only. Without it a
 * device that came back online after any time away brought back every workout, routine, custom
 * exercise, weigh-in or favourite the other device had removed meanwhile.
 */
import { beatsWeight } from './exercises.js'
import { bestWeightForEntry } from './history.js'
import { convertStateUnit } from './units.js'
import { sanitizeAccent } from './accent.js'
import { readDayNote as readNote } from './day-notes.js'
import { mergeAdvent } from './advent.js'
import { mergeChallenges } from './challenges.js'
import { mergeDay, dailyModeOf, settleAll, readingsOf, settleDay, absorbLegacyEdit, putReading } from './weigh-ins.js'
import { applyExerciseMerges, mergedInto } from './exercise-merge.js'
import { lineagePlan, mergeReplaceConflicts, mergeReplaceLineage } from './replacement-lineage.js'

const clone = o => JSON.parse(JSON.stringify(o))
const list = v => (Array.isArray(v) ? v : [])
// The maps whose every entry carries its own edit time (mergeStampedMap). dayNotes is a day's
// note on a day off (lib/day-notes.js), one entry per date.
// dayPhotos is a progress photo filed under a day (lib/day-photos.js), one entry per photo.
// foodLog is the food diary (lib/nutrition-diary.js), one entry per food eaten.
// recoverySessions is a sauna or an ice bath (lib/recovery-sessions.js), one entry per session;
// gymNotes a note pinned at one gym, journalFolders a saved journal filter (lib/journal.js),
// activities a run or a football match (lib/activities.js), one entry per session; vitals one day
// of a watch's resting heart rate, HRV, sleep and steps (lib/health-records.js); stacks one named
// weight stack shared by several exercises (lib/dumbbells.js, N22); periodGoals one goal of your own
// for a month or a year (lib/period-goals.js, R3); exStatsOff an exercise left out of statistics
// and records (lib/stats-exclude.js, R10); gear one pair of shoes or piece of kit (lib/gear.js, R13).
export const STAMPED_MAPS = ['balanceOverrides', 'loadKind', 'plates', 'dbLoad', 'dumbbells', 'stackWeights', 'stacks', 'exUnit', 'dayNotes', 'dayPhotos', 'exMerged', 'exGym', 'sessionTargets', 'exMedia', 'recoverySessions', 'gymNotes', 'journalFolders', 'dayForm', 'activities', 'foodLog', 'exGoals', 'vitals', 'periodGoals', 'exStatsOff', 'gear']

/** The copy with the later `_ts`; on a tie the first argument (callers pass local first). */
export const newerOf = (a, b) => ((b?._ts || 0) > (a?._ts || 0) ? b : a)

/**
 * Entries of `newer` in their order, then those of `older` whose key nothing in `newer` has.
 * Same key → `newer`'s entry. Duplicate keys within one list are dropped (first wins).
 */
export function unionById(newer = [], older = [], key = x => x?.id) {
  const seen = new Set()
  const out = []
  for (const x of [...list(newer), ...list(older)]) {
    const k = key(x)
    if (k == null) { out.push(x); continue }
    if (seen.has(k)) continue
    seen.add(k)
    out.push(x)
  }
  return out
}

/**
 * unionById for a list whose order the user set (routines): `newer`'s entries in their order, and
 * each entry only `older` has goes in right after its nearest earlier neighbour in `older` (at
 * the start when it has none there). Appending them sent a routine that one device put back
 * (Plan's Undo) to the end of the list whenever the other device's copy was the newer one.
 */
export function unionByNeighbours(newer = [], older = [], key = x => x?.id) {
  const out = unionById(newer, [], key)
  const at = new Set(out.map(key).filter(k => k != null))
  const keyless = []
  let prev = null
  for (const x of list(older)) {
    const k = key(x)
    if (k == null) { keyless.push(x); continue }
    if (!at.has(k)) {
      const i = prev == null ? -1 : out.findIndex(y => key(y) === prev)
      out.splice(i + 1, 0, x)
      at.add(k)
    }
    prev = k
  }
  return out.concat(keyless)
}

const workoutKey = w => (w?.id != null ? w.id : `${w?.d}|${w?.start}`)

/**
 * The photos and videos of a workout both copies have: `kept`'s list as it stands (its order,
 * its refs), then every ref of `other`'s list whose hash `kept` lacks. Whole-record merging lost a
 * photo added on one device whenever the other edited that workout's note, date or length, or
 * added a photo of its own, later — the other copy's version was kept, and with it its list.
 *
 * The price is the file's known limit, one field in: with no record of what was removed, a photo
 * taken off on one device inside the conflict window comes back from the other copy that still
 * lists it — a resurrected photo is one tap to remove again, a lost one is gone. A removal the
 * other device has already pulled sticks, since neither copy lists it any more. Refs are carried
 * as they are; readers normalise and cap (workoutMediaOf). Mutates and returns `kept`.
 */
export function mergeWorkoutMedia(kept, other) {
  if (!kept || typeof kept !== 'object') return kept
  const mine = list(kept.media)
  const theirs = list(other?.media)
  if (!theirs.length) return kept
  const hashOf = m => (m && typeof m === 'object' && typeof m.hash === 'string' ? m.hash : null)
  const seen = new Set(mine.map(hashOf).filter(Boolean))
  const extra = []
  for (const m of theirs) {
    const h = hashOf(m)
    if (!h || seen.has(h)) continue
    seen.add(h)
    extra.push(clone(m))
  }
  if (extra.length) kept.media = [...(Array.isArray(kept.media) ? kept.media : []), ...extra]
  return kept
}
const byDayStart = (a, b) => (a.d === b.d ? (a.start || 0) - (b.start || 0) : a.d < b.d ? -1 : 1)

/**
 * One entry per day; where both have a day, the one edited later (`t`); sorted by day. A day with
 * several weigh-ins (`ins`, lib/weigh-ins.js) joins both copies' readings instead, each reading
 * as edited last, and leaves out the ones either copy removed; `mode` (S.bwDaily) picks the day's
 * value from them.
 */
export function mergeBodyweight(a = [], b = [], mode = 'first') {
  const byDay = new Map()
  for (const e of [...list(a), ...list(b)]) {
    if (!e || e.d == null) continue
    const cur = byDay.get(e.d)
    // A weigh-in typed into openGym beats one read from the phone's health hub (`src`)
    // whichever is newer: the scale's reading is the fallback, never a correction of the user's own.
    if (!cur) byDay.set(e.d, e)
    else {
      const m = mergeDay(cur, e, mode)
      if (m) byDay.set(e.d, m); else byDay.delete(e.d)
    }
  }
  return [...byDay.values()].sort((x, y) => (x.d < y.d ? -1 : 1))
}

// The kept load per exercise. "The larger one wins" held while the app only ever raised it —
// but an assistance machine progresses downwards, so there the smaller number is the newer,
// harder setting and taking the larger would hand back the help the other device just dropped
// (issue #232). `beatsWeight` knows which way round each exercise runs; the date breaks a tie
// on an exercise where both sides moved in the same direction.
function mergeExWeights(n = {}, o = {}) {
  const out = { ...(o || {}), ...(n || {}) }
  for (const k of Object.keys(o || {})) {
    if (!(n && n[k] && o[k])) continue
    if (beatsWeight(k, o[k].w || 0, n[k].w || 0)) out[k] = o[k]
  }
  return out
}

// The kept load of an exercise that a kept workout edit touched (see mergeStates): the best set in
// the merged history, or an unaffected copy's kept load when that is better still — the other
// copy's may be the very typo the edit corrected. Candidates are the kept loads whose sources
// are still valid. Nothing left to read removes the key, as the edit itself did.
function correctedExWeight(id, workouts, candidates) {
  let best = null
  const consider = c => { if (c && c.w > 0 && (!best || beatsWeight(id, c.w, best.w))) best = c }
  for (const w of workouts) {
    for (const e of list(w?.entries)) if (e?.id === id) consider({ w: bestWeightForEntry(e), d: w.d })
  }
  for (const candidate of candidates) consider(candidate)
  return best
}

// The stored weight and day are the only way to match a kept load to a discarded workout.
// Keep the best active set or a confirmation that can still stand on its own.
export function repairReplacementLoads(state, discarded, sourcesFor = () => [state.exWeights]) {
  if (!state.exWeights) return
  const byExercise = new Map()
  for (const workout of discarded) {
    for (const entry of list(workout?.entries)) {
      if (entry?.id == null) continue
      const id = mergedInto(state, entry.id)
      if (!state.exWeights[id]) continue
      const w = bestWeightForEntry(entry)
      if (!(w > 0)) continue
      if (!byExercise.has(id)) byExercise.set(id, [])
      byExercise.get(id).push({ w, d: workout.d, originalId: entry.id })
    }
  }
  for (const [id, loads] of byExercise) {
    const cameFromDiscarded = kept => loads.some(({ w, d }) => kept?.w === w && (!kept.d || !d || kept.d === d))
    if (!cameFromDiscarded(state.exWeights[id])) continue
    const sourceIds = new Set([id, ...loads.map(load => load.originalId)])
    const candidates = sourcesFor(id).flatMap(src => [...sourceIds].map(key => src?.[key]))
      .filter(kept => kept && !cameFromDiscarded(kept))
    const kept = correctedExWeight(id, state.workouts, candidates)
    if (kept) state.exWeights[id] = clone(kept)
    else delete state.exWeights[id]
  }
}

/**
 * Stamps `_ts` on a saved workout changed after it was logged — its sets edited, moved to another
 * day or time, its length or its note corrected — the edit time mergeStates needs to keep the
 * version edited last, the way stampRoutines does for a plan. Without it the copy that was newer
 * as a whole decided: a phone that logged a weigh-in after the desktop corrected a workout brought
 * the uncorrected one back on the next conflict. Mutates and returns `w`.
 */
export function stampWorkout(w, now = Date.now()) {
  if (w && typeof w === 'object') w._ts = now
  return w
}

const stampOf = v => (v && typeof v === 'object' ? Number(v._ts) || 0 : 0)
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)

// ---- The Coach's history (`coach.chat`, `coach.log`, `coach.snapshots`) -----------------------
//
// `coach` is one setting to the stamps (`edited.coach`), so the copy that changed it last used to
// win it whole: a device that had sat on the Coach screen wrote one line into its older copy, and
// the other device's messages, log entries and Undo snapshots were gone (#779). These three lists
// only ever grow at the end, so they are joined instead: every entry of either copy once (by `id`,
// a snapshot by when it was taken and for which proposal), in the order they were written (`at`),
// and the newest few kept as lib/coach.js keeps them. The rest of `coach` (consent, profile,
// cadence) still comes from the copy that changed it last.
//
// An Undo takes a snapshot off the ring. Its log entry names the snapshot it used (`snap`, or for
// an older app the proposal it put back), and a snapshot so named never comes back from the copy
// that still holds it: that would offer the same Undo twice.
// The bounds of lib/coach.js (SNAPSHOT_MAX, LOG_MAX, CHAT_MAX, NAMESPACE_MAX), copied rather than
// imported: coach.js pulls in the plan code, the merge must not. sync-merge.test.js checks them.
export const COACH_CAPS = { chat: 40, log: 50, snapshots: 3 }
const COACH_NAMESPACE_MAX = 256 * 1024
export const snapshotKey = x => (isMap(x) ? (x.id != null ? String(x.id) : `${Number(x.at) || 0}|${x.proposalId ?? ''}`) : null)
const coachKey = { chat: x => (isMap(x) && x.id != null ? String(x.id) : null), log: x => (isMap(x) && x.id != null ? String(x.id) : null), snapshots: snapshotKey }

// `xs` then `ys`, each key once (first wins), in the order written: by `at`, and an entry without
// one where it stood after its predecessor. Keyless entries stay, from `xs` only.
function unionInTime(xs, ys, key) {
  const seen = new Set(), out = []
  let i = 0
  for (const [from, l] of [[0, list(xs)], [1, list(ys)]]) {
    let at = 0
    for (const x of l) {
      if (x == null) continue
      const k = key(x)
      if (Number(x?.at) > 0) at = Number(x.at)
      if (k == null) { if (!from) out.push({ x, at, from, i: i++ }); continue }
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ x, at, from, i: i++ })
    }
  }
  out.sort((a, b) => a.at - b.at || a.from - b.from || a.i - b.i)
  return out.map(e => e.x)
}

/**
 * The Coach namespace of two copies: `win`'s (the copy that changed it last), with its chat, log
 * and Undo snapshots joined with `other`'s (see above). Returns a new object, or `win` as it is
 * when either side has no namespace to join.
 */
export function mergeCoach(win, other) {
  if (!isMap(win) || !isMap(other)) return win === undefined ? win : clone(win)
  const out = clone(win)
  for (const f of ['chat', 'log', 'snapshots']) {
    if (!Array.isArray(win[f]) && !Array.isArray(other[f])) continue
    out[f] = clone(unionInTime(win[f], other[f], coachKey[f]))
  }
  // Snapshots an Undo on either side already used.
  const used = new Set(), byProposal = []
  for (const e of list(out.log)) {
    if (!isMap(e) || e.kind !== 'revert') continue
    if (e.snap != null) used.add(String(e.snap))
    else if (e.proposalId != null) byProposal.push(e)
  }
  if (out.snapshots) {
    out.snapshots = out.snapshots.filter(x => !used.has(snapshotKey(x)) &&
      !byProposal.some(e => x?.proposalId === e.proposalId && (Number(x?.at) || 0) <= (Number(e.at) || 0)))
  }
  for (const [f, max] of Object.entries(COACH_CAPS)) if (Array.isArray(out[f]) && out[f].length > max) out[f] = out[f].slice(-max)
  // The namespace's own size guard (lib/coach.js trim), the same oldest-first order.
  let guard = 0
  while (JSON.stringify(out).length > COACH_NAMESPACE_MAX && guard++ < 60) {
    if (list(out.chat).length > 8) out.chat.shift()
    else if (list(out.snapshots).length > 1) out.snapshots.shift()
    else if (list(out.log).length > 1) out.log.shift()
    else break
  }
  return out
}

// ---- Entries merged field by field ----------------------------------------------------------
//
// A workout, routine, custom exercise, equipment profile or gym card edited on two devices kept
// the version edited last as a whole: a set corrected from 100 to 110 on one device was reverted
// by a note added on the other, a routine's 3 sets turned 5 lost to a rename, a custom exercise's
// photo to a rename. Each edit now records, per field, when it changed it (`_f`, stampEntry), and
// the merge takes every field from the side that changed it last (mergeEntry). A field neither
// side stamped follows the version edited last, as before.
const ENTRY_META = new Set(['id', '_ts', '_f', '_u'])
const fieldTime = (x, k) => Number(x?._f?.[k]) || 0
const sameJSON = (x, y) => JSON.stringify(x) === JSON.stringify(y)

// ---- Undo ---------------------------------------------------------------------------------------
//
// An Undo that puts a field back exactly as it was before one change (a swipe's removal) is itself
// a change, stamped after the removal so it beats it on every device that already took the
// removal. But it also beat a change another device made to the same field before the removal
// and never saw: a set count edited offline in the routine whose exercise was swiped away and put
// back, a loop reordered offline while one routine was taken out of it and put back. The Undo
// meant "as if nothing happened", and that edit was lost.
//
// So such an Undo marks the field with what it undid: `[base, del, at]`, the field's stamp before
// the removal, the removal's stamp and the Undo's own (in an entry's `_u`, per field; in the
// copy's `undone`, per setting or plan day, as `edited` is). A merge then lets the other side's
// value win when its stamp falls strictly between `base` and `del`: a change made after the value
// the Undo put back, and before the removal it took back, which this device never saw. The value
// that wins is stamped just after the Undo, so every copy settles on it. A removal or edit seen
// after the removal (a stamp from `del` on) still loses to the Undo, as before.

// The marker of field `k` (`marks` is `_u` or `undone`) when it still describes the value stamped `at`.
const undoOf = (marks, k, at) => {
  const u = isMap(marks) ? marks[k] : null
  return Array.isArray(u) && u.length === 3 && at > 0 && Number(u[2]) === at ? u : null
}
// Between two stamps of one field, `x` (marked `ux`) and `y` (marked `uy`): which side's value
// stays ('x', 'y' or '' on a tie) and the stamp it carries. See above.
// An Undo and a change made on the removal can carry the same stamp when both clocks were lifted
// from the removal's (stampChange: one past the highest stamp). The Undo wins that tie, whichever
// copy is first: a first-wins tie kept a different value on each device, for good.
function undoPick(tx, ux, ty, uy) {
  if (tx > ty) return ux && ty > Number(ux[0]) && ty < Number(ux[1]) ? ['y', tx + 1] : ['x', tx]
  if (ty > tx) return uy && tx > Number(uy[0]) && tx < Number(uy[1]) ? ['x', ty + 1] : ['y', ty]
  return ux && !uy ? ['x', tx] : uy && !ux ? ['y', ty] : ['', tx]
}
// `marks` brought up to date with `stamps` after a change stamped `now`: a pending marker
// (`[base, del]`, set by the Undo itself) of a field this change stamped gets `now`; one whose field
// has moved on since is dropped. Returns the markers left, or null.
function settleMarks(marks, stamps, now) {
  if (!isMap(marks)) return null
  const out = {}
  for (const [k, m] of Object.entries(marks)) {
    if (!Array.isArray(m)) continue
    const at = Number(stamps?.[k]) || 0
    if (m.length === 2 && at === now) out[k] = [Number(m[0]) || 0, Number(m[1]) || 0, now]
    else if (m.length === 3 && at > 0 && Number(m[2]) === at) out[k] = m
  }
  return Object.keys(out).length ? out : null
}

/**
 * What an Undo needs to mark what it put back (see above), taken right after the change it may
 * undo: for every stamped setting or plan day that change moved, its stamp before and after, and
 * its value before. `before` and `after` are the copies around the change.
 */
export function undoMarks(before, after) {
  const eb = isMap(before?.edited) ? before.edited : {}, ea = isMap(after?.edited) ? after.edited : {}
  const out = {}
  for (const [k, at] of Object.entries(ea)) {
    if (Number(at) === Number(eb[k] || 0)) continue
    out[k] = [Number(eb[k]) || 0, Number(at) || 0, JSON.stringify(editedValue(before, k) ?? null)]
  }
  return out
}
const editedValue = (S, k) => {
  const dot = k.indexOf('.')
  return dot < 0 ? S?.[k] : (isMap(S?.[k.slice(0, dot)]) ? S[k.slice(0, dot)][k.slice(dot + 1)] : undefined)
}
/**
 * In an Undo's draft `s`, after it put things back: marks every setting and plan day of `marks`
 * (undoMarks) that is now exactly what it was before the change, and that nothing changed since.
 */
export function markUndone(s, marks) {
  if (!s || !isMap(marks)) return s
  const ed = isMap(s.edited) ? s.edited : {}
  for (const [k, [base, del, was]] of Object.entries(marks)) {
    if ((Number(ed[k]) || 0) !== del || JSON.stringify(editedValue(s, k) ?? null) !== was) continue
    s.undone = { ...(isMap(s.undone) ? s.undone : {}), [k]: [base, del] }
  }
  return s
}
/**
 * The same for one field `k` of an entry `x` in an Undo's draft: `base` and `del` are the field's
 * stamps before and after the change it undid. Only when nothing changed the field since.
 */
export function markEntryUndone(x, k, base, del) {
  if (!x || typeof x !== 'object' || !(del > 0) || fieldTime(x, k) !== del) return x
  x._u = { ...(isMap(x._u) ? x._u : {}), [k]: [Number(base) || 0, del] }
  return x
}

/**
 * Stamps `x`, the new version of an entry whose previous version is `old`, as edited at `now`:
 * its `_ts`, and in `_f` every field that differs from `old`. A new entry gets its `_ts` only.
 * Mutates and returns `x`.
 */
export function stampEntry(old, x, now) {
  if (!x || typeof x !== 'object') return x
  x._ts = now
  if (!old || typeof old !== 'object') return x
  const f = isMap(old._f) ? { ...old._f } : {}
  for (const k of new Set([...Object.keys(old), ...Object.keys(x)])) {
    if (ENTRY_META.has(k)) continue
    if ((k in old) !== (k in x) || !sameJSON(old[k], x[k])) f[k] = now
  }
  if (Object.keys(f).length) x._f = f; else delete x._f
  const u = settleMarks(x._u, f, now)
  if (u) x._u = u; else delete x._u
  return x
}

/**
 * Two versions of one entry: the version edited last (`_ts`; `a` on a tie), with every field the
 * other side changed later (`_f`) taken from that side, removal included. Returns a new object.
 */
export function mergeEntry(a, b) {
  const [n, o] = (Number(b?._ts) || 0) > (Number(a?._ts) || 0) ? [b, a] : [a, b]
  const out = clone(n)
  const f = { ...(isMap(o._f) ? o._f : {}) }
  for (const [k, v] of Object.entries(isMap(n._f) ? n._f : {})) if (!((Number(f[k]) || 0) > (Number(v) || 0))) f[k] = v
  const u = {}
  let bumped = 0
  for (const k of new Set([...Object.keys(n), ...Object.keys(o), ...Object.keys(f)])) {
    if (ENTRY_META.has(k)) continue
    if (!(k in n) && k in o && !Object.hasOwn(n._f || {}, k)) out[k] = clone(o[k])
    const tn = fieldTime(n, k), to = fieldTime(o, k)
    const [side, at] = undoPick(tn, undoOf(n._u, k, tn), to, undoOf(o._u, k, to))
    if (side === 'y') { if (k in o) out[k] = clone(o[k]); else delete out[k] }
    if (at > Math.max(tn, to)) { f[k] = at; bumped = Math.max(bumped, at) }
    const kept = side === 'y' ? undoOf(o._u, k, at) : side === 'x' ? undoOf(n._u, k, at) : undoOf(n._u, k, at) || undoOf(o._u, k, at)
    if (kept) u[k] = clone(kept)
  }
  if (Object.keys(f).length) out._f = f; else delete out._f
  if (Object.keys(u).length) out._u = u; else delete out._u
  const ts = Math.max(Number(a?._ts) || 0, Number(b?._ts) || 0, bumped)
  if (ts) out._ts = ts
  return out
}

/**
 * A settings map whose entries carry their own edit time (`{ …, _ts }`), such as the Structural
 * Balance overrides or the plate-loading choices: every key of either side, and of a key both have, the entry set last — the
 * same rule a routine follows. Taking the newer copy's entry lost a choice made on one device
 * whenever the other had since logged a set; a plain key union brought a cleared entry back
 * from the side that still had it. So a clear is written as a stamped entry, not a delete, and
 * wins like any other edit. On a tie, or with `prefer`, the newer (preferred) side's entry stays.
 */
export function mergeStampedMap(newer, older, prefer) {
  const n = isMap(newer) ? newer : {}
  const o = isMap(older) ? older : {}
  const out = { ...o, ...n }
  if (!prefer) for (const k of Object.keys(o)) if (k in n && stampOf(o[k]) > stampOf(n[k])) out[k] = o[k]
  return out
}

const unitOf = S => (S?.unit === 'lb' ? 'lb' : 'kg')
const unitStamp = S => Number(S?.unitSet?.at) || 0

/**
 * `follow` in the unit of `lead`: converted, or only relabelled when `lead`'s last switch kept the
 * numbers (see the file's header). Returns `follow` itself when the units already agree.
 */
export function inUnitOf(follow, lead) {
  const to = unitOf(lead)
  if (!follow || unitOf(follow) === to) return follow
  if (lead?.unitSet?.convert === false) return { ...follow, unit: to }
  return convertStateUnit({ ...follow, unit: unitOf(follow) }, to)
}

/** When the entries of a copy were made — what sinceReset holds against a reset without ids. */
const workoutTime = w => Number(w?._ts) || Number(w?.end) || Number(w?.start) || 0

// What a reset records of the entries it wiped (resetIds), by field: how an entry is named.
const bodyweightKey = e => `${e?.d}|${e?.t ?? ''}`
const RESET_LISTS = {
  workouts: workoutKey, routines: x => x?.id, customEx: x => x?.id, bodyweight: bodyweightKey,
  measurements: bodyweightKey, gymCards: x => x?.id, equipProfiles: x => x?.id, favEx: x => x,
}
const RESET_MAPS = ['exNotes', 'barWeights', 'exAliases', 'exShownName', 'programmes', ...STAMPED_MAPS]
// The replacement maps (lib/replacement-lineage.js) name workouts that are no longer in the
// history: the original a replacement replaced, and the versions a conflict record holds. A
// reset wipes those as well, so their names are recorded and filtered like the other names.
const RESET_REPLACEMENT = ['replaceLineage', 'replaceConflicts']
/** An entry's name in resetIds: a workout's id (or day and start), a weigh-in's day and time, … */
export const entryKey = (field, x) => String(RESET_LISTS[field](x))
// Per field, the most names a reset keeps — far more workouts than anyone logs, and a bound on
// the document all the same. Past it the oldest names go first.
export const RESET_ID_MAX = 20000
const capIds = xs => (xs.length > RESET_ID_MAX ? xs.slice(xs.length - RESET_ID_MAX) : xs)

/** Every field's names from `a` then `b`, each once, capped (see RESET_ID_MAX). */
export function mergeResetIds(a, b) {
  const out = {}
  for (const f of [...Object.keys(RESET_LISTS), ...RESET_MAPS, ...OPTIONAL_COLLECTIONS, ...RESET_REPLACEMENT]) {
    const xs = [...new Set([...list(a?.[f]), ...list(b?.[f])].filter(k => k != null).map(String))]
    if (xs.length) out[f] = OPTIONAL_COLLECTIONS.includes(f) ? xs : capIds(xs)
  }
  return out
}

/** The names of every entry the given copies hold — what a reset wipes (see the file's header). */
export function resetIdsOf(...copies) {
  let out = {}
  for (const S of copies) {
    if (!S || typeof S !== 'object') continue
    const one = {}
    for (const [f, key] of Object.entries(RESET_LISTS)) one[f] = list(S[f]).filter(x => x != null).map(key)
    for (const f of OPTIONAL_COLLECTIONS) if (Array.isArray(S[f])) one[f] = optionalRows(S[f]).map(x => x.id)
    for (const f of RESET_MAPS) one[f] = Object.keys(isMap(S[f]) ? S[f] : {})
    // The replacement maps: the claim of every replacement, and the original and the versions of
    // every conflict record. They name workouts that are no longer in the history, so they are
    // named here too — a reset that does not name them leaves a conflict about a gone session
    // standing, and that conflict brings the session back.
    one.replaceLineage = isMap(S.replaceLineage) ? Object.keys(S.replaceLineage) : []
    one.replaceConflicts = conflictKeysOf(S)
    out = mergeResetIds(out, one)
  }
  return out
}

/** The names a copy's conflict records carry: the original each is about, and its versions. */
function conflictKeysOf(S) {
  const out = []
  for (const [target, rec] of Object.entries(isMap(S?.replaceConflicts) ? S.replaceConflicts : {})) {
    out.push(target)
    for (const v of list(rec?.versions)) if (v?.key != null) out.push(String(v.key))
  }
  return out
}

/**
 * What a copy that has not seen a reset still contributes after it (see the file's header): with
 * the reset's `ids`, everything but the entries it wiped; without (a reset from before ids were
 * kept), only the entries made after `at`. The kept loads are those of the workouts that remain.
 */
export function sinceReset(S, at, ids) {
  const out = clone(S)
  // Archived versions and claims name workouts that may still be live on another device.
  const deletedWorkoutIds = new Set(['workouts', ...RESET_REPLACEMENT].flatMap(f => list(ids?.[f])).map(String))
  if (ids && typeof ids === 'object') {
    for (const [f, key] of Object.entries({ ...RESET_LISTS, ...Object.fromEntries(OPTIONAL_COLLECTIONS.map(k => [k, x => x?.id])) })) {
      const gone = f === 'workouts' ? deletedWorkoutIds : new Set(list(ids[f]).map(String))
      if (Array.isArray(S[f])) out[f] = clone(S[f].filter(x => x == null || !gone.has(String(key(x)))))
    }
    for (const f of RESET_MAPS) {
      const gone = new Set(list(ids[f]).map(String))
      if (isMap(S[f])) out[f] = clone(Object.fromEntries(Object.entries(S[f]).filter(([k]) => !gone.has(k))))
    }
  } else {
    const after = v => (Number(v) || 0) > at
    out.workouts = list(S.workouts).filter(w => w && after(workoutTime(w)))
    out.routines = list(S.routines).filter(r => r && after(r._ts))
    out.customEx = list(S.customEx).filter(c => c && after(c._ts))
    out.bodyweight = list(S.bodyweight).filter(e => e && after(e.t))
    out.measurements = list(S.measurements).filter(e => e && after(e.t))
    // No time of their own: taken for what they were before the reset, which cleared them.
    out.equipProfiles = []
    out.gymCards = []
    out.favEx = []
    out.exNotes = {}
    out.exAliases = {}
    out.exShownName = {}
    out.programmes = {}
    out.barWeights = {}
    for (const f of STAMPED_MAPS) {
      out[f] = Object.fromEntries(Object.entries(isMap(S[f]) ? S[f] : {}).filter(([, v]) => after(stampOf(v))))
    }
  }
  // The replacement lineage and the conflict records go with what the reset wiped: a claim
  // about a workout that is gone says nothing, and a conflict about one cannot be reconciled.
  if (ids && typeof ids === 'object') {
    if (isMap(out.replaceLineage)) {
      out.replaceLineage = clone(Object.fromEntries(Object.entries(out.replaceLineage).filter(([k]) => !deletedWorkoutIds.has(k))))
    }
    if (isMap(out.replaceConflicts)) {
      // The reset names the versions it knew: those go, and the record stays for whatever it
      // never saw. Dropping the whole record because it knew the original, or one version of
      // it, took with it the workouts a device logged after the reset, which nothing brings
      // back (review of PR #269).
      const kept = {}
      for (const [k, rec] of Object.entries(out.replaceConflicts)) {
        const versions = list(rec?.versions).filter(v => !deletedWorkoutIds.has(String(v?.key)))
        if (!versions.length) continue
        const next = { ...rec, versions }
        // A choice the reset wiped cannot stand: the version it named is gone.
        if (next.kept != null && !versions.some(v => String(v?.key) === String(next.kept))) {
          delete next.kept
          delete next.resolvedAt
        }
        kept[k] = next
      }
      out.replaceConflicts = kept
    }
  } else {
    const after = v => (Number(v) || 0) > at
    if (isMap(out.replaceLineage)) {
      out.replaceLineage = clone(Object.fromEntries(Object.entries(out.replaceLineage).filter(([, c]) => after(c?.at))))
    }
    if (isMap(out.replaceConflicts)) {
      out.replaceConflicts = clone(Object.fromEntries(Object.entries(out.replaceConflicts).filter(([, rec]) => after(rec?.at))))
    }
  }
  const ex = {}
  for (const w of out.workouts) {
    for (const e of list(w.entries)) {
      if (e?.id == null) continue
      const wt = bestWeightForEntry(e)
      if (wt > 0 && (!ex[e.id] || beatsWeight(e.id, wt, ex[e.id].w))) ex[e.id] = { w: wt, d: w.d }
    }
  }
  out.exWeights = ex
  // The Coach's history is joined, not replaced (mergeCoach), so what this copy said to the Coach
  // before the reset goes here: only lines, log entries and snapshots from after it stay.
  if (isMap(out.coach)) {
    for (const f of ['chat', 'log', 'snapshots']) {
      if (Array.isArray(out.coach[f])) out.coach[f] = out.coach[f].filter(x => (Number(x?.at) || 0) > at)
    }
  }
  // The reset copy's settings, plan and unit win whatever this copy's own stamps say (the file's
  // header): stamps from before the reset would otherwise outrank the fresh profile's defaults,
  // a unit switch made long ago would bring the old unit back over the reset's.
  delete out.edited
  delete out.undone
  delete out.unitSet
  return out
}

// ---- Deletions (`deleted`) ------------------------------------------------------------------
//
//   S.deleted = { workouts: { <key>: at }, routines: {…}, customEx, bodyweight, gymCards,
//                 equipProfiles, favEx }
//
// A positive `at` is when the entry was removed on some device; a negative one (-at) is when it
// was added back after such a removal (a favourite starred again). The store writes them on every
// change (stampDeletions, useStore update) and the merge honours them (applyDeletions): a removal
// beats any copy of the entry edited before it, so a device that was offline for a week no longer
// brings back the workout, routine or custom exercise deleted meanwhile. An edit made after the
// removal (the entry's own `_ts`, a weigh-in's `t`) keeps it, as does an add-back stamped later.
const DEL_LISTS = {
  workouts: workoutKey, routines: x => x?.id, customEx: x => x?.id, bodyweight: e => e?.d,
  measurements: e => e?.d, gymCards: x => x?.id, equipProfiles: x => x?.id, favEx: x => x,
}
// When an entry was last edited, to hold against a removal. Entries with no time of their own
// (favourites, and cards and profiles saved before they were stamped) count as older than any
// removal.
const DEL_TIME = {
  workouts: workoutTime, routines: x => Number(x?._ts) || 0, customEx: x => Number(x?._ts) || 0,
  bodyweight: e => Number(e?.t) || 0, measurements: e => Number(e?.t) || 0,
  gymCards: x => Number(x?._ts) || 0, equipProfiles: x => Number(x?._ts) || 0,
}
// Per field, the most stamps kept; past it the oldest go first.
export const DELETED_MAX = 5000
const capStamps = m => {
  const ks = Object.keys(m)
  if (ks.length <= DELETED_MAX) return m
  ks.sort((x, y) => Math.abs(m[x]) - Math.abs(m[y]))
  for (const k of ks.slice(0, ks.length - DELETED_MAX)) delete m[k]
  return m
}

// A reading removed with its whole day, in `deleted.bodyweight`: `day#id`, which no day is ever
// named. The day's own stamp turns into an add-back when the day is logged again; this one stays,
// until the reading itself comes back (docs/dev/WEIGH_IN_ADOPTION.md).
const readingKey = (d, id) => `${d}#${id}`
const pos = v => Math.max(0, Number(v) || 0)

/**
 * `days` without the readings `deleted` says went with their day and were not edited since.
 * The record stays in `deleted` alone, where Undo and a restored backup can reverse it. Returns
 * new days; a day left without a reading is dropped.
 */
export function dropRemovedReadings(days, deleted, mode = 'first') {
  const m = deleted?.bodyweight
  if (!isMap(m)) return list(days)
  const removed = (d, r) => { const at = pos(m[readingKey(d, r?.id)]); return at > 0 && at >= (Number(r?.t) || 0) }
  return list(days).map(e => {
    if (!isMap(e) || !Array.isArray(e.ins) || !e.ins.some(r => removed(e.d, r))) return e
    // An edit by an older app is taken in first: the day's mirror may name a reading that goes,
    // and must not be read as such an edit once it is gone.
    const day = absorbLegacyEdit(clone(e), mode)
    day.ins = day.ins.filter(r => !removed(day.d, r))
    return settleDay(day, mode, { absorb: false })
  }).filter(e => e != null)
}

/**
 * A guest copy's weigh-ins taken into an account at sign-in, by the rules in
 * docs/dev/WEIGH_IN_ADOPTION.md: reading by reading, never day against day. `guest` is in the
 * account's unit already. Returns the account's days with what was added, the dates that
 * changed (what the sign-in question counts), and the add-back stamps for dates the account had
 * removed whole and that came back.
 */
export function adoptWeighIns(account, guest) {
  const mode = dailyModeOf(account)
  const S = { bwDaily: account?.bwDaily, bodyweight: clone(list(account?.bodyweight).filter(e => e && e.d != null)) }
  const del = isMap(account?.deleted?.bodyweight) ? account.deleted.bodyweight : {}
  const recorded = new Set(Object.keys(del).filter(k => k.includes('#')).map(k => k.slice(0, k.indexOf('#'))))
  const had = new Set(S.bodyweight.map(e => e.d))
  const changed = new Set()
  for (const e0 of list(guest?.bodyweight)) {
    if (!isMap(e0) || e0.d == null) continue
    const d = e0.d
    const dayAt = pos(del[d])
    const i = S.bodyweight.findIndex(b => b.d === d)
    const mine = i >= 0 ? S.bodyweight[i] : null
    // Two days from before readings existed: the rule they always had (mergeDay), and a change
    // only when the weight is another.
    if (!Array.isArray(e0.ins) && !(mine && Array.isArray(mine.ins))) {
      if (!mine) {
        if (dayAt > 0 && dayAt >= (Number(e0.t) || 0)) continue
        if (!(Number(e0.w) > 0)) continue
        S.bodyweight.push(clone(e0)); changed.add(d)
      } else if (mergeDay(mine, e0, mode) === e0) {
        if (Number(e0.w) !== Number(mine.w)) changed.add(d)
        S.bodyweight[i] = clone(e0)
      }
      continue
    }
    // A date the account removed whole before per-reading records existed: the guest day comes
    // in only if it was touched after that.
    if (!mine && dayAt > 0 && !recorded.has(d) && dayAt >= (Number(e0.t) || 0)) continue
    const e = absorbLegacyEdit(clone(e0), dailyModeOf(guest))
    for (const r of readingsOf(e)) {
      const cur = S.bodyweight.find(b => b.d === d)
      const gone = Math.max(pos(cur?.gone?.[r.id]), pos(del[readingKey(d, r.id)]))
      if (gone > 0 && gone >= (Number(r.t) || 0)) continue
      if (putReading(S, d, r, mode)) changed.add(d)
    }
  }
  S.bodyweight.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0))
  const back = {}
  for (const d of changed) if (!had.has(d) && pos(del[d]) > 0) back[d] = -(pos(del[d]) + 1)
  return { bodyweight: S.bodyweight, changed, back }
}

/**
 * Records in `next.deleted` every entry `prev` had and `next` no longer has, at `now`, and marks
 * as added back (`-now`) any entry `next` brought in again whose removal was on record (and any
 * favourite starred). Mutates and returns `next`; adds no `deleted` when there is nothing to record.
 */
export function stampDeletions(prev, next, now = Date.now()) {
  if (!next || typeof next !== 'object') return next
  const del = isMap(next.deleted) ? next.deleted : {}
  let touched = false
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const before = list(prev?.[f]), after = list(next[f])
    if (before === after) continue
    const have = new Set(after.filter(x => x != null).map(x => String(key(x))))
    const m = isMap(del[f]) ? del[f] : {}
    let changed = false
    const time = DEL_TIME[f] || (() => 0)
    for (const x of before) {
      if (x == null) continue
      const k = String(key(x))
      // Never stamped before the entry's own time: a removal is always after what it removed,
      // whatever this device's clock says (stampChange).
      if (!have.has(k)) {
        m[k] = Math.max(now, time(x) + 1); changed = true
        // The readings went with their day, and so did the ones removed from it before.
        if (f === 'bodyweight' && Array.isArray(x.ins)) {
          for (const r of readingsOf(x)) m[readingKey(k, r.id)] = m[k]
          for (const [id, at] of Object.entries(isMap(x.gone) ? x.gone : {})) {
            const rk = readingKey(k, id)
            if (pos(at) > 0 && !(Math.abs(Number(m[rk]) || 0) >= pos(at))) m[rk] = pos(at)
          }
        }
      }
    }
    // Added back: only a key this change brought in, not every key the copy merely still holds.
    // A copy keeps an entry whose removal it has on record when that entry was edited after the
    // removal (applyDeletions); re-stamping it as added back on any unrelated change made the
    // stale copy outrank a later removal from another device, and the entry came back everywhere.
    // A favourite has no edit time of its own, so a star is always stamped: a device that never
    // saw the earlier unstar must still win against it with the star it set later.
    const had = new Set(before.filter(x => x != null).map(x => String(key(x))))
    for (const k of have) {
      if (had.has(k)) continue
      if (k in m ? m[k] > 0 : f === 'favEx') { m[k] = -now; changed = true }
    }
    // A reading back on its date (Undo, logged again under its id, imported again), whether the
    // day is new or was there: its own record is reversed too.
    if (f === 'bodyweight' && Object.keys(m).some(k => k.includes('#'))) {
      const was = new Map(before.filter(x => x != null).map(x => [String(key(x)), new Set(readingsOf(x).map(r => r.id))]))
      for (const x of after) {
        if (x == null || !Array.isArray(x.ins)) continue
        const k = String(key(x)), old = was.get(k)
        for (const r of readingsOf(x)) {
          const rk = readingKey(k, r.id)
          if (m[rk] > 0 && !(old && old.has(r.id))) { m[rk] = -now; changed = true }
        }
      }
    }
    if (changed) { del[f] = capStamps(m); touched = true }
  }
  if (touched) next.deleted = del
  return next
}

// Whether removal record `v` replaces `cur`: the later stamp, and on a tie the add-back.
const laterDel = (v, cur) => {
  const x = Number(v) || 0, y = Number(cur) || 0
  return Math.abs(x) > Math.abs(y) || (Math.abs(x) === Math.abs(y) && x < y)
}
// A record of removals from a collection this version does not know (a later app's) is kept as
// stored and merged the same way, the later stamp per entry. Dropped, a server or an app one
// release behind lost the later app's removals and the rows came back (hydrationEntries did, before
// this version knew it). Nothing here reads such a map, so it hides no row of a collection this
// version knows. Only plain names, finite non-zero stamps (an add-back is negative) and the bound
// the known records have are kept, and at most UNKNOWN_DELETED_MAX such maps.
const UNKNOWN_DELETED = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
export const UNKNOWN_DELETED_MAX = 64
const delStamp = v => typeof v === 'number' && Number.isFinite(v) && v !== 0
/** Both copies' records of removals: per entry, the later stamp. */
export function mergeDeletions(a, b) {
  const out = {}, later = {}
  const known = [...Object.keys(DEL_LISTS), ...OPTIONAL_COLLECTIONS]
  const unknown = [...new Set([...Object.keys(isMap(a) ? a : {}), ...Object.keys(isMap(b) ? b : {})])]
    .filter(f => !known.includes(f) && UNKNOWN_DELETED.test(f) && (isMap(a?.[f]) || isMap(b?.[f]))).sort().slice(0, UNKNOWN_DELETED_MAX)
  for (const f of unknown) {
    const m = {}
    for (const side of [a?.[f], b?.[f]]) {
      if (!isMap(side)) continue
      for (const [k, v] of Object.entries(side)) if (optionalKey(k) && delStamp(v) && (!(k in m) || laterDel(v, m[k]))) m[k] = v
    }
    if (Object.keys(m).length) later[f] = capStamps(m)
  }
  for (const f of known) {
    const x = isMap(a?.[f]) ? a[f] : {}, y = isMap(b?.[f]) ? b[f] : {}
    const m = { ...x }
    // On equal stamps the add-back (negative) wins, whichever copy is first: two devices whose
    // clocks were lifted from the same stamp can record an Undo and a removal at the same time,
    // and a first-wins tie kept a different record on each side (QA 2026-10-06).
    for (const [k, v] of Object.entries(y)) if (!(k in m) || laterDel(v, m[k])) m[k] = v
    if (Object.keys(m).length) out[f] = OPTIONAL_COLLECTIONS.includes(f) ? m : capStamps(m)
  }
  Object.assign(out, later)
  return Object.keys(out).length ? out : null
}

/**
 * `S` without the entries `deleted` says were removed after they were last edited. Returns the
 * removed workouts too (their kept loads need a second look). Mutates `S`.
 */
function applyDeletions(S, deleted) {
  const gone = []
  if (!deleted) return gone
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const m = deleted[f]
    if (!isMap(m) || !Array.isArray(S[f])) continue
    const time = DEL_TIME[f] || (() => 0)
    S[f] = S[f].filter(x => {
      if (x == null) return true
      const at = Number(m[String(key(x))]) || 0
      const drop = at > 0 && at >= time(x)
      if (drop && f === 'workouts') gone.push(x)
      return !drop
    })
  }
  return gone
}

// ---- Edit stamps (`edited`) -----------------------------------------------------------------
//
//   S.edited = { restSec: at, queue: at, rotation: at, 'week.3': at, 'dayPlan.2026-10-08': at, … }
//
// When each setting, and each day of the plan, was last changed on some device. The store writes
// them on every change (stampEdits, useStore update) and the merge takes each one from the copy
// that changed it last (applyEdits) rather than the whole lot from the copy that changed anything
// last: Wednesday set on an offline phone survives the weigh-in the desktop logged meanwhile, and
// a rotation pass refilled on the phone survives a setting flipped on the desktop. Fields with a
// merge of their own are not stamped here; a field nobody stamped follows the newer copy, as before.
// Optional records retain their field evidence even while deleted. Consumers MUST use
// visibleOptionalEntries, not read these arrays directly. See DATA_CONTRACTS.md.
// nutritionFoods (lib/nutrition/foods.js): saved favourites and recipes, merged like the diary.
export const OPTIONAL_COLLECTIONS = ['nutritionEntries', 'importedActivities', 'providerLinks', 'hydrationEntries', 'nutritionFoods']
const optionalKey = k => !['__proto__', 'constructor', 'prototype'].includes(k)
const optionalTime = v => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
const optionalRows = xs => list(xs).filter(x => isMap(x) && typeof x.id === 'string' && x.id.length > 0 && optionalKey(x.id))
// Stable JSON order breaks equal-stamp conflicts without a new clock or device-id field.
const optionalJSON = v => JSON.stringify(v, (_k, x) => isMap(x)
  ? Object.fromEntries(Object.keys(x).sort().filter(optionalKey).map(k => [k, x[k]])) : x)
function optionalRecord(x) {
  const out = { id: x.id }, f = {}
  for (const k of [...new Set([...Object.keys(x), ...Object.keys(isMap(x._f) ? x._f : {})])].sort()) {
    if (ENTRY_META.has(k) || !optionalKey(k)) continue
    if (Object.hasOwn(x, k)) out[k] = clone(x[k])
    f[k] = Object.hasOwn(x._f || {}, k) ? optionalTime(x._f[k]) : optionalTime(x._ts)
  }
  out._ts = optionalTime(x._ts)
  for (const at of Object.values(f)) out._ts = Math.max(out._ts, at)
  if (Object.keys(f).length) out._f = f
  return out
}

const amountFields = ['amountG', 'amountMl', 'serving']
// A cleared or partly cleared portion is still a portion: its members move together.
// A recipe's yield (servings, ingredients, cooked total) is one portion too: its members depend on
// each other, and a merge field by field made a recipe nobody wrote (lib/nutrition/foods.js).
// A saved food is either a favourite (the amount fields) or a recipe (these), so one group holds both.
const foodFields = [...amountFields, 'servings', 'ingredients', 'preparedTotal']
function amountGroup(x, fields = amountFields) {
  const group = {}
  for (const key of fields) if (Object.hasOwn(x, key)) group[key] = clone(x[key])
  return group
}
function settleAmountGroup(a, b, out, fields = amountFields) {
  // Settle every pair of known-schema rows as whole portions: coherent, cleared or malformed.
  // Any exception lets the field merge mix members of different copies, and then the result
  // depends on which device synced first. The newest portion wins whole; a malformed portion is
  // kept as it is only while it is the newest, and is never repaired field by field.
  // Omitted/zero versions share this shape. Two unknown versions retain ordinary field merge.
  const known = x => x.schemaVersion === 1 || x.schemaVersion === 0 || x.schemaVersion === undefined
  const knownA = known(a), knownB = known(b)
  if (!knownA || !knownB) {
    if (knownA === knownB) return
    // An older writer cannot migrate a future portion, and a newer one must not be mixed with
    // it. The newest copy wins whole, with its schema, fields and clocks, so replaying an old
    // quantity cannot hide a later future edit and a restored backup (stamped now) still lands.
    // A tie keeps the future copy.
    const portionClock = row => Math.max(...['schemaVersion', ...fields].map(key => optionalTime(row._f?.[key])))
    const future = knownA ? b : a, current = knownA ? a : b
    const take = portionClock(current) > portionClock(future) ? current : future
    for (const key of ['schemaVersion', ...fields]) {
      if (Object.hasOwn(take, key)) out[key] = clone(take[key])
      else delete out[key]
      if (Object.hasOwn(take._f || {}, key)) out._f[key] = take._f[key]
      else delete out._f[key]
    }
    return
  }
  // A change or removal of any member dates the whole portion, including after
  // earlier merges. Keeping the maximum makes this choice independent of grouping.
  const clock = row => Math.max(...fields.map(key => optionalTime(row._f?.[key])))
  const ta = clock(a), tb = clock(b)
  const ga = amountGroup(a, fields), gb = amountGroup(b, fields)
  const take = ta > tb ? ga : tb > ta ? gb : optionalJSON(ga) >= optionalJSON(gb) ? ga : gb
  for (const key of fields) delete out[key]
  Object.assign(out, take)
}

/** Deterministic id union using the existing per-field stamp map. Missing wins a tie. */
export function mergeOptionalEntries(a, b, key = 'nutritionEntries') {
  const byId = new Map()
  for (const raw of [...optionalRows(a), ...optionalRows(b)]) {
    const x = optionalRecord(raw), old = byId.get(x.id)
    if (!old) { byId.set(x.id, x); continue }
    const f = mergeEdits(old._f, x._f) || {}, out = { id: x.id }
    // mergeEdits treats absent and zero alike; legacy records still need their zero clocks.
    for (const k of [...Object.keys(old._f || {}), ...Object.keys(x._f || {})]) if (!Object.hasOwn(f, k)) f[k] = 0
    for (const k of Object.keys(f).sort()) {
      const ta = optionalTime(old._f?.[k]), tb = optionalTime(x._f?.[k])
      const hasA = Object.hasOwn(old, k), hasB = Object.hasOwn(x, k)
      const take = ta > tb ? old : tb > ta ? x : !hasA ? (ta > 0 ? old : x) : !hasB ? (tb > 0 ? x : old)
        : optionalJSON(old[k]) >= optionalJSON(x[k]) ? old : x
      if (Object.hasOwn(take, k)) out[k] = clone(take[k])
    }
    out._ts = Math.max(old._ts, x._ts)
    if (Object.keys(f).length) out._f = f
    // A favourite's portion is a diary portion, and a recipe's yield is one too: each moves whole.
    if (key === 'nutritionEntries') settleAmountGroup(old, x, out)
    else if (key === 'nutritionFoods') settleAmountGroup(old, x, out, foodFields)
    byId.set(x.id, out)
  }
  return [...byId.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** Visible data only; retained records and positive deletion stamps are backup/sync evidence. */
export function visibleOptionalEntries(S, key) {
  if (!OPTIONAL_COLLECTIONS.includes(key)) return []
  return optionalRows(S?.[key]).filter(x => !(Number(S?.deleted?.[key]?.[x.id]) > 0))
}

/** Merge only registered optional collections into an existing result. Legacy fields untouched. */
export function mergeOptionalCollections(a, b, out, { prefer } = {}) {
  const del = mergeDeletions(a?.deleted, b?.deleted)
  for (const key of OPTIONAL_COLLECTIONS) {
    const has = Object.hasOwn(a || {}, key) || Object.hasOwn(b || {}, key)
    const gone = { ...(del?.[key] || {}) }
    const preferred = prefer === 'a' ? a : prefer === 'b' ? b : null
    const owned = new Set(optionalRows(preferred?.[key]).map(x => x.id))
    // Guest removal/reset history cannot erase a preferred account's existing record.
    for (const id of owned) {
      if (Object.hasOwn(preferred?.deleted?.[key] || {}, id)) gone[id] = preferred.deleted[key][id]
      else delete gone[id]
    }
    // A reset supplies ids, not wall-clock guesses. Legacy resets have only their time.
    for (const [reset, other] of [[a, b], [b, a]]) {
      const at = optionalTime(reset?.resetAt)
      const otherAt = optionalTime(other?.resetAt)
      if (!at || at < otherAt || (at === otherAt && !isMap(reset.resetIds))) continue
      const ids = isMap(reset.resetIds) ? list(reset.resetIds[key]) : optionalRows(other?.[key]).filter(x => optionalTime(x._ts) <= at).map(x => x.id)
      for (const id of ids) if (typeof id === 'string' && optionalKey(id) && !(preferred && reset !== preferred && owned.has(id)) && Math.abs(Number(gone[id]) || 0) < at) gone[id] = at
    }
    if (has) {
      let rows = mergeOptionalEntries(a?.[key], b?.[key], key)
      if (prefer) {
        const preferred = new Map(optionalRows((prefer === 'a' ? a : b)?.[key]).map(x => [x.id, optionalRecord(x)]))
        rows = rows.map(x => preferred.get(x.id) || x)
      }
      out[key] = rows
    }
    if (Object.keys(gone).length) out.deleted = { ...(out.deleted || {}), [key]: gone }
    else if (out.deleted && Object.hasOwn(out.deleted, key)) {
      out.deleted = { ...out.deleted }; delete out.deleted[key]
      if (!Object.keys(out.deleted).length) delete out.deleted
    }
  }
  return out
}

/**
 * Store edits and unstamped API edits use stampEntry; physical removal becomes a tombstone.
 *
 * With `ownClocks` (the store's own changes, stampChange), a row this copy never held keeps the
 * field clocks it was made with, none later than `now`: a row whose id is drawn from what it is
 * (lib/coach-meal.js, the same Coach card confirmed on two devices) is made again by a device
 * that has not seen it yet, and stamped `now` there, its first values undid every edit made to
 * it in between. A field without a clock of its own takes `now`, as before.
 */
export function stampOptionalCollections(prev, next, now, { ownClocks = false } = {}) {
  for (const key of OPTIONAL_COLLECTIONS) {
    if (!Object.hasOwn(prev || {}, key) && !Object.hasOwn(next, key)) continue
    const before = new Map(optionalRows(prev?.[key]).map(x => [x.id, x]))
    const identified = new Set(optionalRows(next[key]))
    const rows = list(next[key]).map(raw => {
      if (!identified.has(raw)) return raw // Unrelated edits do not discard opaque retained elements.
      const x = clone(raw), old = before.get(x.id)
      const data = v => Object.fromEntries(Object.entries(v || {}).filter(([k]) => !ENTRY_META.has(k)))
      if (!old || optionalJSON(data(old)) !== optionalJSON(data(x))) {
        stampEntry(old ? optionalRecord(old) : null, x, now)
        // Initial values also need individual clocks: later edits must not re-date them.
        const own = ownClocks && isMap(raw._f) ? raw._f : null
        if (!old) x._f = Object.fromEntries(Object.keys(x).filter(k => !ENTRY_META.has(k) && optionalKey(k)).map(k => [k, Math.min(optionalTime(own?.[k]) || now, now)]))
      } else {
        // An identical old/partial-stamp payload is not a new edit. Keep known field clocks
        // instead of letting optionalRecord infer them again from the incoming entry time.
        x._f = mergeEdits(optionalRecord(old)._f, x._f) || {}
      }
      before.delete(x.id)
      return x
    })
    if (before.size) {
      const gone = { ...(next.deleted?.[key] || {}) }
      for (const [id, x] of before) { gone[id] = now; rows.push(clone(x)) }
      next.deleted = { ...(next.deleted || {}), [key]: gone }
    }
    next[key] = rows
  }
  return next
}

const OWN_MERGE = new Set([
  ...OPTIONAL_COLLECTIONS,
  '_ts', '_rev', '_wid', '_wids', '_unstamped', '_prior', 'active', 'unit', 'unitSet', 'resetAt', 'resetIds', 'deleted', 'edited', 'undone', 'routineOrder',
  'workouts', 'routines', 'customEx', 'equipProfiles', 'gymCards', 'bodyweight', 'measurements', 'favEx',
  'replaceLineage', 'replaceConflicts',
  'exWeights', 'balanceOverrides', 'loadKind', 'plates', 'dbLoad', 'dumbbells', 'stackWeights', 'stacks', 'exUnit', 'dayNotes', 'dayPhotos', 'exMerged', 'exGym', 'sessionTargets', 'exMedia', 'recoverySessions', 'gymNotes', 'journalFolders', 'dayForm', 'activities', 'foodLog', 'exGoals', 'vitals', 'periodGoals', 'exStatsOff', 'gear',
])
// Stamped per key instead of whole: one day of the plan, one exercise's note or bar, one programme
// (lib/programmes.js; the running one, `programme`, is a plain setting).
// `modules` (lib/modules.js): one switch per feature area, so Body off on the phone and Seasonal off
// on the laptop both hold.
// bandEx (lib/bands.js): which exercises use bands, per exercise like exNotes.
const PER_KEY = new Set(['week', 'dayPlan', 'exNotes', 'barWeights', 'exAliases', 'exShownName', 'programmes', 'modules', 'bandEx'])
// The order of the routines, as the list shows them, is a choice of its own (`edited.routineOrder`):
// a reorder on one device was lost to the other's whole copy whenever that one was newer.
export const ORDER_KEY = 'routineOrder'
// Whether two lists hold the routines both have in a different order (added or removed ones aside).
export function orderMoved(a, b) {
  const ida = list(a).map(r => r?.id).filter(id => id != null), idb = list(b).map(r => r?.id).filter(id => id != null)
  const inA = new Set(ida), inB = new Set(idb)
  return JSON.stringify(ida.filter(id => inB.has(id))) !== JSON.stringify(idb.filter(id => inA.has(id)))
}
// A per-key stamp of a key neither copy holds any more is dropped after this long.
const EDIT_KEEP_MS = 180 * 86400000
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y)

/**
 * Stamps in `next.edited` every field (and every day of the plan, note, bar weight) that differs
 * from `prev`, at `now`. Mutates and returns `next`.
 */
export function stampEdits(prev, next, now = Date.now()) {
  if (!next || typeof next !== 'object') return next
  const ed = isMap(next.edited) ? next.edited : {}
  let touched = false
  for (const k of new Set([...Object.keys(prev || {}), ...Object.keys(next)])) {
    if (OWN_MERGE.has(k)) continue
    const p = prev?.[k], n = next[k]
    if (PER_KEY.has(k)) {
      const pm = isMap(p) ? p : {}, nm = isMap(n) ? n : {}
      if (p === n) continue
      for (const s of new Set([...Object.keys(pm), ...Object.keys(nm)])) {
        if ((s in pm) !== (s in nm) || !same(pm[s], nm[s])) { ed[`${k}.${s}`] = now; touched = true }
      }
    } else if (p !== n && !same(p, n)) { ed[k] = now; touched = true }
  }
  if (prev && prev.routines !== next.routines && orderMoved(prev.routines, next.routines)) { ed[ORDER_KEY] = now; touched = true }
  // An own accent colour is one choice made in two fields: picking a new colour while the own
  // colour is already on changes only accentCustom, and a preset picked earlier on another device
  // then kept `accent` and won (QA 2026-10-06). Either one changed to an own colour stamps both.
  if (touched && next.accent === 'custom' && (ed.accent === now || ed.accentCustom === now)) {
    ed.accent = now
    ed.accentCustom = now
  }
  if (touched) {
    for (const [k, at] of Object.entries(ed)) {
      const dot = k.indexOf('.')
      if (dot < 0 || now - at < EDIT_KEEP_MS) continue
      const m = next[k.slice(0, dot)]
      if (!isMap(m) || !(k.slice(dot + 1) in m)) delete ed[k]
    }
    next.edited = ed
  }
  // An Undo's markers (see "Undo" above): completed with this change's stamp, or dropped once
  // their setting moved on.
  if ('undone' in next) {
    const u = settleMarks(next.undone, ed, now)
    if (u) next.undone = u; else delete next.undone
  }
  return next
}

/** Both copies' edit stamps: per key, the later one. */
export function mergeEdits(a, b) {
  const x = isMap(a) ? a : {}, y = isMap(b) ? b : {}
  const out = { ...x }
  for (const [k, v] of Object.entries(y)) if (!((Number(out[k]) || 0) >= (Number(v) || 0))) out[k] = v
  return Object.keys(out).length ? out : null
}

/**
 * Into `out` (a merge built from `n`, the newer copy), every stamped field and plan day from the
 * copy that changed it last, removal included. A tie (but one an Undo wins, undoPick) or a field
 * nobody stamped stays as it is.
 */
function applyEdits(out, n, o) {
  const en = isMap(n.edited) ? n.edited : {}, eo = isMap(o.edited) ? o.edited : {}
  const bumps = {}
  for (const k of new Set([...Object.keys(en), ...Object.keys(eo)])) {
    const tn = Number(en[k]) || 0, to = Number(eo[k]) || 0
    const un = undoOf(n.undone, k, tn), uo = undoOf(o.undone, k, to)
    if (tn === to && !un === !uo) continue
    // An Undo's marker can hand the field to the side whose stamp is older (see "Undo" above).
    const [side, at] = undoPick(tn, un, to, uo)
    if (at > Math.max(tn, to)) bumps[k] = at
    const src = side === 'y' ? o : n
    const dot = k.indexOf('.')
    if (dot < 0) {
      if (OWN_MERGE.has(k) || PER_KEY.has(k)) continue
      if (k in src) out[k] = clone(src[k]); else delete out[k]
      continue
    }
    const f = k.slice(0, dot), s = k.slice(dot + 1)
    if (!PER_KEY.has(f)) continue
    const from = isMap(src[f]) ? src[f] : {}
    const into = isMap(out[f]) ? out[f] : (out[f] = {})
    if (s in from) into[s] = clone(from[s]); else delete into[s]
  }
  return bumps
}

// `prefer` names the side whose settings, plan and per-exercise config win regardless of `_ts`:
// on sign-in the server's profile is the truth and the device only contributes the entries it
// logged while signed out. Without it the newer copy decides, as for a conflict between devices.
export function mergeStates(a0, b0, { prefer, adopt = false } = {}) {
  if (!a0) return b0 ? clone(b0) : b0
  if (!b0) return clone(a0)
  let a = a0, b = b0
  // A reset seen by one copy only: the other keeps what was made after it, and the reset copy
  // decides the rest (the file's header).
  let side = prefer === 'a' || prefer === 'b' ? prefer : newerOf(a, b) === a ? 'a' : 'b'
  const ra = Number(a.resetAt) || 0, rb = Number(b.resetAt) || 0
  if (!prefer) {
    if (ra > rb) { b = sinceReset(b, ra, a.resetIds); side = 'a' }
    else if (rb > ra) { a = sinceReset(a, rb, b.resetIds); side = 'b' }
  }
  // The reset stamp only moves forward, with the names it wiped. With `prefer` it is the
  // preferred side's: a reset made on a guest copy, or on a phone in local mode, wiped that copy,
  // not the account it signs in to — carried over, it made every other device of the account drop
  // its unsent settings and plan as if the account had been reset (a backup import keeps the
  // stamp of the copy it replaces on its own, keepReset).
  const resetAt = prefer ? (prefer === 'a' ? ra : rb) : Math.max(ra, rb)
  const resetIds = prefer ? (prefer === 'a' ? a0 : b0).resetIds || null
    : ra === rb ? (a0.resetIds || b0.resetIds ? mergeResetIds(a0.resetIds, b0.resetIds) : null)
    : (ra > rb ? a0 : b0).resetIds || null
  // One unit before anything is compared.
  let lead = null
  if (unitOf(a) !== unitOf(b)) {
    lead = prefer || unitStamp(a) === unitStamp(b) ? (side === 'a' ? a : b) : unitStamp(a) > unitStamp(b) ? a : b
    if (lead === a) b = inUnitOf(b, a); else a = inUnitOf(a, b)
  }
  const n = side === 'a' ? a : b
  const o = n === a ? b : a
  const out = clone(n)
  if (!prefer && ra === rb) for (const k of Object.keys(o)) {
    if (!(k in out) && !OWN_MERGE.has(k) && !PER_KEY.has(k) && !Object.hasOwn(n.edited || {}, k)) out[k] = clone(o[k])
  }
  // The unit is the lead's by now; so is the record of choosing it.
  const unitBy = lead || (unitStamp(a) >= unitStamp(b) ? a : b)
  if (unitBy.unitSet) out.unitSet = clone(unitBy.unitSet)
  out.workouts = unionById(n.workouts, o.workouts, workoutKey).map(clone)
  // A workout edited after it was logged keeps the version edited last, whichever copy is newer
  // as a whole — the same rule as a routine's. `editedBy` notes, per exercise, the copies whose
  // edit of its sets was kept, for the kept loads below. `prefer` (sign-in) keeps the preferred
  // side's version as it is.
  const editedBy = new Map()
  if (!prefer) {
    const mine = new Set(list(n.workouts).map(workoutKey))
    const other = new Map(list(o.workouts).map(w => [workoutKey(w), w]))
    out.workouts = out.workouts.map(w => {
      const key = workoutKey(w)
      const alt = mine.has(key) ? other.get(key) : null
      if (!alt) return w
      // Field by field (mergeEntry): the sets from the side that edited them last, the note from
      // the side that edited it last.
      const kept = mergeEntry(w, alt)
      const [last, first, byLast, byFirst] = (alt._ts || 0) > (w._ts || 0) ? [alt, w, o, n] : [w, alt, n, o]
      if ((last._ts || 0) !== (first._ts || 0) && JSON.stringify(last.entries) !== JSON.stringify(first.entries)) {
        const by = JSON.stringify(kept.entries) === JSON.stringify(first.entries) ? byFirst : byLast
        for (const e of [...list(kept.entries), ...list(w.entries), ...list(alt.entries)]) {
          if (e?.id == null) continue
          if (!editedBy.has(e.id)) editedBy.set(e.id, new Set())
          editedBy.get(e.id).add(by.exWeights)
        }
      }
      return kept
    })
  }
  // Of a workout both copies have, the kept version's media list gains the other's extras — with
  // `prefer` too: signing in must not drop a photo added while signed out any more than a
  // conflict may.
  {
    const nBy = new Map(list(n.workouts).map(w => [workoutKey(w), w]))
    const oBy = new Map(list(o.workouts).map(w => [workoutKey(w), w]))
    for (const w of out.workouts) {
      const key = workoutKey(w)
      const x = nBy.get(key), y = oBy.get(key)
      if (x && y) { mergeWorkoutMedia(w, x); mergeWorkoutMedia(w, y) }
    }
  }
  out.workouts.sort(byDayStart)
  for (const f of ['routines', 'customEx', 'equipProfiles', 'gymCards']) {
    if (list(n[f]).length || list(o[f]).length) out[f] = (f === 'routines' ? unionByNeighbours : unionById)(n[f], o[f]).map(clone)
  }
  // The routines in the order chosen last (`edited.routineOrder`), the newer copy's without a
  // stamp to tell; one only the other copy has still goes next to its neighbour there. Each entry
  // is still the newer copy's version here, merged with the other's below.
  if (!prefer && out.routines && (Number(o.edited?.[ORDER_KEY]) || 0) > (Number(n.edited?.[ORDER_KEY]) || 0)) {
    const mine = new Map(list(n.routines).filter(r => r?.id != null).map(r => [r.id, r]))
    out.routines = unionByNeighbours(o.routines, n.routines).map(r => clone(r?.id != null && mine.has(r.id) ? mine.get(r.id) : r))
  }
  // A routine edited on both sides keeps the version edited last. Taking the newer copy's
  // version dropped a plan edit made on one device whenever the other had since logged a set or
  // flipped a setting — its whole copy was newer, its version of that routine was not. `prefer`
  // (sign-in) keeps the preferred side's plan as it is.
  // Field by field (mergeEntry): a routine's sets changed on one device and its name on the other
  // are both kept. The same for a custom exercise (a photo added on one device survives a rename
  // on the other), an equipment profile and a gym card.
  if (!prefer) {
    for (const f of ['routines', 'customEx', 'equipProfiles', 'gymCards']) {
      if (!out[f]) continue
      const other = new Map(list(o[f]).filter(x => x?.id != null).map(x => [x.id, x]))
      out[f] = out[f].map(x => {
        const alt = x?.id != null && other.get(x.id)
        return alt ? mergeEntry(x, alt) : x
      })
    }
  }
  // `adopt`: the other copy is a guest's, taken into the account at sign-in, reading by reading
  // (adoptWeighIns). Not with `prefer` alone, which a backup merged into the profile uses too:
  // there both copies are the account's, and both copies' removals hold.
  const adopted = prefer && adopt ? adoptWeighIns(n, o) : null
  out.bodyweight = adopted ? adopted.bodyweight : mergeBodyweight(n.bodyweight, o.bodyweight, dailyModeOf(out)).map(clone)
  // A day's body measurements are one check-in, kept and merged the way a weigh-in is.
  if (list(n.measurements).length || list(o.measurements).length) out.measurements = mergeBodyweight(n.measurements, o.measurements).map(clone)
  if (list(n.favEx).length || list(o.favEx).length) out.favEx = [...new Set([...list(n.favEx), ...list(o.favEx)])]
  // What either device removed stays removed (the `deleted` section above). A workout taken out
  // this way leaves its exercises' kept loads to be read again, as an edit of it would: from the
  // merged history and from the deleting copy's own, which already let go of what it held.
  // With `prefer` only the preferred side's removals count: a guest's are about the guest's own
  // entries, and keyed by day (weigh-ins) or exercise (favourites) they also named the account's
  // weigh-in of that day and its favourite, which the guest never had.
  let deleted = prefer ? mergeDeletions(prefer === 'a' ? a.deleted : b.deleted, null) : mergeDeletions(a.deleted, b.deleted)
  if (adopted && Object.keys(adopted.back).length) {
    deleted = { ...(deleted || {}), bodyweight: { ...(deleted?.bodyweight || {}), ...adopted.back } }
  }
  if (!adopted) out.bodyweight = dropRemovedReadings(out.bodyweight, deleted, dailyModeOf(out))
  for (const w of applyDeletions(out, deleted)) {
    const k = String(workoutKey(w))
    const by = [n, o].filter(S => Number(S.deleted?.workouts?.[k]) > 0).map(S => S.exWeights)
    for (const e of list(w.entries)) {
      if (e?.id == null) continue
      if (!editedBy.has(e.id)) editedBy.set(e.id, new Set())
      for (const src of by) editedBy.get(e.id).add(src)
    }
  }
  const discarded = []
  // The replacement lineage (lib/replacement-lineage.js): a workout a replacement claims is
  // dropped whatever its own edit stamp says, and two replacements of one original settle on
  // one winner, the other kept whole in the conflict records so nothing is lost. The chain is
  // read from the lineage map, not from the workout list, so it survives a middle record that
  // is no longer there. Pure: every value it writes comes from the copies it was given, so the
  // same pair merges to the same document every time (no clock is read here).
  {
    const lineage = mergeReplaceLineage(a.replaceLineage, b.replaceLineage)
    const conflicts = mergeReplaceConflicts(a.replaceConflicts, b.replaceConflicts)
    // The removals the merge recorded go with it: a workout the person deleted is not put
    // back by the merge out of the conflict record (lib/replacement-lineage.js).
    const plan = lineagePlan(out.workouts, lineage, conflicts, deleted?.workouts)
    if (lineage) {
      // Replacing a live winner with a newer snapshot can invalidate its old load too.
      const active = new Set(plan.workouts)
      for (const w of out.workouts) if (!active.has(w)) discarded.push(w)
    }
    if (plan.dropped.length) {
      const dropped = new Set(plan.dropped)
      // A previous merge can already have hidden the workout while still carrying its load.
      for (const rec of Object.values(plan.conflicts || {})) {
        for (const v of list(rec?.versions)) if (dropped.has(v?.key)) discarded.push(v.workout)
      }
    }
    out.workouts = plan.workouts
    if (lineage) out.replaceLineage = lineage; else delete out.replaceLineage
    if (plan.conflicts) out.replaceConflicts = plan.conflicts; else delete out.replaceConflicts
  }
  out.exWeights = clone(mergeExWeights(n.exWeights, o.exWeights))
  for (const [id, sources] of editedBy) {
    const kept = correctedExWeight(id, out.workouts, [...sources].map(src => src?.[id]))
    if (kept) out.exWeights[id] = clone(kept)
    else delete out.exWeights[id]
  }
  for (const f of ['exNotes', 'barWeights', 'exAliases', 'exShownName', 'programmes', 'modules']) {
    if (n[f] || o[f]) out[f] = clone({ ...(o[f] || {}), ...(n[f] || {}) })
  }
  // The plate-loading choices (lib/plates.js) are stamped the same way: an exercise's loading and
  // a unit's plate inventory are each one choice, made on one device, that a later set logged on
  // the other must not undo.
  for (const f of STAMPED_MAPS) {
    if (n[f] || o[f]) out[f] = clone(mergeStampedMap(n[f], o[f], prefer))
  }
  // Each stamped setting and plan day from the copy that changed it last (the `edited` section
  // above). `prefer` (sign-in) keeps the preferred side's, stamps and all.
  if (!prefer) {
    const bumps = applyEdits(out, n, o)
    const edited = mergeEdits(n.edited, o.edited)
    if (edited) { Object.assign(edited, bumps); out.edited = edited } else delete out.edited
    // An Undo's markers that still describe the merged stamp of their setting.
    const undone = {}
    for (const k of new Set([...Object.keys(isMap(n.undone) ? n.undone : {}), ...Object.keys(isMap(o.undone) ? o.undone : {})])) {
      const at = Number(edited?.[k]) || 0
      const m = undoOf(n.undone, k, at) || undoOf(o.undone, k, at)
      if (m && !(k in bumps)) undone[k] = clone(m)
    }
    if (Object.keys(undone).length) out.undone = undone; else delete out.undone
    // The Coach's conversation, log and Undo snapshots from both copies (mergeCoach), whichever
    // changed `coach` last.
    if (isMap(out.coach)) {
      const other = sameJSON(out.coach, n.coach) ? o.coach : n.coach
      if (isMap(other)) out.coach = mergeCoach(out.coach, other)
    }
  }
  // The advent calendar (lib/advent.js): a door opened on either device stays open, and so does a
  // ticked challenge, whichever copy changed the field last. A calendar of a later year wins.
  const advent = mergeAdvent(n.advent, o.advent)
  if (advent) out.advent = advent
  // The monthly challenges (lib/challenges.js): a badge earned on either device stays earned.
  const challenges = mergeChallenges(n.challenges, o.challenges)
  if (challenges) out.challenges = challenges
  if (deleted) out.deleted = deleted; else delete out.deleted
  out._ts = Math.max(a._ts || 0, b._ts || 0)
  if (resetAt) out.resetAt = resetAt
  if (resetIds) out.resetIds = resetIds
  else delete out.resetIds
  delete out._rev
  delete out._wid
  delete out._wids
  delete out._unstamped   // the server's own notes (api/sync-stamps.js), never a client's
  delete out._prior
  // The accent fields end up in CSS: whatever either copy brought, only a clean value goes on.
  sanitizeAccent(out)
  // The day's value of a day with several weigh-ins follows the daily-value setting as merged.
  settleAll(out)
  // An exercise merged into another on either copy (#656, lib/exercise-merge.js exMerged): what
  // the other copy still logged against it moves over too.
  applyExerciseMerges(out)
  if (discarded.length) {
    repairReplacementLoads(out, discarded, id => editedBy.has(id) ? [...editedBy.get(id)] : [n.exWeights, o.exWeights])
  }
  mergeOptionalCollections(a0, b0, out, { prefer })
  return out
}

/**
 * `next` replacing `cur` wholesale (a backup import, a reset) never takes the reset stamp back:
 * the later `resetAt` stays, with its names — a restored backup that carried none would otherwise
 * be taken, on every device that saw the reset, for a copy from before it and wiped again.
 * Mutates and returns `next`.
 */
export function keepReset(cur, next) {
  if (!next || typeof next !== 'object') return next
  const rc = Number(cur?.resetAt) || 0, rn = Number(next.resetAt) || 0
  if (rc > rn) {
    next.resetAt = cur.resetAt
    if (cur.resetIds) next.resetIds = clone(cur.resetIds); else delete next.resetIds
  } else if (rc && rc === rn && (cur.resetIds || next.resetIds)) {
    next.resetIds = mergeResetIds(cur.resetIds, next.resetIds)
  }
  return next
}

// ---- A restored backup ------------------------------------------------------------------------
//
// A backup brought back over the profile (Settings, Import) is a deliberate add-back: the main way
// to undo a mistake. Its entries are older than any removal recorded since it was made, so the
// merge used to delete them again (the removal record outlived the restore), at once with "Merge
// them in" and on the next conflict of any other device with "Replace". And a device with an older
// unsent setting change won over the restored settings, which carried no stamp. So a restore marks
// every entry it holds whose removal is on record (here or in `others`) as added back at `now`,
// stamps its settings, plan days and plans as changed at `now`, and keeps the record of removals.

/** Stamps `next`, a restored backup, as described above. Mutates and returns `next`. */
export function stampRestore(next, others = [], now = Date.now()) {
  if (!next || typeof next !== 'object') return next
  const optionalLive = Object.fromEntries(OPTIONAL_COLLECTIONS.map(k => [k, visibleOptionalEntries(next, k).map(x => x.id)]))
  let del = mergeDeletions(next.deleted, null)
  for (const o of others) del = mergeDeletions(del, o?.deleted)
  del = del || {}
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const m = del[f]
    if (!isMap(m)) continue
    for (const x of list(next[f])) {
      if (x == null) continue
      const k = String(key(x))
      if (Number(m[k]) > 0) m[k] = -now
      // And each reading the backup holds that went with its day (stampDeletions).
      if (f === 'bodyweight') for (const r of readingsOf(x)) {
        const rk = readingKey(k, r.id)
        if (Number(m[rk]) > 0) m[rk] = -now
      }
    }
  }
  for (const key of OPTIONAL_COLLECTIONS) {
    const live = new Set(optionalLive[key])
    for (const x of optionalRows(next[key])) if (live.has(x.id)) {
      const old = mergeOptionalEntries(others.flatMap(o => optionalRows(o?.[key])), [], key).find(o => o.id === x.id)
      stampEntry(old || x, x, now)
      x._f = Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(old || {}), ...Object.keys(x._f || {})])].filter(k => !ENTRY_META.has(k)).map(k => [k, now]))
      if (Number(del[key]?.[x.id]) > 0) del[key] = { ...del[key], [x.id]: -now }
    }
  }
  if (Object.keys(del).length) next.deleted = del; else delete next.deleted
  const ed = isMap(next.edited) ? { ...next.edited } : {}
  for (const k of Object.keys(next)) if (!OWN_MERGE.has(k) && !PER_KEY.has(k)) ed[k] = now
  for (const f of PER_KEY) {
    for (const S of [next, ...others]) for (const s of Object.keys(isMap(S?.[f]) ? S[f] : {})) ed[`${f}.${s}`] = now
  }
  ed[ORDER_KEY] = now
  next.edited = ed
  for (const f of ['routines', 'customEx']) for (const x of list(next[f])) if (x && typeof x === 'object') x._ts = now
  return next
}

/**
 * A backup that replaces the profile ("Replace anyway", or an import with nothing to ask about) is
 * stamped like a reset of what it replaced, on top of stampRestore: every entry this device or the
 * server held that the backup lacks is recorded as removed at `now`, and every field of an entry
 * the backup holds in another version is stamped at `now`, and so is a stamped settings entry
 * (balance, loading, plates) it sets differently. A device that still had an unsent change from
 * before the replace used to bring the replaced workouts back with its merge, and its older edit
 * of an entry won over the backup's version. A change made after the replace (a later stamp) still
 * wins, and an entry only that device knew of is not named, so it stays. `others` are the copies
 * the replace knew: this device's and the server's. Mutates and returns `next`.
 */
export function stampReplace(next, others = [], now = Date.now()) {
  if (!next || typeof next !== 'object') return next
  const known = {}
  for (const f of Object.keys(DEL_LISTS)) known[f] = others.flatMap(o => list(o?.[f])).filter(x => x != null)
  for (const key of OPTIONAL_COLLECTIONS) if (others.some(o => Object.hasOwn(o || {}, key))) known[key] = mergeOptionalEntries(others.flatMap(o => optionalRows(o?.[key])), [], key)
  stampOptionalCollections(known, next, now)
  stampDeletions(known, next, now)
  for (const f of ['workouts', 'routines', 'customEx', 'equipProfiles', 'gymCards', ...OPTIONAL_COLLECTIONS]) {
    const versions = new Map()
    for (const o of others) for (const x of list(o?.[f])) if (x && typeof x === 'object' && x.id != null) versions.set(x.id, [...(versions.get(x.id) || []), x])
    for (const x of list(next[f])) {
      if (!x || typeof x !== 'object' || x.id == null || !versions.has(x.id)) continue
      const fields = isMap(x._f) ? { ...x._f } : {}
      let moved = false
      for (const old of versions.get(x.id)) {
        for (const k of new Set([...Object.keys(old), ...Object.keys(x)])) {
          if (ENTRY_META.has(k)) continue
          if ((k in old) !== (k in x) || !sameJSON(old[k], x[k])) { fields[k] = now; moved = true }
        }
      }
      if (!moved) continue
      x._f = fields
      delete x._u
      x._ts = Math.max(Number(x._ts) || 0, now)
    }
  }
  for (const f of STAMPED_MAPS) {
    if (!isMap(next[f])) continue
    for (const [k, v] of Object.entries(next[f])) {
      if (!isMap(v)) continue
      if (others.some(o => isMap(o?.[f]) && k in o[f] && !sameJSON({ ...o[f][k], _ts: 0 }, { ...v, _ts: 0 }))) v._ts = Math.max(stampOf(v), now)
    }
  }
  return next
}

// ---- One causal time per change ---------------------------------------------------------------
//
// Every stamp above is a wall-clock time, compared between devices. A phone whose clock runs
// behind stamped its later change before the change it had already seen, and lost to it on the
// next merge: its setting, its routine edit, its delete reverted, silently, on every device. So a
// change is stamped after every stamp the copy it was made on carries (stampChange): a change
// made after seeing another always wins over it, whatever either clock says. Only changes neither
// device had seen are still ordered by their clocks.

/** The latest stamp a copy carries: its `_ts`, every setting, removal and entry stamp. */
export function highestStamp(S) {
  let m = 0
  const see = v => { const n = Math.abs(Number(v) || 0); if (n > m) m = n }
  if (!S || typeof S !== 'object') return 0
  see(S._ts)
  see(S.unitSet?.at)
  see(S.resetAt)
  if (isMap(S.edited)) for (const v of Object.values(S.edited)) see(v)
  if (isMap(S.deleted)) for (const f of Object.values(S.deleted)) if (isMap(f)) for (const v of Object.values(f)) see(v)
  for (const f of ['workouts', 'routines', 'customEx', 'equipProfiles', 'gymCards', ...OPTIONAL_COLLECTIONS]) {
    for (const x of list(S[f])) {
      if (!x || typeof x !== 'object') continue
      see(x._ts)
      if (isMap(x._f)) for (const v of Object.values(x._f)) see(v)
    }
  }
  for (const f of STAMPED_MAPS) if (isMap(S[f])) for (const v of Object.values(S[f])) see(stampOf(v))
  for (const e of [...list(S.bodyweight), ...list(S.measurements)]) if (e && typeof e === 'object') see(e.t)
  return m
}

/**
 * Stamps everything the change from `prev` to `next` touched, at one time that comes after every
 * stamp `prev` carries (and `wall`, this device's clock): routines, custom exercises, workouts a
 * screen re-stamped (stampWorkout), removals, settings and plan days. Mutates `next`; returns
 * the time used, for the copy's own `_ts`.
 */
export function stampChange(prev, next, wall = Date.now()) {
  const now = Math.max(Number(wall) || 0, highestStamp(prev) + 1)
  if (!next || typeof next !== 'object') return now
  const before = new Map(list(prev?.workouts).filter(w => w && w.id != null).map(w => [w.id, w]))
  for (const w of list(next.workouts)) {
    if (!w || typeof w !== 'object' || w.id == null || w._ts == null) continue
    const old = before.get(w.id)
    if (!old || w._ts === old._ts) continue
    // A save that changed nothing is not an edit: it keeps the stamp it had. Re-stamped, the
    // untouched copy outlived a removal made in between on another device and came back with
    // whatever field another copy had changed before that removal, but only when those two met
    // first (sync-merge.property.test.js: three copies, one deleting).
    if (sameEntry(old, w)) { if (old._ts == null) delete w._ts; else w._ts = old._ts; continue }
    stampEntry(old, w, now)
  }
  // Settings maps whose entries carry their own stamp (mergeStampedMap): an entry the change
  // re-stamped takes the change's time.
  for (const f of STAMPED_MAPS) {
    const p = isMap(prev?.[f]) ? prev[f] : {}, n = isMap(next[f]) ? next[f] : null
    if (!n) continue
    for (const [k, v] of Object.entries(n)) if (isMap(v) && v._ts != null && stampOf(v) !== stampOf(p[k])) v._ts = now
  }
  // A weigh-in the change logged or corrected (its `t` moved): the newer entry of a day wins the
  // merge (mergeBodyweight), so it takes the change's time like any other stamp. One whose weight
  // only a unit switch converted keeps its own.
  for (const f of ['bodyweight', 'measurements']) {
    const before = new Map(list(prev?.[f]).filter(e => e && e.d != null).map(e => [e.d, e]))
    for (const e of list(next[f])) {
      if (!e || typeof e !== 'object' || e.d == null || e.t == null) continue
      const old = before.get(e.d)
      if (old && old.t === e.t) continue
      const was = Number(e.t) || 0
      e.t = Math.max(was, now)
      // A day with several weigh-ins (lib/weigh-ins.js): the readings and removals this change
      // made take the same time, so the day's `t` stays the one its readings explain (an older
      // app's edit is told apart by exactly that, absorbLegacyEdit).
      if (f !== 'bodyweight' || !Array.isArray(e.ins) || e.t === was) continue
      const prior = new Map(list(old?.ins).filter(r => r && r.id != null).map(r => [String(r.id), r]))
      for (const r of e.ins) {
        const p = r && prior.get(String(r.id))
        if (r && (!p || p.t !== r.t || p.w !== r.w || p.at !== r.at)) r.t = e.t
      }
      if (isMap(e.gone)) for (const k of Object.keys(e.gone)) if (Number(e.gone[k]) !== Number(old?.gone?.[k])) e.gone[k] = e.t
    }
  }
  // A routine put back by an Undo keeps the edit time it had: what puts it back is the add-back
  // on record (stampDeletions), not an edit of it. Stamped as edited now, it was the newer version
  // to an older app's merge (v1.3.9 keeps a routine whole, by `_ts`), and a rename made there
  // offline was lost to the Undo. Only a routine removed after its last edit counts, and one that
  // never had an edit time (the seed's, a template's, one from before stamps) stays without one.
  const gone = isMap(prev?.deleted?.routines) ? prev.deleted.routines : {}
  const putBack = r => Number(gone[r.id]) > 0 && (!(Number(r._ts) > 0) || Number(r._ts) < Number(gone[r.id])) &&
    !list(prev?.routines).some(x => x?.id === r.id)
  stampRoutines(prev?.routines, next.routines, now, putBack)
  stampCustomEx(prev?.customEx, next.customEx, now)
  stampEntries(prev?.equipProfiles, next.equipProfiles, now)
  stampEntries(prev?.gymCards, next.gymCards, now)
  stampOptionalCollections(prev, next, now, { ownClocks: true })
  stampDeletions(prev, next, now)
  stampEdits(prev, next, now)
  return now
}

const sameRoutine = (a, b) => JSON.stringify({ ...a, _ts: 0, _f: 0, _u: 0 }) === JSON.stringify({ ...b, _ts: 0, _f: 0, _u: 0 })

/**
 * Stamps `_ts` on every routine of `next` that is new or differs from its version in `prev` — the
 * edit time mergeStates needs to keep the routine edited last. The store runs it on every change
 * (useStore update), so no screen that edits a plan has to remember to. Mutates and returns `next`.
 */
export function stampRoutines(prev = [], next = [], now = Date.now(), putBack = () => false) {
  const before = new Map(list(prev).filter(r => r?.id != null).map(r => [r.id, r]))
  for (const r of list(next)) {
    if (!r || r.id == null) continue
    const old = before.get(r.id)
    if (!old && putBack(r)) continue
    if (!old || (old !== r && !sameRoutine(old, r))) stampEntry(old, r, now)
  }
  return next
}

const sameEntry = (a, b) => JSON.stringify({ ...a, _ts: 0, _f: 0, _u: 0 }) === JSON.stringify({ ...b, _ts: 0, _f: 0, _u: 0 })

/**
 * Stamps `_ts` on every custom exercise of `next` that is new or differs from its version in
 * `prev`, the way stampRoutines does for a plan — the edit time mergeStates needs to keep the
 * version edited last. The store runs it on every change (useStore update). Mutates and returns
 * `next`.
 */
export function stampCustomEx(prev = [], next = [], now = Date.now()) {
  const before = new Map(list(prev).filter(c => c?.id != null).map(c => [c.id, c]))
  for (const c of list(next)) {
    if (!c || typeof c !== 'object' || c.id == null) continue
    const old = before.get(c.id)
    if (!old || (old !== c && !sameEntry(old, c))) stampEntry(old, c, now)
  }
  return next
}

/** stampCustomEx for any list of entries with ids: equipment profiles, gym cards. */
export function stampEntries(prev = [], next = [], now = Date.now()) { return stampCustomEx(prev, next, now) }

// What `local` holds that `server` does not: the workouts and weigh-ins a device logged while it
// was signed out, and the custom exercises they use. Sign-in asks about these before the server's
// profile replaces the local copy; zero of each means there is nothing to ask about.
// A weigh-in on a day the server has one too counts when it differs and was entered later — the
// one "Add them" keeps (mergeBodyweight). Counted only on days the server lacked, a weigh-in
// made on the phone on a day the profile already had one was dropped without the question ever
// being asked. Weights are compared in the server's unit.
export function localExtras(local, server) {
  // An entry the profile removed after it was last edited is not this device's to add: "Add them"
  // merges, and the merge drops it again (applyDeletions). Counted, it was offered as "logged
  // while signed out" (a workout deleted on another device, then a sign-out and sign-in here) and
  // sync waited on a question whose yes added nothing.
  const removed = (f, x) => {
    const m = server?.deleted?.[f]
    const at = isMap(m) ? Number(m[String(DEL_LISTS[f](x))]) || 0 : 0
    return at > 0 && at >= (DEL_TIME[f] || (() => 0))(x)
  }
  const have = new Set(list(server?.workouts).map(workoutKey))
  const ex = new Set(list(server?.customEx).map(e => e?.id))
  const from = unitOf(local), to = unitOf(server)
  // Weigh-ins: the dates adding would change, from the function that does the adding.
  const weighIns = adoptWeighIns(server, inUnitOf({ unit: from, bwDaily: local?.bwDaily, bodyweight: list(local?.bodyweight) }, server || { unit: to })).changed.size
  // Routines, and the rest of what a device sets up (plan days, exercise notes, gym cards,
  // equipment profiles), count too: a guest who only built a plan was never asked, and signing in
  // dropped it. Present only when there are any.
  const ids = f => new Set(list(server?.[f]).map(x => x?.id))
  const routines = list(local?.routines).filter(r => r && r.id != null && !ids('routines').has(r.id) && !removed('routines', r)).length
  // Adoption offers visible guest foods only; retained deletion evidence is still profile data.
  const nutritionEntries = visibleOptionalEntries(local, 'nutritionEntries').filter(e => !ids('nutritionEntries').has(e.id)).length
  const serverWaterIds = ids('hydrationEntries')
  const hydrationEntries = visibleOptionalEntries(local, 'hydrationEntries').filter(e => !serverWaterIds.has(e.id)).length
  const serverFoodIds = ids('nutritionFoods')
  const nutritionFoods = visibleOptionalEntries(local, 'nutritionFoods').filter(e => !serverFoodIds.has(e.id)).length
  const keysNew = f => Object.entries(isMap(local?.[f]) ? local[f] : {})
    .filter(([k, v]) => v != null && !(Array.isArray(v) && !v.length) && !(isMap(server?.[f]) && k in server[f])).length
  const measured = new Set(list(server?.measurements).map(e => e?.d))
  const setup = ['gymCards', 'equipProfiles'].reduce((n, f) => n + list(local?.[f]).filter(x => x && x.id != null && !ids(f).has(x.id)).length, 0) +
    list(local?.measurements).filter(e => e && e.d != null && !measured.has(e.d)).length +
    Object.entries(isMap(local?.dayNotes) ? local.dayNotes : {}).filter(([k, v]) => readNote(v) && !readNote(server?.dayNotes?.[k])).length +
    keysNew('week') + keysNew('dayPlan') + keysNew('exNotes') + keysNew('exAliases') + keysNew('exShownName') + keysNew('programmes')
  return {
    workouts: list(local?.workouts).filter(w => !have.has(workoutKey(w)) && !removed('workouts', w)).length,
    bodyweight: weighIns,
    customEx: list(local?.customEx).filter(e => e && !ex.has(e.id) && !removed('customEx', e)).length,
    ...(routines ? { routines } : {}),
    ...(nutritionEntries ? { nutritionEntries } : {}),
    ...(hydrationEntries ? { hydrationEntries } : {}),
    ...(nutritionFoods ? { nutritionFoods } : {}),
    ...(setup ? { setup } : {}),
  }
}
