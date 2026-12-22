// The address in the corner of a shared picture (#2087): where this openGym lives, so a card made
// on a self-hosted server says that server, not opengym.ch. The web app is served by the server,
// so its own address; the phone app's page is Capacitor's local one, so the server it is paired
// with. An address that means nothing to whoever sees the picture (localhost, a home-network IP,
// a .local name) or no server at all keeps opengym.ch, the app's own home.
import { remoteAuth, looksLocal } from './api.js'

export const DEFAULT_SITE = 'opengym.ch'

// An IPv4-mapped IPv6 address (::ffff:10.0.0.1, which the URL parser writes ::ffff:a00:1) as the
// IPv4 address it carries, so it is judged by the IPv4 rules.
function unmapV4(h) {
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h)
  if (dotted) return dotted[1]
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  if (!hex) return h
  const [a, b] = [parseInt(hex[1], 16), parseInt(hex[2], 16)]
  return [a >> 8, a & 255, b >> 8, b & 255].join('.')
}

/** Whether a host name only means something on the device or the home network: the app's own
 *  rule for that (api.js looksLocal: private and link-local IPs, IPv6 too, bare names, .local,
 *  .lan, .home.arpa and the like, a final dot ignored), plus the unspecified addresses. */
export function privateHost(host) {
  const h = unmapV4(String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, ''))
  return !h || h === '0.0.0.0' || h === '::' || h.endsWith('.localhost') || looksLocal(h)
}

const hostOf = url => { try { return new URL(url).hostname } catch { return '' } }

/** The label for `pageUrl` (the app's own address) and `pairedBase` (a phone's server, if any). */
export function siteOf(pageUrl, pairedBase = '') {
  for (const host of [hostOf(pageUrl), hostOf(pairedBase)]) {
    if (host && !privateHost(host)) return host.replace(/\.$/, '').replace(/^www\./, '')
  }
  return DEFAULT_SITE
}

/** This app's label, read now: the page it runs on, then the server a phone is paired with. */
export const cardSite = () => siteOf(globalThis.location?.href || '', remoteAuth()?.base || '')
