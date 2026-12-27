// The two things about the screen the tab bar's place depends on (lib/tabbar-side.ts), kept up to date.
import { useEffect, useState } from 'react'
import { WIDE_QUERY } from './tabbar-side.ts'

/** Whether WIDE_QUERY matches now, kept up to date as the screen turns or the window resizes. */
export function useWideScreen() {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_QUERY) : null
  const [wide, setWide] = useState(() => !!query()?.matches)
  useEffect(() => {
    const mq = query()
    if (!mq) return
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return wide
}

/** The right safe-area inset in px, measured as CSS sees it, kept up to date on resize. */
export function useRightInset() {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    if (typeof document === 'undefined') return
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-right:env(safe-area-inset-right,0px)'
    document.body.appendChild(probe)
    const measure = () => setInset(parseFloat(getComputedStyle(probe).paddingRight) || 0)
    measure()
    window.addEventListener('resize', measure)
    return () => { window.removeEventListener('resize', measure); probe.remove() }
  }, [])
  return inset
}
