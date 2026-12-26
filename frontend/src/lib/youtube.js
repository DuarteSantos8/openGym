// openGym Offline (lib/build-caps.js) has no network: no player, no search, no links to embed.
import { offlineBuild } from './build-caps.js'

// Only a video ID crosses into the iframe URL; never embed an arbitrary exercise link.
export function youtubeId(value) {
  if (offlineBuild()) return null
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null
    const host = url.hostname.toLowerCase()
    const parts = url.pathname.split('/').filter(Boolean)
    const id = host === 'youtu.be' && parts.length === 1 ? parts[0]
      : ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com'].includes(host)
        ? url.pathname === '/watch' ? url.searchParams.get('v')
          : ['embed', 'shorts', 'live'].includes(parts[0]) && parts.length === 2 ? parts[1] : null
        : null
    return /^[\w-]{11}$/.test(id || '') ? id : null
  } catch { return null }
}

// "620", "620s", "1m30s" or "1h2m3s" as whole seconds; anything else, or more than a day, is 0.
const secondsOf = v => {
  const m = /^(?:(\d{1,5})|(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,5})s)?)$/.exec(v || '')
  const sec = m ? Number(m[1] || 0) + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0) : 0
  return sec <= 86400 ? sec : 0
}
/** Where a YouTube link says to start and stop (discussion #1430: `t` or `start`, and `end`), as
 *  { start?, end? } in seconds. Only numbers come out, so nothing else of the link reaches the
 *  player; an end that is not after the start is dropped. */
export function youtubeTimes(value) {
  if (!youtubeId(value)) return {}
  const q = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value).searchParams
  const start = secondsOf(q.get('t')) || secondsOf(q.get('start')), end = secondsOf(q.get('end'))
  return { ...(start ? { start } : {}), ...(end > start ? { end } : {}) }
}

/** The video and the part of it a link plays, as one key: two parts of one video are two links. */
export const youtubePart = url => {
  const id = youtubeId(url), { start = 0, end = 0 } = youtubeTimes(url)
  return id && [id, start, end].join(':')
}

export function youtubeLinks(notes = '') {
  return [...new Map((String(notes).match(/https?:\/\/[^\s<>";]+/g) || [])
    .map(url => [youtubePart(url), url]).filter(([part]) => part)).values()]
}

// "Watch on YouTube" on every exercise: a plain search for the exercise's English catalogue name
// plus "form" (a custom exercise searches its own name). No API, no key, nothing embedded: the
// address is only built here, and only opened after a tap (in the YouTube app where the phone
// has it). Null when there is no name to search for.
export function youtubeSearchUrl(ex) {
  if (!ex || ex.missing || offlineBuild()) return null
  const name = String(ex?.n || '').replace(/\s+/g, ' ').trim().slice(0, 100)
  if (!name) return null
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(name + ' form').replace(/%20/g, '+')
}
