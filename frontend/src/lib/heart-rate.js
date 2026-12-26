// Heart rate per set, from the Apple Watch (lib/watch-sync.js, ios/App/Watch). Two optional
// fields on a logged set, written only when the watch measured something:
//
//   hr      { avg, max }  beats per minute while the set was done (from its start to its tick)
//   restHr  { avg, max }  during the rest after it
//
// Nothing else changes: a set without them is exactly the set it always was, and every reader
// that does not know them (older apps, the server, the exports) carries them along untouched.
//
// Since v1.4.3 the same fields can also come from the phone's health hub (hrFromSamples below),
// for every other watch; they only ever fill a set that has none, so the Apple Watch's own
// reading is never replaced. A finished workout may carry the session's too:
//
//   hr      { avg, max, src, n }  src: 'watch' | 'hc' (Health Connect) | 'ah' (Apple Health),
//                                 n: how many samples it was worked out from
import { modeOf } from './history.ts'
import { isSideSet, dropsOf } from './workout-model.ts'

const BPM_MIN = 25
const BPM_MAX = 250

/** { avg, max } as whole beats per minute, or null for anything that is not a plausible reading. */
export function sanitizeHr(v) {
  if (!v || typeof v !== 'object') return null
  const avg = Math.round(Number(v.avg)), max = Math.round(Number(v.max))
  if (!Number.isFinite(avg) || !Number.isFinite(max)) return null
  if (avg < BPM_MIN || avg > BPM_MAX || max < BPM_MIN || max > BPM_MAX || max < avg) return null
  return { avg, max }
}

/** " ♥ 132/151" after a set's label, or '' for a set without a reading. */
export function hrLabel(set) {
  const hr = sanitizeHr(set && set.hr)
  return hr ? ` ♥ ${hr.avg}/${hr.max}` : ''
}

/* ------------------------------------------------ heart rate read back from the phone's hub -- */
//
// Health Connect (Android) and Apple Health (iPhone) collect the heart rate every watch and band
// saves there: Garmin, Fitbit, Galaxy Watch, Pixel Watch, Polar, Amazfit, Xiaomi, Gadgetbridge...
// lib/health-sync.js reads the samples between a finished workout's start and end; this works
// out which of them belong to which set. openGym keeps a tick per set (`at`), not a start, so a
// set's window is estimated the way the .fit export does it (lib/fit-export.js): it ends at the
// tick and lasts as long as its reps, seconds or minutes take, but never starts before the set
// ahead of it was ticked. The rest after a set runs until the next one starts.

const REP_MS = 3000
const SET_MIN_MS = 15000
const SET_MAX_MS = 120000
// Ticks this close together were caught up after the fact, all in one go: they say nothing about
// when the set was done.
const WINDOW_MIN_MS = 5000
const REST_MIN_MS = 10000
const LAST_REST_MS = 5 * 60000
// Samples further apart than this (in the median) are too sparse for a set of thirty seconds: a
// band that saves one reading a minute. Then only the session gets a heart rate.
const SPARSE_GAP_MS = 20000
// A tick this far outside the session is not of it (a set edited the next day).
const SLACK_MS = 60000

const setLen = (row, mode) => {
  if (mode === 'cardio') return (Number(row?.min) || 0) * 60000
  if (mode === 'time') return (Number(row?.sec) || 0) * 1000
  return Math.min(SET_MAX_MS, Math.max(SET_MIN_MS, (Math.round(Number(row?.r) || 0)) * REP_MS))
}

// One item per set that was done and ticked: its key ('entry:set'), its tick and how long it took
// (both sides of a per-side set, and the drops of a drop set, in it).
function tickedSets(w) {
  const out = []
  ;(w?.entries || []).forEach((entry, ei) => {
    if (!entry) return
    const mode = modeOf({ ...(entry.target || {}), id: entry.id })
    ;(entry.sets || []).forEach((s, si) => {
      if (!s) return
      const rows = isSideSet(s) ? [s.sides.L, s.sides.R].filter(x => x?.done === true) : s.done === true ? [s] : []
      if (!rows.length) return
      let tick = -Infinity, len = 0
      for (const row of rows) {
        const at = Number.isFinite(Number(row.at)) && Number(row.at) > 0 ? Number(row.at) : Number(s.at)
        if (Number.isFinite(at) && at > tick) tick = at
        len += setLen(row, mode)
        for (const d of dropsOf(row)) if (Number(d?.r) > 0) len += setLen(d, mode)
      }
      const hr = sanitizeHr(s.hr), restHr = sanitizeHr(s.restHr)
      if (Number.isFinite(tick) && len > 0) out.push({ key: `${ei}:${si}`, tick, len, hr, restHr })
    })
  })
  return out.sort((a, b) => a.tick - b.tick)
}

// The samples in [from, to], or (from, to] with `open`: a set's window and the rest after it
// share their boundary, the tick, which belongs to the set.
function stats(samples, from, to, open = false) {
  let n = 0, sum = 0, max = 0
  for (const [t, bpm] of samples) {
    if (t < from || (open && t === from) || t > to) continue
    n++; sum += bpm
    if (bpm > max) max = bpm
  }
  return n ? { n, hr: sanitizeHr({ avg: sum / n, max }) } : { n: 0, hr: null }
}

/** Plausible [ms, bpm] pairs, oldest first. */
export function cleanSamples(samples) {
  const out = []
  for (const x of Array.isArray(samples) ? samples : []) {
    const t = Number(Array.isArray(x) ? x[0] : x?.t), bpm = Math.round(Number(Array.isArray(x) ? x[1] : x?.bpm))
    if (Number.isFinite(t) && t > 0 && bpm >= BPM_MIN && bpm <= BPM_MAX) out.push([t, bpm])
  }
  return out.sort((a, b) => a[0] - b[0])
}

const MINUTE_MS = 60000
// 5-second averaged buckets keep per-set HR peaks and recovery curves intact while staying well
// under Wear OS's ~100 KB DataItem limit and Android Health Connect's Binder IPC budget.
export const HR_BUCKET_MS = 5000
export const MAX_HR_SAMPLES = 4000

// 5-second buckets up to ~5.55 h; longer workouts (up to Health Connect's 24 h cap) widen by
// multiples of 5 s so the full session is covered evenly without exceeding MAX_HR_SAMPLES.
function bucketStepMs(start, end) {
  const maxSpan = (MAX_HR_SAMPLES - 2) * HR_BUCKET_MS
  const span = Math.max(0, end - start)
  if (span <= maxSpan) return HR_BUCKET_MS
  return Math.ceil(span / maxSpan) * HR_BUCKET_MS
}

/**
 * Raw [ms, bpm] readings downsampled to one averaged reading per 5-second bucket inside
 * [start, end], oldest first (widening cleanly beyond ~5.5 h so at most MAX_HR_SAMPLES are
 * emitted). Epoch-aligned buckets make repeated passes idempotent: already 5 s watch samples and
 * sparser per-minute readings (e.g. Samsung Health) keep their timestamps and values untouched.
 */
export function bucketHrSamples(samples, start, end) {
  const a = Number(start), z = Number(end)
  if (!Number.isFinite(a) || !Number.isFinite(z) || !(a > 0) || !(z > a)) return []
  const all = cleanSamples(samples).filter(([t]) => t >= a && t <= z)
  if (!all.length) return []
  const stepMs = bucketStepMs(a, z)
  const out = []
  let bucket = -1, sumT = 0, sumBpm = 0, n = 0
  const flush = () => {
    if (!n || out.length >= MAX_HR_SAMPLES) return
    const t = Math.min(Math.round(z), Math.max(Math.round(a), Math.round(sumT / n)))
    const bpm = Math.round(sumBpm / n)
    if (out.length && out[out.length - 1][0] === t) out[out.length - 1][1] = Math.round((out[out.length - 1][1] + bpm) / 2)
    else out.push([t, bpm])
  }
  for (const [t, bpm] of all) {
    const b = Math.floor(t / stepMs)
    if (b !== bucket) {
      flush()
      bucket = b; sumT = t; sumBpm = bpm; n = 1
    } else {
      sumT += t; sumBpm += bpm; n++
    }
  }
  flush()
  return out
}

const sameHrSamples = (a, b) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1])

/**
 * Merges an incoming watch HR sample series with an existing series by time range rather than
 * count: preserves non-overlapping intervals, keeps the denser series on overlap, and skips
 * exact retry duplicates.
 */
export function mergeHrSamples(existingSamples, incomingSamples, prevN = 0, incomingN = 0) {
  const incRaw = cleanSamples(incomingSamples)
  if (!incRaw.length) {
    return { samples: cleanSamples(existingSamples), n: Math.max(0, Math.round(Number(prevN) || 0)), changed: false, combined: false }
  }
  const inc = bucketHrSamples(incRaw, incRaw[0][0], Math.max(incRaw[incRaw.length - 1][0], incRaw[0][0] + 1))
  const incN = Math.max(Math.round(Number(incomingN) || 0), inc.length)
  const ex = cleanSamples(existingSamples)
  if (!ex.length) {
    return { samples: inc, n: incN, changed: inc.length > 0, combined: false }
  }
  const exN = Math.max(Math.round(Number(prevN) || 0), ex.length)
  const eMin = ex[0][0], eMax = ex[ex.length - 1][0]
  const iMin = inc[0][0], iMax = inc[inc.length - 1][0]
  const exOutside = ex.filter(([t]) => t < iMin || t > iMax)
  const exInside = ex.filter(([t]) => t >= iMin && t <= iMax)
  const incOutside = inc.filter(([t]) => t < eMin || t > eMax)
  if (sameHrSamples(exInside, inc)) {
    if (exOutside.length === 0 && incN > exN) {
      return { samples: ex, n: incN, changed: true, combined: false }
    }
    return { samples: ex, n: exN, changed: false, combined: exOutside.length > 0 }
  }
  if (incOutside.length === 0 && exInside.length > inc.length) {
    return { samples: ex, n: exN, changed: false, combined: false }
  }
  const rawCombined = (inc.length >= exInside.length ? [...exOutside, ...inc] : [...ex, ...incOutside]).sort((a, b) => a[0] - b[0])
  const merged = bucketHrSamples(rawCombined, rawCombined[0][0], Math.max(rawCombined[rawCombined.length - 1][0], rawCombined[0][0] + 1))
  if (sameHrSamples(ex, merged) && incN <= exN) {
    return { samples: ex, n: exN, changed: false, combined: exOutside.length > 0 }
  }
  if (exOutside.length === 0) {
    return { samples: merged, n: Math.max(exN, incN, merged.length), changed: true, combined: false }
  }
  const keptExN = Math.round(exN * (exOutside.length / ex.length))
  const addedIncN = inc.length >= exInside.length ? incN : Math.round(incN * (incOutside.length / inc.length))
  return { samples: merged, n: Math.max(merged.length, keptExN + addedIncN), changed: true, combined: true }
}

// Synthetic per-minute points across [from, to] at a constant measured average bpm (at least one point).
function spanPoints(from, to, bpm, into) {
  if (!(to >= from) || bpm < BPM_MIN || bpm > BPM_MAX) return
  if (to - from < MINUTE_MS) { into.push([Math.round((from + to) / 2), bpm]); return }
  for (let t = from + MINUTE_MS / 2; t <= to && into.length < MAX_HR_SAMPLES; t += MINUTE_MS) into.push([Math.round(t), bpm])
}

/**
 * Heart-rate [ms, bpm] samples for a finished workout to write beside its Health Connect exercise
 * session (#1370). Prefers real sensor samples (`rawSamples`, from the Wear OS watch or read from
 * Health Connect, bucketed into 5-second averages), else uses the sets' and rests' own measured
 * readings at their timestamps, else the session's own reading (`w.hr`, or the average of sets
 * without timestamps). Empty when the workout has no heart rate at all.
 */
export function workoutHrSamples(w, rawSamples = null) {
  const start = Number(w?.start), end = Number(w?.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(start > 0) || !(end > start)) return []
  const rawList = Array.isArray(rawSamples) ? rawSamples : Array.isArray(rawSamples?.samples) ? rawSamples.samples : null
  if (rawList?.length) {
    const real = bucketHrSamples(rawList, start, end)
    if (real.length) return real
  }
  const items = tickedSets(w).filter(x => x.tick >= start - SLACK_MS && x.tick <= end + SLACK_MS)
  let prevTick = start
  const windows = items.map(x => {
    const from = Math.max(prevTick, x.tick - x.len)
    prevTick = Math.max(prevTick, x.tick)
    return { ...x, from }
  })
  const pts = []
  windows.forEach((x, i) => {
    const from = Math.max(start, Math.min(end, x.from))
    const to = Math.max(start, Math.min(end, x.tick))
    if (x.hr && to >= from) spanPoints(from, to, x.hr.avg, pts)
    if (x.restHr) {
      const next = windows[i + 1]
      const restTo = Math.min(end, next ? Math.max(to, next.from) : Math.min(x.tick + LAST_REST_MS, end))
      if (restTo > to) spanPoints(to, restTo, x.restHr.avg, pts)
    }
  })
  if (pts.length) {
    const fromSets = bucketHrSamples(pts, start, end)
    if (fromSets.length) return fromSets
  }
  let session = sanitizeHr(w?.hr)
  if (!session) {
    let sum = 0, n = 0, max = 0
    for (const e of w?.entries || []) for (const s of e?.sets || []) {
      const hr = sanitizeHr(s?.hr)
      if (!hr) continue
      sum += hr.avg; n++; if (hr.max > max) max = hr.max
    }
    if (n) session = sanitizeHr({ avg: sum / n, max })
  }
  if (!session) return []
  if (end - start < MINUTE_MS) return [[Math.round((start + end) / 2), session.avg]]
  const out = []
  for (let t = start; t <= end && out.length < MAX_HR_SAMPLES; t += MINUTE_MS) out.push([Math.round(t), session.avg])
  return out
}

/**
 * The heart rate of a finished workout `w` from the hub's samples ([ms, bpm]):
 * { session: { avg, max } | null, n, sets: Map<'entry:set', { hr?, restHr? }> }. `n` is how many
 * samples fell inside the session. A set gets a reading only when at least one sample lies in its
 * window and the samples are dense enough to tell one set from the next; otherwise it is left as
 * it is (honest rather than interpolated), and only the session has one. Workouts without ticks
 * (logged before v1.3.x, or typed in afterwards) get the session only.
 */
export function hrFromSamples(w, samples) {
  const start = Number(w?.start), end = Number(w?.end)
  const out = { session: null, n: 0, sets: new Map() }
  if (!(start > 0) || !(end > start)) return out
  const all = cleanSamples(samples).filter(([t]) => t >= start && t <= end + LAST_REST_MS)
  const inSession = stats(all, start, end)
  out.session = inSession.n >= 2 ? inSession.hr : null
  out.n = inSession.n
  if (!out.session) return out
  const gaps = []
  for (let i = 1; i < all.length; i++) gaps.push(all[i][0] - all[i - 1][0])
  gaps.sort((a, b) => a - b)
  if (!gaps.length || gaps[gaps.length >> 1] > SPARSE_GAP_MS) return out
  const items = tickedSets(w).filter(x => x.tick >= start - SLACK_MS && x.tick <= end + SLACK_MS)
  let prevTick = start
  const windows = items.map(x => {
    const from = Math.max(prevTick, x.tick - x.len)
    prevTick = Math.max(prevTick, x.tick)
    return { ...x, from }
  })
  windows.forEach((x, i) => {
    const got = {}
    if (x.tick - x.from >= WINDOW_MIN_MS) {
      const s = stats(all, x.from, x.tick, true)
      if (s.hr) got.hr = s.hr
    }
    const next = windows[i + 1]
    const restTo = next ? next.from : Math.min(x.tick + LAST_REST_MS, Math.max(end, x.tick))
    if (restTo - x.tick >= REST_MIN_MS) {
      const r = stats(all, x.tick, restTo, true)
      if (r.hr) got.restHr = r.hr
    }
    if (got.hr || got.restHr) out.sets.set(x.key, got)
  })
  return out
}
