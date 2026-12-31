// The workout on an unfolded phone or a small tablet (#1654): the animation and what you should
// know about the exercise on one side, its sets on the other. Whether there is room is asked here
// and nowhere else; index.css does the rest under body.wk-wide, so folding the phone moves the
// same elements around and remounts none of them.
import { useEffect, useLayoutEffect, useState } from 'react'
import { TEXT_SCALE_EVENT } from './display-prefs.js'

/** Wide enough for a set row as on a phone (360 px) with the exercise beside it. The narrowest
    unfolded Android phones are 673 px; a phone held upright ends around 440. */
export const WIDE_MIN = 660

/** Large text needs a wider screen for the same two columns; small text changes nothing. */
export const wideQuery = (textK = 1) => `(min-width: ${Math.round(WIDE_MIN * Math.max(1, textK || 1))}px)`

const query = () => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia(wideQuery(parseFloat(document.documentElement.style.getPropertyValue('--text-k')) || 1))
}

/** Two columns now? `on` is false for the compact layout, which has nothing to put beside the sets. */
export function useWorkoutWide(on) {
  const [fits, setFits] = useState(() => query()?.matches === true)
  useEffect(() => {
    let q = null
    const read = () => setFits(q?.matches === true)
    // addListener: Safari before 14
    const drop = () => { if (q?.removeEventListener) q.removeEventListener('change', read); else q?.removeListener?.(read) }
    const ask = () => { drop(); q = query(); if (q?.addEventListener) q.addEventListener('change', read); else q?.addListener?.(read); read() }
    ask()
    // Android says nothing when its text size changes: asked again on the way back, after display-prefs.js.
    window.addEventListener(TEXT_SCALE_EVENT, ask)
    document.addEventListener('visibilitychange', ask)
    return () => { drop(); window.removeEventListener(TEXT_SCALE_EVENT, ask); document.removeEventListener('visibilitychange', ask) }
  }, [])
  const wide = on && fits
  useLayoutEffect(() => {
    document.body.classList.toggle('wk-wide', wide)
    return () => document.body.classList.remove('wk-wide')
  }, [wide])
  return wide
}
