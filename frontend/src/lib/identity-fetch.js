import { certificateError, certificates } from './client-certificate.js'
import { t } from './i18n-core.ts'
import { toBase64 } from './media-store-fs.js'
import { logRequest } from './net-log.js'

let sequence = 0
const CHUNK = 3 * 1024 * 1024

function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data)
  const text = atob(data)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

// Only the paired API transport opts in. Keep large files below WebKit's bridge message limit.
export async function identityFetch(url, { method = 'GET', headers, body, signal }, { activity, progress, max, download } = {}) {
  const native = certificates()
  const id = globalThis.crypto?.randomUUID?.() || String(++sequence)
  let interrupt
  const stopped = new Promise((_, reject) => { interrupt = reject })
  const cancel = () => {
    void native.cancel({ id }).catch(() => {})
    interrupt(new DOMException('Aborted', 'AbortError'))
  }
  const bounded = task => Promise.race([task, stopped])
  const check = () => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError') }
  let listener
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    check()
    if (activity || progress) listener = await bounded(native.addListener('transfer', e => {
      if (e.id !== id || signal?.aborted) return
      activity?.()
      progress?.(e.bytes)
    }).then(handle => {
      if (signal?.aborted) void handle.remove()
      else return handle
    }))
    // UTF-8 needs at most three bytes per UTF-16 code unit. Encode the whole
    // string before splitting so a boundary cannot corrupt a surrogate pair.
    if ((typeof body === 'string' && body.length > CHUNK / 3) ||
        (body instanceof Uint8Array && body.byteLength > CHUNK)) body = new Blob([body])
    if (body instanceof Blob) {
      for (let offset = 0; offset < body.size; offset += CHUNK) {
        const bytes = new Uint8Array(await bounded(body.slice(offset, offset + CHUNK).arrayBuffer()))
        check()
        await bounded(native.append({ id, data: toBase64(bytes) }))
        // Staging is progress for the idle timer, but no bytes have been sent yet.
        activity?.()
      }
    }
    check()
    logRequest(url, { method, via: 'native' })
    const result = await bounded(native.request({
      id, url, method, headers, download, max: Number.isFinite(max) ? max : undefined,
      body: typeof body === 'string' ? body : undefined,
      binary: body instanceof Uint8Array ? toBase64(body) : undefined,
    }))
    const chunks = []
    let part = result
    for (;;) {
      check()
      if (part.body) {
        const bytes = decode(part.body)
        chunks.push(download ? new Blob([bytes]) : bytes)
        activity?.()
      }
      if (!part.more) break
      part = await bounded(native.read({ id }))
    }
    return new Response([204, 205, 304].includes(result.status) ? null : new Blob(chunks), result)
  } catch (error) {
    check()
    if (error.code === 'too-large') throw error
    if (error.code === 'network') throw Object.assign(new TypeError(t('The server cannot be reached')), { code: 'network' })
    throw certificateError(error.code)
  } finally {
    signal?.removeEventListener('abort', cancel)
    if (listener) void listener.remove()
    if (!signal?.aborted) void native.cancel({ id }).catch(() => {})
  }
}
