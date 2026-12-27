/* The iOS keyboard leaves the page displaced.
 *
 * On iOS Safari (and the home-screen PWA) the keyboard does not resize the layout viewport;
 * it scrolls the page so the focused field is visible, even when the body is pinned by an
 * open sheet. When the keyboard goes away again, the scroll it made is not always undone:
 * the layout viewport stays offset inside the screen, everything `position:fixed` — the tab
 * bar, the rest timer — sits where the layout viewport ends, i.e. mid-screen, and the page's
 * first rows hide under the status bar. It stays like that until something scrolls.
 *
 * The exercise picker is where it bites: search, tap "+", the sheet stays open, the keyboard
 * closes — and the sheet's own restore (Modals.jsx) has not run because nothing closed. So the
 * correction lives here, on the window, and fires whenever the keyboard has just gone away or
 * a text field lost focus: if the visual viewport is not where the layout viewport is, ask for
 * the scroll position we already have. iOS treats that as a scroll and realigns the viewports;
 * on every other platform it is a no-op.
 */
const KEYBOARD_MIN_PX = 100
const SETTLE_MS = 350   // the keyboard's dismiss animation; the offset is only wrong after it

const isText = el => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)

export function viewportDisplacement(win = window) {
  const vv = win.visualViewport
  if (!vv) return 0
  const offset = vv.offsetTop || 0
  const scrolledPast = (vv.pageTop || 0) - (win.scrollY || 0)
  return Math.max(offset, scrolledPast)
}

export function keyboardOpen(win = window) {
  const vv = win.visualViewport
  if (!vv) return false
  return (win.innerHeight - vv.height) > KEYBOARD_MIN_PX
}

/** Realign the viewports if iOS left them apart. Returns true when a correction was issued. */
export function realign(win = window) {
  if (keyboardOpen(win)) return false
  // Pinched in (the web build allows zoom since 1.4.5): the visual viewport sits inside the layout
  // one because the reader put it there, so there is nothing to correct.
  if ((win.visualViewport?.scale || 1) > 1.01) return false
  if (viewportDisplacement(win) <= 1) return false
  // Never touch a page while a text field has focus — no blur, no scroll, no unpin (issue #242).
  // `keyboardOpen` cannot be trusted mid-animation: both sides of its subtraction move, because
  // the browser chrome collapses while the keyboard comes up. Measured on iOS 26.6 with the
  // keyboard animating in, `innerHeight` fell 684 → 374 while the visual viewport sat at 158,
  // so the difference dropped back under the threshold and the keyboard read as closed about
  // 100 ms after every tap. This used to blur the field there, which is why the login sheet's
  // name and invite-code fields threw the keyboard straight back out.
  // Nothing is lost by standing down: the correction still runs on `focusout`, which is when
  // iOS actually needs it, and the two cases the blur was written for let go of the field
  // themselves — Workout.jsx blurs when a set is ticked, Modals.jsx when a sheet opens.
  if (isText(win.document.activeElement)) return false
  if (bodyPinned(win)) return realignPinned(win)
  win.scrollTo(win.scrollX || 0, win.scrollY || 0)
  return true
}

const bodyPinned = win => win.document.body?.style?.position === 'fixed'

/** The same correction while Modals.jsx has the body pinned (`position:fixed; top:-y`): the
 *  document has no scroll range then, so asking for the current position is a no-op and iOS
 *  keeps the offset — the picker sheet left open after the keyboard closed. Let the page scroll
 *  for one call, land it where the pin says it was, and pin it again. */
export function realignPinned(win = window) {
  const b = win.document.body?.style
  if (!b || b.position !== 'fixed') return false
  const top = b.top
  const y = Math.max(0, -parseFloat(top || '0') || 0)
  b.position = ''
  win.scrollTo(win.scrollX || 0, y)
  b.top = top
  b.position = 'fixed'
  return true
}

/** While the keyboard is up, `data-kb` on <html> puts the tab bar away and --vv-top says where the
 *  visible part of the page begins: iOS moves that part, and what is pinned stays behind (#2272). */
export function markKeyboard(win = window) {
  const vv = win.visualViewport
  const root = win.document.documentElement
  if (!vv || !root?.style) return
  const up = keyboardOpen(win) && (vv.scale || 1) <= 1.01 && isText(win.document.activeElement)
  root.toggleAttribute('data-kb', up)
  const top = up ? Math.max(0, Math.round(vv.offsetTop || 0)) : 0
  if (top) root.style.setProperty('--vv-top', top + 'px')
  else root.style.removeProperty('--vv-top')
}

export function installViewportGuard(win = window) {
  const vv = win.visualViewport
  if (!vv) return () => {}
  let wasOpen = keyboardOpen(win)
  // Only react to visualViewport scroll while settling after a keyboard close or text blur,
  // and at most once per settle: an unconditional scroll listener calls window.scrollTo
  // mid-scroll on iOS WKWebView whenever pageTop/offsetTop lags scrollY (e.g. after collapsed
  // exercises shrink the workout list), fighting the user's scroll gesture and jittering.
  let armed = false
  let disarmTm = null
  const timers = new Set()
  const later = (fn, ms) => {
    const t = win.setTimeout(() => { timers.delete(t); fn() }, ms)
    timers.add(t)
    return t
  }
  const settle = () => {
    armed = !realign(win)
    if (disarmTm) { win.clearTimeout(disarmTm); timers.delete(disarmTm) }
    disarmTm = later(() => { disarmTm = null; armed = false; realign(win) }, SETTLE_MS)
  }

  const onResize = () => {
    const open = keyboardOpen(win)
    if (wasOpen && !open) settle()
    wasOpen = open
    markKeyboard(win)
  }
  const onScroll = () => {
    if (wasOpen) markKeyboard(win)
    if (!wasOpen && armed && realign(win)) armed = false
  }
  const onFocusOut = e => { if (isText(e.target)) settle(); later(() => markKeyboard(win), 0) }
  const onFocusIn = () => markKeyboard(win)

  vv.addEventListener('resize', onResize)
  vv.addEventListener('scroll', onScroll)
  win.document.addEventListener('focusout', onFocusOut)
  win.document.addEventListener('focusin', onFocusIn)
  return () => {
    armed = false
    disarmTm = null
    vv.removeEventListener('resize', onResize)
    vv.removeEventListener('scroll', onScroll)
    win.document.removeEventListener('focusout', onFocusOut)
    win.document.removeEventListener('focusin', onFocusIn)
    timers.forEach(t => win.clearTimeout(t))
  }
}
