// How a picture leaves the app: drawn on a canvas made here, then the browser's share sheet where
// it can share files, or a download. Nothing is uploaded.
import { t } from './i18n-core.js'

/** A canvas of the given size, its context, and a measure(text, weight, size) on it. null without canvas support. */
export function makeCanvas(width, height, family) {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext?.('2d')
  if (!ctx) return null
  canvas.width = width
  canvas.height = height
  const measure = (text, weight, size) => { ctx.font = `${weight} ${size}px ${family}`; return ctx.measureText(String(text)).width }
  return { canvas, ctx, measure }
}
export const toPng = canvas => new Promise(resolve => {
  try { canvas.toBlob(resolve, 'image/png') } catch (e) { resolve(null) }
})

/** The accent the app is showing right now, read off the root element. */
export function currentAccent() {
  try { return getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#ff6b2c' } catch (e) { return '#ff6b2c' }
}
export const isRtl = () => typeof document !== 'undefined' && document.documentElement.dir === 'rtl'

// Closing the share sheet without sharing is the person's answer, not a failure. It rejects with an
// AbortError; a message that says "cancel" counts too (the same test as RoutineShare.jsx).
const isDismissed = e => e?.name === 'AbortError' || /cancel/i.test(String(e?.message || e?.errorMessage || ''))

/**
 * Out of the app: the browser's own share sheet where it can share files (most phones), a
 * download anywhere else. `toast` says where a download went. A dismissed share sheet ends here;
 * a share that fails for any other reason falls through to the download, so the picture is not lost.
 */
export async function shareImage(blob, name, title, toast) {
  if (!blob) return false
  const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null
  if (file && typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return true } catch (e) { if (isDismissed(e)) return true }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast?.(t('Image saved'))
  return true
}

/** A download of the picture, without the share sheet. Returns true once it is handed over. */
export async function saveImage(blob, name, title, toast) {
  if (!blob) return false
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast?.(t('Image saved'))
  return true
}
