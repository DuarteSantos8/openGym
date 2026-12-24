import { useEffect, useLayoutEffect, useRef } from 'react'
import { animate } from 'motion/react'
import { liftConfig, normalizedLift } from '../first-rep/lift.js'
import { lowMotion, release, settle } from './motion.js'

export const RISE = 44 // px the iron travels to lockout
const TRAVEL = 88 // px the finger travels for a light set

// Heavier means nearer your own best, not more kilos: a beginner's hard set feels as heavy as
// anyone's. From half your best up to it, the push grows to 1.5 times as long. No best, no extra.
export const liftTravel = (w, best) =>
  TRAVEL * (1 + 0.5 * (w > 0 && best > 0 ? Math.max(0, Math.min(1, 2 * w / best - 1)) : 0))

const place = (el, y) => { el.style.transform = y ? 'translateY(' + y + 'px)' : '' }

// Push the iron up to log the set. `onLift` is what the button calls, so the two cannot differ;
// without it, or with less motion, the iron is only drawn. `setKey` names the set in hand: a push
// never carries over to another one. `done` counts logged sets, so a tap on the button moves the iron too.
export function useLift({ onLift, setKey, done, travel, getSetIdentity, onRise }) {
  const iron = useRef(null)
  const held = useRef(null)
  const moving = useRef(null)
  const lifted = useRef(false)
  const before = useRef(done)
  const enabled = Boolean(onLift)

  const run = (from, to, options) => {
    settle(moving.current)
    if (!iron.current || lowMotion()) return iron.current && place(iron.current, 0)
    moving.current = animate(iron.current, { transform: [from, ...to].map(y => 'translateY(' + y + 'px)') }, options)
  }
  const drop = () => {
    const h = held.current
    if (!h) return
    held.current = null
    onRise?.(0)
    // Release may race a browser cancellation; the held state is already cleared.
    try { if (h.el.hasPointerCapture?.(h.id)) h.el.releasePointerCapture(h.id) } catch { /* capture already gone */ }
    run(-RISE * h.x, [0], release)
  }

  useLayoutEffect(() => {
    const more = done > before.current
    if (done !== before.current) drop()
    before.current = done
    if (more && !lifted.current) run(0, [-RISE, 0], { duration: 0.42, times: [0, 0.4, 1], ease: [0.32, 0.72, 0, 1] })
    lifted.current = false
  }, [done])
  // A changed identity or disabled action must cancel before the next pointer event.
  useLayoutEffect(() => { drop() }, [setKey, enabled])
  useEffect(() => () => { drop(); settle(moving.current) }, [])

  if (!onLift) return { iron }
  return { iron, handlers: {
    // A mouse press would select text, and the next press would drag that selection instead of the iron.
    onMouseDown(e) { e.preventDefault() },
    onPointerDown(e) {
      if (held.current || e.button !== 0 || e.isPrimary === false || lowMotion()) return
      const identity = getSetIdentity?.()
      if (getSetIdentity && !identity) return
      e.preventDefault() // WebKit starts a native drag/selection otherwise and stops pointermove
      e.stopPropagation() // the card's own sideways swipe
      try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { return }
      // Prevented native focus must not leave a completion button armed. Keep focused
      // inputs intact: dismissing a mobile keyboard during capture changes the viewport.
      const active = document.activeElement
      if (active?.matches('button, [role="button"]')) active.blur()
      settle(moving.current)
      held.current = { id: e.pointerId, identity, el: e.currentTarget, y: e.clientY, last: e.clientY, at: e.timeStamp, x: 0 }
    },
    onPointerMove(e) {
      const h = held.current
      if (h?.id !== e.pointerId) return
      if (lowMotion()) return drop()
      const dt = e.timeStamp - h.at
      h.x = normalizedLift(h.y - e.clientY, travel, dt > 0 ? (h.last - e.clientY) / dt * 1000 : 0)
      h.last = e.clientY
      h.at = e.timeStamp
      place(iron.current, -RISE * h.x)
      onRise?.(h.x)
    },
    onPointerUp(e) {
      const h = held.current
      if (h?.id !== e.pointerId) return
      // Crossing lockout is reversible until release, including a return below the threshold.
      const commit = !lowMotion() && (!getSetIdentity || getSetIdentity() === h.identity) && h.x >= liftConfig.threshold && normalizedLift(h.y - e.clientY, travel) >= liftConfig.threshold
      lifted.current = commit
      drop()
      if (commit) onLift()
    },
    // A capture release from the previous drag can arrive after the next
    // pointerdown (same mouse pointerId); its timestamp predates this hold.
    onPointerCancel(e) { const h = held.current; if (h?.id === e.pointerId && e.timeStamp >= h.at) drop() },
    onLostPointerCapture(e) { const h = held.current; if (h?.id === e.pointerId && e.timeStamp >= h.at) drop() },
  } }
}
