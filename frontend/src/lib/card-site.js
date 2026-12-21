// The address in the corner of a shared picture (#2087): where this openGym lives, so a card made
// on a self-hosted server says that server, not opengym.ch. The web app is served by the server,
// so its own address; the phone app's page is Capacitor's local one, so the server it is paired
// with. An address that means nothing to whoever sees the picture (localhost, a home-network IP,
// a .local name) or no server at all keeps opengym.ch, the app's own home.
import { remoteAuth } from './api.js'

export const DEFAULT_SITE = 'opengym.ch'

/** Whether a host name only means something on the device or the home network. */
export function privateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost') || h === '::1') return true
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/)
  if (!m) return !h.includes('.')        // a bare machine name
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
}

const hostOf = url => { try { return new URL(url).hostname } catch { return '' } }

/** The label for `pageUrl` (the app's own address) and `pairedBase` (a phone's server, if any). */
export function siteOf(pageUrl, pairedBase = '') {
  for (const host of [hostOf(pageUrl), hostOf(pairedBase)]) {
    if (host && !privateHost(host)) return host.replace(/^www\./, '')
  }
  return DEFAULT_SITE
}

/** This app's label, read now: the page it runs on, then the server a phone is paired with. */
export const cardSite = () => siteOf(globalThis.location?.href || '', remoteAuth()?.base || '')
