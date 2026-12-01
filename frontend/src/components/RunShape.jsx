// The shape of a run (BadgeFit): its segments as bars, as wide as they are long and as tall as
// they are hard, so a run reads at a glance: one long easy block, or hard minutes with easy ones
// between. `at` (seconds in) fills it as the run goes. Used on the Road and in the day sheet.
import { segSeconds } from '../lib/police/runs.js'

const HEIGHT = { z1: 0.34, z2: 0.52, z3: 0.68, z4: 0.84, z5: 1 }

export default function RunShape({ run, h = 34, at = null, className = '' }) {
  const segs = (run?.segments || []).map(s => ({ s, sec: segSeconds(s) || (s.open ? 600 : 0) })).filter(x => x.sec > 0)
  const total = segs.reduce((a, x) => a + x.sec, 0)
  if (!total) return null
  const W = 300, gap = segs.length > 24 ? 0.6 : 1.6
  let x = 0, t = 0
  const bars = segs.map(({ s, sec }, i) => {
    const w = Math.max(1, (sec / total) * W - gap)
    const hh = Math.max(4, (HEIGHT[s.effort] || 0.5) * h)
    const done = at != null && t + sec <= at
    const part = at != null && !done && at > t ? (at - t) / sec : 0
    const out = <g key={i}>
      <rect x={x} y={h - hh} width={w} height={hh} rx={Math.min(3, w / 2)} className={'rs-b' + (s.kind === 'work' ? ' work' : '')} />
      {(done || part > 0) && <rect x={x} y={h - hh} width={done ? w : w * part} height={hh} rx={Math.min(3, w / 2)} className="rs-f" />}
    </g>
    x += w + gap; t += sec
    return out
  })
  return <svg className={'rs ' + className} viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" aria-hidden="true" style={{ height: h }}>{bars}</svg>
}
