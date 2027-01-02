import { useEffect, useState } from 'react'

/* Whether a `position:sticky` block is pinned right now. `mark` is a 1px line just above it: once
   that has left through the top, the block stands under the status bar. */
export function useStuck(mark, box) {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const el = mark.current
    if (!el || !box.current || typeof IntersectionObserver === 'undefined') return undefined
    const top = parseFloat(getComputedStyle(box.current).top) || 0
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting && e.boundingClientRect.top < top + 1), { rootMargin: `-${Math.ceil(top) + 1}px 0px 0px 0px`, threshold: 0 })
    io.observe(el)
    return () => io.disconnect()
  }, [mark, box])
  return stuck
}

/* Back to where the block starts to stick, so what follows it begins right below. A page that is
   not that far down stays where it is. */
export function toStickyStart(mark, box, win = window) {
  const el = mark.current
  if (!el || !box.current || win.getComputedStyle(box.current).position !== 'sticky') return
  const by = el.getBoundingClientRect().top - (parseFloat(win.getComputedStyle(box.current).top) || 0)
  if (by < 0) win.scrollTo({ top: win.scrollY + by, behavior: 'instant' })
}
