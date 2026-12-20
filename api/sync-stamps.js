// The server's half of the sync stamps. Hand-copied (not imported) from
// frontend/src/lib/sync-merge.js, like queue.js: the same rules on both sides, kept as a small
// standalone module so it can be unit-tested without booting the server, and checked against the
// frontend's copy by frontend/src/lib/sync-stamps-parity.test.js.
//
// The app stamps every change itself: `deleted` records what was removed and when, `edited` when
// each setting and plan day was last changed, and every routine, custom exercise, profile, card
// and edited workout carries its own `_ts` (and `_f`, per field). Two kinds of writer do not:
//
//   - an older app (v1.3.9 and before), which knows none of it. It pushed back whatever it had
//     read without the records, so one offline phone wiped every removal on record and the RC's
//     devices brought back what had been deleted; its own deletes and setting changes carried no
//     stamp and lost to older ones made on an updated device.
//   - an API client: a planner that GETs, changes the queue or a routine, and PUTs. Its new week
//     lost to any phone that reconnected with an older, unrelated change.
//
// So PUT /api/data (stampPut):
//   0. for a writer that does not stamp: puts back every field it left out that it cannot have
//      removed on purpose, since it never knew it (keepUnknown): a v1.3.9 phone saving a routine
//      no longer deletes the pyramid sets made on an updated one;
//   1. never lets the records shrink: `deleted` and `edited` are joined with the stored ones (but
//      a reset, which starts the profile over, keeps its own);
//   2. for a writer that does not stamp (no `stamped: true` in the body) and wrote over the
//      revision it read: stamps what it changed against the stored copy, at the server's time —
//      entries removed, settings and plan days changed, entries edited. A setting, plan day or
//      entry field whose stored stamp is later than the one the writer sent back (it never saw
//      that change) keeps the stored value: an older app back from a dead spot no longer sets
//      them back. Only a value the field held before is put back (its old copy coming back, see
//      notePrior): one the field never held is that writer's own new choice and goes through. What
//      remains: such a writer changing a field back to exactly an earlier value after another
//      device changed it loses to that change, one that sends no record of edits at all (it never
//      read a copy from an updated app) still wins as before, and the older app shows its own
//      value until it next reads the profile;
//   2b. for a writer that does not stamp: the Coach's chat, log and Undo snapshots are joined with
//      the stored ones (mergeCoach), since its whole `coach` is a copy from before the other
//      device's messages (#779);
//   3. for every writer: an entry the document holds while a removal on record says it was
//      deleted after its last edit is kept, and marked as added back. An updated app never sends
//      such a document, so this is an older app's merge (or its Coach undo, or a backup it
//      restored) bringing an entry back, and that cannot be told apart from a deliberate re-add:
//      a deleted entry that comes back is one tap to remove again, a wanted one dropped is lost.

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const workoutKey = w => (w?.id != null ? w.id : `${w?.d}|${w?.start}`);
const workoutTime = w => Number(w?._ts) || Number(w?.end) || Number(w?.start) || 0;
export const DEL_LISTS = {
  workouts: workoutKey, routines: x => x?.id, customEx: x => x?.id, bodyweight: e => e?.d,
  measurements: e => e?.d, gymCards: x => x?.id, equipProfiles: x => x?.id, favEx: x => x,
};
const DEL_TIME = {
  workouts: workoutTime, routines: x => Number(x?._ts) || 0, customEx: x => Number(x?._ts) || 0,
  bodyweight: e => Number(e?.t) || 0, measurements: e => Number(e?.t) || 0,
  gymCards: x => Number(x?._ts) || 0, equipProfiles: x => Number(x?._ts) || 0,
};
export const DELETED_MAX = 5000;
const capStamps = m => {
  const ks = Object.keys(m);
  if (ks.length <= DELETED_MAX) return m;
  ks.sort((x, y) => Math.abs(m[x]) - Math.abs(m[y]));
  for (const k of ks.slice(0, ks.length - DELETED_MAX)) delete m[k];
  return m;
};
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
]);
// `modules` (frontend lib/modules.js) per module, as the app stamps it.
const PER_KEY = new Set(['week', 'dayPlan', 'exNotes', 'barWeights', 'exAliases', 'exShownName', 'programmes', 'modules']);
// The maps whose every entry carries its own edit time (sync-merge.js STAMPED_MAPS): merged per
// key by the app, so never stamped here as a whole setting. dayNotes is a note per day off,
// dayPhotos a progress photo filed under a day (#557), one entry per photo, foodLog one food
// eaten (frontend lib/nutrition-diary.js), vitals one day of a watch's resting heart rate, HRV,
// sleep and steps (frontend lib/health-records.js), stacks one named weight stack shared by
// several exercises (frontend lib/dumbbells.js, N22), periodGoals one goal of your own for a month
// or a year (frontend lib/period-goals.js, R3), exStatsOff an exercise left out of statistics and
// records (frontend lib/stats-exclude.js, R10), gear one pair of shoes or piece of kit (frontend
// lib/gear.js, R13).
export const STAMPED_MAPS = ['balanceOverrides', 'loadKind', 'plates', 'dbLoad', 'dumbbells', 'stackWeights', 'stacks', 'exUnit', 'dayNotes', 'dayPhotos', 'exMerged', 'exGym', 'sessionTargets', 'exMedia', 'recoverySessions', 'gymNotes', 'journalFolders', 'dayForm', 'activities', 'foodLog', 'exGoals', 'vitals', 'periodGoals', 'exStatsOff', 'gear'];
const ENTRY_META = new Set(['id', '_ts', '_f', '_u']);
const ENTRY_LISTS = ['routines', 'customEx', 'equipProfiles', 'gymCards', 'workouts'];

// Whether removal record `v` replaces `cur`: the later stamp, and on a tie the add-back.
const laterDel = (v, cur) => {
  const x = Number(v) || 0, y = Number(cur) || 0;
  return Math.abs(x) > Math.abs(y) || (Math.abs(x) === Math.abs(y) && x < y);
};
// A record of removals from a collection this version does not know (a later app's) is kept as
// stored and merged the same way, the later stamp per entry. Dropped, a server or an app one
// release behind lost the later app's removals and the rows came back (hydrationEntries did, before
// this version knew it). Nothing here reads such a map, so it hides no row of a collection this
// version knows. Only plain names, finite non-zero stamps (an add-back is negative) and the bound
// the known records have are kept, and at most UNKNOWN_DELETED_MAX such maps.
const UNKNOWN_DELETED = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
export const UNKNOWN_DELETED_MAX = 64;
const delStamp = v => typeof v === 'number' && Number.isFinite(v) && v !== 0;
/** Both records of removals: per entry, the later stamp. */
export function mergeDeletions(a, b) {
  const out = {}, later = {};
  const known = [...Object.keys(DEL_LISTS), ...OPTIONAL_COLLECTIONS];
  const unknown = [...new Set([...Object.keys(isMap(a) ? a : {}), ...Object.keys(isMap(b) ? b : {})])]
    .filter(f => !known.includes(f) && UNKNOWN_DELETED.test(f) && (isMap(a?.[f]) || isMap(b?.[f]))).sort().slice(0, UNKNOWN_DELETED_MAX);
  for (const f of unknown) {
    const m = {};
    for (const side of [a?.[f], b?.[f]]) {
      if (!isMap(side)) continue;
      for (const [k, v] of Object.entries(side)) if (optionalKey(k) && delStamp(v) && (!(k in m) || laterDel(v, m[k]))) m[k] = v;
    }
    if (Object.keys(m).length) later[f] = capStamps(m);
  }
  for (const f of known) {
    const x = isMap(a?.[f]) ? a[f] : {}, y = isMap(b?.[f]) ? b[f] : {};
    const m = { ...x };
    // On equal stamps the add-back (negative) wins, whichever copy is first (as the app's).
    for (const [k, v] of Object.entries(y)) if (!(k in m) || laterDel(v, m[k])) m[k] = v;
    if (Object.keys(m).length) out[f] = OPTIONAL_COLLECTIONS.includes(f) ? m : capStamps(m);
  }
  Object.assign(out, later);
  return Object.keys(out).length ? out : null;
}

/** Both records of edits: per key, the later stamp. */
export function mergeEdits(a, b) {
  const x = isMap(a) ? a : {}, y = isMap(b) ? b : {};
  const out = { ...x };
  for (const [k, v] of Object.entries(y)) if (!((Number(out[k]) || 0) >= (Number(v) || 0))) out[k] = v;
  return Object.keys(out).length ? out : null;
}

// ---- The replacement lineage (frontend/src/lib/replacement-lineage.js, hand-copied) -------------
//
// A workout that replaced another says so, and a merge reads that to settle two devices that
// replaced the same workout and to keep an edited original from coming back. The map is the
// marker: { <replacementKey>: { replaces: <replacedKey>, at: <stamp> } }. It is durable where
// the workout record is not, so the chain survives a middle record that is no longer in the
// list. The rules below are the same ones the app applies, and the parity test compares them.
export const REPLACEMENT_CONFLICT_MAX = 200;
export const REPLACEMENT_CONFLICT_MAX_BYTES = 1024 * 1024;
const MAX_CHAIN_DEPTH = 64;

/** The key a workout is known by: its id, or its day and start when it has none. */
export function workoutKeyOf(w) {
  if (!isMap(w)) return null;
  if (w.id != null) return String(w.id);
  if (w.d == null && w.start == null) return null;
  return `${w.d ?? ''}|${w.start ?? ''}`;
}

/** When a workout was last changed: its own stamp, or its end, or its start. */
export const workoutTimeOf = w => Number(w?._ts) || Number(w?.end) || Number(w?.start) || 0;

const SET_NUMBERS = ['w', 'r', 'sec', 'min', 'm', 'km', 'dist', 'speed'];
const phaseOf = set => {
  const p = set?.phase;
  if (p === 'warmup' || p === 'warm-up' || p === 'warm_up') return 'warmup';
  if (p === 'work') return 'work';
  return set?.warmup === true ? 'warmup' : 'work';
};
const typeOf = set => (set?.type === 'dropset' || set?.type === 'restpause' ? set.type : 'straight');

// Preserve optional logged settings without changing the digest of legacy flat/plain sets.
function addMachineSettings(out, set) {
  for (const field of ['incline', 'level']) {
    const value = Number(set[field]);
    if (Number.isFinite(value) && value > 0) out[field] = value;
  }
  // A band selection is a combination, not a sequence of clicks.
  const bands = [...new Set(list(set.bands).filter(id =>
    typeof id === 'string' && /^[\w.-]{1,40}$/.test(id) && !(id in Object.prototype)))].slice(0, 4).sort();
  if (bands.length) out.bands = bands;
}

// Match workout-model.js modeForSet and isMissedAttempt. A legacy row without a rep count
// is not a miss. Record only the positive case so other workout digests stay stable.
const setModeToken = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function explicitSetMode(row) {
  const mode = setModeToken(row?.mode);
  if (['reps', 'time', 'cardio', 'distance'].includes(mode)) return mode;
  const unit = setModeToken(row?.unit);
  if (['rep', 'reps', 'repetition', 'repetitions'].includes(unit)) return 'reps';
  if (['sec', 'secs', 'second', 'seconds'].includes(unit)) return 'time';
  if (['min', 'mins', 'minute', 'minutes'].includes(unit)) return 'cardio';
  return null;
}
function inferredSetMode(row) {
  const mode = explicitSetMode(row);
  if (mode) return mode;
  if (setModeToken(row?.mode) === 'amrap') return 'reps';
  if (row?.min != null || row?.speed != null) return 'cardio';
  if (row?.sec != null || row?.seconds != null || row?.durationSec != null) return 'time';
  if (row?.m != null && row?.r == null) return 'distance';
  if (row?.r != null || row?.reps != null || row?.actualReps != null) return 'reps';
  return null;
}
const isWarmupForEffort = set => set.phase == null || set.phase === ''
  ? set.warmup === true
  : ['warmup', 'warm-up', 'warm_up'].includes(setModeToken(set.phase));
const modeForSet = (set, target) => explicitSetMode(set) || inferredSetMode(target) || inferredSetMode(set) || 'reps';
const isMissedAttempt = (set, target) => set.done === true && !isWarmupForEffort(set)
  && set.r != null && set.r !== '' && Number(set.r) === 0
  && modeForSet(set, target) === 'reps';

function canonicalSide(side, target, warmup) {
  if (!isMap(side)) return null;
  const out = {};
  for (const f of SET_NUMBERS) out[f] = Number(side[f]) || 0;
  addMachineSettings(out, side);
  out.done = side.done === true;
  if (!warmup && isMissedAttempt(side, target)) out.missed = true;
  out.rir = side.rir == null ? null : Number(side.rir);
  out.rpe = side.rpe == null ? null : Number(side.rpe);
  out.note = side.note ? String(side.note) : null;
  // The intensifiers of one side (lib/workout-model.js sideOf): a drop set's weight drops and a
  // rest-pause set's bursts ride on the side itself, and the volume of the session counts them.
  // Without them two sides that differ only in their drops compared as one training.
  out.type = typeOf(side);
  if (Array.isArray(side.drops)) out.drops = side.drops.map(d => [Number(d?.w) || 0, Number(d?.r) || 0]);
  if (Array.isArray(side.clusters)) out.clusters = side.clusters.map(c => [Number(c?.r) || 0, Number(c?.restSec) || 0]);
  return out;
}

/** The hashes of a set's own media: the form video filmed for it (v1.4.4). */
const setMediaHashes = set => {
  const seen = new Set();
  for (const m of list(set?.media)) if (isMap(m) && typeof m.hash === 'string' && m.hash) seen.add(m.hash);
  return [...seen].sort();
};

// Match frontend set-tags.js and tempo.js for saved annotations.
const SET_TAGS = new Set(['red', 'orange', 'yellow', 'green', 'blue', 'purple']);
function normalizeTempo(raw) {
  if (raw == null) return null;
  const text = String(raw).trim();
  const parts = /^[0-9x]{4}$/i.test(text) ? text.split('') : text.split(/\s*[-/.:,\s]\s*/);
  if (parts.length !== 4 || !parts.every(part => /^[0-9x]$/i.test(part)) || parts.every(part => part === '0')) return null;
  return parts.join('-').toUpperCase();
}

function canonicalSet(set, entry) {
  if (!isMap(set)) return null;
  const target = entry.target || entry;
  const out = { media: setMediaHashes(set) };
  for (const f of SET_NUMBERS) out[f] = Number(set[f]) || 0;
  addMachineSettings(out, set);
  out.done = set.done === true;
  if (!(isMap(set.sides) && set.sides.L && set.sides.R) && isMissedAttempt(set, target)) out.missed = true;
  const mode = modeForSet(set, target);
  const implied = out.min || out.speed ? 'cardio' : out.sec ? 'time' : out.m && !out.r ? 'distance' : 'reps';
  if (mode !== implied) out.mode = mode;
  out.rir = set.rir == null ? null : Number(set.rir);
  out.rpe = set.rpe == null ? null : Number(set.rpe);
  out.note = set.note ? String(set.note) : null;
  out.phase = phaseOf(set);
  if (set.failure === true && !isWarmupForEffort(set)) out.failure = true;
  if (SET_TAGS.has(set.tag)) out.tag = set.tag;
  const tempo = normalizeTempo(set.tempo) || normalizeTempo(entry.target?.tempo);
  if (tempo) out.tempo = tempo;
  out.type = typeOf(set);
  if (isMap(set.sides)) {
    const warmup = isWarmupForEffort(set);
    out.sides = { L: canonicalSide(set.sides.L, target, warmup), R: canonicalSide(set.sides.R, target, warmup) };
  }
  if (Array.isArray(set.drops)) out.drops = set.drops.map(d => [Number(d?.w) || 0, Number(d?.r) || 0]);
  if (Array.isArray(set.clusters)) out.clusters = set.clusters.map(c => [Number(c?.r) || 0, Number(c?.restSec) || 0]);
  return out;
}

// The blocks of prep and recovery (lib/workout-model.js blockOf): 'mobility' before the
// main work, 'cooldown' after it. An entry's own block, else the block of the target it was
// built from. Work in such a block counts for no volume, no record and no progression.
const ROUTINE_BLOCKS = ['mobility', 'cooldown'];
const blockOf = item => {
  const own = isMap(item) ? item.block : null;
  return ROUTINE_BLOCKS.includes(own) ? own : null;
};
const isRecoveryBlockEntry = entry => !!(blockOf(entry) || blockOf(isMap(entry?.target) ? entry.target : null));
// What a dumbbell weight meant when it was logged (lib/dumbbells.js dbLoadOf): 'each' is one
// bell in each hand and the volume counts both, 'total' is both together and counts once.
const dbLoadOf = value => {
  const m = isMap(value) ? value.mode : value;
  return m === 'each' || m === 'total' || m === 'as' ? m : null;
};
const entryDbLoad = entry => dbLoadOf(entry?.target?.dbLoad) || 'as';

function canonicalEntry(entry) {
  if (!isMap(entry)) return null;
  // Mirror cleanBrand (frontend/src/lib/gym-split.js) and the client's locale-independent key.
  const brand = typeof entry.brand === 'string' ? entry.brand.replace(/\s+/g, ' ').trim().slice(0, 40).toLowerCase() : '';
  return {
    id: entry.id == null ? null : String(entry.id),
    note: entry.note ? String(entry.note) : null,
    ...(brand ? { brand } : {}),
    block: isRecoveryBlockEntry(entry) ? 'recovery' : 'work',
    dbLoad: entryDbLoad(entry),
    sets: list(entry.sets).map(set => canonicalSet(set, entry)),
  };
}

/** A circuit's result as what was run (lib/circuit.js runResult). */
function canonicalCircuit(c) {
  if (!isMap(c)) return null;
  return {
    mode: c.mode ?? null,
    ids: list(c.ids).map(id => String(id)),
    rounds: Number(c.rounds) || 0,
    extra: Number(c.extra) || 0,
    roundTimes: list(c.roundTimes).map(t => Number(t) || 0),
    sec: Number(c.sec) || 0,
  };
}

/**
 * The hashes of a workout's photos and videos: which media, not in which order.
 *
 * The session's own list and the form video of each of its sets (v1.4.4): a form video is
 * media of the session too, so two versions that differ only in one are two trainings and
 * not one written twice.
 */
export function mediaHashesOf(w) {
  const seen = new Set();
  const add = m => { if (isMap(m) && typeof m.hash === 'string' && m.hash) seen.add(m.hash); };
  for (const m of list(w?.media)) add(m);
  for (const e of list(w?.entries)) for (const s of list(e?.sets)) for (const m of list(s?.media)) add(m);
  return [...seen].sort();
}

/** A workout as what was trained: the same training written two ways is the same training. */
export function canonicalWorkout(w) {
  if (!isMap(w)) return null;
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
  };
}

/** Whether two versions of one original differ in what was trained. */
export function materiallyDifferent(a, b) {
  return JSON.stringify(canonicalWorkout(a)) !== JSON.stringify(canonicalWorkout(b));
}

/* ---- The units (frontend/src/lib/units.js) ---------------------------------------------------
 *
 * Every weight of a profile is in the profile's unit, so a copy in another unit is brought over
 * before anything is compared: the client does it in frontend/src/lib/sync-merge.js inUnitOf.
 * The server joins the records of a push, and one of those records holds whole workouts: the
 * versions a conflict record keeps (frontend/src/lib/replacement-lineage.js). A stored copy in
 * another unit would put its weights into a document in the other unit, and the version the
 * person keeps would come back as 100 lb for the 100 kg it was.
 *
 * These are the rules of frontend/src/lib/units.js, hand-copied: the two runtimes share no
 * module. The one thing the server cannot do is sum a session's cached volume again, which the
 * client does from the sets with the exercise catalogue in hand; the number is kept as it is.
 */
const LB_PER_KG = 2.2046226218;
const LB_KG = 0.45359237;
const EXACT_STORE = 4;
const EXACT_VIEW = 3;
const STEP_PAIRS = [[0.1, 0.25], [0.25, 0.5], [0.5, 1], [1, 2], [1.25, 2.5], [2.5, 5], [5, 10], [10, 20]];

const convertWeight = (value, from, to) => {
  if (from === to || value == null || value === '' || !Number.isFinite(Number(value))) return value;
  const v = Number(value);
  if (to === 'lb') return Math.round(v * LB_PER_KG * 2) / 2;
  return Math.round(v / LB_PER_KG * 4) / 4;
};
const convertExact = (value, from, to, places = EXACT_STORE) => {
  if (from === to || value == null || value === '' || !Number.isFinite(Number(value))) return value;
  const v = Number(value);
  return Math.round((to === 'lb' ? v / LB_KG : v * LB_KG) * 10 ** places) / 10 ** places;
};
const convertStep = (value, from, to, places = EXACT_STORE) => {
  if (from === to || !(Number(value) > 0)) return value;
  const v = Number(value);
  const pair = STEP_PAIRS.find(p => Math.abs(p[from === 'kg' ? 0 : 1] - v) < 1e-6);
  return pair ? pair[to === 'kg' ? 0 : 1] : convertExact(v, from, to, places);
};
const convertBodyWeight = (value, from, to) => {
  if (from === to || value == null || value === '' || !Number.isFinite(Number(value))) return value;
  const v = Number(value);
  return Math.round((to === 'lb' ? v * LB_PER_KG : v / LB_PER_KG) * 10) / 10;
};
/** The unit an exercise is pinned to (frontend/src/lib/ex-unit.js), or null for the profile's. */
const exUnitPin = (exUnit, id) => {
  const v = isMap(exUnit) ? exUnit[id] : undefined;
  const u = v && typeof v === 'object' ? v.unit : v;
  return u === 'kg' || u === 'lb' ? u : null;
};

// A per-side row (frontend/src/lib/workout-model.js): the row keeps a scalar summary of its
// two sides, and the summary is recomputed from them after a conversion.
const objectOf = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const isSideSet = set => {
  const s = objectOf(set);
  return !!(s.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R);
};
const setTypeOf = set => {
  const source = objectOf(set);
  return source.type === 'dropset' || source.type === 'restpause' ? source.type : 'straight';
};
const sideOf = value => {
  const v = objectOf(value);
  const out = { w: Number(v.w) || 0, r: Number(v.r) || 0, done: v.done === true };
  if (v.rir != null) out.rir = v.rir;
  if (v.rpe != null) out.rpe = v.rpe;
  if (v.weightOrigin === 'manual') out.weightOrigin = 'manual';
  if (v.type === 'dropset' || v.type === 'restpause') out.type = v.type;
  if (v.cluster === true && v.type === 'restpause') out.cluster = true;
  if (Array.isArray(v.drops)) out.drops = v.drops;
  if (Array.isArray(v.clusters)) out.clusters = v.clusters;
  return out;
};
const syncSideAggregate = row => {
  const base = objectOf(row);
  if (!isSideSet(base)) return { ...base };
  const L = sideOf(base.sides.L);
  const R = sideOf(base.sides.R);
  const out = { ...base, sides: { L, R }, r: L.r + R.r, w: Math.max(L.w, R.w), done: L.done && R.done };
  delete out.rir; delete out.rpe;
  const rirs = [L.rir, R.rir].filter(v => v != null);
  const rpes = [L.rpe, R.rpe].filter(v => v != null);
  if (rirs.length) out.rir = Math.min(...rirs);
  else if (rpes.length) out.rpe = Math.max(...rpes);
  delete out.drops; delete out.clusters; delete out.type;
  const sideType = setTypeOf(L) !== 'straight' ? setTypeOf(L) : setTypeOf(R);
  if (sideType !== 'straight') out.type = sideType;
  return out;
};

// Every weight of a set, a target or an entry, walked through `c` (frontend/src/lib/units.js).
const mapSetWeights = (set, c, prev) => {
  if (!set || typeof set !== 'object') return set;
  const p = prev && typeof prev === 'object' ? prev : null;
  const out = { ...set };
  if (isSideSet(set)) return syncSideAggregate({ ...set, sides: {
    L: mapSetWeights(set.sides.L, c, p?.sides?.L), R: mapSetWeights(set.sides.R, c, p?.sides?.R),
  } });
  if (out.w != null) out.w = c(out.w, p?.w);
  if (Array.isArray(out.drops)) out.drops = out.drops.map((d, i) => ({ ...d, w: c(d.w, p?.drops?.[i]?.w) }));
  return out;
};
const mapTargetWeights = (cfg, c, prev, cInc = c) => {
  if (!cfg || typeof cfg !== 'object') return cfg;
  const p = prev && typeof prev === 'object' ? prev : {};
  const out = { ...cfg };
  if (out.weight != null) out.weight = c(out.weight, p.weight);
  if (out.inc > 0 && (out.mode == null || out.mode === 'reps')) out.inc = cInc(out.inc, p.inc);
  if (out.backoffStep > 0) out.backoffStep = cInc(out.backoffStep, p.backoffStep);
  if (out.backoffFloor > 0) out.backoffFloor = c(out.backoffFloor, p.backoffFloor);
  if (Array.isArray(out.backoffWeights)) out.backoffWeights = out.backoffWeights.map((w, i) => (w > 0 ? c(w, p.backoffWeights?.[i]) : w));
  if (Array.isArray(out.warmup)) out.warmup = out.warmup.map((w, i) => (w && w.weight != null ? { ...w, weight: c(w.weight, p.warmup?.[i]?.weight) } : w));
  if (out.tm > 0) out.tm = c(out.tm, p.tm);
  if (out.waveAt && typeof out.waveAt === 'object' && out.waveAt.tm > 0) {
    out.waveAt = { ...out.waveAt, tm: c(out.waveAt.tm, p.waveAt?.tm), ...(out.waveAt.base > 0 ? { base: c(out.waveAt.base, p.waveAt?.base) } : {}), ...(out.waveAt.load > 0 ? { load: c(out.waveAt.load, p.waveAt?.load) } : {}) };
  }
  if (Array.isArray(out.pyramidWeight)) out.pyramidWeight = out.pyramidWeight.map((w, i) => (w > 0 ? c(w, p.pyramidWeight?.[i]) : w));
  return out;
};
const mapPlanWeights = (plan, c, prev) => {
  if (!(plan?.prog?.rpeW > 0)) return plan;
  return { ...plan, prog: { ...plan.prog, rpeW: c(plan.prog.rpeW, prev?.prog?.rpeW) } };
};
const mapEntryWeights = (e, c, prev, cInc = c) => {
  if (!e || typeof e !== 'object') return e;
  const p = prev && typeof prev === 'object' ? prev : {};
  return {
    ...e,
    ...(e.topW != null ? { topW: c(e.topW, p.topW) } : {}),
    ...(e.target ? { target: mapTargetWeights(e.target, c, p.target, cInc) } : {}),
    ...(e.planned ? { planned: mapTargetWeights(e.planned, c, p.planned, cInc) } : {}),
    ...(e.plan ? { plan: mapPlanWeights(e.plan, c, p.plan) } : {}),
    ...(Array.isArray(e.sets) ? { sets: e.sets.map((s, i) => mapSetWeights(s, c, p.sets?.[i])) } : {}),
  };
};

/** A workout as it stands in the other unit (frontend/src/lib/units.js convSession). */
const convertWorkoutUnit = (w, from, to, exUnit) => {
  if (!isMap(w)) return w;
  const convOf = id => {
    const pin = exUnitPin(exUnit, id);
    return pin ? v => convertExact(v, from, to, pin === to ? EXACT_VIEW : EXACT_STORE) : v => convertWeight(v, from, to);
  };
  const incOf = id => (exUnitPin(exUnit, id) ? v => convertStep(v, from, to) : v => convertStep(v, from, to, 2));
  const convEntry = e => mapEntryWeights(e, convOf(e?.id), null, incOf(e?.id));
  // A summary (no entries, a saved volume) has no sets to add the volume up from again, so its
  // number moves with the unit, exactly as the client's convSession moves it.
  const empty = Array.isArray(w.entries) && w.entries.length === 0;
  const summary = w.entries == null || (empty && (w.volumeOnly === true || Number(w.vol) > 0));
  const out = { ...w, entries: summary ? [] : (w.entries || []).map(convEntry) };
  if (out.bw != null) out.bw = convertBodyWeight(out.bw, from, to);
  if (summary) {
    if (out.vol != null && out.vol !== '' && Number.isFinite(Number(out.vol))) {
      out.volumeOnly = true;
      out.vol = convertExact(out.vol, from, to);
    }
    return out;
  }
  // The cached volume is dropped, not carried over: it was summed in the unit the snapshot was
  // written in, and the server cannot add it up again (it has no exercise catalogue). A copy
  // that still carries it would overwrite the volume the client recalculated for this unit
  // (review of PR #269); the client adds the volume back from the sets when it restores one.
  delete out.vol;
  return out;
};

/**
 * The conflict records with every version's workout in `to`. A version is a whole workout and
 * a workout is in the profile's unit, so a copy from another unit is brought over before the
 * records are joined. Returns a new map; the one it is given is left as it is.
 */
export function convertConflictUnits(conflicts, from, to, exUnit = null) {
  if (!isMap(conflicts) || from === to) return conflicts;
  const out = {};
  for (const [target, rec] of Object.entries(conflicts)) {
    if (!isMap(rec)) { out[target] = rec; continue; }
    out[target] = { ...rec, versions: list(rec.versions).map(v =>
      (isMap(v) && isMap(v.workout) ? { ...v, workout: convertWorkoutUnit(v.workout, from, to, exUnit) } : v)) };
  }
  return out;
}

/** The unit a document is in. */
const unitOf = S => (S?.unit === 'lb' ? 'lb' : 'kg');

/** A claim as it is stored, or null when it is not a claim at all. */
export function normalizeClaim(c) {
  if (!isMap(c) || c.replaces == null) return null;
  return { replaces: String(c.replaces), at: Number(c.at) || 0 };
}

/** Both copies' lineage: every replacement either copy knows, the later claim winning. */
export function mergeReplaceLineage(a, b) {
  const x = isMap(a) ? a : {}, y = isMap(b) ? b : {};
  const out = {};
  for (const [k, v] of Object.entries(x)) { const c = normalizeClaim(v); if (c) out[k] = c; }
  for (const [k, v] of Object.entries(y)) {
    const c = normalizeClaim(v);
    if (!c) continue;
    const cur = out[k];
    if (!cur || c.at > cur.at || (c.at === cur.at && c.replaces > cur.replaces)) out[k] = c;
  }
  return Object.keys(out).length ? out : null;
}

function normalizeVersion(v) {
  if (!isMap(v) || v.key == null || !isMap(v.workout)) return null;
  return { key: String(v.key), at: Number(v.at) || 0, workout: clone(v.workout) };
}

// A version is one workout as it was at one time. Two versions of one workout that hold
// different training are two versions and not one written twice, so the identity carries a
// digest of what the version holds: the same training written the same way has the same
// digest, and two versions that differ in anything that was trained do not.
const FNV0 = 0x811c9dc5;
const fnv = (h, s) => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h; };
const digestCache = new WeakMap();
const digestOf = w => {
  if (isMap(w)) {
    const hit = digestCache.get(w);
    if (hit != null) return hit;
  }
  const s = JSON.stringify(canonicalWorkout(w)) ?? '';
  const d = `${fnv(FNV0, s).toString(36)}.${fnv(0x1b873593, s).toString(36)}`;
  if (isMap(w)) digestCache.set(w, d);
  return d;
};
/** The identity of a version: the workout it is, and what it holds. */
const versionId = v => `${v.key}#${digestOf(v.workout)}`;
/** The versions of one record in a fixed order: by workout, then by time, then by digest. */
const versionSort = (a, b) => {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  if (a.at !== b.at) return a.at - b.at;
  const da = digestOf(a.workout), db = digestOf(b.workout);
  return da < db ? -1 : da > db ? 1 : 0;
};
/** The payload of a version in a fixed order: the same copy written two ways gives one text. */
const stableJson = o => JSON.stringify(o, (_k, v) => (isMap(v) && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
  : v));
/** The version of one identity that is kept: the later one, and on a tie the greater payload. */
const hasVolume = v => Number.isFinite(v?.workout?.vol);
// The later one wins; on a tie a copy that carries a volume the reader can trust beats one that
// arrives without it (a snapshot converted from another unit drops the cache of that unit), and
// only then the greater payload. Every step compares the two copies, never their order.
const betterVersion = (a, b) => {
  if (b.at > a.at) return b;
  if (b.at < a.at) return a;
  const av = hasVolume(a), bv = hasVolume(b);
  if (av !== bv) return av ? a : b;
  return stableJson(b.workout) > stableJson(a.workout) ? b : a;
};
/** One version of one identity in a map, the better of the two kept. */
const putVersion = (map, nv) => {
  const id = versionId(nv);
  const cur = map.get(id);
  map.set(id, cur ? betterVersion(cur, nv) : nv);
};

/**
 * Both copies' conflict records: the versions unioned, the later resolution winning.
 *
 * The whole record is compared, not only the choice in it, so the answer does not depend on
 * which copy was merged into which: the winner is the one the record written later names, and
 * a tie goes to the greater key; two versions of one workout that hold different training are
 * two versions and neither is dropped.
 */
export function mergeReplaceConflicts(a, b) {
  const x = isMap(a) ? a : {}, y = isMap(b) ? b : {};
  const out = {};
  for (const target of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
    const versions = new Map();
    let at = 0, winner = null, winnerAt = -1, kept = null, keptAt = -1;
    for (const src of [x[target], y[target]]) {
      if (!isMap(src)) continue;
      for (const v of list(src.versions)) {
        const nv = normalizeVersion(v);
        if (!nv) continue;
        putVersion(versions, nv);
      }
      at = Math.max(at, Number(src.at) || 0);
      const w = src.winner != null ? String(src.winner) : null;
      if (w != null) {
        const sa = Number(src.at) || 0;
        if (winner == null || sa > winnerAt || (sa === winnerAt && w > winner)) { winner = w; winnerAt = sa; }
      }
      const k = src.kept != null ? String(src.kept) : null;
      if (k != null) {
        const sa = Number(src.resolvedAt) || 0;
        if (kept == null || sa > keptAt || (sa === keptAt && k > kept)) { kept = k; keptAt = sa; }
      }
    }
    if (!versions.size && !winner) continue;
    out[target] = {
      target, at, winner: winner ?? null, kept,
      resolvedAt: kept ? keptAt : null,
      versions: [...versions.values()].sort(versionSort),
    };
  }
  return Object.keys(out).length ? out : null;
}

const claimAt = (claims, key) => Number(claims?.[key]?.at) || 0;

/**
 * The families of the lineage: one original and everything that descends from it.
 *
 * Two records are one family when the map links them, whichever way the link points: a chain
 * A -> B -> C and a pair of rivals A -> B, A -> C are both one family of one original, and a
 * family is settled as a whole, so a choice made about one of them settles all of them.
 */
function familyGroups(pred) {
  const up = new Map();
  const find = k => {
    let r = k;
    while (up.has(r)) r = up.get(r);
    let c = k;
    while (up.has(c)) { const n = up.get(c); up.set(c, r); c = n; }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (ra < rb) up.set(ra, rb); else up.set(rb, ra);
  };
  const nodes = new Set();
  for (const [k, p] of pred) { nodes.add(k); nodes.add(p); union(k, p); }
  const groups = new Map();
  for (const n of [...nodes].sort()) {
    const r = find(n);
    const arr = groups.get(r) || [];
    arr.push(n);
    groups.set(r, arr);
  }
  return [...groups.values()].map(m => m.slice().sort());
}

/** The original of a family: the member that replaces nothing. A cycle names the earliest claim. */
function familyRoot(members, pred, claims) {
  const tops = members.filter(m => !pred.has(m));
  const pool = tops.length ? tops : members;
  let best = null, bestAt = 0;
  for (const m of pool) {
    const at = claimAt(claims, m);
    if (best == null || at < bestAt || (at === bestAt && m > best)) { best = m; bestAt = at; }
  }
  return best;
}

/** Whether `m` descends from `ancestor` in the map, without looping forever. */
function descendsFrom(m, ancestor, pred) {
  let cur = m, steps = 0;
  while (cur != null && steps++ < MAX_CHAIN_DEPTH) {
    if (cur === ancestor) return true;
    cur = pred.get(cur);
  }
  return false;
}

/** What the person chose for a family, and when. */
function familyResolution(members, recs, root) {
  let best = null;
  for (const m of members) {
    const rec = recs.get(m);
    if (!isMap(rec) || rec.kept == null) continue;
    const kept = String(rec.kept), at = Number(rec.resolvedAt) || 0;
    const rank = m === root ? 1 : 0;
    if (!best || rank > best.rank || (rank === best.rank && (at > best.at || (at === best.at && kept > best.kept)))) {
      best = { kept, at, rank, from: m };
    }
  }
  return best;
}

/**
 * The version of a family that stays in the history: the person's explicit choice decides,
 * until a replacement filed after it supersedes the version they chose.
 */
function familyWinner(members, pred, claims, res) {
  const tips = members.filter(m => !members.some(o => o !== m && pred.get(o) === m));
  const pool = tips.length ? tips : members;
  if (res && members.includes(res.kept)) {
    const kept = res.kept;
    if (res.at > 0) {
      const after = pool.filter(m => m !== kept && claimAt(claims, m) > res.at && descendsFrom(m, kept, pred));
      if (after.length) return pickWinner(after, claims);
    }
    return kept;
  }
  return pickWinner(pool, claims);
}

/** The newest version of one workout the family's records still hold. */
function latestVersionOf(members, recs, key) {
  let best = null;
  for (const m of members) {
    const rec = recs.get(m);
    if (!isMap(rec)) continue;
    for (const v of list(rec.versions)) {
      const nv = normalizeVersion(v);
      if (!nv || nv.key !== key) continue;
      if (!best || nv.at > best.at) best = nv;
    }
  }
  return best;
}

/** Where a workout belongs in a list ordered by day and start. */
const insertSorted = (list, w) => {
  const key = x => [x?.d || '', Number(x?.start) || 0];
  const [d, s] = key(w);
  let i = list.length;
  while (i > 0) {
    const [pd, ps] = key(list[i - 1]);
    if (pd < d || (pd === d && ps <= s)) break;
    i--;
  }
  list.splice(i, 0, w);
  return list;
};

/** The version that wins: the later replacement, and the greater key on a tie. */
function pickWinner(keys, claims) {
  let best = null;
  for (const k of keys) {
    if (best == null) { best = k; continue; }
    const a = claimAt(claims, k), b = claimAt(claims, best);
    if (a > b || (a === b && k > best)) best = k;
  }
  return best;
}

/**
 * The key a removal of a workout is recorded under (lib/sync-merge.js workoutKey): its id, or
 * its day and start when it has none.
 */
const removalKeyOf = w => (w?.id != null ? String(w.id) : `${w?.d}|${w?.start}`);

/**
 * What a merge does with the lineage it holds (frontend/src/lib/replacement-lineage.js).
 *
 * The removals the merge recorded (the stamps of the workouts taken out) are read too: a
 * workout the person deleted is not put back by a merge.
 */
export function lineagePlan(workouts, lineage, conflicts, deleted) {
  const claims = isMap(lineage) ? lineage : {};
  const byKey = new Map();
  for (const w of list(workouts)) {
    const k = workoutKeyOf(w);
    if (k == null || byKey.has(k)) continue;
    byKey.set(k, w);
  }
  // The claim graph: who replaces whom.
  const pred = new Map();
  for (const [k, raw] of Object.entries(claims)) {
    const c = normalizeClaim(raw);
    if (!c) continue;
    pred.set(k, c.replaces);
  }
  const recs = new Map();
  for (const [target, rec] of Object.entries(isMap(conflicts) ? conflicts : {})) {
    if (isMap(rec)) recs.set(target, rec);
  }
  // The families, each settled as a whole.
  const dropped = new Set();
  const restored = new Map();
  const families = [];
  for (const members of familyGroups(pred)) {
    const root = familyRoot(members, pred, claims);
    const res = familyResolution(members, recs, root);
    let winner = familyWinner(members, pred, claims, res);
    // The chosen version has to be somewhere: in the history, or in the record that holds it.
    // A choice that names a version nobody holds any more cannot empty the history.
    let archived = winner != null ? latestVersionOf(members, recs, winner) : null;
    if (winner != null && !byKey.has(winner) && !archived) {
      winner = familyWinner(members, pred, claims, null);
      archived = winner != null ? latestVersionOf(members, recs, winner) : null;
    }
    if (winner == null) continue;
    families.push({ root, members, res, winner });
    for (const m of members) if (m !== winner) dropped.add(m);
    // A newer archived edit outranks the live payload for the same winning identity.
    const live = byKey.get(winner);
    const v = archived;
    if (v && (!live || v.at > workoutTimeOf(live))) {
      // A workout the person deleted is not put back: the removal is newer than the version the
      // record holds, so the version goes no further than the record. A removal that is not newer
      // than a choice of this version is the drop of the round before: the choice wins.
      const removed = Number((isMap(deleted) ? deleted : {})[removalKeyOf(v.workout)]) || 0;
      const chosen = res && res.kept === winner ? Number(res.at) || 0 : 0;
      if (!(removed > 0 && removed >= v.at && removed > chosen)) {
        if (!live) byKey.set(winner, v.workout);
        restored.set(winner, v.workout);
      }
    }
  }
  const out = {};
  for (const [target, rec] of recs) out[target] = clone(rec);
  for (const fam of families) {
    const { root, members, res, winner } = fam;
    const versions = [];
    for (const m of members) {
      const w = byKey.get(m);
      if (!w) continue;
      versions.push({ key: m, at: workoutTimeOf(w), workout: clone(w) });
    }
    const merged = new Map();
    let prev = null;
    for (const m of members) {
      const rec = recs.get(m);
      if (!isMap(rec)) continue;
      if (!prev) prev = rec;
      for (const v of list(rec.versions)) {
        const nv = normalizeVersion(v);
        if (nv) putVersion(merged, nv);
      }
    }
    for (const v of versions) putVersion(merged, v);
    const all = [...merged.values()].sort(versionSort);
    const winnerRecord = all.find(v => v.key === winner);
    const differs = all.some(v => v.key !== winner && materiallyDifferent(v.workout, winnerRecord?.workout));
    const at = Math.max(Number(prev?.at) || 0, ...all.map(v => v.at || 0), claimAt(claims, winner));
    if (!differs && !prev) continue;
    for (const m of members) if (m !== root) delete out[m];
    out[root] = {
      target: root, at, winner,
      kept: res ? res.kept : null,
      resolvedAt: res ? res.at : null,
      versions: all,
    };
  }
  const kept = [];
  for (const w of list(workouts)) {
    const k = workoutKeyOf(w);
    if (k == null || (!dropped.has(k) && !restored.has(k))) kept.push(w);
  }
  for (const w of restored.values()) {
    if (dropped.has(workoutKeyOf(w))) continue;
    insertSorted(kept, w);
  }
  return { workouts: kept, conflicts: Object.keys(out).length ? out : null, dropped: [...dropped] };
}

const byteLength = s => {
  try { return new TextEncoder().encode(s).length; } catch { return s.length; }
};

/** How much room the conflict records take, and whether they are over the limit. */
export function conflictUsage(conflicts) {
  const map = isMap(conflicts) ? conflicts : {};
  const entries = Object.keys(map).length;
  const bytes = byteLength(JSON.stringify(map));
  const unresolved = Object.values(map).filter(r => isMap(r) && r.kept == null).length;
  return {
    entries, bytes, unresolved,
    maxEntries: REPLACEMENT_CONFLICT_MAX,
    maxBytes: REPLACEMENT_CONFLICT_MAX_BYTES,
    over: entries > REPLACEMENT_CONFLICT_MAX || bytes > REPLACEMENT_CONFLICT_MAX_BYTES,
  };
}

/** The latest stamp a copy carries (sync-merge.js highestStamp). */
export function highestStamp(S) {
  let m = 0;
  const see = v => { const n = Math.abs(Number(v) || 0); if (n > m) m = n; };
  if (!S || typeof S !== 'object') return 0;
  see(S._ts); see(S.unitSet?.at); see(S.resetAt);
  if (isMap(S.edited)) for (const v of Object.values(S.edited)) see(v);
  if (isMap(S.deleted)) for (const f of Object.values(S.deleted)) if (isMap(f)) for (const v of Object.values(f)) see(v);
  for (const f of [...ENTRY_LISTS, ...OPTIONAL_COLLECTIONS]) {
    for (const x of list(S[f])) {
      if (!x || typeof x !== 'object') continue;
      see(x._ts);
      if (isMap(x._f)) for (const v of Object.values(x._f)) see(v);
    }
  }
  for (const f of STAMPED_MAPS) {
    if (isMap(S[f])) for (const v of Object.values(S[f])) see(isMap(v) ? v._ts : 0);
  }
  return m;
}

/** `x` stamped as an edit of `old` at `now`, per field (sync-merge.js stampEntry). Mutates `x`. */
export function stampEntry(old, x, now) {
  if (!x || typeof x !== 'object') return x;
  x._ts = now;
  if (!old || typeof old !== 'object') return x;
  const f = isMap(old._f) ? { ...old._f } : {};
  for (const k of new Set([...Object.keys(old), ...Object.keys(x)])) {
    if (ENTRY_META.has(k)) continue;
    if ((k in old) !== (k in x) || !same(old[k], x[k])) f[k] = now;
  }
  if (Object.keys(f).length) x._f = f; else delete x._f;
  const u = settleMarks(x._u, f, now);
  if (u) x._u = u; else delete x._u;
  return x;
}
// An Undo's markers (`_u`, sync-merge.js "Undo"): completed with this edit's stamp, or dropped
// once their field moved on.
function settleMarks(marks, stamps, now) {
  if (!isMap(marks)) return null;
  const out = {};
  for (const [k, m] of Object.entries(marks)) {
    if (!Array.isArray(m)) continue;
    const at = Number(stamps?.[k]) || 0;
    if (m.length === 2 && at === now) out[k] = [Number(m[0]) || 0, Number(m[1]) || 0, now];
    else if (m.length === 3 && at > 0 && Number(m[2]) === at) out[k] = m;
  }
  return Object.keys(out).length ? out : null;
}
const sameEntry = (a, b) => same({ ...a, _ts: 0, _f: 0, _u: 0 }, { ...b, _ts: 0, _f: 0, _u: 0 });

// What the server stamped for the last push of a writer that does not stamp (`_unstamped` on the
// stored document): an older app takes the revision it is told for its own push and reads the
// profile again only once that moves, so the stamps given to its change never reach it, and its
// next push still carries the record from before. Without this, its second change of the same
// setting, plan day or routine field looked like a stale copy of the first and was set back to it
// (RC verify 2026-10-07). `fp` is that writer's record of edits as sent: the same writer pushing
// again over the revision its push made sends the same one. `ed` and `f` hold the stamps it was
// given, per setting and per entry field, as long as they are still the stored ones.
const ownStamp = (m, k, v) => isMap(m) && Number(m[k]) > 0 && Number(m[k]) === Number(v);
function fingerprint(sent) {
  if (!isMap(sent)) return 'none';
  const str = JSON.stringify(Object.keys(sent).sort().map(k => [k, sent[k]]));
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = (Math.imul(b, 33) + c) >>> 0;
  }
  return `${str.length}.${a.toString(36)}.${b.toString(36)}`;
}
function ownRecord(next, now, own, fp) {
  const ed = {}, f = {};
  for (const [k, v] of Object.entries(isMap(next.edited) ? next.edited : {})) {
    if (Number(v) === now || ownStamp(own?.ed, k, v)) ed[k] = Number(v);
  }
  for (const l of ENTRY_LISTS) {
    for (const x of list(next[l])) {
      if (!isMap(x) || x.id == null || !isMap(x._f)) continue;
      const key = `${l}|${x.id}`, m = {};
      for (const [k, v] of Object.entries(x._f)) if (Number(v) === now || ownStamp(own?.f?.[key], k, v)) m[k] = Number(v);
      if (Object.keys(m).length) f[key] = m;
    }
  }
  if (!Object.keys(ed).length && !Object.keys(f).length) return null;
  return { fp, ...(Object.keys(ed).length ? { ed } : {}), ...(Object.keys(f).length ? { f } : {}) };
}

// What each setting, plan day and entry field held before (`_prior` on the stored document, never
// sent to a client): per field, short hashes of its last PRIOR_KEEP values before each change. A
// writer that does not stamp keeps the record of edits it last read and never gets the stamps the
// server gave its own pushes (it reads the profile again only once the revision moves, and its
// whole-document merge after a 409 keeps its own older record), so "a later stamp than the one it
// sent" alone also caught its own next change of that field, and put back a workout set it had just
// logged (RC item-3 analysis 2026-10-07). With this, a field changed after the writer's copy is put
// back only when what it sends is a value the field held before: its old copy coming back. A value
// the field never held is its own new choice and goes through, stamped. A field with no history yet
// (stamped before `_prior` was kept) is put back as before.
// The limit: an older app changing a field back to exactly a value it held before, after another
// device changed it, looks like its old copy and loses to that change.
const PRIOR_KEEP = 6;
const PRIOR_MAX = 5000;
function valueHash(v) {
  const str = v === undefined ? 'u' : JSON.stringify(v);
  let a = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) a = Math.imul(a ^ str.charCodeAt(i), 0x01000193) >>> 0;
  return `${str.length}.${a.toString(36)}`;
}
// `next._prior`: the stored one, with every field this write changes noted, for every writer.
function notePrior(cur, next) {
  const pr = isMap(cur?._prior) ? clone(cur._prior) : {};
  const note = (key, b, a) => {
    if (same(b, a)) return;
    const h = valueHash(b);
    delete pr[key];                                   // re-added last: the most recently changed go last
    pr[key] = [...list(cur?._prior?.[key]).filter(x => x !== h), h].slice(-PRIOR_KEEP);
  };
  for (const k of new Set([...Object.keys(cur || {}), ...Object.keys(next)])) {
    if (OWN_MERGE.has(k)) continue;
    if (PER_KEY.has(k)) {
      const pm = isMap(cur[k]) ? cur[k] : {}, nm = isMap(next[k]) ? next[k] : {};
      for (const s of new Set([...Object.keys(pm), ...Object.keys(nm)])) note(`${k}.${s}`, pm[s], nm[s]);
    } else if (k in next) note(k, cur[k], next[k]);
  }
  const live = new Set();
  for (const f of ENTRY_LISTS) {
    const before = new Map(list(cur?.[f]).filter(x => isMap(x) && x.id != null).map(x => [x.id, x]));
    for (const x of list(next[f])) {
      if (!isMap(x) || x.id == null) continue;
      live.add(`${f}|${x.id}`);
      const o = before.get(x.id);
      if (!o || sameEntry(o, x)) continue;
      for (const k of new Set([...Object.keys(o), ...Object.keys(x)])) if (!ENTRY_META.has(k)) note(`${f}|${x.id}|${k}`, o[k], x[k]);
    }
  }
  // An entry that is gone takes its history with it; the oldest changed fields go past PRIOR_MAX.
  for (const key of Object.keys(pr)) {
    if (!ENTRY_LISTS.some(f => key.startsWith(`${f}|`))) continue;
    if (!live.has(key.slice(0, key.lastIndexOf('|')))) delete pr[key];
  }
  const ks = Object.keys(pr);
  for (const key of ks.slice(0, Math.max(0, ks.length - PRIOR_MAX))) delete pr[key];
  if (Object.keys(pr).length) next._prior = pr; else delete next._prior;
}
// Step 2: what a writer that does not stamp changed against the copy it read, stamped at `now`.
function stampUnstamped(cur, next, sent, now, own = null) {
  // Whether `v` is a value the field held before (see notePrior); a field with no history: yes.
  const pr = isMap(cur?._prior) ? cur._prior : {};
  const wasBefore = (key, v) => !Array.isArray(pr[key]) || pr[key].includes(valueHash(v));
  // Removals: every entry the stored copy had and this one lacks, unless already on record.
  const del = isMap(next.deleted) ? next.deleted : {};
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const time = DEL_TIME[f] || (() => 0);
    const have = new Set(list(next[f]).filter(x => x != null).map(x => String(key(x))));
    for (const x of list(cur[f])) {
      if (x == null) continue;
      const k = String(key(x));
      if (have.has(k)) continue;
      const m = isMap(del[f]) ? del[f] : (del[f] = {});
      if (!(Number(m[k]) > 0 && Number(m[k]) >= time(x))) m[k] = Math.max(now, time(x) + 1);
    }
    if (isMap(del[f])) capStamps(del[f]);
  }
  if (Object.keys(del).length) next.deleted = del;
  // Settings and plan days changed, whose stamp the writer did not move past the stored one.
  //
  // Unless the stored value was changed, by its own stamp, after the copy this writer worked on:
  // the stamps it sends back are the ones it last read (v1.3.9 keeps the record it does not know),
  // so a stamp of the stored copy later than the writer's own means it never saw that change.
  // Then what it sends is the value from before (a phone back from a dead spot, whose merge kept
  // its whole older copy) or a change made at the same time without seeing the other: the stamped
  // change stays. A writer that sends no record at all cannot be placed and goes through as before.
  const ed = isMap(next.edited) ? next.edited : {};
  const mine = isMap(sent) ? sent : {}, theirs = isMap(cur.edited) ? cur.edited : {};
  const moved = k => (Number(mine[k]) || 0) > (Number(theirs[k]) || 0);
  // A stamp the server gave this same writer's previous push is its own change, not one it missed.
  const stale = k => isMap(sent) && (Number(theirs[k]) || 0) > (Number(mine[k]) || 0) && !ownStamp(own?.ed, k, theirs[k]);
  for (const k of new Set([...Object.keys(cur), ...Object.keys(next)])) {
    if (OWN_MERGE.has(k)) continue;
    const p = cur[k], n = next[k];
    if (PER_KEY.has(k)) {
      const pm = isMap(p) ? p : {}, nm = isMap(n) ? n : {};
      for (const s of new Set([...Object.keys(pm), ...Object.keys(nm)])) {
        const sk = `${k}.${s}`;
        if ((s in pm) === (s in nm) && same(pm[s], nm[s])) continue;
        if (stale(sk) && wasBefore(sk, nm[s])) {
          const into = isMap(next[k]) ? next[k] : (next[k] = {});
          if (s in pm) into[s] = clone(pm[s]); else delete into[s];
        } else if (!moved(sk)) ed[sk] = now;
      }
    } else if (n !== undefined && !same(p, n)) {   // absent: a field the writer does not know
      if (stale(k) && wasBefore(k, n)) { if (k in cur) next[k] = clone(p); else delete next[k]; }
      else if (!moved(k)) ed[k] = now;
    }
  }
  // The order of the routines (sync-merge.js ORDER_KEY), the same way: a reorder is stamped, an
  // older copy's order of routines another device reordered since is put back as stored.
  if (Array.isArray(next.routines) && orderMoved(cur.routines, next.routines)) {
    if (stale(ORDER_KEY)) next.routines = inOrderOf(cur.routines, next.routines);
    else if (!moved(ORDER_KEY)) ed[ORDER_KEY] = now;
  }
  if (Object.keys(ed).length) next.edited = ed;
  // Entries edited without stamps of their own: a routine, a custom exercise, a profile, a card,
  // a workout whose content changed. The same rule per field: one the stored entry changed (`_f`)
  // after the version this writer worked on (its `_f`, as last read) keeps the stored value. An
  // older app keeps the version of an entry edited last as a whole, so its edit of the name used to
  // bring back the sets as they were before another device changed them.
  for (const f of ENTRY_LISTS) {
    const before = new Map(list(cur[f]).filter(x => x && x.id != null).map(x => [x.id, x]));
    for (const x of list(next[f])) {
      if (!x || typeof x !== 'object' || x.id == null) continue;
      const old = before.get(x.id);
      if (!old) { if (f !== 'workouts' && x._ts == null) x._ts = now; continue; }
      if (sameEntry(old, x)) continue;
      if (isMap(sent) || isMap(x._f)) {
        const base = isMap(x._f) ? x._f : {}, of = isMap(old._f) ? old._f : {};
        for (const k of new Set([...Object.keys(old), ...Object.keys(x)])) {
          if (ENTRY_META.has(k) || !((Number(of[k]) || 0) > (Number(base[k]) || 0))) continue;
          if (ownStamp(own?.f?.[`${f}|${x.id}`], k, of[k])) continue;
          if ((k in old) === (k in x) && same(old[k], x[k])) continue;
          if (!wasBefore(`${f}|${x.id}|${k}`, x[k])) continue;
          if (k in old) x[k] = clone(old[k]); else delete x[k];
        }
        const fx = { ...base };
        for (const [k, v] of Object.entries(of)) if (!((Number(fx[k]) || 0) >= (Number(v) || 0))) fx[k] = v;
        if (Object.keys(fx).length) x._f = fx; else delete x._f;
        if (sameEntry(old, x)) { x._ts = Math.max(Number(x._ts) || 0, Number(old._ts) || 0); continue; }
      }
      stampEntry(old, x, now);
    }
  }
}

// The monthly challenges (frontend/src/lib/challenges.js mergeChallenges, hand-copied): per month,
// the picks made first and every challenge either copy completed of them, the last 24 months,
// capped lists. A badge earned on one device is never lost to a push of a copy from before it,
// whoever writes (a reset aside, which starts the profile over).
const CH_ID = /^[a-z][a-z0-9-]{0,31}$/;
const CH_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const CHALLENGE_MONTHS = 24;
const CHALLENGE_PICKS = 3;
function cleanChallengePick(p) {
  if (!isMap(p) || !CH_ID.test(p.id)) return null;
  const n = Number(p.n);
  if (!Number.isFinite(n) || n <= 0 || n > 1e7) return null;
  return p.u === 'kg' || p.u === 'lb' ? { id: p.id, n, u: p.u } : { id: p.id, n };
}
function cleanChallengeMonth(v) {
  if (!isMap(v)) return null;
  const picked = [];
  for (const p of list(v.picked)) {
    const c = cleanChallengePick(p);
    if (c && !picked.some(x => x.id === c.id)) picked.push(c);
    if (picked.length >= CHALLENGE_PICKS) break;
  }
  const ids = picked.map(p => p.id);
  const done = [...new Set(list(v.done).filter(id => typeof id === 'string' && CH_ID.test(id)))]
    .filter(id => !ids.length || ids.includes(id)).slice(0, CHALLENGE_PICKS).sort();
  const at = Number(v.at);
  if (!picked.length && !done.length) return null;
  return { picked, done, at: Number.isFinite(at) && at > 0 ? at : 0 };
}
export function cleanChallenges(v) {
  if (!isMap(v)) return null;
  const out = {};
  for (const k of Object.keys(v).filter(k => CH_MONTH.test(k)).sort().slice(-CHALLENGE_MONTHS)) {
    const m = cleanChallengeMonth(v[k]);
    if (m) out[k] = m;
  }
  return Object.keys(out).length ? out : null;
}
export function mergeChallenges(a, b) {
  const x = cleanChallenges(a), y = cleanChallenges(b);
  if (!x || !y) return x || y || undefined;
  const out = {};
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const p = x[k], q = y[k];
    if (!p || !q) { out[k] = p || q; continue; }
    const first = !q.picked.length ? p : !p.picked.length ? q
      : (p.at || Infinity) < (q.at || Infinity) ? p : (q.at || Infinity) < (p.at || Infinity) ? q
        : JSON.stringify(p.picked) <= JSON.stringify(q.picked) ? p : q;
    out[k] = { picked: first.picked, done: [...p.done, ...q.done], at: first.at };
  }
  return cleanChallenges(out) || undefined;
}

// The Coach's chat, log and Undo snapshots (sync-merge.js mergeCoach): joined with the stored
// ones rather than replaced, for a writer that does not stamp. It keeps `coach` as one value it read
// earlier, so its push dropped every line another device had added since (#779). An Undo's log
// entry names the snapshot it used, which then stays out.
export const COACH_CAPS = { chat: 40, log: 50, snapshots: 3 };
const COACH_NAMESPACE_MAX = 256 * 1024;
export const snapshotKey = x => (isMap(x) ? (x.id != null ? String(x.id) : `${Number(x.at) || 0}|${x.proposalId ?? ''}`) : null);
const coachKey = { chat: x => (isMap(x) && x.id != null ? String(x.id) : null), log: x => (isMap(x) && x.id != null ? String(x.id) : null), snapshots: snapshotKey };
function unionInTime(xs, ys, key) {
  const seen = new Set(), out = [];
  let i = 0;
  for (const [from, l] of [[0, list(xs)], [1, list(ys)]]) {
    let at = 0;
    for (const x of l) {
      if (x == null) continue;
      const k = key(x);
      if (Number(x?.at) > 0) at = Number(x.at);
      if (k == null) { if (!from) out.push({ x, at, from, i: i++ }); continue; }
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ x, at, from, i: i++ });
    }
  }
  out.sort((a, b) => a.at - b.at || a.from - b.from || a.i - b.i);
  return out.map(e => e.x);
}
/** `win`'s Coach namespace with its chat, log and snapshots joined with `other`'s (sync-merge.js mergeCoach). */
export function mergeCoach(win, other) {
  if (!isMap(win) || !isMap(other)) return win === undefined ? win : clone(win);
  const out = clone(win);
  for (const f of ['chat', 'log', 'snapshots']) {
    if (!Array.isArray(win[f]) && !Array.isArray(other[f])) continue;
    out[f] = clone(unionInTime(win[f], other[f], coachKey[f]));
  }
  const used = new Set(), byProposal = [];
  for (const e of list(out.log)) {
    if (!isMap(e) || e.kind !== 'revert') continue;
    if (e.snap != null) used.add(String(e.snap));
    else if (e.proposalId != null) byProposal.push(e);
  }
  if (out.snapshots) {
    out.snapshots = out.snapshots.filter(x => !used.has(snapshotKey(x)) &&
      !byProposal.some(e => x?.proposalId === e.proposalId && (Number(x?.at) || 0) <= (Number(e.at) || 0)));
  }
  for (const [f, max] of Object.entries(COACH_CAPS)) if (Array.isArray(out[f]) && out[f].length > max) out[f] = out[f].slice(-max);
  let guard = 0;
  while (JSON.stringify(out).length > COACH_NAMESPACE_MAX && guard++ < 60) {
    if (list(out.chat).length > 8) out.chat.shift();
    else if (list(out.snapshots).length > 1) out.snapshots.shift();
    else if (list(out.log).length > 1) out.log.shift();
    else break;
  }
  return out;
}

const ORDER_KEY = 'routineOrder';
/** Whether two lists hold the routines both have in a different order (sync-merge.js orderMoved). */
export function orderMoved(a, b) {
  const ida = list(a).map(r => r?.id).filter(id => id != null), idb = list(b).map(r => r?.id).filter(id => id != null);
  const inA = new Set(ida), inB = new Set(idb);
  return JSON.stringify(ida.filter(id => inB.has(id))) !== JSON.stringify(idb.filter(id => inA.has(id)));
}
// `xs` with the routines `order` also has in its order, each other one after its nearest earlier
// neighbour in `xs` (sync-merge.js unionByNeighbours).
function inOrderOf(order, xs) {
  const by = new Map(list(xs).filter(x => x?.id != null).map(x => [x.id, x]));
  const out = list(order).filter(x => x?.id != null && by.has(x.id)).map(x => by.get(x.id));
  const at = new Set(out.map(x => x.id));
  let prev = null;
  for (const x of list(xs)) {
    if (x?.id == null) { out.push(x); continue; }
    if (!at.has(x.id)) {
      const i = prev == null ? -1 : out.findIndex(y => y?.id === prev);
      out.splice(i + 1, 0, x);
      at.add(x.id);
    }
    prev = x.id;
  }
  return out;
}

// Step 0, for a writer that does not stamp: what it left out because it does not know it comes
// back from the stored copy. An app from before a field existed rebuilds what it edits from the
// fields it knows: v1.3.9's exercise sheet saved a routine's exercise as sets, reps and weight,
// and the pyramid built on an updated phone (`pyramid`, `pyramidRest`) was gone on every device.
// The same for a setting, a routine, a workout, a custom exercise, card or profile, an exercise
// of a routine, an exercise and a set of a logged workout.
//
// What such a writer can drop on purpose is what it knows: `V139_DROPS` lists, per place, every
// key v1.3.9 (the last app that does not stamp) removes or rebuilds itself. A missing key there
// is a removal and goes through; any other missing key is one it never knew and is put back.
// A key put back that it had in fact cleared is one tap to clear again; a dropped one was lost.
// API planners send back what they read, so for them this changes nothing.
const V139_DROPS = {
  state: new Set(['showRir']),
  routines: new Set(['excludeFromProgression']),
  'routines.ex': new Set(['id', 'sg', 'sets', 'min', 'speed', 'mode', 'sec', 'weight', 'bodyweight', 'prog',
    'inc', 'deloadFactor', 'note', 'warmupSets', 'restSec', 'reps', 'side', 'repsMin', 'repsMax', 'intensifier']),
  customEx: new Set(['media', 'url']),
  equipProfiles: new Set(),
  gymCards: new Set(),
  workouts: new Set(['media', 'note', 'name', 'bw', 'prs', 'vol', 'routineIds']),
  'workouts.entries': new Set(['sg', 'note', 'notePin', 'noProg', 'topW']),
  'workouts.entries.sets': new Set(['w', 'r', 'sec', 'min', 'km', 'dist', 'speed', 'rir', 'rpe', 'planSec', 'note',
    'done', 'weightOrigin', 'at', 'sides', 'type', 'drops', 'clusters', 'warmup']),
};
// The lists inside an entry that are walked too, and how their items are matched.
const NESTED = { routines: ['ex'], workouts: ['entries'], 'workouts.entries': ['sets'] };
// Server bookkeeping and the records merged on their own: never put back from the stored copy.
const NOT_KEPT = new Set(['_rev', '_wid', '_wids', '_unstamped', '_prior', 'active', 'resetAt', 'resetIds', 'deleted', 'edited']);

// `x` with every key of `old` it lacks and the writer cannot have dropped on purpose. Mutates `x`.
function keepKeys(old, x, place) {
  if (!isMap(old) || !isMap(x)) return;
  const drops = V139_DROPS[place] || new Set();
  for (const k of Object.keys(old)) {
    if (k in x || drops.has(k) || ENTRY_META.has(k) || (place === 'state' && NOT_KEPT.has(k))) continue;
    x[k] = clone(old[k]);
  }
  for (const f of NESTED[place] || []) {
    const a = old[f], b = x[f];
    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    for (const [o, n] of pairItems(a, b)) keepKeys(o, n, `${place}.${f}`);
  }
}
// Which item of `a` each item of `b` is: by `id` when every id is there and once per list; with
// ids that repeat (the same exercise twice in a routine), along the longest run of ids both lists
// share in order, so an exercise added, taken out or moved leaves the others paired; without ids
// (the sets of an exercise), by position only when the lists are as long as each other. Anything
// else (a set taken out of the middle) is not guessed at.
function pairItems(a, b) {
  const ids = xs => xs.map(x => (isMap(x) ? x.id : undefined));
  const ia = ids(a), ib = ids(b);
  const unique = xs => xs.every(k => k != null) && new Set(xs).size === xs.length;
  if (unique(ia) && unique(ib)) {
    const by = new Map(a.map(x => [x.id, x]));
    return b.filter(x => by.has(x.id)).map(x => [by.get(x.id), x]);
  }
  if (ia.every(k => k != null) && ib.every(k => k != null) && a.length * b.length <= 40000) {
    const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) L[i][j] = same(ia[i], ib[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
    const out = [];
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (same(ia[i], ib[j])) { out.push([a[i], b[j]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    return out;
  }
  if (a.length !== b.length || ia.some((k, i) => k !== ib[i])) return [];
  return b.map((x, i) => [a[i], x]);
}
/** Step 0 (above): put back into `next` what a writer that does not stamp left out of `cur`. */
export function keepUnknown(cur, next) {
  if (!isMap(cur) || !isMap(next)) return next;
  keepKeys(cur, next, 'state');
  for (const f of [...ENTRY_LISTS, ...OPTIONAL_COLLECTIONS]) {
    if (!Array.isArray(cur[f]) || !Array.isArray(next[f])) continue;
    const before = new Map(cur[f].filter(x => isMap(x) && x.id != null).map(x => [x.id, x]));
    for (const x of next[f]) if (isMap(x) && x.id != null && before.has(x.id)) keepKeys(before.get(x.id), x, f);
  }
  return next;
}

// Step 3: an entry held while a removal on record says it was deleted after its last edit is
// kept, and marked as added back.
function keepHeld(next, now) {
  const del = next.deleted;
  if (!isMap(del)) return;
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const m = del[f];
    if (!isMap(m)) continue;
    const time = DEL_TIME[f] || (() => 0);
    for (const x of list(next[f])) {
      if (x == null) continue;
      const k = String(key(x));
      const at = Number(m[k]) || 0;
      if (at > 0 && at >= time(x)) m[k] = -Math.max(now, at + 1);
    }
  }
}

/**
 * PUT /api/data's stamping (see the top of this file). With `report`, `report.changed` says whether
 * the document stored differs from what a writer that does not stamp sent, beyond stamps: a field
 * it did not know or a newer value was put back (server.js then makes sure it reads the result).
 * `cur` is the stored document (or null),
 * `next` the one being written (mutated in place), `opts.overRead` true when the writer sent the
 * revision it read and it is the current one, `opts.stamped` true for a writer that stamps its own
 * changes (the app), `opts.now` the server's clock.
 */
// What a document says, without its stamps and the server's bookkeeping: whether the server put
// back anything of what a writer sent (stampPut's `report`).
const BOOKKEEPING = new Set(['_ts', '_f', '_u', '_rev', '_wid', '_wids', '_unstamped', '_prior', 'edited', 'deleted', 'undone']);
const content = S => JSON.stringify(S, (k, v) => (BOOKKEEPING.has(k) ? undefined : v));

export function stampPut(cur, next, { overRead = false, stamped = false, now = Date.now(), report = null } = {}) {
  if (!next || typeof next !== 'object') return next;
  const t = Math.max(Number(now) || 0, highestStamp(cur) + 1, highestStamp(next) + 1);
  const reset = (Number(next.resetAt) || 0) > (Number(cur?.resetAt) || 0);
  const sent = isMap(next.edited) ? { ...next.edited } : null;
  // The note of what the server stamped for an older app outlives the writes in between (an updated
  // app's, or one not over the revision it read), for as long as each stamp is still the stored one:
  // the older app's merge after the 409 such a write causes keeps its own record of edits, so its
  // next push still matches the fingerprint, and its own change is still its own.
  const prevOwn = isMap(cur?._unstamped) ? cur._unstamped : null;
  delete next._unstamped;
  delete next._prior;
  if (cur && !reset) {
    const d = mergeDeletions(cur.deleted, next.deleted);
    if (d) next.deleted = d; else delete next.deleted;
    const e = mergeEdits(cur.edited, next.edited);
    // The write ids are the server's bookkeeping, never a setting: an older app's push used to get
    // them stamped as one it changed (QA 2026-10-07), and such a stamp is dropped here.
    if (e) { delete e._wid; delete e._wids; }
    if (e && Object.keys(e).length) next.edited = e; else delete next.edited;
    // The replacement lineage and the conflict records are joined with the stored ones, the way
    // `deleted` and `edited` are: they never shrink, so a writer that knows nothing of them
    // cannot erase what another device recorded. The workout list itself is never merged here
    // (the server joins records, not lists): the rule that settles two replacements of one
    // workout is the app's, in frontend/src/lib/sync-merge.js.
    const l = mergeReplaceLineage(cur.replaceLineage, next.replaceLineage);
    if (l) next.replaceLineage = l; else delete next.replaceLineage;
    // The conflict records hold whole workouts, and a workout is in the profile's unit: the
    // stored ones are brought into the unit of the document they are stored in, the way the
    // client brings a whole copy over (frontend/src/lib/sync-merge.js inUnitOf). A stored copy
    // in another unit would put its weights into this document, and the version the person
    // keeps would come back as 100 lb for the 100 kg it was.
    const curConflicts = next.unitSet?.convert === false
      ? cur.replaceConflicts
      : convertConflictUnits(cur.replaceConflicts, unitOf(cur), unitOf(next), cur.exUnit);
    const c = mergeReplaceConflicts(curConflicts, next.replaceConflicts);
    if (c) next.replaceConflicts = c; else delete next.replaceConflicts;
    const before = !stamped && report ? content(next) : null;
    if (!stamped) keepUnknown(cur, next);
    if (!stamped && overRead) {
      const fp = fingerprint(sent);
      const own = isMap(cur._unstamped) && cur._unstamped.fp === fp ? cur._unstamped : null;
      stampUnstamped(cur, next, sent, t, own);
      const rec = ownRecord(next, t, own, fp);
      if (rec) next._unstamped = rec;
    } else if (prevOwn && !reset) {
      const rec = ownRecord(next, NaN, prevOwn, prevOwn.fp);
      if (rec) next._unstamped = rec;
    }
    if (!stamped && isMap(next.coach) && isMap(cur.coach)) next.coach = mergeCoach(next.coach, cur.coach);
    if (isMap(next.challenges) && isMap(cur.challenges)) next.challenges = mergeChallenges(next.challenges, cur.challenges);
    if (before != null && content(next) !== before) report.changed = true;
  }
  const optionalBefore = !stamped && report ? content(next) : null;
  if (!stamped && !reset) stampOptionalCollections(cur, next, t);
  mergeOptionalCollections(cur, next, next);
  if (optionalBefore != null && content(next) !== optionalBefore) report.changed = true;
  keepHeld(next, t);
  if (cur && !reset) notePrior(cur, next);
  return next;
}
