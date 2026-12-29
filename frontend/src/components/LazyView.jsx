import { Suspense, use } from 'react'

/**
 * A screen in its own chunk (App.jsx), fetched once the app is idle after the start (`prefetch`
 * collects the loaders). By the time one is opened it renders at once, in the same frame; only
 * a tap within the first moments can see one empty frame.
 *
 * The element tree is the same before and after the chunk is in: Suspense, then the loader, then
 * the screen. It used to swap a Suspense around React.lazy for the bare screen once loaded, and
 * that swap remounted the screen on the next render, so after a reload or a deep link the first
 * keystroke lost what was typed (QA 1.4.7: a routine note saved as "S").
 */
export function lazyView(load, prefetch) {
  let View = null
  let pending = null
  const fetchIt = () => (pending ||= load().then(m => { View = m.default; return m }, e => { pending = null; throw e }))
  if (prefetch) prefetch.push(fetchIt)
  function Loaded(props) {
    const mod = use(fetchIt())
    const Comp = View || mod.default
    return <Comp {...props} />
  }
  return function LazyView(props) {
    return <Suspense fallback={null}><Loaded {...props} /></Suspense>
  }
}
