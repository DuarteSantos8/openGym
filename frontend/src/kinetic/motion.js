import { animate } from 'motion/react'
import { liftConfig } from '../first-rep/lift.js'

// Match springStep's critically damped release. Unit mass gives k = ω² and c = 2ω.
export const release = { type: 'spring', stiffness: liftConfig.damping ** 2, damping: 2 * liftConfig.damping }
// Stopping a Motion animation rejects its finished promise with AbortError
// (unhandled inside Motion's own watcher). Completing instead lands on the
// final keyframe these decorations want anyway, with no rejection.
export const settle = controls => { try { controls?.complete() } catch { controls?.stop() } }
export const lowMotion = () => document.documentElement.classList.contains('reduce-motion') || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches

// Transfer the active mark across pages. Only animate the decoration, never a hit target.
// The tab buttons survive navigation, so the previous box is valid even after a resize.
export function moveMarker(previous, current) {
  if (!previous?.isConnected || !current || previous === current || lowMotion()) return
  const from = previous.getBoundingClientRect()
  const to = current.getBoundingClientRect()
  if (!from.width || !to.width) return
  const marker = current.querySelector('.iv-marker')
  if (!marker) return
  const x = from.left - to.left + (from.width - to.width) / 2
  const y = from.top - to.top + (from.height - to.height) / 2
  const motion = animate(marker, { transform: ['translate(' + x + 'px,' + y + 'px)', 'translate(0,0)'] }, release)
  return () => settle(motion)
}
