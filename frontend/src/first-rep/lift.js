// Lift distance is in CSS pixels, rotation in radians, damping in inverse seconds.
export const liftConfig = Object.freeze({
  distance: 158,
  threshold: 0.9,
  rotation: 0.12,
  damping: 24,
})

const transitions = {
  IDLE: { GRIP: 'GRIPPED' },
  GRIPPED: { MOVE: 'LIFTING', CANCEL: 'CANCELLED' },
  LIFTING: { COMPLETE: 'COMPLETED', CANCEL: 'CANCELLED' },
  CANCELLED: { RESET: 'RESETTING' },
  RESETTING: { REST: 'IDLE', GRIP: 'GRIPPED' },
  COMPLETED: { REVEAL: 'AUTH_REVEAL' },
  AUTH_REVEAL: { READY: 'AUTH_READY' },
  FALLBACK: { READY: 'AUTH_READY' },
}

export function transition(state, event) {
  if (state === 'AUTH_READY' || event === 'SKIP' || event === 'REDUCED_MOTION') return 'AUTH_READY'
  if (event === 'FAIL') return 'FALLBACK'
  const next = transitions[state]?.[event]
  return typeof next === 'string' ? next : state
}

const clamp = n => Math.min(1, Math.max(0, n))

// Positive deltas and px/s mean upward. Resistance fades at both ends of the
// gesture so a quick flick cannot carry a short drag across the finish line.
export function normalizedLift(deltaY, travel = liftConfig.distance, velocity = 0) {
  if (!(travel > 0)) return 0
  const x = clamp(deltaY / travel)
  if (x >= liftConfig.threshold) return x
  return x - 0.2 * Math.tanh(velocity / 800) * x * (1 - x / liftConfig.threshold)
}

// Exact critically damped spring for a constant target over dt seconds.
// Keeping the incoming velocity lets an interrupted return flow into a new lift.
export function springStep({ x, v }, target, dt) {
  if (!(dt > 0)) return { x, v }
  const k = liftConfig.damping
  const end = clamp(target)
  const offset = x - end
  const slope = v + k * offset
  const decay = Math.exp(-k * dt)
  const next = end + (offset + slope * dt) * decay
  if (next <= 0 || next >= 1) return { x: clamp(next), v: 0 }
  return { x: next, v: (v - k * slope * dt) * decay }
}
