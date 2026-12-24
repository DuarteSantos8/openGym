import { Suspense, use, useState } from 'react'
import { reloadIfUpdated } from '../lib/build-check.js'

/**
 * A screen or a sheet in its own chunk (App.jsx). `prefetch` collects the loaders of those fetched
 * ahead (lib/screen-prefetch.js), and `.load()` fetches one by hand; once it is in, it renders at
 * once, in the same frame.
 *
 * The element tree is the same before and after the chunk is in: Suspense, then the loader, then
 * the screen. It used to swap a Suspense around React.lazy for the bare screen once loaded, and
 * that swap remounted the screen on the next render, so after a reload or a deep link the first
 * keystroke lost what was typed (QA 1.4.7: a routine note saved as "S").
 *
 * One that cannot be fetched when it is opened may be from a build that is gone: the page then
 * loads the new one (lib/build-check.js). Otherwise the error boundary around it says so.
 */
export function lazyView(load, prefetch) {
  let View = null
  let pending = null
  const fetchIt = () => (pending ||= load().then(m => { View = m.default; return m }, e => { pending = null; throw e }))
  if (prefetch) prefetch.push(fetchIt)
  const openIt = () => fetchIt().catch(async e => {
    if (await reloadIfUpdated()) return new Promise(() => {})   // the page is on its way out
    throw e
  })
  // `hold` keeps the promise of this opening: React renders again when it fails, and a new attempt
  // on every render would never get to the error, only ask the server without end behind an empty
  // screen (1.4.8 did). Opened again later, it tries again.
  function Loaded({ hold, props }) {
    // Read again once it is in as well: React wants the same `use` when it takes the render up again.
    if (hold.opening || !View) use(hold.opening ||= openIt())
    return <View {...props} />
  }
  function LazyView(props) {
    const [hold] = useState(() => ({ opening: null }))
    return <Suspense fallback={null}><Loaded hold={hold} props={props} /></Suspense>
  }
  LazyView.load = fetchIt
  return LazyView
}
