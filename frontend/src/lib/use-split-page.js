// Whether a page with two parts shows them side by side (lib/desktop-layout.ts splitPage), kept
// current as the window is resized, a foldable folds, or the layout setting changes. JavaScript,
// like the other hooks here, since the TypeScript side has no React types.
import { useSyncExternalStore } from 'react'
import { splitPage, LAYOUT_EVENT } from './desktop-layout.ts'

function subscribe(onChange) {
  window.addEventListener(LAYOUT_EVENT, onChange)
  window.addEventListener('resize', onChange)
  return () => {
    window.removeEventListener(LAYOUT_EVENT, onChange)
    window.removeEventListener('resize', onChange)
  }
}

export function useSplitPage() {
  return useSyncExternalStore(subscribe, () => splitPage(), () => false)
}
