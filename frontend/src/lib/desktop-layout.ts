// Settings → Look & Home → Desktop layout (Beta). Off by default, and kept per device
// (localStorage), like Motion and Text size: a laptop wants it, the phone next to it does not.
// Not synced through the profile (lib/device-prefs-sync.js) for the same reason.
//
// The setting only says "allowed". Two more things decide whether anything changes:
// - this is not a phone screen (isPhoneScreen below), so a phone, or a folding phone while it is
//   folded, keeps its usual layout even with the switch on; and
// - the window is wide and tall enough, which desktop.css checks with its own media queries.
// When both hold, <html> gets the class `desktop-layout` and desktop.css takes over. Every rule in
// desktop.css starts with that class, so with the switch off the app is exactly what it was.
//
// The widths are Bootstrap's breakpoints (the values only, not the library): md is where the
// sidebar starts.

const KEY = 'gym_layout'

export type Layout = 'phone' | 'desktop'
/** What the settings row says: off, on and in use, on but a phone screen, on but too small a window. */
export type LayoutState = 'off' | 'on' | 'phone' | 'small'

export const BP = { sm: 576, md: 768, lg: 992, xl: 1200, xxl: 1400 } as const
/** Below this the window is a landscape phone or a letterbox: no sidebar however wide it is. */
export const WIDE_MIN_HEIGHT = 540
export const WIDE_QUERY = `(min-width: ${BP.md}px) and (min-height: ${WIDE_MIN_HEIGHT}px)`
/** A screen whose short side is this or less (CSS px) is a phone: phones are about 320 to 480. */
export const PHONE_MAX_SHORT_SIDE = 599
/** A touch screen this much taller than wide (16:9 is 1.78) is a phone's shape. */
export const PHONE_MIN_RATIO = 1.8
export const LAYOUT_CLASS = 'desktop-layout'

interface MediaLike { matches: boolean; addEventListener?: (type: 'change', f: () => void) => void }
interface ScreenLike { width?: number; height?: number; orientation?: { addEventListener?: (type: 'change', f: () => void) => void } }
interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
export interface WinLike {
  screen?: ScreenLike
  matchMedia?: (q: string) => MediaLike
  document?: { documentElement?: { classList: { toggle(c: string, on?: boolean): unknown } } }
  localStorage?: StorageLike
  addEventListener?: (type: string, f: () => void) => void
  requestAnimationFrame?: (f: () => void) => number
}

const storage = (win: WinLike): StorageLike | undefined => {
  try { return win.localStorage } catch { return undefined }
}

export function readLayout(win: WinLike = globalThis as WinLike): Layout {
  let v: unknown = null
  try { v = JSON.parse(storage(win)?.getItem(KEY) ?? 'null') } catch { /* nothing saved, or no storage */ }
  return v === 'desktop' ? 'desktop' : 'phone'
}

export function saveLayout(layout: Layout, win: WinLike = globalThis as WinLike): void {
  try { storage(win)?.setItem(KEY, JSON.stringify(layout)) } catch { /* private mode */ }
}

/**
 * Whether this is a phone screen. Asks the screen, not the window, so a narrow browser window on
 * a monitor is not taken for a phone: it simply stays in the phone layout until it is widened.
 * - The short side is phone-sized (≤ 599 CSS px): every phone, a folded Galaxy Fold, a closed
 *   foldable iPhone. An open Fold or a tablet is wider.
 * - Or a touch screen with a phone's shape (taller than 16:9). Skipped with a mouse or a trackpad,
 *   so a 21:9 ultrawide monitor still counts as a desktop.
 * Without a screen to ask (tests, an odd WebView) it is not a phone: the window's own width, in
 * desktop.css, still keeps a small window in the phone layout.
 */
export function isPhoneScreen(win: WinLike = globalThis as WinLike): boolean {
  const w = Number(win.screen?.width)
  const h = Number(win.screen?.height)
  if (!(w > 0) || !(h > 0)) return false
  const short = Math.min(w, h)
  const long = Math.max(w, h)
  if (short <= PHONE_MAX_SHORT_SIDE) return true
  let coarse = false
  try { coarse = !!win.matchMedia?.('(pointer: coarse)').matches } catch { /* no matchMedia */ }
  return coarse && long / short >= PHONE_MIN_RATIO
}

/** The desktop layout may be used here: switched on, and not a phone screen. */
// The choice in use, kept here as well as in storage: if saving fails
// (private mode, full storage), a later re-apply still has it.
let current: Layout | null = null

/** The layout in use: the last one applied, or the saved one before that. */
export function currentLayout(win: WinLike = globalThis as WinLike): Layout {
  return current ?? readLayout(win)
}

export function desktopActive(layout: Layout = readLayout(), win: WinLike = globalThis as WinLike): boolean {
  return layout === 'desktop' && !isPhoneScreen(win)
}

/** Whether the window is wide and tall enough for the sidebar (the same test as desktop.css). */
export function wideWindow(win: WinLike = globalThis as WinLike): boolean {
  try { return !!win.matchMedia?.(WIDE_QUERY).matches } catch { return false }
}

/** From xl, with the desktop layout in use, a page with two parts (Plan's Schedule and Routines)
 *  shows them side by side rather than one at a time. desktop.css uses the same width. */
export const SPLIT_QUERY = `(min-width: ${BP.xl}px) and (min-height: ${WIDE_MIN_HEIGHT}px)`

export function splitPage(win: WinLike = globalThis as WinLike): boolean {
  if (!desktopActive(currentLayout(win), win)) return false
  try { return !!win.matchMedia?.(SPLIT_QUERY).matches } catch { return false }
}

export function layoutState(layout: Layout = readLayout(), win: WinLike = globalThis as WinLike): LayoutState {
  if (layout !== 'desktop') return 'off'
  if (isPhoneScreen(win)) return 'phone'
  return wideWindow(win) ? 'on' : 'small'
}

export const LAYOUT_EVENT = 'opengym:layout'

/** Puts the class on <html> (and remembers the choice when `save`). Called before the first render. */
export function applyLayout(layout?: Layout, { save = false, win = globalThis as WinLike } = {}): Layout {
  layout = layout ?? currentLayout(win)
  current = layout
  if (save) saveLayout(layout, win)
  win.document?.documentElement?.classList.toggle(LAYOUT_CLASS, desktopActive(layout, win))
  watchScreen(win)
  return layout
}

// A folding phone opened or closed, a tablet turned, a window dragged to another monitor: decide
// again, once per frame at most. The app keeps running; only the class changes.
let watching = false
function watchScreen(win: WinLike): void {
  if (watching || typeof win.addEventListener !== 'function') return
  watching = true
  let queued = false
  const later = win.requestAnimationFrame ? (f: () => void) => win.requestAnimationFrame?.(f) : (f: () => void) => setTimeout(f, 16)
  const again = () => {
    if (queued) return
    queued = true
    later(() => {
      queued = false
      applyLayout(currentLayout(win), { win })
      try { (win as unknown as EventTarget).dispatchEvent?.(new Event(LAYOUT_EVENT)) } catch { /* no events here */ }
    })
  }
  win.addEventListener('resize', again)
  try { win.screen?.orientation?.addEventListener?.('change', again) } catch { /* no orientation API */ }
  try { win.matchMedia?.(WIDE_QUERY).addEventListener?.('change', again) } catch { /* old Safari */ }
}

/** For the tests. */
export function _resetLayout(): void { watching = false; current = null }
