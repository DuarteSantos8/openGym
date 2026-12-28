// Rotation — the in-app half of the queue (lib/queue.js).
//
//   S.rotation = null | { id: string, sequence: string[], label: string, at?: number }
//
// REST DAYS AND REPEATS (#536) — the sequence may hold a routine more than once (A→B→C→B→D) and
// 'rest' entries (a day off between two sessions). A pass (S.queue) is still a SET of sessions,
// done by routine id (queue.js, and api/queue.js for the reminders, which this never touches), so
// such a loop runs as SEGMENTS: from `at`, the sessions up to the next rest or the next routine
// already in the segment. A, B, C, rest, B, D runs as the pass [A, B, C], then one day off, then
// [B, D]. `at` is where the running segment starts in the sequence. A rest day is a pass that
// starts later: the next segment's startsOn is pushed back one day per 'rest' after the one that
// just finished, and until then the loop shows nothing for the day (queueView's `waiting`).
// A sequence with neither (every loop made before #536) is SIMPLE and runs exactly as it always
// did: one pass of all its routines, rotated after the session that closed it.
//
// `S.rotation` is a DEFINITION, never a live queue: what the calendar, the reminders and the MCP
// resolve is always `S.queue`. `scheduleModeOf` is Home/Plan's own display choice: a live queue
// always wins regardless of `S.scheduleMode` (an external writer never has to know the flag
// exists), and the flag itself exists only to hold Rotation selected — weekday grid hidden, both
// screens showing the rotation editor — from the moment it is chosen through to the first
// routine being added, since there is no queue yet at that point to derive anything from.
//
// OWNERSHIP — `S.queue.rotationId === S.rotation.id` marks a pass this app manages: only such a
// pass refills itself when it completes. A planner's queue omits `rotationId`, so it completes
// and waits for its writer; saving it from Plan's editor adopts it (stamps the id) and opts it
// into refill from that point on. The token also stops a stale saved rotation from reclaiming
// somebody else's queue that happens to hold the same routine ids.
//
// THE ONE-DAY BOUNDARY — a new pass created by a completion starts the day AFTER the workout
// that closed the old one. The done rule (queue.js) credits a workout dated on or after
// `startsOn` whose name matches the routine even when its `start` predates `since` — the
// fallback for an early or unreliable clock. Without the boundary the session that finished the
// old pass would immediately tick an item of the new one.

import { isoOf, todayISO, uid } from './format.ts'
import { queueOf, queueView, queueDone } from './queue.ts'
import { dayPick, setDayPick } from './day-pick.ts'

const routineIdsOf = w => (Array.isArray(w?.routineIds) ? w.routineIds : (w?.routineId ? [w.routineId] : []))
const dayAfter = iso => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + 1); return isoOf(d) }

/** 'rotation' while a usable live queue exists, or once chosen with nothing built yet (S.scheduleMode). */
export const scheduleModeOf = S => (queueOf(S) || S?.scheduleMode === 'rotation') ? 'rotation' : 'week'

/** A queue payload arrived but is unusable (malformed, duplicate-only, all-deleted): Week + a fix-up in Plan. */
export const queueRecovery = S => S?.queue != null && !queueOf(S)

/** The saved sequence's routines that still exist, first occurrence of each — the ids a new pass gets. */
export const rotationIds = S => {
  const seq = Array.isArray(S?.rotation?.sequence) ? S.rotation.sequence : []
  const routines = Array.isArray(S?.routines) ? S.routines : []
  return seq.filter((id, i) => seq.indexOf(id) === i && routines.some(r => r.id === id))
}

const newPass = (ids, label, rotationId, startsOn, since) => ({ ids, since, startsOn, label, rotationId })

export const REST = 'rest'
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }

/**
 * The saved sequence as the loop runs it (#536): routines that still exist, repeats kept, and
 * 'rest' entries. Rests are never first in a run of the loop that has no session at all.
 */
export const sequenceOf = S => {
  const seq = Array.isArray(S?.rotation?.sequence) ? S.rotation.sequence : []
  const routines = Array.isArray(S?.routines) ? S.routines : []
  const out = seq.filter(id => id === REST || routines.some(r => r.id === id))
  return out.some(id => id !== REST) ? out : []
}

/** A loop with no rest day and no routine twice: one pass of all of it, as before #536. */
export const isSimpleSequence = seq => !seq.includes(REST) && seq.every((id, i) => seq.indexOf(id) === i)

/**
 * The segment of `seq` that starts at `at` (skipping rests there): `{ start, ids, rest, next }`.
 * `ids` runs to the next rest, the next routine already in it, or the end of the sequence; `rest`
 * is how many rest days follow it (round the end of the sequence too); `next` is where the next
 * segment starts. Null for a sequence without a session.
 */
export function segmentAt(seq, at = 0) {
  const n = seq.length
  if (!n || !seq.some(id => id !== REST)) return null
  let start = Number.isInteger(at) && at >= 0 && at < n ? at : 0
  while (seq[start] === REST) start = (start + 1) % n
  const ids = []
  let i = start
  while (i < n && seq[i] !== REST && !ids.includes(seq[i])) ids.push(seq[i++])
  let rest = 0, k = i % n
  for (let c = 0; c < n && seq[k] === REST; c++) { rest++; k = (k + 1) % n }
  return { start, ids, rest, next: k }
}

/** Workouts that could have credited `q`'s pass: dated on/after its startsOn, matching one of its ids. */
const creditWindow = (s, q) => (s.workouts || [])
  .filter(w => String(w.d || '') >= q.startsOn && routineIdsOf(w).some(id => q.ids.includes(id)))

/**
 * `now`, or later still when a workout already in the credit window would otherwise re-credit
 * the new pass — a backdated or future-clock finish, or one just written by the caller. The done
 * rule's first clause is `w.start >= since` with no date bound of its own, so `since` is the only
 * thing keeping an old pass's own workouts from also ticking the new one.
 */
const sinceAfter = (s, q, now) => Math.max(now, ...creditWindow(s, q).map(w => (w.start ?? 0) + 1))

/**
 * Clears dayPlan pins dated `today` or later that name one of `ids` — a pass no longer owns
 * them (dropped by an edit, thrown away by a restart, or ended outright), so a leftover pin never
 * resurfaces as an "open" pin on a session that isn't this pass's any more (pinState, queue.js)
 * or, once no queue is left at all, as a plain routine override history.js was never meant to
 * read it as. A refill (refillAfter) does not call it: a day planned ahead for a session of the
 * rotation is the user's plan for the next round too.
 */
const sweepPins = (s, ids, today) => {
  if (!ids.length) return
  Object.keys(s.dayPlan || {}).forEach(iso => {
    if (iso < today) return
    // A date given several routines (lib/day-pick.ts) loses those sessions and keeps the rest.
    const pick = dayPick(s, iso)
    if (pick.some(id => ids.includes(id))) setDayPick(s, iso, pick.filter(id => !ids.includes(id)))
  })
}

/**
 * The ids an explicit stop or restart sweeps: the pass's own, and for a pass this app manages
 * every routine of its loop. A loop with rest days or repeats runs one segment at a time and a
 * refill keeps plans, so a pin on another segment's routine can still be waiting.
 */
const ownedIds = (s, q) => (q.rotationId && q.rotationId === s.rotation?.id ? [...new Set([...q.ids, ...rotationIds(s)])] : q.ids)

/** Settings → Rotation with a saved rotation and no queue. False when nothing valid is left to start. */
export function startPass(s, today = todayISO(), now = Date.now()) {
  const seq = sequenceOf(s)
  if (seq.length && !isSimpleSequence(seq)) {
    const seg = segmentAt(seq, s.rotation.at)
    s.rotation = { ...s.rotation, at: seg.start }
    s.queue = newPass(seg.ids, s.rotation.label || '', s.rotation.id, today, now)
    return true
  }
  const ids = rotationIds(s)
  if (!ids.length) return false
  s.queue = newPass(ids, s.rotation.label || '', s.rotation.id, today, now)
  return true
}

/**
 * Plan's editor save: create the rotation on the first save, adopt an externally written queue,
 * or apply an ordinary edit. An edit keeps the running pass's `since`/`startsOn`, and the done
 * rule is by routine id since `since`, so progress already logged survives a reorder — and an id
 * added back after it was already trained today reads as done straight away.
 */
export function saveRotation(s, ids, label, today = todayISO(), now = Date.now()) {
  if (!ids.length) return
  if (!isSimpleSequence(ids)) { saveLoop(s, ids, label, today, now); return }
  const prev = queueOf(s)
  const owned = prev ? ownedIds(s, prev) : []
  s.rotation = { id: s.rotation?.id ?? uid(), sequence: ids, label }
  s.queue = {
    ids,
    since: prev?.since ?? now,
    startsOn: prev?.startsOn ?? today,
    label,
    rotationId: s.rotation.id,
    ...(prev?.strict === true ? { strict: true } : {}),
  }
  // A session dropped from the rotation leaves its future pin behind otherwise — dayPlan then
  // still resolves that date to a session the queue no longer has (pinState/queue.js).
  sweepPins(s, (prev?.ids || []).filter(id => !ids.includes(id)), today)
  // Refills keep plans, so a routine of another segment of the old loop can still have one.
  sweepPins(s, owned.filter(id => !ids.includes(id)), today)
  // An edit (e.g. removing the last session still to do) can leave the pass complete on the
  // spot — without this it would sit idle until a workout happened to reach refillAfter. Only an
  // edit that removed or reordered sessions of a pass that already existed: a pass this save just
  // created or grew is complete only because its sessions were trained already, and those
  // workouts are exactly what it should be showing as done (building the loop one routine at a
  // time after training the first one today). The new pass follows refill semantics: it starts
  // the day after the last workout that credited this one, so nothing already logged re-ticks it.
  if (prev && ids.every(id => prev.ids.includes(id)) && queueView(s, today)?.complete) {
    const q = queueOf(s)
    const last = lastCreditDay(s, today)
    sweepPins(s, q.ids, today)
    s.queue = newPass(rotationIds(s), label, s.rotation.id, last ? dayAfter(last) : today, sinceAfter(s, q, now))
  }
}

/**
 * saveRotation for a loop with rest days or repeats (#536): the sequence is saved whole, and the
 * running pass becomes the segment at `at` (kept while it still starts a segment of the edited
 * loop, else the loop's first). The pass keeps its since/startsOn, so progress already logged
 * counts, and a segment the edit left complete rolls on to the next one, as a refill would.
 */
function saveLoop(s, seq, label, today, now) {
  const prev = queueOf(s)
  const ownPrev = !!prev && !!s.rotation && prev.rotationId === s.rotation.id
  const owned = prev ? ownedIds(s, prev) : []
  const at = Number.isInteger(s.rotation?.at) && s.rotation.at < seq.length && seq[s.rotation.at] !== REST ? s.rotation.at : 0
  s.rotation = { id: s.rotation?.id ?? uid(), sequence: seq, label, at }
  const seg = segmentAt(seq, at)
  s.rotation.at = seg.start
  s.queue = {
    ids: seg.ids,
    since: prev?.since ?? now,
    startsOn: prev?.startsOn ?? today,
    label,
    rotationId: s.rotation.id,
    ...(prev?.strict === true ? { strict: true } : {}),
  }
  sweepPins(s, (prev?.ids || []).filter(id => !seg.ids.includes(id)), today)
  // Refills keep plans, so a routine of another segment of the old loop can still have one.
  sweepPins(s, owned.filter(id => !seq.includes(id)), today)
  if (prev && ownPrev && queueView(s, today)?.complete) {
    const q = queueOf(s)
    const last = lastCreditDay(s)
    sweepPins(s, q.ids, today)
    advanceLoop(s, q, last, today, now)
  }
}

/** The next segment of a loop with rest days or repeats, after `q`; `bound` is the day it closed. */
function advanceLoop(s, q, bound, today, now) {
  const seq = sequenceOf(s)
  const seg = segmentAt(seq, s.rotation.at)
  const next = segmentAt(seq, seg.next)
  s.rotation = { ...s.rotation, at: next.start }
  const startsOn = addDays(bound ? dayAfter(bound) : today, seg.rest)
  s.queue = newPass(next.ids, s.rotation.label || '', s.rotation.id, startsOn, sinceAfter(s, q, now))
}

/**
 * Ends the current pass without touching the saved sequence — "Use Fixed Week", or the editor
 * emptied down to nothing. Sweeps the same future pins saveRotation does, so a dropped pass never
 * resurfaces as a plain routine override (history.js) once the weekday plan is back in charge.
 */
export function stopPass(s, today = todayISO()) {
  const q = queueOf(s)
  if (q) sweepPins(s, ownedIds(s, q), today)
  s.queue = null
}

/**
 * "How you train: Rotation", the one switch Plan and Settings share. Holds Rotation selected
 * (S.scheduleMode) and starts a pass from the saved sequence when there is one to start. A
 * malformed queue is not a live pass: Plan's recovery is the honest answer there, not a new pass
 * written over data another client may still fix. Returns true when a pass started.
 */
export function chooseRotation(s, today = todayISO(), now = Date.now()) {
  s.scheduleMode = 'rotation'
  if (queueRecovery(s) || !rotationIds(s).length) return false
  return startPass(s, today, now)
}

/**
 * "How you train: Fixed week". Stops this app's own pass and keeps the saved sequence for a
 * later start; the weekday plan was never touched. A planner's queue (no matching rotationId)
 * is never this app's to drop, so only the mode flag moves for it.
 */
export function chooseFixedWeek(s, today = todayISO()) {
  const q = queueOf(s)
  const external = !!q && (!s.rotation || q.rotationId !== s.rotation.id)
  if (!external) stopPass(s, today)
  s.scheduleMode = 'week'
}

/**
 * The latest date a workout that has happened can carry: today, plus a day of slack for a device
 * in a time zone ahead of this one (the CSV import allows the same). A date past it came from a
 * calendar that is wrong, or from an API client.
 */
const latestDay = today => dayAfter(today)

/**
 * The latest day a workout could have credited the current pass, or null. A date past
 * latestDay(today) is left out: taken as the day the pass was last credited, it parked the next
 * pass until the day after it. A workout dated tomorrow still counts, so the next pass starts
 * after it and that workout cannot be credited to both.
 */
const lastCreditDay = (s, today) => {
  const q = queueOf(s)
  if (!q) return null
  const days = creditWindow(s, q).map(w => w.d).filter(d => d <= latestDay(today))
  return days.length ? days.sort().at(-1) : null
}

/**
 * Plan's "Start new pass": throw the current pass away and begin the saved sequence again, right
 * now. Today is its first day, so Home, Start and the day sheet all name its first session as
 * today's, and nothing logged before this moment counts for it (`strict`, queue.js): a session
 * done earlier today was the old pass's, even under the same routine name.
 */
export function startNewPass(s, today = todayISO(), now = Date.now()) {
  if (!s.rotation) return
  // A loop with rest days or repeats starts over from its first segment (#536).
  const seq = sequenceOf(s)
  const loop = seq.length && !isSimpleSequence(seq) ? segmentAt(seq, 0) : null
  if (loop) s.rotation = { ...s.rotation, at: loop.start }
  const ids = loop ? loop.ids : rotationIds(s)
  if (!ids.length) return
  const q = queueOf(s)
  if (q) sweepPins(s, ownedIds(s, q), today)
  // A live workout on one of the loop's routines, already running when the loop is started over,
  // belongs to the new pass: otherwise `strict` + since=now means it never counts once finished.
  // Still never earlier than the old pass's own workouts (sinceAfter's floor).
  const a = s.active
  const running = a && !a.backfill && Number.isFinite(a.start) && a.start <= now && routineIdsOf(a).some(id => ids.includes(id))
  const since = running ? (q ? sinceAfter(s, q, a.start) : a.start) : (q ? sinceAfter(s, q, now) : now)
  s.queue = { ...newPass(ids, s.rotation.label || '', s.rotation.id, today, since), strict: true }
}

/** Is `ids` some circular ordering of `seq`? (Both already normalized, so ids are unique.) */
const isCircular = (ids, seq) => {
  if (!ids.length || ids.length !== seq.length) return false
  const i = seq.indexOf(ids[0])
  return i >= 0 && ids.every((id, n) => seq[(i + n) % seq.length] === id)
}

/** `seq` rotated to begin just after `afterId`; unchanged when the id is not in it. */
const rotate = (seq, afterId) => {
  const i = seq.indexOf(afterId)
  return i < 0 ? seq : [...seq.slice(i + 1), ...seq.slice(0, i + 1)]
}

const sameList = (a, b) => a.length === b.length && a.every((id, i) => id === b[i])

// `ids` back in the loop `cur`, which was `old` when they were taken out. Only taken out: `old` again,
// every place of theirs. Changed since: that order stays, each goes in once, after the routine it followed.
function placeBack(cur, ids, old) {
  const there = id => id === REST || cur.includes(id)
  if (sameList(old.filter(there), cur)) return old.filter(id => there(id) || ids.includes(id))
  const out = [...cur]
  for (const id of ids.filter(x => old.includes(x)).sort((a, b) => old.indexOf(a) - old.indexOf(b))) {
    const before = old.slice(0, old.indexOf(id)).filter(x => x !== REST && out.includes(x)).at(-1)
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, id)
  }
  return out
}

/**
 * Undo of a Coach change that removed routines (lib/coach-undo.ts), once `ids` are back in S.routines:
 * they get their place in the loop again, and in the running pass this app manages. A pass begun
 * without them no longer matches its loop, and one like that is never refilled (refillAfter).
 * `was`: the loop as it was before, `{ id, sequence, since }` (`since`: that of the pass that ran); without it (a snapshot from an older app) only
 * a loop that still names them can take them back. Another loop, and a planner's queue, stay as they are.
 * @param {any} s @param {string[]} ids @param {{ id: string, sequence: string[], since?: number } | null} [was]
 */
export function putBackInLoop(s, ids, was = null) {
  const r = s.rotation
  if (!r || !Array.isArray(r.sequence)) return
  const kept = id => id === REST || (!ids.includes(id) && s.routines.some(x => x.id === id))
  const before = r.sequence.filter(kept)
  const missing = ids.filter(id => !r.sequence.includes(id))
  const sequence = missing.length && was?.id === r.id && Array.isArray(was.sequence) ? placeBack(r.sequence, missing, was.sequence) : r.sequence
  if (!ids.some(id => sequence.includes(id))) return
  if (sequence !== r.sequence) s.rotation = { ...r, sequence }
  const q = s.queue
  // No pass, or the pass from before, which still names them: `at` is that of the whole loop.
  if (!q || !Array.isArray(q.ids) || q.rotationId !== r.id || q.ids.some(id => ids.includes(id))) return
  // The same where it never named them (another stretch of the loop): nothing moved, so `at` still holds.
  if (!missing.length && was?.id === r.id && was.since != null && was.since === q.since) return
  const run = q.ids.filter(id => s.routines.some(x => x.id === id))
  if (!run.length) return
  const full = sequenceOf(s), wasSimple = isSimpleSequence(before)
  if (isSimpleSequence(full)) {
    if (sameList(run, before)) s.queue = { ...q, ids: full }
    else if (isCircular(run, before)) { const i = full.indexOf(run[0]); s.queue = { ...q, ids: [...full.slice(i), ...full.slice(0, i)] } }
    return
  }
  // A loop with rest days or repeats: `at` counts in the longer loop now, and the pass is its stretch there.
  const old = wasSimple ? null : segmentAt(before, r.at)
  if (wasSimple ? !isCircular(run, before) : !old || !sameList(run, old.ids)) return
  const places = full.map((id, i) => (ids.includes(id) ? -1 : i)).filter(i => i >= 0)
  const seg = segmentAt(full, wasSimple ? full.indexOf(run[0]) : places[old.start])
  s.rotation = { ...s.rotation, at: seg.start }
  s.queue = { ...q, ids: seg.ids }
}

/**
 * Called with the state a finished workout has just been written into, before refillAfter. A
 * workout on a session the running pass this app manages already counted done (a redo) starts
 * the pass over from that session: the rotation rotated to begin with it (the earliest in
 * sequence order when it credits several), strict from this workout's start and dated from its
 * day, so this workout counts for its first session and nothing logged before it does. Plans are
 * kept. A loop with rest days or repeats (#536) keeps its segments, and a pass that no longer
 * matches its rotation is left for the editor. Returns true when it replaced `s.queue`.
 */
export function restartOnRedo(s, w, today = todayISO()) {
  const q = queueOf(s)
  if (!q?.rotationId || !s.rotation?.id || q.rotationId !== s.rotation.id) return false
  if (!isSimpleSequence(sequenceOf(s))) return false
  const seq = rotationIds(s)
  if (!isCircular(q.ids, seq) || !Number.isFinite(w?.start) || !w.d) return false
  const others = (s.workouts || []).filter(x => x !== w && (w.id == null || x.id !== w.id))
  // The new pass counts by clock from this start, so a workout of the pass started after it would
  // count for it too: a backdated redo like that only credits.
  if (others.some(x => (x.start ?? 0) >= w.start && routineIdsOf(x).some(id => q.ids.includes(id)))) return false
  const before = queueDone({ ...s, workouts: others }, w.d > today ? w.d : today)
  const credited = routineIdsOf(w)
  const redo = seq.find(id => credited.includes(id) && before.includes(id))
  if (!redo) return false
  const i = seq.indexOf(redo)
  s.queue = { ...newPass([...seq.slice(i), ...seq.slice(0, i)], s.rotation.label || '', s.rotation.id, w.d, w.start), strict: true }
  return true
}

/**
 * Called with the state a finished workout has just been written into. Replaces a COMPLETE pass
 * this app manages with the next one and returns true; returns false — leaving `S.queue`
 * untouched — for an incomplete pass, a queue with no matching `rotationId`, or a managed pass
 * that no longer matches its rotation (the editor will resync it on the next save).
 *
 * The next pass is the rotation, rotated so it begins after the final queue id this workout
 * credited: `[A,B,C]` closed by C repeats as `[A,B,C]`, closed by B becomes `[C,A,B]`.
 */
export function refillAfter(s, w, today = todayISO(), now = Date.now()) {
  const q = queueOf(s)
  if (!q?.rotationId || !s.rotation?.id || q.rotationId !== s.rotation.id) return false
  if (!queueView(s, today)?.complete) return false
  const full = sequenceOf(s)
  if (full.length && !isSimpleSequence(full)) {
    // A loop with rest days or repeats (#536): the pass must be the segment at `at`, or the
    // editor resyncs it on its next save, as for a simple loop that no longer matches.
    const seg = segmentAt(full, s.rotation.at)
    if (!seg || seg.ids.length !== q.ids.length || seg.ids.some((id, i) => id !== q.ids[i])) return false
    advanceLoop(s, q, [w.d, lastCreditDay(s)].filter(Boolean).sort().at(-1), today, now)
    return true
  }
  const seq = rotationIds(s)
  if (!isCircular(q.ids, seq)) return false
  const credited = routineIdsOf(w)
  const last = q.ids.filter(id => credited.includes(id)).at(-1) ?? null
  // The same dates as lastCreditDay; with none of them left, the next pass starts today, as an
  // edit's does (saveRotation).
  const bound = [w.d, lastCreditDay(s, today)].filter(d => d && d <= latestDay(today)).sort().at(-1)
  // The rotation's own label only — never the closing pass's (q.label): once adopted from a
  // planner, that would otherwise repeat its original week name ("US W1") on every pass this app
  // generates on its own from then on.
  s.queue = newPass(rotate(seq, last), s.rotation.label || '', s.rotation.id, bound ? dayAfter(bound) : today, sinceAfter(s, q, now))
  return true
}

/**
 * A complete pass this app manages, refilled as the finish that completed it would have
 * (refillAfter), taking the latest workout that credited it as that finish. For a copy that
 * reached this state without a finish on this device: a sync merge that took both devices'
 * sessions of the pass, or kept the other copy's queue over this one's refill. Returns true when
 * it refilled; anything else (no managed pass, an incomplete one) is left alone.
 */
export function refillIfComplete(s, today = todayISO(), now = Date.now()) {
  const q = queueOf(s)
  if (!q?.rotationId || !s.rotation?.id || q.rotationId !== s.rotation.id) return false
  if (!queueView(s, today)?.complete) return false
  const last = creditWindow(s, q).filter(w => w.d <= latestDay(today))
    .sort((x, y) => (x.d === y.d ? (x.start || 0) - (y.start || 0) : x.d < y.d ? -1 : 1)).at(-1)
  return last ? refillAfter(s, last, today, now) : false
}

/**
 * Runs `remove`, which takes routine `id` out of S.routines, and starts the next round when that
 * leaves the running one with nothing to do, as taking it out of the loop does (saveRotation).
 * Otherwise the finished round would sit there, a rest day every day, until some workout happened
 * to be logged. A round that was already complete is left as it was. Returns true when it refilled.
 */
export function refillAfterRemoval(s, id, remove, today = todayISO(), now = Date.now()) {
  const had = queueView(s, today), q = queueOf(s), seq = sequenceOf(s)
  const loop = !!q?.rotationId && q.rotationId === s.rotation?.id && !!seq.length && !isSimpleSequence(seq)
  remove()
  if (!had || had.complete) return false
  if (!loop) return refillIfComplete(s, today, now)
  // A loop with rest days or repeats: where the round ends is read from the loop as it was, since
  // without the routine two stretches can run together, or this one can be gone altogether.
  const seg = segmentAt(seq, s.rotation.at)
  if (!sameList(seg.ids, q.ids)) return false
  const emptied = seg.ids.every(x => x === id)
  if (!emptied && !queueView(s, today)?.complete) return false
  const left = sequenceOf(s)
  if (!left.length) return false
  let to = (seg.start + seg.ids.length) % seq.length, rest = 0
  while (seq[to] === REST || seq[to] === id) { if (seq[to] === REST) rest++; to = (to + 1) % seq.length }
  const at = seq.slice(0, to).filter(x => x !== id).length
  const simple = isSimpleSequence(left)
  const ids = simple ? [...left.slice(at), ...left.slice(0, at)] : segmentAt(left, at).ids
  s.rotation = { ...s.rotation, at: simple ? 0 : at }
  // Nothing was trained in a round that is gone, so there is nothing to rest from either.
  const last = creditWindow(s, q).map(w => w.d).filter(d => d <= latestDay(today)).sort().at(-1)
  const startsOn = emptied ? (q.startsOn > today ? q.startsOn : today) : addDays(last ? dayAfter(last) : today, rest)
  s.queue = newPass(ids, s.rotation.label || '', s.rotation.id, startsOn, sinceAfter(s, q, now))
  // A routine of the next stretch trained today already would tick it on the spot: that starts tomorrow.
  if (queueView(s, today)?.complete) {
    const next = dayAfter(lastCreditDay(s, today) || today)
    if (next > startsOn) s.queue = { ...s.queue, startsOn: next }
  }
  return true
}
