// Extra headers for the phone's own Coach endpoint (#1292): what the server's admin card has had
// since #386, for a gateway that refuses every request without its routing or session header
// (opencode Go's `x-opencode-session`, an OpenRouter-style `X-Title`). One `Name: value` per line
// on the setup screen; stored in the device file next to the base URL (lib/coach-device.js), and
// handed to the shared adapter as `providerOptions[provider].headers` (lib/coach-local.js cfgOf),
// which sends them on the model listing and on every job, exactly as on the server.
//
// The same rules as the server's (api/coach/core/providers.js validateHeaders): at most 8, token
// names, short values, and never Authorization, Content-Type or the transport's own headers. The
// adapter drops a reserved name again at send time.
import { validateHeaders } from '../../../api/coach/core/providers.js'

/** A stored map as the text the field shows, one `name: value` per line; '' for none. */
export const headersToText = h => (h && typeof h === 'object' && !Array.isArray(h)
  ? Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n')
  : '')

/**
 * The field's text as `{ headers }` (a map, or null for none), or `{ error, line }` for the first
 * line that is not `Name: value` (`line`, cut short), or `{ error, detail }` when the validator
 * refuses the set (`detail` is its English reason, which names the header).
 */
export function parseHeadersText(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean)
  if (!lines.length) return { headers: null }
  const out = {}
  for (const line of lines) {
    const i = line.indexOf(':')
    const name = i > 0 ? line.slice(0, i).trim() : ''
    const value = i > 0 ? line.slice(i + 1).trim() : ''
    if (!name || !value) return { error: 'line', line: line.slice(0, 40) }
    out[name] = value
  }
  const v = validateHeaders(out)
  return v.ok ? { headers: v.value } : { error: 'invalid', detail: v.error }
}

/** The stored map, read back tolerantly: whatever the validator would refuse reads as none. */
export function headersOf(d) {
  const h = d && d.headers
  if (!h || typeof h !== 'object' || Array.isArray(h)) return null
  const v = validateHeaders(h)
  return v.ok ? v.value : null
}
