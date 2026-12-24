import { MOBILE } from './mobile.js'

// A tab left open over an update still runs the old build, and the old build's files are gone from
// the server and from the worker's cache: a screen or sheet it has not loaded yet can never come.
// Loading the page again puts it on the new build, on the same screen, with the running workout
// and the rest timer where they were (both live in localStorage).
const KEY = 'gym_build_reload'
const GAP_MS = 60000
const ENTRY = /assets\/index-[\w-]+\.js/g

/** Whether the server now serves another build than the one this page runs. False when unsure. */
export async function buildChanged({ doc = document, get = fetch } = {}) {
  const mine = [...doc.querySelectorAll('script[src]')].map(s => s.getAttribute('src').match(ENTRY)?.[0]).find(Boolean)
  if (!mine) return false
  try {
    const res = await get('index.html', { cache: 'no-store' })
    // Not the app: a proxy's login page, or a server on its way up.
    if (!res.ok || res.redirected) return false
    const now = (await res.text()).match(ENTRY)
    return !!now && !now.includes(mine)
  } catch { return false }   // no network: a reload would not help
}

/** Reloads onto the new build if there is one, at most once a minute. True while it is reloading. */
export async function reloadIfUpdated({ reload = () => location.reload(), ...opts } = {}) {
  if (MOBILE) return false   // the phone app's files are all on the phone
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY)) < GAP_MS) return false
    if (!await buildChanged(opts)) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch { return false }   // no storage to remember it in: better the error than a loop
  reload()
  return true
}
