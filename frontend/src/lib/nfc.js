
// NFC stickers through Web NFC (Chrome on Android): writing a sticker and reading one.
const webNfc = () => typeof globalThis.NDEFReader === 'function' && globalThis.isSecureContext !== false

/** { supported, enabled }: whether this device can write a sticker at all, and NFC is on.
 *  `supported` cannot change while the app runs, so a positive answer is asked once. */
let supportP = null
export function nfcSupport() {
  if (!supportP) supportP = askSupport().then(r => { if (!r.supported) supportP = null; return r })
  return supportP
}
async function askSupport() {
  return webNfc() ? { supported: true, enabled: true, web: true } : { supported: false, enabled: false }
}

/** Why a write did not happen, as Web NFC reports it. */
export const WRITE_ERRORS = ['cancelled', 'read-only', 'too-small', 'disabled', 'denied', 'unsupported', 'failed']
export const writeErrorCode = e => {
  if (WRITE_ERRORS.includes(e?.code)) return e.code
  // Web NFC's DOMExceptions.
  const s = String(e?.name || e?.message || e || '')
  if (/cancel|abort/i.test(s)) return 'cancelled'
  if (/read.?only/i.test(s)) return 'read-only'
  if (/too.?small/i.test(s)) return 'too-small'
  if (/disabled/i.test(s)) return 'disabled'
  if (/NotAllowed|permission/i.test(s)) return 'denied'
  if (/unsupported|NotSupported/i.test(s)) return 'unsupported'
  return 'failed'
}

let webAbort = null

/**
 * Writes `url` as the sticker's one record, while the page's own sheet waits for the sticker.
 * Resolves when written, rejects with an Error whose `code` is one of writeErrorCode's.
 */
export async function writeTag(url) {
  const fail = e => { const err = new Error(String(e?.message || e)); err.code = writeErrorCode(e); throw err }
  if (webNfc()) {
    webAbort?.abort()
    webAbort = typeof AbortController === 'function' ? new AbortController() : null
    try {
      await new globalThis.NDEFReader().write({ records: [{ recordType: 'url', data: url }] }, webAbort ? { signal: webAbort.signal, overwrite: true } : { overwrite: true })
      return true
    } catch (e) { fail(e) } finally { webAbort = null }
  }
  fail('unsupported')
}

/** Stops a write still waiting for its sticker (the sheet's Cancel). */
export async function cancelWrite() {
  if (webAbort) { webAbort.abort(); webAbort = null }
}

const urlOf = rec => {
  try {
    if (rec?.recordType !== 'url' && rec?.recordType !== 'absolute-url') return null
    return new TextDecoder().decode(rec.data)
  } catch { return null }
}

/**
 * Calls `cb(url)` for every link read from a sticker while the page is open. Returns a function
 * that stops.
 */
export function onTagLink(cb) {
  const handles = []
  let gone = false
  const keep = h => { if (gone) h?.remove?.(); else handles.push(h) }
  if (webNfc()) {
    // Only with the permission already given: a scan() that would ask has to come from a tap.
    let ctrl = typeof AbortController === 'function' ? new AbortController() : null
    keep({ remove: () => ctrl?.abort() })
    Promise.resolve(globalThis.navigator?.permissions?.query?.({ name: 'nfc' })).then(st => {
      if (gone || st?.state !== 'granted') return
      const reader = new globalThis.NDEFReader()
      reader.addEventListener('reading', ev => {
        if (webAbort) return // a write is on: the sticker is being written, not read
        for (const rec of ev?.message?.records || []) { const u = urlOf(rec); if (u) { cb(u); break } }
      })
      return reader.scan(ctrl ? { signal: ctrl.signal } : undefined)
    }).catch(() => {})
  }
  return () => { gone = true; handles.splice(0).forEach(h => { try { h?.remove?.() } catch { /* gone already */ } }) }
}

export function _resetNfcForTests() { webAbort = null; supportP = null }
