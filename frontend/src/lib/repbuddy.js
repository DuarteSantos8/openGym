// First-person set replay, based on the Rep Buddy workflow by @brochbuilds.
// Times are video seconds, including when the browser drops frames.
export const MAX_SECONDS = 180
const median = values => {
  const a = [...values].sort((x, y) => x - y)
  return a.length ? (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2 : 0
}

export function summarize(rows, mode) {
  const depth = median(rows.map(r => r.depth).filter(n => n > 0))
  const baseline = median(rows.slice(1, 5).map(r => r.pull).filter(n => n > 0))
  const gaps = rows.slice(1).map((r, i) => r.t - rows[i].t)
  // With only two intervals the longer one can mask its own pause.
  const cadence = gaps.length === 2 ? Math.min(...gaps) : median(gaps)
  return rows.map((r, i) => {
    const range = mode !== 'lat' && depth && r.depth > 0 ? r.depth / depth : null
    const pause = i > 0 && r.t - rows[i - 1].t > 1.8 * cadence
    return { ...r, n: i + 1, range, pause, pauseAt: pause ? rows[i - 1].t + 1.5 * cadence : null, short: range != null && range < 0.7,
      slow: !pause && mode !== 'curl' && i >= 5 && baseline > 0 && r.pull >= baseline * 1.5 }
  })
}

// Centered time window with a running sum. Smooth before looking for turns.
function average(points, radius) {
  let l = 0, h = 0, sum = 0
  return points.map(({ t }) => {
    while (h < points.length && points[h].t <= t + radius) sum += points[h++].v
    while (l < h && points[l].t < t - radius) sum -= points[l++].v
    return { t, v: sum / (h - l) }
  })
}

function cycles(points, floor) {
  if (points.length < 5) return []
  const a = average(points, 0.14)
  const sorted = a.map(p => p.v).sort((x, y) => x - y)
  const span = sorted[Math.floor(a.length * 0.95)] - sorted[Math.floor(a.length * 0.05)]
  if (span < floor) return []
  const change = Math.max(floor * 0.7, span * 0.3)
  const peaks = []
  let bottom = a[0], top = null
  for (const p of a) {
    if (!top) {
      if (p.v < bottom.v) bottom = p
      if (p.v - bottom.v >= change) top = p
    } else {
      if (p.v > top.v) top = p
      if (top.v - p.v >= change) {
        const last = peaks[peaks.length - 1]
        if (!last || top.t - last.t >= 0.98) peaks.push({ ...top, before: bottom })
        else if (top.v > last.v) peaks[peaks.length - 1] = { ...top, before: last.before }
        top = null
        bottom = p
      }
    }
  }
  return peaks.map((p, i) => {
    const after = peaks[i + 1]?.before ?? bottom
    return { t: p.t, pull: p.t - p.before.t, back: after.t - p.t, depth: p.v - p.before.v }
  })
}

export function measure(frames, mode, until = Infinity) {
  const flow = mode === 'lat' && frames[0]?.flow != null
  let sum = 0
  const samples = frames.map(f => ({ t: f.t, v: flow ? (sum += f.flow)
    : mode === 'lat' ? f.position : mode === 'row' ? -f.skin : f.skin }))
  if (flow) average(samples, 1.5).forEach((p, i) => { samples[i].v -= p.v })
  // Never bridge a period in which the bar disappeared or playback stalled.
  let segment = []
  const rows = []
  const flush = () => {
    rows.push(...cycles(segment, flow ? 0.12 : mode === 'lat' ? 0.055 : 0.025))
    segment = []
  }
  for (const p of samples) {
    if (!Number.isFinite(p.v)) continue
    if (segment.length && p.t - segment[segment.length - 1].t > 0.5) flush()
    segment.push(p)
  }
  flush()
  return summarize(rows.filter(r => r.t <= until), mode)
}

export function markRep(rows, time, mode) {
  const near = rows.find(r => Math.abs(r.t - time) < 0.25)
  return summarize(near ? rows.filter(r => r !== near)
    : [...rows, { t: time, manual: true }].sort((a, b) => a.t - b.t), mode)
}

export function atTime(rows, time, restSeconds) {
  let current = null
  for (const row of rows) {
    if (row.t > time) break
    current = row
  }
  const elapsed = current && current === rows[rows.length - 1] ? time - current.t - 1.2 : -1
  const next = current && rows[current.n]
  return { current, paused: next?.pauseAt != null && time >= next.pauseAt, rest: elapsed < 0 ? null : Math.max(0, Math.ceil(restSeconds - elapsed - 1e-6)) }
}

// Accept the original analyze.py output as data only. Ignore paths and labels.
const classIds = new Map([['person', 0], ['bench', 13], ['bottle', 39], ['chair', 56]])
export function importTracks({ frames, W, H }, duration) {
  const valid = n => Number.isFinite(n) && n > 0
  if (!valid(W) || !valid(H) || !valid(duration) || !Array.isArray(frames) || frames.length < 5 ||
    frames.length > 24000 || Math.abs(frames[frames.length - 1].t - duration) > 0.5) throw Error('clip')
  return frames.map(({ t, skin, flow, hands = [], dets = [] }, i) => {
    if (![t, skin, flow].every(Number.isFinite) || t < 0 || (i && t <= frames[i - 1].t) ||
      skin < 0 || skin > 1 || Math.abs(flow) > 10000 || !Array.isArray(hands) || !Array.isArray(dets)) throw Error('frame')
    const boxes = [...hands.slice(0, 2).map(h => ({ box: h.box, cls: -1 })), ...dets.slice(0, 12).map(d => ({ box: d.box, cls: classIds.get(d.cls) ?? d.cls }))]
      .filter(b => [-1, 0, 13, 39, 56].includes(b.cls) && Array.isArray(b.box) &&
        b.box.length === 4 && b.box.every(Number.isFinite))
      .map(({ box, cls }) => ({ cls, box: box.map((x, k) => Math.min(1, Math.max(0, x / (k % 2 ? H : W)))) }))
    return { t, skin, flow, boxes }
  })
}
