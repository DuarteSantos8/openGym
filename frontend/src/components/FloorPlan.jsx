// The gym floor map's drawing (#1583): the room, its entrance and the pins, as one SVG. The rules
// (where a pin is, which one an exercise goes to, the walk) live in lib/gym-floor.ts; this only
// draws them and turns taps and drags into spots on the plan (0 to 1 from the top-left corner).
//
// Used twice: the editor (views/GymFloor.jsx), where a tap on the floor places something and a
// pin can be dragged, and the guide during a workout (components/FloorGuide.jsx), where it only
// shows the current stop, the next one and the way between them.
import { useRef, useState } from 'react'
import { t } from '../lib/i18n.js'

const W = 1000
const clamp01 = v => Math.min(1, Math.max(0, v))

/** The spot on the plan under a pointer event, or null. */
function spotOf(svg, ev) {
  const m = svg?.getScreenCTM?.()
  if (!m) return null
  const p = svg.createSVGPoint()
  p.x = ev.clientX; p.y = ev.clientY
  const q = p.matrixTransform(m.inverse())
  const h = Number(svg.viewBox.baseVal.height) || W
  return { x: clamp01(q.x / W), y: clamp01(q.y / h) }
}

/**
 * `floor` the plan. `now` the pin ids of the current stops, `next` the next stop's, `route` the
 * spots to join with a line. `onFloor(spot)` a tap on an empty spot, `onPin(pin)` a tap on a pin,
 * `onMove(pin, spot)` the end of a drag (dragging only when it is given). `faded` shows removed
 * pins (the editor); the guide leaves them out. `compact` is the small map in a workout.
 */
export default function FloorPlan({ floor, now = [], next = null, route = [], onFloor, onPin, onMove, faded = false, compact = false, label }) {
  const svg = useRef(null)
  const [drag, setDrag] = useState(null)
  const H = Math.round(W * floor.d / floor.w)
  const perM = W / floor.w
  const r = Math.max(compact ? 22 : 16, Math.min(40, perM * 0.45))
  const font = Math.max(18, Math.min(34, W / 32))
  const xy = s => [s.x * W, s.y * H]
  const pins = floor.pins.filter(p => faded || p.state !== 'gone')
  const nowSet = new Set(now)

  const down = (ev, pin) => {
    if (!onMove || !pin) return
    ev.stopPropagation()
    ev.currentTarget.setPointerCapture?.(ev.pointerId)
    setDrag({ id: pin.id, at: { x: pin.x, y: pin.y }, moved: false })
  }
  const move = ev => {
    if (!drag) return
    const at = spotOf(svg.current, ev)
    if (at) setDrag(d => (d ? { ...d, at, moved: true } : d))
  }
  const up = (ev, pin) => {
    if (drag && pin && drag.id === pin.id) {
      ev.stopPropagation()
      const d = drag
      setDrag(null)
      if (d.moved) onMove?.(pin, d.at)
      else onPin?.(pin)
    }
  }
  const tapFloor = ev => {
    if (drag || !onFloor) return
    const at = spotOf(svg.current, ev)
    if (at) onFloor(at)
  }

  // Grid lines every 2 m (every 5 m in a big hall), so the room reads at its size.
  const step = floor.w > 50 || floor.d > 50 ? 5 : 2
  const grid = []
  for (let m = step; m < floor.w; m += step) grid.push(<line key={'x' + m} x1={m * perM} y1={0} x2={m * perM} y2={H} />)
  for (let m = step; m < floor.d; m += step) grid.push(<line key={'y' + m} x1={0} y1={m * perM} x2={W} y2={m * perM} />)

  const [ex, ey] = xy(floor.entrance)
  const doorW = Math.max(40, perM * 1.2)
  const onEdgeX = floor.entrance.x <= 0.02 || floor.entrance.x >= 0.98
  return (
    <svg ref={svg} className={'floor-plan' + (compact ? ' compact' : '') + (onFloor ? ' tappable' : '')} viewBox={`0 0 ${W} ${H}`}
      role={onFloor ? 'application' : 'img'} aria-label={label || t('Gym floor map')}
      onClick={tapFloor} onPointerMove={move}>
      <rect className="floor-room" x={2} y={2} width={W - 4} height={H - 4} rx={12} />
      {!compact && <g className="floor-grid">{grid}</g>}
      {route.length > 1 && <polyline className="floor-route" points={route.map(s => xy(s).join(',')).join(' ')} />}
      <g className="floor-door" aria-hidden="true">
        {onEdgeX
          ? <line x1={ex} y1={ey - doorW / 2} x2={ex} y2={ey + doorW / 2} />
          : <line x1={ex - doorW / 2} y1={ey} x2={ex + doorW / 2} y2={ey} />}
        {!compact && <text x={Math.min(W - 70, Math.max(70, ex))} y={ey > H / 2 ? ey - 18 : ey + 18 + font} textAnchor="middle" fontSize={font}>{t('Entrance')}</text>}
      </g>
      {pins.map(p => {
        const at = drag?.id === p.id ? drag.at : p
        const [x, y] = xy(at)
        const cls = 'floor-pin ' + p.kind + ' ' + p.state + (nowSet.has(p.id) ? ' now' : '') + (next === p.id ? ' next' : '')
        const name = p.name || t('Unnamed pin')
        const say = p.state === 'out' ? t('{0}, out of order', name) : p.state === 'gone' ? t('{0}, removed', name) : name
        const interactive = !!(onPin || onMove)
        return (
          <g key={p.id} className={cls} transform={`translate(${x},${y})`}
            role={interactive ? 'button' : undefined} tabIndex={interactive ? 0 : undefined} aria-label={say}
            onPointerDown={ev => down(ev, p)} onPointerUp={ev => up(ev, p)}
            onClick={ev => { ev.stopPropagation(); if (!onMove) onPin?.(p) }}
            onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onPin?.(p) } }}>
            {p.kind === 'area'
              ? <rect x={-r * 1.6} y={-r} width={r * 3.2} height={r * 2} rx={r * 0.5} />
              : <circle r={r} />}
            {p.state === 'out' && <path className="floor-x" d={`M${-r * 0.5},${-r * 0.5} L${r * 0.5},${r * 0.5} M${r * 0.5},${-r * 0.5} L${-r * 0.5},${r * 0.5}`} />}
            {(!compact || nowSet.has(p.id) || next === p.id) && p.name && (
              <text y={y > H - r * 3 ? -r - 10 : r + font} textAnchor="middle" fontSize={compact ? font * 1.3 : font}>{p.name}</text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
