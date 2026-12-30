// Pure openGym Watch Sync Protocol v2 session engine for CMF Watch 3 Pro / Watch Pro 2.
// Maps openGym snapshots onto the stock firmware's four text surfaces (music screen, contacts,
// weather ticker, notifications + motor) and turns the 5 watch media buttons + heart rate
// readings into standard openGym watch events (start, setDone, rest, finish).

import { clipUtf8 } from './protocol.js'

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v))
const td = new TextDecoder('utf-8')

function fitText(text, maxBytes) {
  return td.decode(clipUtf8(text, maxBytes))
}

function fmtTime(sec) {
  const s = Math.max(0, Math.ceil(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

function fmtWeight(w, unit) {
  if (w == null) return ''
  const v = Number.isInteger(w) ? String(w) : String(Number(w.toFixed(2)))
  return `${v}${unit}`
}

function parseSet(v) {
  const o = v && typeof v === 'object' ? v : {}
  return {
    w: num(o.w),
    r: num(o.r),
    sec: num(o.sec),
    done: o.done === true,
    warmup: o.warmup === true,
    at: num(o.at),
    sid: typeof o.sid === 'string' ? o.sid : null,
  }
}

function parseEntry(v) {
  if (!v || typeof v !== 'object' || v.id == null) return null
  return {
    id: String(v.id),
    name: str(v.name) || String(v.id),
    mode: v.mode === 'time' || v.mode === 'cardio' ? v.mode : 'reps',
    restSec: num(v.restSec),
    step: num(v.step),
    unit: v.unit === 'lb' || v.unit === 'kg' ? v.unit : null,
    bodyweight: v.bodyweight === true,
    sets: Array.isArray(v.sets) ? v.sets.map(parseSet) : [],
  }
}

function parseReadySession(v) {
  if (!v || typeof v !== 'object') return null
  return {
    routineIds: Array.isArray(v.routineIds) ? v.routineIds.map(String) : [],
    name: str(v.name),
    entries: Array.isArray(v.entries) ? v.entries.map(parseEntry).filter(Boolean) : [],
  }
}

export function parseSnapshot(raw) {
  let o = raw
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw) } catch { return null }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const unit = o.unit === 'lb' ? 'lb' : 'kg'
  const a = o.active && typeof o.active === 'object' ? o.active : null
  const s = o.settings && typeof o.settings === 'object' ? o.settings : {}
  return {
    v: num(o.v) || 2,
    now: num(o.now),
    unit,
    restSec: num(o.restSec) ?? 90,
    acked: Array.isArray(o.acked) ? o.acked.filter(x => typeof x === 'string') : [],
    discarded: Array.isArray(o.discarded) ? o.discarded.map(String) : [],
    settings: {
      restHaptics: s.restHaptics !== false,
      show: { hr: !(s.show && s.show.hr === false) },
    },
    ready: o.ready && typeof o.ready === 'object'
      ? {
          today: parseReadySession(o.ready.today),
          others: Array.isArray(o.ready.others) ? o.ready.others.map(parseReadySession).filter(Boolean) : [],
        }
      : null,
    active: a
      ? {
          id: str(a.id),
          name: str(a.name),
          unit: a.unit === 'lb' || a.unit === 'kg' ? a.unit : unit,
          cur: Math.max(0, Math.floor(num(a.cur) || 0)),
          restSec: num(a.restSec) ?? (num(o.restSec) ?? 90),
          restEndsAt: a.rest && num(a.rest.endsAt) ? num(a.rest.endsAt) : null,
          restAt: num(a.restAt) || 0,
          entries: Array.isArray(a.entries) ? a.entries.map(parseEntry).filter(Boolean) : [],
        }
      : null,
  }
}

export function emptyState() {
  return {
    workout: null,
    ready: null,
    unit: 'kg',
    restSec: 90,
    settings: { restHaptics: true, show: { hr: true } },
    entryIndex: 0,
    restEndsAt: null,
    restAt: 0,
    restNotifiedEnd: 0,
    confirmFinish: false,
    startedHere: null,
    finishedHere: [],
    pending: {},
    outbox: [],
    seq: 0,
    clockOff: 0,
    hrSamples: [],
    lastHr: null,
    lastHrAt: 0,
  }
}

function nextSetIndex(entry) {
  if (!entry || !entry.sets.length) return -1
  return entry.sets.findIndex(s => !s.done)
}

function allSetsDone(workout) {
  if (!workout || !workout.entries.length) return false
  return workout.entries.every(e => e.sets.length > 0 && e.sets.every(s => s.done))
}

function countSets(workout) {
  let done = 0
  let total = 0
  for (const e of workout?.entries || []) {
    for (const s of e.sets) {
      total++
      if (s.done) done++
    }
  }
  return { done, total }
}

function nextEventMeta(st, now) {
  const seq = st.seq + 1
  const id = `cmf-${Math.round(now)}-${seq}`
  return { seq, id, off: st.clockOff }
}

function hrSummary(samples) {
  if (!samples.length) return null
  let sum = 0
  let max = 0
  for (const s of samples) {
    sum += s.bpm
    if (s.bpm > max) max = s.bpm
  }
  return { avg: Math.round(sum / samples.length), max: Math.round(max) }
}

function stepFor(entry, workoutUnit) {
  if (entry.step && entry.step > 0) return entry.step
  return (entry.unit || workoutUnit) === 'lb' ? 5 : 2.5
}

export function applySnapshot(s0, snap, now = Date.now()) {
  if (!snap) return s0
  const ackedSet = new Set(snap.acked || [])
  const outbox = s0.outbox.filter(ev => !ackedSet.has(ev.id))
  const clockOff = snap.now ? Math.round(now - snap.now) : s0.clockOff

  let s = {
    ...s0,
    ready: snap.ready,
    unit: snap.unit || s0.unit,
    restSec: snap.restSec ?? s0.restSec,
    settings: snap.settings || s0.settings,
    outbox,
    clockOff,
  }

  const wid = s.workout?.id
  const unconfirmed = wid && wid === s.startedHere
  const next = snap.active

  if (!next || (next.id && s.finishedHere.includes(next.id))) {
    if (unconfirmed && !(snap.discarded || []).includes(wid)) return s
    return { ...s, workout: null, pending: {}, restEndsAt: null, confirmFinish: false, startedHere: null }
  }

  if (next.id && next.id === s.startedHere) s.startedHere = null
  const same = wid && next.id === wid
  if (!same && unconfirmed) return s

  const pending = same ? { ...s.pending } : {}
  const entries = next.entries.map((e, ei) => ({
    ...e,
    sets: e.sets.map((row, si) => {
      const k = `${ei}:${si}`
      const p = pending[k]
      if (!p) return { ...row }
      if (row.done && (row.at == null ? Infinity : row.at) >= p.at) {
        delete pending[k]
        return { ...row }
      }
      return { ...row, done: true, w: p.w ?? row.w, r: p.r ?? row.r, at: p.at }
    }),
  }))

  let restEndsAt = same ? s.restEndsAt : next.restEndsAt
  let restAt = same ? s.restAt : next.restAt
  if (next.restAt > restAt || (!same && next.restEndsAt)) {
    restEndsAt = next.restEndsAt
    restAt = next.restAt
  }

  const entryIndex = same
    ? Math.max(0, Math.min(entries.length - 1, s.entryIndex))
    : Math.max(0, Math.min(entries.length - 1, next.cur))

  return {
    ...s,
    workout: { ...next, entries },
    pending,
    entryIndex,
    restEndsAt,
    restAt,
    confirmFinish: same ? s.confirmFinish : false,
  }
}

export function recordHr(s0, bpm, now = Date.now()) {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 240) return s0
  const val = Math.round(bpm)
  const samples = s0.hrSamples.concat({ bpm: val, ts: now }).slice(-120)
  return { ...s0, hrSamples: samples, lastHr: val, lastHrAt: now }
}

export function handleButton(s0, action, now = Date.now()) {
  const act = action === 'pause' ? 'play' : action
  const resting = s0.restEndsAt != null && s0.restEndsAt > now

  // Idle state: play starts today's planned routine if present.
  if (!s0.workout) {
    if (act === 'play' && s0.ready?.today) {
      const plan = s0.ready.today
      const meta = nextEventMeta(s0, now)
      const wid = `watch-cmf-${Math.round(now)}`
      const ev = {
        id: meta.id,
        seq: meta.seq,
        off: meta.off,
        type: 'start',
        wid,
        routineIds: plan.routineIds,
        at: Math.round(now),
      }
      const workout = {
        id: wid,
        name: plan.name || 'Workout',
        unit: s0.unit,
        cur: 0,
        restSec: s0.restSec,
        restEndsAt: null,
        restAt: 0,
        entries: plan.entries.map(e => ({ ...e, sets: e.sets.map(x => ({ ...x })) })),
      }
      return {
        state: {
          ...s0,
          workout,
          entryIndex: 0,
          startedHere: wid,
          confirmFinish: false,
          seq: meta.seq,
          outbox: s0.outbox.concat(ev),
          hrSamples: [],
        },
        events: [ev],
      }
    }
    return { state: s0, events: [] }
  }

  const w = s0.workout
  const entries = w.entries
  if (!entries.length) return { state: s0, events: [] }

  // During active rest: prev = +15s, next = Skip rest.
  if (resting && (act === 'prev' || act === 'next')) {
    const meta = nextEventMeta(s0, now)
    const nextEnd = act === 'prev' ? s0.restEndsAt + 15000 : null
    const ev = {
      id: meta.id,
      seq: meta.seq,
      off: meta.off,
      type: 'rest',
      wid: w.id,
      endsAt: nextEnd,
      at: Math.round(now),
    }
    return {
      state: {
        ...s0,
        restEndsAt: nextEnd,
        restAt: Math.round(now),
        confirmFinish: false,
        seq: meta.seq,
        outbox: s0.outbox.concat(ev),
      },
      events: [ev],
    }
  }

  // Outside rest: next/prev cycle exercises.
  if (act === 'next' || act === 'prev') {
    const delta = act === 'next' ? 1 : -1
    const idx = (s0.entryIndex + delta + entries.length) % entries.length
    return { state: { ...s0, entryIndex: idx, confirmFinish: false }, events: [] }
  }

  const ei = Math.max(0, Math.min(entries.length - 1, s0.entryIndex))
  const entry = entries[ei]
  const si = nextSetIndex(entry)

  // Volume buttons adjust weight (or reps for bodyweight) of the upcoming set.
  if ((act === 'vol_up' || act === 'vol_down') && si >= 0) {
    const dir = act === 'vol_up' ? 1 : -1
    const nextEntries = entries.map((e, i) => {
      if (i !== ei) return e
      const sets = e.sets.map((row, j) => {
        if (j !== si) return row
        if (e.bodyweight || row.w == null) {
          const r = Math.max(1, (row.r ?? 0) + dir)
          return { ...row, r }
        }
        const step = stepFor(e, w.unit)
        const nextW = Math.max(0, Number(((row.w ?? 0) + dir * step).toFixed(2)))
        return { ...row, w: nextW }
      })
      return { ...e, sets }
    })
    return { state: { ...s0, workout: { ...w, entries: nextEntries }, confirmFinish: false }, events: [] }
  }

  if (act !== 'play') return { state: s0, events: [] }

  // All sets done: double-play confirms and emits finish.
  if (allSetsDone(w)) {
    if (!s0.confirmFinish) {
      return { state: { ...s0, confirmFinish: true }, events: [] }
    }
    const meta = nextEventMeta(s0, now)
    const ev = {
      id: meta.id,
      seq: meta.seq,
      off: meta.off,
      type: 'finish',
      wid: w.id,
      at: Math.round(now),
    }
    return {
      state: {
        ...s0,
        workout: null,
        restEndsAt: null,
        confirmFinish: false,
        finishedHere: s0.finishedHere.concat(w.id).slice(-20),
        pending: {},
        seq: meta.seq,
        outbox: s0.outbox.concat(ev),
        hrSamples: [],
      },
      events: [ev],
    }
  }

  // If current exercise is finished, jump to first exercise that still has an undone set.
  let targetEi = ei
  let targetSi = si
  if (targetSi < 0) {
    targetEi = entries.findIndex(e => nextSetIndex(e) >= 0)
    if (targetEi < 0) return { state: s0, events: [] }
    targetSi = nextSetIndex(entries[targetEi])
  }

  const targetEntry = entries[targetEi]
  const row = targetEntry.sets[targetSi]
  const meta = nextEventMeta(s0, now)
  const restDuration = targetEntry.restSec ?? w.restSec ?? s0.restSec
  const restEnd = restDuration > 0 ? Math.round(now + restDuration * 1000) : 0
  const hr = hrSummary(s0.hrSamples)

  const ev = {
    id: meta.id,
    seq: meta.seq,
    off: meta.off,
    type: 'setDone',
    wid: w.id,
    exId: targetEntry.id,
    entryIdx: targetEi,
    setIdx: targetSi,
    at: Math.round(now),
    restEnd,
  }
  if (row.sid) ev.sid = row.sid
  if (row.w != null) ev.w = row.w
  if (row.r != null) ev.r = row.r
  if (row.sec != null) ev.sec = row.sec
  if (hr) ev.hr = hr

  const nextEntries = entries.map((e, i) => {
    if (i !== targetEi) return e
    return {
      ...e,
      sets: e.sets.map((r0, j) => (j === targetSi ? { ...r0, done: true, at: Math.round(now) } : r0)),
    }
  })

  // Advance to next exercise automatically once the current exercise finishes its last set.
  let nextEi = targetEi
  if (nextSetIndex(nextEntries[targetEi]) < 0) {
    const other = nextEntries.findIndex(e => nextSetIndex(e) >= 0)
    if (other >= 0) nextEi = other
  }

  const nextRestEnd = restEnd > 0 ? restEnd : null
  return {
    state: {
      ...s0,
      workout: { ...w, entries: nextEntries },
      entryIndex: nextEi,
      restEndsAt: nextRestEnd,
      restAt: Math.round(now),
      confirmFinish: false,
      pending: { ...s0.pending, [`${targetEi}:${targetSi}`]: { w: row.w, r: row.r, at: Math.round(now) } },
      seq: meta.seq,
      outbox: s0.outbox.concat(ev),
      hrSamples: [],
    },
    events: [ev],
  }
}

export function checkRestFinished(s0, now = Date.now()) {
  if (!s0.restEndsAt || now < s0.restEndsAt) return { state: s0, alert: null }
  if (s0.restNotifiedEnd === s0.restEndsAt) {
    return { state: { ...s0, restEndsAt: null }, alert: null }
  }
  const entry = s0.workout?.entries?.[s0.entryIndex]
  const si = nextSetIndex(entry)
  const set = si >= 0 ? entry.sets[si] : null
  const unit = entry?.unit || s0.workout?.unit || s0.unit
  const nextLine = entry
    ? `${entry.name}${set && set.w != null ? ` ${fmtWeight(set.w, unit)}` : ''}${set && set.r != null ? ` x${set.r}` : ''}`
    : 'Next set ready'
  return {
    state: { ...s0, restEndsAt: null, restNotifiedEnd: s0.restEndsAt },
    alert: {
      title: fitText('Rest over', 20),
      body: fitText(nextLine, 128),
      buzz: s0.settings?.restHaptics !== false,
    },
  }
}

export function renderSurfaces(st, now = Date.now()) {
  const hrText = st.settings?.show?.hr !== false && st.lastHr && (now - st.lastHrAt) < 60000
    ? ` ♥${st.lastHr}`
    : ''

  if (!st.workout) {
    const plan = st.ready?.today
    return {
      status: {
        line1: fitText(plan ? `openGym · ${plan.name}` : 'openGym Ready', 64),
        line2: fitText(plan ? 'Press Play to start' : 'Start on phone', 64),
        playing: false,
      },
      menu: (plan?.entries || []).slice(0, 20).map(e => ({
        name: fitText(e.name, 32),
        detail: fitText(`${e.sets.length} sets`, 25),
      })),
      ticker: fitText(plan ? `Plan: ${plan.name}` : 'openGym idle', 32),
    }
  }

  const w = st.workout
  const entries = w.entries
  const ei = Math.max(0, Math.min(entries.length - 1, st.entryIndex))
  const cur = entries[ei]
  const { done, total } = countSets(w)
  const resting = st.restEndsAt != null && st.restEndsAt > now

  let line1
  let line2
  let playing = true

  if (allSetsDone(w)) {
    line1 = st.confirmFinish ? 'Finish workout? Press Play' : `${w.name || 'Workout'} · ${done}/${total}`
    line2 = st.confirmFinish ? 'Press Play again to save' : `All sets done · Play=Finish${hrText}`
    playing = false
  } else if (resting) {
    const leftSec = (st.restEndsAt - now) / 1000
    line1 = `Rest ${fmtTime(leftSec)} · ${cur ? cur.name : ''}`
    line2 = `Next=Skip  Prev=+15s${hrText}`
  } else if (cur) {
    const si = nextSetIndex(cur)
    const set = si >= 0 ? cur.sets[si] : cur.sets[cur.sets.length - 1]
    const setNum = si >= 0 ? si + 1 : cur.sets.length
    const unit = cur.unit || w.unit || st.unit
    line1 = `${cur.name} · ${setNum}/${cur.sets.length}`
    if (cur.mode === 'time') {
      line2 = `${set?.sec ?? 0}s · Play=Done${hrText}`
    } else if (cur.bodyweight || set?.w == null) {
      line2 = `${set?.r ?? 0} reps · Vol=±${hrText}`
    } else {
      line2 = `${fmtWeight(set.w, unit)} × ${set.r ?? 0}${hrText}`
    }
  } else {
    line1 = w.name || 'openGym'
    line2 = `${done}/${total} sets${hrText}`
  }

  const menu = entries.slice(0, 20).map((e, i) => {
    const eDone = e.sets.filter(x => x.done).length
    const nextIdx = nextSetIndex(e)
    const row = nextIdx >= 0 ? e.sets[nextIdx] : e.sets[e.sets.length - 1]
    const prefix = eDone === e.sets.length && e.sets.length > 0 ? '✓ ' : i === ei ? '▸ ' : ''
    const unit = e.unit || w.unit || st.unit
    const load = row && row.w != null ? ` ${fmtWeight(row.w, unit)}×${row.r ?? 0}` : ''
    return {
      name: fitText(prefix + e.name, 32),
      detail: fitText(`${eDone}/${e.sets.length}${load}`, 25),
    }
  })

  const ticker = resting
    ? `Rest ${fmtTime((st.restEndsAt - now) / 1000)} · ${done}/${total}`
    : `${done}/${total} sets · ${cur ? cur.name : w.name}`

  return {
    status: {
      line1: fitText(line1, 64),
      line2: fitText(line2, 64),
      playing,
    },
    menu,
    ticker: fitText(ticker, 32),
  }
}
