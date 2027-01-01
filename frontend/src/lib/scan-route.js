// What a scanned QR code is to openGym (Plan > Scan a QR code, components/ScanCode.jsx). Pure:
// the text in, which handler it goes to out.
//   { kind: 'routine-link', payload }  a friend's routine, https://opengym.ch/r#... (lib/routine-link.js)
//   { kind: 'library', link }          a library routine's page, or another library page (lib/library-link.js)
//   { kind: 'tag', url }               an NFC sticker link, opengym.ch/nfc?... (lib/nfc-tags.js)
//   { kind: 'friend', code }           a friend invite code (FR-XXXXX-XXXXX or #/friends?code=...)
//   { kind: 'unknown', text }          anything else, shown back as it was read
import { routinePayloadFromUrl } from './routine-link.js'
import { libraryLinkFromUrl } from './library-link.js'
import { parseTagUrl } from './nfc-tags.js'
import { extractFriendCode } from './friends-api.ts'

// A QR is often printed without the scheme ("opengym.ch/r#..."): read those as https.
const withScheme = s => (/^(www\.)?opengym\.ch\//i.test(s) ? 'https://' + s : s)

function friendCodeFromScan(text) {
  if (/^FR-[A-Z0-9]{5}-[A-Z0-9]{5}$/i.test(text) || /^FR[A-Z0-9]{10}$/i.test(text)) {
    return extractFriendCode(text)
  }
  if (/(^|[#/])friends\?[^#\s]*\bcode=/i.test(text)) {
    return extractFriendCode(text)
  }
  return null
}

export function routeScannedText(raw, { indexAddress = null } = {}) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { kind: 'unknown', text: '' }
  const url = withScheme(text)
  const payload = routinePayloadFromUrl(url)
  if (payload) return { kind: 'routine-link', payload }
  if (parseTagUrl(url)) return { kind: 'tag', url }
  const link = libraryLinkFromUrl(url, indexAddress)
  if (link) return { kind: 'library', link }
  const friendCode = friendCodeFromScan(text)
  if (friendCode) return { kind: 'friend', code: friendCode }
  return { kind: 'unknown', text }
}

/** The scanned text, short enough for a toast. */
export const shownText = (s, max = 80) => {
  const one = String(s || '').replace(/\s+/g, ' ').trim()
  return one.length > max ? one.slice(0, max - 1) + '…' : one
}
