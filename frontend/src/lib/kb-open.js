import { useEffect, useState } from 'react'

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

const isEditableFocused = () => {
  const el = typeof document !== 'undefined' ? document.activeElement : null
  if (!el) return false
  if (el.isContentEditable) return true
  if (!EDITABLE_TAGS.has(el.tagName)) return false
  return el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'button'
}

export function readKeyboardState() {
  if (typeof document === 'undefined') return { open: false, lift: 0 }
  const root = document.documentElement
  const nativeOn = root.hasAttribute('data-native-kb')
  const nativePx = parseFloat(root.style.getPropertyValue('--native-kb')) || 0
  if (nativeOn) return { open: true, lift: Math.max(0, Math.round(nativePx)) }
  const vv = typeof window !== 'undefined' ? window.visualViewport : null
  if (vv && typeof window.innerHeight === 'number' && isEditableFocused()) {
    const delta = Math.round(window.innerHeight - vv.height)
    if (delta >= 120) return { open: true, lift: Math.max(0, Math.round(window.innerHeight - (vv.offsetTop + vv.height))) }
  }
  return { open: false, lift: 0 }
}

let subscribers = 0

/** Tracks software keyboard state (`data-native-kb` or shrunk `visualViewport`) and syncs `body.kb-open`. */
export function useKeyboardOpen() {
  const [state, setState] = useState(() => readKeyboardState())
  useEffect(() => {
    subscribers++
    const sync = () => {
      const next = readKeyboardState()
      document.body.classList.toggle('kb-open', next.open)
      if (next.open && next.lift > 0) document.body.style.setProperty('--kb-lift', `${next.lift}px`)
      else document.body.style.removeProperty('--kb-lift')
      setState(cur => (cur.open === next.open && cur.lift === next.lift ? cur : next))
    }
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-native-kb', 'style'] })
    const vv = window.visualViewport
    vv?.addEventListener('resize', sync)
    vv?.addEventListener('scroll', sync)
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
    return () => {
      mo.disconnect()
      vv?.removeEventListener('resize', sync)
      vv?.removeEventListener('scroll', sync)
      document.removeEventListener('focusin', sync)
      document.removeEventListener('focusout', sync)
      subscribers = Math.max(0, subscribers - 1)
      if (subscribers === 0) {
        document.body.classList.remove('kb-open')
        document.body.style.removeProperty('--kb-lift')
      }
    }
  }, [])
  return state.open
}
