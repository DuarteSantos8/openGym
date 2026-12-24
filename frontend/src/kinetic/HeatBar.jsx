import { memo, useLayoutEffect, useRef } from 'react'
import { useUI } from '../store/useUI.js'
import { lowMotion } from './motion.js'
import { Sleeve } from './LoadBar.jsx'
import { liftTravel, useLift } from './lift-set.js'

// How hot the bar is: 1 the moment a set lands, 0 when the rest is over. Only a rest that this
// exercise started heats its bar; the pause between two sides is not a rest.
export const heatOf = (timer, entryIdx) =>
  !timer || timer.ready || timer.kind === 'switch' || timer.forIdx !== entryIdx || !(timer.total > 0)
    ? 0 : Math.max(0, Math.min(1, timer.left / timer.total))

// Equipment that is its own weight has no plates to draw, so it is drawn as itself.
const BELLS = {
  dumbbell: <path d="M48 42h64v16H48zM20 26h10v48H20zM32 16h16v68H32zM112 16h16v68h-16zM130 26h10v48h-10z" />,
  kettlebell: <path fillRule="evenodd" d="M58 44 52 22Q50 8 64 8h32q14 0 12 14l-6 22a30 30 0 1 1-44 0ZM68 37q12-5 24 0l4-15q1-4-4-4H68q-5 0-4 4Z" />,
}
export const bellOf = eq => Object.hasOwn(BELLS, eq || '') ? eq : null

const Bar = memo(function Bar({ kind, plates, max, className }) {
  if (BELLS[kind]) return <svg className={'iv-bell ' + className} viewBox="0 0 160 100">{BELLS[kind]}</svg>
  const pairs = kind === 'pairs'
  return <div className={'iv-bar ' + className + (pairs ? '' : ' single')}>
    {pairs && <Sleeve side={-1} plates={plates} max={max} />}
    <Sleeve side={1} plates={plates} max={max} />
  </div>
})

// The bar for the set in hand, and the rest clock at the same time: it glows when a set is logged
// and cools as you rest. Decoration: the plate line and the timer say the same in words. The store
// owns the clock; the browser only draws the way between its ticks, off the main thread.
// With `onLift` it can be pushed up to log the set, beside the button that does the same (lift-set.js).
export default function HeatBar({ entryIdx, kind, plates, max, onLift, setKey, done = 0, w, best, getSetIdentity }) {
  // Only the active timer owner redraws on ticks; cold equipment keeps its cached art.
  const timer = useUI(s => s.timer?.forIdx === entryIdx ? s.timer : null)
  const glow = useRef(null)
  const heat = heatOf(timer, entryIdx)
  const { iron, handlers } = useLift({ onLift, setKey, done, getSetIdentity, travel: liftTravel(w, best) })
  const running = heat > 0 && !timer.paused
  useLayoutEffect(() => {
    const el = glow.current
    if (!running || !timer.endsAt || !el?.animate || lowMotion()) return
    const duration = Math.max(0, timer.endsAt - Date.now())
    const from = Math.min(1, duration / (timer.total * 1000))
    const cooling = el.animate([{ opacity: from }, { opacity: 0 }], { duration, easing: 'linear', fill: 'forwards' })
    cooling.finished?.catch(() => {})
    return () => cooling.cancel()
  }, [running, timer?.endsAt, timer?.total])
  return <div className="iv-heat" aria-hidden="true" dir="ltr" data-hot={heat > 0 || undefined}
    data-lift={onLift ? '' : undefined}>
    <div ref={iron} className="iv-heat-iron">
      <Bar kind={kind} plates={plates} max={max} className="cold" />
      <div ref={glow} className="iv-heat-glow" style={{ opacity: heat }}>
        <Bar kind={kind} plates={plates} max={max} className="hot" />
      </div>
    </div>
    {onLift && <div className="iv-lift-handle" {...handlers} />}
  </div>
}
