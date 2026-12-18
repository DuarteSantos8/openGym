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
// Chrome encodes a toBlob PNG only in idle time. A canvas asked for while a sheet opens can get none,
// and the callback then waits for Chrome's watchdog: about 1 s in Chrome, near 7 s in the headless
// shell (measured), all of it with an empty preview and both buttons off. So toBlob gets a moment,
// then the picture is encoded here (toDataURL, the same work Chrome's watchdog would do on this thread).
const TO_BLOB_WAIT = 250
function dataUrlBlob(canvas) {
  try {
    const url = canvas.toDataURL('image/png')
    if (!/^data:image\/png;base64,/.test(url)) return null
    const bin = atob(url.slice(url.indexOf(',') + 1))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: 'image/png' })
  } catch (e) { return null }
}
export const toPng = canvas => new Promise(resolve => {
  let settled = false
  const done = blob => { if (settled) return; settled = true; clearTimeout(wait); resolve(blob) }
  const wait = setTimeout(() => done(dataUrlBlob(canvas)), TO_BLOB_WAIT)
  try { canvas.toBlob(blob => done(blob), 'image/png') } catch (e) { done(null) }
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
