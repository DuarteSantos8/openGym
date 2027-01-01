// The picture over an exercise's numbers: its sets as bars (lib/set-chart.ts says what means what).
// Drawn as SVG in the app's own colours. A screen reader gets the plan as a sentence instead.
import { useId, useLayoutEffect, useRef } from 'react'
import { FONT, inked } from '../lib/set-chart.ts'

// Words on a coloured piece: nearly grey and nearly the accent are read in different inks (index.css).
const ink = heat => (heat < .2 ? ' lo' : heat > .8 ? ' hi' : '')

const EASE = 'cubic-bezier(.32,.72,0,1)'
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// A piece of a bar, its line inside its edges (lib/set-chart.ts inked). Square where it meets a
// neighbour, rounded elsewhere: `sq` names the flat sides.
function block(box, sq = '', onBar = false) {
  const { line, ...inner } = inked(box, onBar), { x, y, w, h } = inner
  const r = Math.max(0, Math.min(3, box.w / 2, box.h / 2) - line / 2), c = s => (sq.includes(s) ? 0 : r)
  const tl = Math.min(c('t'), c('l')), tr = Math.min(c('t'), c('r')), br = Math.min(c('b'), c('r')), bl = Math.min(c('b'), c('l'))
  const d = `M${x + tl} ${y}H${x + w - tr}q${tr} 0 ${tr} ${tr}V${y + h - br}q0 ${br} ${-br} ${br}H${x + bl}q${-bl} 0 ${-bl} ${-bl}V${y + tl}q0 ${-tl} ${tl} ${-tl}Z`
  return { d, strokeWidth: line }
}

export default function SetChart({ chart, units, label }) {
  const id = useId()
  const ref = useRef(null)
  const was = useRef(null)
  // A change of plan is watched turning into the new one: each bar moves from where it stood, a
  // new one grows from the ground. Only the picture moves, nothing waits for it.
  useLayoutEffect(() => {
    const now = new Map(chart.bars.map(b => [b.key, b])), old = was.current
    was.current = now
    if (!old || still()) return
    const big = old.size !== now.size
    for (const g of ref.current?.querySelectorAll('[data-bar]') || []) {
      const b = now.get(g.dataset.bar), a = old.get(g.dataset.bar)
      if (!g.animate || (a && a.x === b.x && a.w === b.w && a.h === b.h)) continue
      const from = a ? `translate(${a.x - b.x * (a.w / b.w)}px,${chart.base * (1 - a.h / b.h)}px) scale(${a.w / b.w},${a.h / b.h})` : `translate(0,${chart.base}px) scale(1,0)`
      g.animate([{ transform: from, opacity: a ? 1 : 0 }, { transform: 'none', opacity: 1 }], { duration: big ? 360 : 200, easing: EASE })
    }
  }, [chart])
  const row = chart.base + 15, heat = h => ({ '--heat': Math.round(h * 100) + '%' })
  return <svg ref={ref} className="setchart" viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={label} fontSize={FONT}>
    {chart.weighted && <text x="0" y="16.5">{units[0]}</text>}
    <text x="0" y={row}>{units[1]}</text>
    {chart.bars.map(b => <g key={b.key} data-bar={b.key} className={b.warm ? 'warm' : ''}>
      {/* The hatching has its bar's colour, so each has a pattern of its own. */}
      {b.range && <g style={heat(b.heat)}>
        <pattern id={id + b.key} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.6" height="5" className="sc-hatch" /></pattern>
        <path className="sc-room" {...block(b.range, 'b', true)} fill={`url(#${id + b.key})`} />
      </g>}
      {b.parts.map((p, i) => <path key={i} className="sc-bar" style={heat(p.heat)} {...block(p, b.range && i === 0 ? 't' : '')} />)}
      {b.fail && <rect className="sc-fail" x={b.fail.x} y={b.fail.y} width={b.fail.w} height={b.fail.h} rx="1.5" />}
    </g>)}
    {chart.bars.map(b => b.mark && <text key={b.key} className={'sc-mark' + ink(b.heat)} x={b.mark.x} y={b.mark.y + 3.4} textAnchor="middle" fontSize="9.5">{b.mark.text}</text>)}
    {chart.pills.map((p, i) => <g key={i} className={p.warm ? 'warm' : ''} data-pill="">
      <rect className={'sc-pill' + (p.heat == null ? '' : ' hot')} style={p.heat == null ? undefined : heat(p.heat)} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.h / 2} />
      <text className={'on' + (p.heat == null ? '' : ' sc-mark' + ink(p.heat))} x={p.x + p.w / 2} y={p.y + p.h / 2 + 4.1} textAnchor="middle">{p.text}</text>
    </g>)}
    {chart.labels.map((l, i) => <g key={i} className={l.warm ? 'warm' : ''} data-label="">
      <text className="on" x={l.x} y={row} textAnchor="middle">{l.text}</text>
      {l.lines.map((s, k) => <path key={k} className="sc-span" d={`M${s.x1} ${row - 4}H${s.x2}`} />)}
    </g>)}
  </svg>
}
