// Shared policy for the optional anatomy renderer. No Three.js, DOM, or persisted state.
export const ANATOMY_MODEL_BYTES = 512 * 1024
export const ANATOMY_MAX_PIXELS = 1_000_000
export const ANATOMY_MAX_DPR = 2
export const ANATOMY_TAP_SLOP = 6

/** Bound framebuffer area, even on high-DPR phones and wide desktop displays. */
export function anatomyRenderRatio(width, height, dpr = 1) {
  const area = Math.max(1, Number(width) || 1) * Math.max(1, Number(height) || 1)
  return Math.min(ANATOMY_MAX_DPR, Math.max(1, Number(dpr) || 1), Math.sqrt(ANATOMY_MAX_PIXELS / area))
}

/** Coalesce dirty frames. Suspend/cancel offscreen and hidden work; resume with one fresh frame. */
export function createFrameGate({ requestFrame, cancelFrame, draw }) {
  let pending = null, active = false, disposed = false
  const request = () => {
    if (active && !disposed && pending === null) pending = requestFrame(() => {
      pending = null
      if (active && !disposed && draw()) request()
    })
  }
  const cancel = () => {
    if (pending !== null) cancelFrame(pending)
    pending = null
  }
  return {
    request,
    setActive(next) {
      if (disposed || active === next) return
      active = next
      if (active) request()
      else cancel()
    },
    dispose() { disposed = true; active = false; cancel() },
  }
}

/** Only an uninterrupted single-pointer tap can select a muscle. Orbit/pinch/cancel never pick. */
export function createAnatomyTap() {
  const pointers = new Set()
  let start = null
  return {
    down(e) {
      pointers.add(e.pointerId)
      start = pointers.size === 1 && e.button === 0
        ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
    },
    move(e) {
      if (start?.id === e.pointerId && Math.hypot(e.clientX - start.x, e.clientY - start.y) > ANATOMY_TAP_SLOP) start = null
    },
    up(e) {
      const pick = pointers.size === 1 && start?.id === e.pointerId
        && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= ANATOMY_TAP_SLOP
      pointers.delete(e.pointerId)
      start = null
      return !!pick
    },
    cancel(e) { pointers.delete(e.pointerId); start = null },
    reset() { pointers.clear(); start = null },
  }
}
