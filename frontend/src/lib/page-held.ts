// Whether the person is moving the page right now: a finger or the mouse button down, or a scroll
// they started that is still running (a flick, the wheel). A scroll of the app's own must not pull
// the page out from under them. The page moving by itself never counts, nor does a tap or a swipe
// on a row that is over.
const RUNNING_MS = 200

export function watchPageHeld(now: () => number = () => Date.now()): { held: () => boolean; stop: () => void } {
  let pressed = false, touching = false, movedAt = -Infinity
  const running = () => now() - movedAt < RUNNING_MS
  const press = () => { pressed = true; movedAt = -Infinity }   // a new finger stops the flick before it
  const release = () => { pressed = false }
  const touch = (e: Event) => { touching = ((e as TouchEvent).touches?.length || 0) > 0 }
  const wheel = () => { movedAt = now() }
  // Scrolling by touch ends the pointer (pointercancel) while the finger is still down, hence both.
  const scroll = (e: Event) => { if (e.target === document && (pressed || touching || running())) movedAt = now() }
  const on: [string, (e: Event) => void][] = [
    ['pointerdown', press], ['pointerup', release], ['pointercancel', release],
    ['touchstart', touch], ['touchend', touch], ['touchcancel', touch], ['wheel', wheel], ['scroll', scroll],
  ]
  for (const [type, fn] of on) window.addEventListener(type, fn, { passive: true, capture: true })
  return {
    held: () => pressed || touching || running(),
    stop: () => { for (const [type, fn] of on) window.removeEventListener(type, fn, true) },
  }
}
