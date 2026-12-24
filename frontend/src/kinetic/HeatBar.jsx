import { memo, useEffect, useLayoutEffect, useRef } from 'react'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'
import { lookOf } from '../lib/look.js'
import { lowMotion } from './motion.js'
import { Sleeve } from './LoadBar.jsx'
import { liftTravel, useLift } from './lift-set.js'
import { t } from '../lib/i18n.js'
import { fmtWeight } from '../lib/format.js'
import { clank } from './clank.js'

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
// In the Glass look the heat is a level: the hot copy is cut at the surface, and the cut slides
// down while the picture inside it stays put. Two transforms, so it costs no repaint.
const sink = level => 'translateY(' + (1 - level) * 100 + '%)'
const float = level => 'translateY(' + (level - 1) * 100 + '%)'

// Beating your best bends the bar, whips it straight and stamps the new number on the plate above it.
// The full moment plays once per exercise; later records only stamp. It never waits for or blocks a tap.
function useRecord(iron, plate, done, best, logged) {
  const before = useRef({ done, logged })
  useEffect(() => {
    const was = before.current
    before.current = { done, logged }
    if (done <= was.done) return
    const record = best > 0 && logged > Math.max(best, was.logged)
    clank(record ? 1.6 : 1)
    if (!record || lowMotion() || !plate.current?.animate) return
    plate.current.animate([{ opacity: 0, transform: 'scale(2.2)' }, { opacity: 1, transform: 'none' }], { duration: 180, delay: 300, fill: 'backwards', easing: 'cubic-bezier(.7,0,.84,0)' })
    if (was.logged > best) return
    for (const sleeve of iron.current.querySelectorAll('.iv-sleeve')) {
      const way = sleeve.classList.contains('left') ? -1 : 1
      const bend = [0, 5, -2.5, 1, 0].map((deg, i) => ({ transform: 'translateY(' + deg * 1.6 + 'px) rotate(' + way * deg + 'deg)', offset: [0, .35, .5, .7, 1][i] }))
      sleeve.animate(bend, { duration: 850, easing: 'ease-out' })
    }
  }, [done, best, logged])
}

// With `onLift` it can be pushed up to log the set, beside the button that does the same (lift-set.js).
export default function HeatBar({ entryIdx, kind, plates, max, onLift, setKey, done = 0, w, best, logged = 0, unit, getSetIdentity }) {
  // Only the active timer owner redraws on ticks; cold equipment keeps its cached art.
  const timer = useUI(s => s.timer?.forIdx === entryIdx ? s.timer : null)
  const glow = useRef(null)
  const fill = useRef(null)
  const glass = useStore(s => lookOf(s.S) === 'glass')
  const heat = heatOf(timer, entryIdx)
  const { iron, handlers } = useLift({ onLift, setKey, done, getSetIdentity, travel: liftTravel(w, best),
    onRise: glass ? x => {
      if (!glow.current) return // unmounted mid-lift
      const level = Math.max(heat, Math.min(1, x))
      glow.current.style.transform = sink(level)
      fill.current.style.transform = float(level)
    } : undefined })
  const plate = useRef(null)
  useRecord(iron, plate, done, best, logged)
  const running = heat > 0 && !timer.paused
  useLayoutEffect(() => {
    const el = glow.current
    if (!running || !timer.endsAt || !el?.animate || lowMotion()) return
    const duration = Math.max(0, timer.endsAt - Date.now())
    const from = Math.min(1, duration / (timer.total * 1000))
    const options = { duration, easing: 'linear', fill: 'forwards' }
    const cooling = glass
      ? [el.animate([{ transform: sink(from) }, { transform: sink(0) }], options),
        fill.current.animate([{ transform: float(from) }, { transform: float(0) }], options)]
      : [el.animate([{ opacity: from }, { opacity: 0 }], options)]
    cooling.forEach(a => a.finished?.catch(() => {}))
    return () => cooling.forEach(a => a.cancel())
  }, [running, timer?.endsAt, timer?.total, glass])
  return <div className="iv-heat" aria-hidden="true" dir="ltr" data-hot={heat > 0 || undefined}
    data-lift={onLift ? '' : undefined}>
    <div ref={iron} className="iv-heat-iron">
      <Bar kind={kind} plates={plates} max={max} className="cold" />
      <div ref={glow} className="iv-heat-glow" style={glass ? { transform: sink(heat) } : { opacity: heat }}>
        <div ref={fill} style={glass ? { transform: float(heat) } : undefined}>
          <Bar kind={kind} plates={plates} max={max} className="hot" />
        </div>
      </div>
    </div>
    {best > 0 && <span ref={plate} className="iv-best" data-new={logged > best || undefined} dir="auto">{t('Best')} <b>{fmtWeight(Math.max(best, logged), unit)}</b></span>}
    {onLift && <div className="iv-lift-handle" {...handlers} />}
  </div>
}
