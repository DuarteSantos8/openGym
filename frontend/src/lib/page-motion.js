/* How a page arrives, like Settings on the iPhone: going one level deeper (a settings page from
   Settings) slides it in from the right, going back up slides the parent in from the left, and
   everything else (tabs, a fresh load) keeps the soft fade. Read at mount, from the path it
   replaces. */
import { PAGES } from '../views/settings-pages.js'

const up = p => {
  const m = /^\/settings\/([^/]+)$/.exec(p || '')
  const par = m && PAGES[m[1]]?.parent
  return par ? '/settings/' + par : null
}
// `a` is nested under `b` through the Settings parent chain (e.g. voice-list → voice → alerts).
const below = (a, b) => {
  for (let p = up(a); p; p = up(p)) if (p === b) return true
  return false
}

export function pageMotion(from, to, navType) {
  // The tabs are the top level: Home is '/', not the parent of every other tab.
  if (!from || from === to || from === '/' || to === '/') return 'fade'
  // Cross-tab deep links into Voice (e.g. from AI Coach or Workout orb) slide forward and pop back.
  if ((from === '/coach' || from === '/workout') && to === '/settings/voice' && navType !== 'POP') return 'push'
  if (from.startsWith('/settings/') && (to === '/coach' || to === '/workout') && navType === 'POP') return 'pop'
  const deeper = below(to, from) || to.startsWith(from.endsWith('/') ? from : from + '/')
  const upper = below(from, to) || from.startsWith(to.endsWith('/') ? to : to + '/')
  if (deeper && navType !== 'POP') return 'push'
  if (upper && navType === 'POP') return 'pop'
  return 'fade'
}
