import { useCallback, useEffect } from 'react'
import { nativeKeyboardHeight, NATIVE_KEYBOARD_EVENT, revealAboveKeyboard } from './native-keyboard.js'

/* How far the keyboard reaches up the layout viewport, and the height left above it. */
export function sheetKeyboardInsets(win) {
  const viewport = win.visualViewport
  const native = nativeKeyboardHeight(win.document)
  const vh = Math.max(0, viewport?.height || win.innerHeight)
  const visualBottom = (viewport?.offsetTop || 0) + vh
  const bottomInset = Math.max(0, win.innerHeight - visualBottom, native)
  const visualHeight = Math.max(0, Math.min(vh, win.innerHeight - native))
  return { bottomInset, visualHeight }
}

/* Keyboard-aware sheets. When the mobile keyboard comes up the layout viewport keeps its
   size, only the visual viewport shrinks — so a bottom sheet with a text input near its
   foot ends up half under the keys. index.css reads two custom properties on the sheet
   (--picker-keyboard-bottom / --picker-visual-height) to lift and cap it. SelectSheet in
   components/ui.jsx does the same sync inline; the exercise picker, the custom-exercise
   form and the note sheets need it too, hence this hook. Both measure with
   sheetKeyboardInsets below.

   On Android 15 the visual viewport does not shrink either (the app is edge to edge, so
   adjustResize has no effect); there the app passes the keyboard as --native-kb
   (lib/native-keyboard.js) and the larger of the two wins.

   `inputRef` points at the text input (or textarea) whose closest `.sheet` gets the vars.
   `enabled` lets a caller switch the sync off (e.g. a picker without a search box).
   `reveal`: also scroll the sheet itself so the focused field inside it sits above the keyboard,
   for a sheet that stands on the keyboard (a `.kb-lift` inside it, see index.css) and holds more
   than one field: the second field is under the keys until the sheet scrolls, and left to iOS,
   it scrolls the pinned page instead. */
export function useSheetKeyboard(inputRef, enabled = true, { reveal = false } = {}) {
  const sync = useCallback(() => {
    const input = inputRef.current
    const sheet = input?.closest?.('.sheet')
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null
    if (!sheet || !viewport) return
    const { bottomInset, visualHeight } = sheetKeyboardInsets(window)
    sheet.style.setProperty('--picker-keyboard-bottom', `${bottomInset}px`)
    sheet.style.setProperty('--picker-visual-height', `${visualHeight}px`)
    if (!reveal) return
    const active = typeof document !== 'undefined' ? document.activeElement : null
    if (active && active !== sheet && sheet.contains(active)) {
      // After the sheet has taken its new bottom and height.
      const raf = window.requestAnimationFrame || (f => setTimeout(f, 16))
      raf(() => { if (document.activeElement === active) revealAboveKeyboard(active, window) })
    }
  }, [inputRef, reveal])

  useEffect(() => {
    if (!enabled) return
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null
    if (!viewport) return
    sync()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    window.addEventListener(NATIVE_KEYBOARD_EVENT, sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      window.removeEventListener(NATIVE_KEYBOARD_EVENT, sync)
      // The sheet element outlives this input when the sheet swaps content, so leave it
      // the way we found it rather than pinning a stale keyboard inset on it.
      const sheet = inputRef.current?.closest?.('.sheet')
      sheet?.style.removeProperty('--picker-keyboard-bottom')
      sheet?.style.removeProperty('--picker-visual-height')
    }
  }, [enabled, sync, inputRef])

  // Hand back as onFocus so the first measurement happens as the keyboard opens, before
  // the visualViewport events land (on iOS they can arrive a frame late).
  return sync
}

/* Chip strips scroll sideways, and a filter set from code ("★ Chosen", a reset) can land the
   active chip off-screen. Pull it into view along the strip only. This used to be
   scrollIntoView({block:'nearest'}), which also walks every scrollable ancestor: with the
   strip scrolled above the fold (Library, halfway down the list) a tap on a chip made the
   whole page jump up to show the row — the "swiping the chips scrolls the page" bug. Setting
   the strip's own scrollLeft cannot move anything but the strip.

   `pad` mirrors scroll-padding-inline in index.css so a revealed chip is not glued to the edge. */
export function revealChip(strip, chip, pad = 16) {
  if (!strip || !chip || typeof strip.getBoundingClientRect !== 'function' || typeof chip.getBoundingClientRect !== 'function') return false
  const s = strip.getBoundingClientRect(), c = chip.getBoundingClientRect()
  const width = strip.clientWidth || s.width || 0
  if (!width) return false
  // Measured from the strip's edges, so it holds from right to left too: there scrollLeft runs from
  // 0 down to minus the width, and a tap on a chip further along threw the strip back to its start.
  const at = strip.scrollLeft || 0
  const before = c.left - pad - s.left, after = c.left + c.width + pad - (s.left + width)
  let next = before < 0 ? at + before : after > 0 ? at + after : at
  next = typeof document !== 'undefined' && document.documentElement.dir === 'rtl' ? Math.min(0, next) : Math.max(0, next)
  if (next === at) return false
  strip.scrollLeft = next
  return true
}

// `which`: the chip to reveal, for a strip that has more than one kind of filled chip.
export function useRevealActiveChip(stripRef, active, which = '.chip.on') {
  useEffect(() => {
    const strip = stripRef.current
    const chip = strip?.querySelector?.(which)
    if (chip) revealChip(strip, chip)
  }, [stripRef, active, which])
}

/* Props that make a clickable <div> behave like a button for keyboard and screen-reader
   users. Kept as a div because some rows nest a real <Button> (Library), and a button inside
   a button is invalid HTML. Space is swallowed so the page does not scroll under the row. */
export function tappable(onClick) {
  if (!onClick) return {}
  return {
    role: 'button',
    tabIndex: 0,
    onClick,
    onKeyDown: e => {
      if (e.target !== e.currentTarget) return   // a nested control handles its own keys
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        onClick(e)
      }
    }
  }
}
