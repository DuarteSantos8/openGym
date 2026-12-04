import { lazy, Suspense, useState } from 'react'

// A finished preload can render in the first commit. A cold mount keeps the lazy
// component it started with, so a later parent render cannot remount the view.
export function lazyView(load, preloads) {
  let View = null
  const preload = () => load().then(module => { View = module.default; return module })
  const Lazy = lazy(preload)
  preloads.push(preload)

  return function LazyView(props) {
    const [Component] = useState(() => View ?? Lazy)
    return <Suspense fallback={null}><Component {...props} /></Suspense>
  }
}
