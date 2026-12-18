// The nutrition sheets put the focus in their first field themselves (autoFocus), so Modals.jsx,
// which reads the focused element once the sheet is on screen, takes that field for the control
// that opened the sheet and hands nothing back: closing dropped the focus to <body> and a keyboard
// user started over from the top of the page. This remembers what had the focus when the sheet
// rendered for the first time and gives it back once the sheet is gone, unless something else
// took the focus meanwhile. A text field is never given the focus back (its keyboard would come up).
import { useEffect, useRef } from 'react'
import { canTakeFocusBack } from '../../lib/focus-trap.js'

export function useReturnFocus() {
  const opener = useRef(undefined)
  if (opener.current === undefined) opener.current = typeof document === 'undefined' ? null : document.activeElement
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // StrictMode unmounts and mounts again at once; only a sheet that stays gone gives the focus back.
      queueMicrotask(() => {
        if (mounted.current) return
        const now = document.activeElement
        if (now && now !== document.body) return
        const el = opener.current
        if (canTakeFocusBack(el)) { try { el.focus({ preventScroll: true }) } catch (e) { /* gone */ } }
      })
    }
  }, [])
}
