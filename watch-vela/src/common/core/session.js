// Pure-JS session state machine for openGym on Xiaomi Watch S4 (Vela Quick App).
// Ported from DuarteSantos8/openGym watch-zepp/lib/session.js and extended to match
// frontend/src/lib/watch-sync.ts (sid, rpe/rir, restEnd, editSet, clock offset, seq).
// STRICT: only emits event types accepted by api/watch-relay.js:
//   start, setDone, setHr, finish, discard, watchStatus, weighIn

export var ALLOWED_EVENT_TYPES = ['start', 'setDone', 'setHr', 'finish', 'discard', 'watchStatus', 'weighIn']
export var MAX_OFF_MS = 12 * 3600 * 1000
export var OUTBOX_MAX = 300

function num (v) {
  return (typeof v === 'number' && isFinite(v)) ? v : null
}

function str (v) {
  return typeof v === 'string' ? v : (v == null ? null : String(v))
}

function assign () {
  var target = {}
  for (var i = 0; i < arguments.length; i++) {
    var src = arguments[i]
    if (!src || typeof src !== 'object') continue
    var keys = Object.keys(src)
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j]
      target[k] = src[k]
    }
  }
  return target
}

function clampEffort (kind, value) {
  var n = num(value)
  if (n == null) return null
  var snapped = Math.round(n * 2) / 2
  if (kind === 'rpe') return (snapped >= 1 && snapped <= 10) ? snapped : null
  if (kind === 'rir') return (snapped >= 0 && snapped <= 5) ? snapped : null
  return null
}

/* ---------- snapshot parsing ---------- */

function sideRow (v) {
  return {
    w: num(v && v.w),
    r: num(v && v.r),
    done: !!(v && v.done === true)
  }
}

function setRow (v) {
  var o = v && typeof v === 'object' ? v : {}
  var row = {
    w: num(o.w),
    r: num(o.r),
    sec: num(o.sec),
    done: o.done === true,
    warmup: o.warmup === true
  }
  if (typeof o.sid === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(o.sid)) row.sid = o.sid
  if (num(o.at) != null) row.at = num(o.at)
  if (num(o.rest) != null && num(o.rest) >= 0) row.rest = num(o.rest)
  if (o.sides && typeof o.sides === 'object') {
    row.sides = { L: sideRow(o.sides.L), R: sideRow(o.sides.R) }
  }
  if (typeof o.band === 'string' && o.band) row.band = o.band
  if (num(o.m) != null && num(o.m) > 0) row.m = num(o.m)
  var rpe = clampEffort('rpe', o.rpe)
  var rir = clampEffort('rir', o.rir)
  if (rpe != null) row.rpe = rpe
  if (rir != null) row.rir = rir
  return row
}

function entry (v) {
  if (!v || typeof v !== 'object' || v.id == null) return null
  var mode = (v.mode === 'time' || v.mode === 'cardio') ? v.mode : 'reps'
  var e = {
    id: String(v.id),
    name: str(v.name) || String(v.id),
    mode: mode,
    restSec: num(v.restSec),
    last: str(v.last),
    sets: Array.isArray(v.sets) ? v.sets.map(setRow) : []
  }
  if (typeof v.track === 'string' && v.track) e.track = v.track
  if (v.bodyweight === true) e.bodyweight = true
  if (v.perSide === true) e.perSide = true
  if (v.group != null) e.group = String(v.group)
  if (v.best && typeof v.best === 'object') {
    e.best = { w: num(v.best.w), r: num(v.best.r), sec: num(v.best.sec) }
  }
  if (v.assisted === true) e.assisted = true
  if (num(v.step) != null) e.step = num(v.step)
  if (v.unit === 'kg' || v.unit === 'lb') e.unit = v.unit
  return e
}

function entries (v) {
  return Array.isArray(v) ? v.map(entry).filter(Boolean) : []
}

function readySession (v) {
  if (!v || typeof v !== 'object') return null
  var out = {
    routineIds: Array.isArray(v.routineIds) ? v.routineIds.map(String) : [],
    name: str(v.name) || '',
    entries: entries(v.entries)
  }
  if (typeof v.folder === 'string' && v.folder) out.folder = v.folder
  if (v.healthType) out.healthType = String(v.healthType)
  return out
}

function active (v, unit) {
  if (!v || typeof v !== 'object') return null
  var es = entries(v.entries)
  var curIdx = es.length > 0 ? Math.max(0, Math.min(es.length - 1, Math.floor(num(v.cur) || 0))) : 0
  var rest = null
  if (v.rest && num(v.rest.endsAt)) {
    rest = { endsAt: num(v.rest.endsAt) }
    if (num(v.rest.total) != null && num(v.rest.total) > 0) rest.total = num(v.rest.total)
  }
  return {
    id: str(v.id),
    name: str(v.name) || '',
    unit: v.unit === 'lb' ? 'lb' : (v.unit === 'kg' ? 'kg' : unit),
    cur: curIdx,
    restSec: num(v.restSec) || 0,
    rest: rest,
    restPaused: v.restPaused === true,
    restLeft: num(v.restLeft),
    restAt: num(v.restAt) || 0,
    entries: es,
    start: num(v.start),
    pausedAt: num(v.pausedAt),
    activeAt: num(v.activeAt)
  }
}

export function parseSnapshot (json) {
  var o = json
  if (typeof json === 'string') {
    try { o = JSON.parse(json) } catch (e) { return null }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  var unit = o.unit === 'lb' ? 'lb' : 'kg'
  var ready = null
  if (o.ready && typeof o.ready === 'object') {
    ready = {
      today: readySession(o.ready.today),
      others: Array.isArray(o.ready.others) ? o.ready.others.map(readySession).filter(Boolean) : []
    }
  }
  var s = o.settings && typeof o.settings === 'object' ? o.settings : {}
  var show = s.show && typeof s.show === 'object' ? s.show : {}
  var effort = (s.effort === 'rpe' || s.effort === 'rir') ? s.effort : null
  return {
    v: num(o.v) || 1,
    now: num(o.now),
    unit: unit,
    restSec: num(o.restSec),
    active: active(o.active, unit),
    ready: ready,
    settings: {
      restHaptics: s.restHaptics !== false,
      lang: typeof s.lang === 'string' ? s.lang : null,
      effort: effort,
      autoHolds: s.autoHolds === true,
      show: {
        hr: show.hr !== false,
        last: show.last !== false,
        next: show.next !== false
      }
    },
    discarded: Array.isArray(o.discarded) ? o.discarded.map(String) : [],
    streak: o.streak && typeof o.streak === 'object'
      ? { weeks: Math.max(0, Math.floor(num(o.streak.weeks) || 0)), thisWeekDone: o.streak.thisWeekDone === true }
      : null
  }
}

/* ---------- clock offset ---------- */

/** Keep smallest observed (watchClock - phoneClock) inside +/- 12h. */
export function updateClockOffset (prevOff, snapNow, localNow) {
  var sn = num(snapNow)
  var ln = num(localNow)
  if (sn == null || sn <= 0 || ln == null || ln <= 0) return num(prevOff) || 0
  var diff = Math.round(ln - sn)
  if (Math.abs(diff) > MAX_OFF_MS) return num(prevOff) || 0
  var prev = num(prevOff)
  if (prev == null || prev === 0) return diff
  return diff < prev ? diff : prev
}

/* ---------- exercise helpers ---------- */

export function isTimed (e) { return !!(e && e.mode === 'time') }
export function isCardio (e) { return !!(e && e.mode === 'cardio') }
export function weightUnit (e, workoutUnit) { return (e && e.unit) || workoutUnit || 'kg' }

export function factor (e, workoutUnit) {
  var own = weightUnit(e, workoutUnit)
  if (own === workoutUnit) return 1
  return own === 'lb' ? 0.45359237 : 1 / 0.45359237
}

export function stepOf (e, workoutUnit) {
  if (e && e.step > 0) return e.step
  return weightUnit(e, workoutUnit) === 'lb' ? 5 : 2.5
}

export function sideUp (row) {
  if (!row || !row.sides) return null
  if (!row.sides.L.done) return 'L'
  if (!row.sides.R.done) return 'R'
  return null
}

/* ---------- state ---------- */

export function emptyState () {
  return {
    workout: null,
    ready: null,
    settings: {
      restHaptics: true,
      lang: null,
      effort: null,
      autoHolds: false,
      show: { hr: true, last: true, next: true }
    },
    unit: 'kg',
    restSec: 90,
    startedHere: null,
    finishedHere: [],
    pending: {},
    entryIndex: 0,
    skipped: [],
    streak: null,
    synced: false,
    syncedAt: 0
  }
}

export function stateOf (raw) {
  var base = emptyState()
  if (!raw || typeof raw !== 'object') return base
  return assign(base, raw, {
    settings: assign(base.settings, raw.settings, {
      show: assign(base.settings.show, raw.settings && raw.settings.show)
    }),
    pending: raw.pending && typeof raw.pending === 'object' ? raw.pending : {},
    finishedHere: Array.isArray(raw.finishedHere) ? raw.finishedHere : [],
    skipped: Array.isArray(raw.skipped) ? raw.skipped : []
  })
}

export function key (exId, si, side) {
  return side ? (exId + '#' + si + '#' + side) : (exId + '#' + si)
}

export function placeKey (exId, nth, si, side) {
  return 'n' + nth + ':' + key(exId, si, side)
}

export function nthOf (es, ei) {
  var id = es[ei] && es[ei].id
  if (id == null) return 0
  var n = 0
  for (var i = 0; i < ei; i++) {
    if (es[i].id === id) n++
  }
  return n
}

function copyRow (r) {
  var out = assign(r)
  if (r.sides) {
    out.sides = { L: assign(r.sides.L), R: assign(r.sides.R) }
  }
  return out
}

function pendingKeyFor (pending, e, nth, si, side) {
  var pk = placeKey(e.id, nth, si, side)
  if (pending[pk]) return pk
  if (nth === 0) {
    var lk = key(e.id, si, side)
    if (pending[lk]) return lk
  }
  return null
}

function applyPendingRow (row, p) {
  var nextRow = assign(row, {
    done: true,
    w: p.w != null ? p.w : row.w,
    r: p.r != null ? p.r : row.r,
    sec: p.sec != null ? p.sec : row.sec,
    at: p.at
  })
  if (p.rpe !== undefined) {
    if (p.rpe == null) delete nextRow.rpe
    else nextRow.rpe = p.rpe
  }
  if (p.rir !== undefined) {
    if (p.rir == null) delete nextRow.rir
    else nextRow.rir = p.rir
  }
  return nextRow
}

export function markSide (row0, side, w, r, at, effort) {
  if (!row0.sides) return row0
  var one = assign(row0.sides[side], { done: true })
  if (w != null) one.w = w
  if (r != null) one.r = r
  var sides = assign(row0.sides)
  sides[side] = one
  var out = assign(row0, {
    sides: sides,
    done: sides.L.done && sides.R.done,
    r: (sides.L.r || 0) + (sides.R.r || 0),
    w: Math.max(sides.L.w || 0, sides.R.w || 0),
    at: Math.max(row0.at || 0, at)
  })
  if (effort && effort.rpe !== undefined) {
    if (effort.rpe == null) delete out.rpe
    else out.rpe = effort.rpe
  }
  if (effort && effort.rir !== undefined) {
    if (effort.rir == null) delete out.rir
    else out.rir = effort.rir
  }
  return out
}

function withRow (s0, ei, si, row) {
  var es = s0.workout.entries.slice()
  var sets = es[ei].sets.slice()
  sets[si] = row
  es[ei] = assign(es[ei], { sets: sets })
  return assign(s0.workout, { entries: es })
}

export function applySnapshot (s0, snap, now) {
  var ts = now || 0
  var s = assign(s0, {
    ready: snap.ready,
    synced: true,
    syncedAt: ts || s0.syncedAt
  })
  if (snap.unit) s.unit = snap.unit
  if (snap.restSec > 0) s.restSec = snap.restSec
  if (snap.settings) s.settings = snap.settings
  if (snap.streak) s.streak = snap.streak

  var wid = s.workout && s.workout.id
  var droppedThere = wid != null && (snap.discarded || []).indexOf(wid) !== -1
  if (droppedThere && wid === s.startedHere) s.startedHere = null
  var unconfirmed = wid != null && wid === s.startedHere
  var next0 = snap.active
  if (!next0 || (next0.id != null && s.finishedHere.indexOf(next0.id) !== -1)) {
    if (unconfirmed) return s
    return assign(s, { workout: null, pending: {} })
  }
  var same = next0.id != null && next0.id === wid
  if (next0.id != null && next0.id === s.startedHere) s.startedHere = null
  if (!same && unconfirmed) return s
  if (!same) {
    s = assign(s, { pending: {}, skipped: [], entryIndex: next0.cur })
  }

  var pending = assign(s.pending)
  var es = next0.entries.map(function (e, ei) {
    var nth = nthOf(next0.entries, ei)
    return assign(e, {
      sets: e.sets.map(function (row0, si) {
        var row = copyRow(row0)
        var k = pendingKeyFor(pending, e, nth, si, null)
        var p = k && pending[k]
        if (p) {
          var rowAt = row0.at == null ? Infinity : row0.at
          if (row0.done && rowAt >= p.at) {
            delete pending[k]
          } else {
            row = applyPendingRow(row, p)
          }
        }
        var sidesList = ['L', 'R']
        for (var idx = 0; idx < sidesList.length; idx++) {
          var side = sidesList[idx]
          var ks = pendingKeyFor(pending, e, nth, si, side)
          var ps = ks && pending[ks]
          if (!ps) continue
          var sideAt = row0.at == null ? Infinity : row0.at
          if (row.sides && row.sides[side].done && sideAt >= ps.at) {
            delete pending[ks]
          } else if (row.sides) {
            row = markSide(row, side, ps.w, ps.r, ps.at, ps)
          } else {
            delete pending[ks]
          }
        }
        return row
      })
    })
  })
  var workout = assign(next0, { entries: es })
  var nextEntryIndex = es.length > 0 ? Math.max(0, Math.min(es.length, s.entryIndex)) : 0
  return assign(s, { workout: workout, pending: pending, entryIndex: nextEntryIndex })
}

function attachMeta (ev, opts) {
  if (opts && num(opts.seq) != null) ev.seq = Math.floor(opts.seq)
  if (opts && num(opts.off) != null && opts.off !== 0) ev.off = Math.round(opts.off)
  return ev
}

function buildSetDoneEvent (workout, e, ei, si, row, opts) {
  var at = Math.round(opts.at)
  var ev = {
    id: opts.id,
    type: 'setDone',
    wid: workout.id || '',
    exId: e.id,
    entryIdx: ei,
    setIdx: si,
    at: at
  }
  if (row && row.sid) ev.sid = row.sid
  if (opts.w != null) ev.w = opts.w
  if (opts.r != null) ev.r = opts.r
  if (opts.sec != null) ev.sec = opts.sec
  if (opts.side === 'L' || opts.side === 'R') ev.side = opts.side
  var rpe = clampEffort('rpe', opts.rpe)
  var rir = clampEffort('rir', opts.rir)
  if (rpe != null) ev.rpe = rpe
  else if (rir != null) ev.rir = rir
  if (opts.restEnd === 0 || num(opts.restEnd) != null) ev.restEnd = Math.round(opts.restEnd)
  if (opts.hr && opts.hr.avg > 0 && opts.hr.max > 0) {
    ev.hr = { avg: Math.round(opts.hr.avg), max: Math.round(opts.hr.max) }
  }
  return attachMeta(ev, opts)
}

/**
 * Mark a set done (or one side of a per-side set) and emit a `setDone` event.
 */
export function tick (s0, opts) {
  var workout = s0.workout
  var ei = opts.ei
  var si = opts.si
  var e = workout && workout.entries[ei]
  var row = e && e.sets[si]
  if (!row) return [s0, null]

  var oneSide = (opts.side === 'L' || opts.side === 'R') && row.sides ? opts.side : null
  var w = opts.w != null ? opts.w : (oneSide ? row.sides[oneSide].w : row.w)
  var r = opts.r != null ? opts.r : (oneSide ? row.sides[oneSide].r : row.r)
  var sec = opts.sec != null ? opts.sec : row.sec
  var rpe = clampEffort('rpe', opts.rpe !== undefined ? opts.rpe : row.rpe)
  var rir = clampEffort('rir', opts.rir !== undefined ? opts.rir : row.rir)
  var effort = {}
  if (opts.rpe !== undefined) { effort.rpe = rpe; if (rpe != null) effort.rir = null }
  else if (opts.rir !== undefined) { effort.rir = rir; if (rir != null) effort.rpe = null }

  var newRow = oneSide
    ? markSide(row, oneSide, w, r, opts.at, effort)
    : assign(row, { done: true, w: w, r: r, sec: sec, at: opts.at })

  if (!oneSide) {
    if (opts.rpe !== undefined) {
      if (rpe != null) { newRow.rpe = rpe; delete newRow.rir }
      else delete newRow.rpe
    } else if (opts.rir !== undefined) {
      if (rir != null) { newRow.rir = rir; delete newRow.rpe }
      else delete newRow.rir
    }
  }

  var pk = placeKey(e.id, nthOf(workout.entries, ei), si, oneSide)
  var pendingEntry = { w: w, r: r, sec: sec, at: opts.at }
  if (newRow.rpe != null) pendingEntry.rpe = newRow.rpe
  if (newRow.rir != null) pendingEntry.rir = newRow.rir
  var nextPending = assign(s0.pending)
  nextPending[pk] = pendingEntry

  var s = assign(s0, {
    workout: withRow(s0, ei, si, newRow),
    pending: nextPending
  })
  var ev = buildSetDoneEvent(workout, e, ei, si, row, assign(opts, {
    w: w,
    r: r,
    sec: sec,
    side: oneSide,
    rpe: newRow.rpe,
    rir: newRow.rir
  }))
  return [s, ev]
}

/**
 * Update an already-logged set (weight, reps, sec, or effort) with a strictly newer `at`.
 * Sends a fresh `setDone` so both watch and phone adopt the newer revision.
 */
export function editSet (s0, opts) {
  var workout = s0.workout
  var e = workout && workout.entries[opts.ei]
  var row = e && e.sets[opts.si]
  if (!row) return [s0, null]
  var prevAt = row.at || 0
  var safeAt = Math.max(opts.at || Date.now(), prevAt + 1)
  return tick(s0, assign(opts, { at: safeAt }))
}

/**
 * Rate or update effort (RIR / RPE) on a completed set during rest.
 */
export function rateEffort (s0, opts) {
  var workout = s0.workout
  var e = workout && workout.entries[opts.ei]
  var row = e && e.sets[opts.si]
  if (!row) return [s0, null]
  var prevAt = row.at || 0
  var safeAt = Math.max(opts.at || Date.now(), prevAt + 1)
  var patch = { ei: opts.ei, si: opts.si, side: opts.side || null, at: safeAt, id: opts.id, seq: opts.seq, off: opts.off }
  if (opts.rpe !== undefined) patch.rpe = opts.rpe
  if (opts.rir !== undefined) patch.rir = opts.rir
  if (opts.restEnd !== undefined) patch.restEnd = opts.restEnd
  return tick(s0, patch)
}

export function skip (s0, ei, si) {
  var es = s0.workout && s0.workout.entries
  var e = es && es[ei]
  if (!e || !e.sets[si]) return s0
  var k = placeKey(e.id, nthOf(es, ei), si)
  var nextSkipped = s0.skipped.indexOf(k) !== -1 ? s0.skipped : s0.skipped.concat(k).sort()
  return assign(s0, { skipped: nextSkipped })
}

export function isSkipped (s, ei, si) {
  var es = s.workout && s.workout.entries
  var e = es && es[ei]
  if (!e || !e.sets[si]) return false
  var nth = nthOf(es, ei)
  if (s.skipped.indexOf(placeKey(e.id, nth, si)) !== -1) return true
  return nth === 0 && s.skipped.indexOf(key(e.id, si)) !== -1
}

export function setIndex (s, ei, picked) {
  var e = s.workout && s.workout.entries[ei]
  if (!e) return null
  if (picked != null && e.sets[picked] && !e.sets[picked].done) return picked
  for (var i = 0; i < e.sets.length; i++) {
    if (!e.sets[i].done && !isSkipped(s, ei, i)) return i
  }
  return null
}

/**
 * Determine rest duration (seconds) after completing set `si` of exercise `ei`.
 */
export function restDurationFor (s, ei, si) {
  var w = s.workout
  var e = w && w.entries[ei]
  var row = e && e.sets[si]
  if (!row) return 0
  var res = next(s, ei, si)
  if (!res[1]) return 0
  if (res[0] >= w.entries.length) return 0
  if (num(row.rest) != null && row.rest >= 0) return Math.round(row.rest)
  if (num(e.restSec) != null && e.restSec >= 0) return Math.round(e.restSec)
  if (num(w.restSec) != null && w.restSec >= 0) return Math.round(w.restSec)
  return num(s.restSec) != null ? Math.round(s.restSec) : 90
}

/**
 * Compute next [entryIndex, shouldRest] after completing set `si` of exercise `ei`.
 */
export function next (s, ei, si) {
  var w = s.workout
  var e = w && w.entries[ei]
  if (!e) return [s.entryIndex, false]
  var count = w.entries.length
  if (sideUp(e.sets[si]) != null) return [ei, false]

  function open (i) { return setIndex(s, i, null) != null }
  function firstOpen (from, to) {
    for (var i = from; i < to; i++) {
      if (open(i)) return i
    }
    return null
  }

  var g = e.group
  if (g != null) {
    var lo = ei
    var hi = ei
    while (lo > 0 && w.entries[lo - 1].group === g) lo--
    while (hi + 1 < count && w.entries[hi + 1].group === g) hi++
    if (hi > lo) {
      var inTurn = []
      var k
      for (k = ei + 1; k <= hi; k++) inTurn.push(k)
      for (k = lo; k <= ei; k++) inTurn.push(k)
      var m = null
      for (k = 0; k < inTurn.length; k++) {
        if (open(inTurn[k])) { m = inTurn[k]; break }
      }
      if (m != null) return [m, m <= ei]
      var o1 = firstOpen(hi + 1, count)
      if (o1 == null) o1 = firstOpen(0, lo)
      if (o1 != null) return [o1, true]
      return [count, true]
    }
  }
  if (open(ei)) return [ei, true]
  var o2 = firstOpen(ei + 1, count)
  if (o2 == null) o2 = firstOpen(0, ei)
  if (o2 != null) return [o2, true]
  return [count, true]
}

/**
 * Start a ready session on the watch.
 * CRITICAL: `wid` MUST start with `'watch-'` so openGym watch-sync.ts defers out-of-order ticks.
 */
export function start (s0, session, opts) {
  var rawWid = opts.wid || makeId('watch', opts.at)
  var wid = String(rawWid).indexOf('watch-') === 0 ? String(rawWid) : ('watch-' + String(rawWid))
  var workout = {
    id: wid,
    name: session.name,
    unit: s0.unit,
    cur: 0,
    restSec: s0.restSec,
    rest: null,
    restPaused: false,
    restLeft: null,
    restAt: 0,
    entries: session.entries.map(function (e) {
      return assign(e, { sets: e.sets.map(copyRow) })
    }),
    start: opts.at,
    pausedAt: null,
    activeAt: opts.at
  }
  var s = assign(s0, {
    workout: workout,
    startedHere: wid,
    pending: {},
    skipped: [],
    entryIndex: 0
  })
  var ev = attachMeta({
    id: opts.id,
    type: 'start',
    routineIds: session.routineIds.slice(),
    wid: wid,
    at: Math.round(opts.at)
  }, opts)
  return [s, ev]
}

export function finish (s0, opts) {
  var w = s0.workout
  if (!w) return [s0, null]
  var finishedList = w.id != null ? s0.finishedHere.concat(w.id).slice(-5) : s0.finishedHere
  var s = assign(s0, {
    workout: null,
    pending: {},
    skipped: [],
    startedHere: null,
    finishedHere: finishedList
  })
  var ev = attachMeta({
    id: opts.id,
    type: opts.discard ? 'discard' : 'finish',
    wid: w.id || '',
    at: Math.round(opts.at)
  }, opts)
  return [s, ev]
}

export function progress (s) {
  if (!s || !s.workout) return [0, 0]
  var done = 0
  var all = 0
  var es = s.workout.entries || []
  for (var i = 0; i < es.length; i++) {
    var sets = es[i].sets || []
    for (var j = 0; j < sets.length; j++) {
      if (!sets[j].warmup) {
        all++
        if (sets[j].done) done++
      }
    }
  }
  return [done, all]
}

export function beatsBest (e, done, best) {
  if (!best) return false
  if (isTimed(e)) {
    var b = best.sec
    if (b == null || b <= 0) return false
    return done.some(function (row) { return (row.sec || 0) > b })
  }
  var bw = best.w
  var br = best.r
  if (isCardio(e) || bw == null || br == null || (bw <= 0 && br <= 0)) return false
  return done.some(function (row) {
    var w = row.w || 0
    var r = row.r || 0
    if (w !== bw) return w > 0 && (e.assisted ? w < bw : w > bw)
    return r > br
  })
}

export function summary (w, end, opts) {
  var o = opts || {}
  var sets = 0
  var volume = 0
  var prs = []
  var es = (w && w.entries) || []
  for (var i = 0; i < es.length; i++) {
    var e = es[i]
    var work = e.sets.filter(function (r) { return !r.warmup })
    var f = factor(e, w.unit)
    for (var j = 0; j < work.length; j++) {
      var row = work[j]
      if (row.sides) {
        var sides = [row.sides.L, row.sides.R]
        for (var k = 0; k < sides.length; k++) {
          if (sides[k].done) volume += (sides[k].w || 0) * (sides[k].r || 0) * f
        }
        if (row.done) sets++
      } else if (row.done) {
        sets++
        if (!isTimed(e) && !isCardio(e)) volume += (row.w || 0) * (row.r || 0) * f
      }
    }
    var doneWork = work.filter(function (r) { return r.done })
    if (e.best && beatsBest(e, doneWork, e.best)) prs.push(e.name)
  }
  var hr = o.hr || null
  return {
    name: w ? w.name : '',
    unit: w ? w.unit : 'kg',
    duration: (w && w.start) ? Math.max(0, (end - w.start) / 1000) : null,
    sets: sets,
    volume: Math.round(volume),
    prs: prs,
    hrAvg: hr ? hr.avg : null,
    hrMax: hr ? hr.max : null,
    endedOnPhone: !!o.endedOnPhone
  }
}

export function stepWeight (w, step, steps) {
  var base = w || 0
  if (steps === 0 || !(step > 0)) return base
  var k = base / step
  var idx = steps > 0 ? Math.floor(k + 1e-9) + steps : Math.ceil(k - 1e-9) + steps
  return Math.max(0, Math.round(idx * step * 100) / 100)
}

export function stepReps (r, steps) {
  return Math.min(999, Math.max(0, (r || 0) + steps))
}

export function hrOf (samples) {
  var ok = (samples || []).filter(function (v) { return typeof v === 'number' && v > 30 && v < 240 })
  if (!ok.length) return null
  var sum = 0
  var max = 0
  for (var i = 0; i < ok.length; i++) {
    sum += ok[i]
    if (ok[i] > max) max = ok[i]
  }
  return { avg: Math.round(sum / ok.length), max: Math.round(max) }
}

export function enqueue (outbox, ev) {
  if (!ev) return outbox
  if (ALLOWED_EVENT_TYPES.indexOf(ev.type) === -1) return outbox
  return outbox.concat(ev).slice(-OUTBOX_MAX)
}

export function settle (outbox, accepted) {
  var map = {}
  var list = accepted || []
  for (var i = 0; i < list.length; i++) map[list[i]] = true
  return outbox.filter(function (e) { return !map[e.id] })
}

export function makeId (prefix, now, rand) {
  var r = typeof rand === 'function' ? rand() : Math.random()
  return prefix + '-' + Math.round(now).toString(36) + '-' + Math.floor(r * 2176782336).toString(36)
}
