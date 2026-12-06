// An assistant's consent link (#/connect/<id>, api/oauth.js) opened in a browser that is not
// signed in. Signing in can leave the page (the Cloud edition's account screen, then a full-page
// trip to the sign-in server), and the address is gone when the person comes back: they are in
// the app and the assistant is still waiting. So the route is kept for this tab and taken back
// once, after sign-in.
//
// Only this one route shape is ever kept or returned: nothing here can send a browser anywhere
// but the app's own consent screen. It is forgotten after ten minutes, which is how long the
// server keeps the request (REQUEST_TTL_MS).

export const RESUME_KEY = 'gym_connect_resume_v1'
export const RESUME_TTL_MS = 10 * 60000
const ROUTE = /^\/connect\/[A-Za-z0-9_-]{8,64}$/

const tabStorage = () => { try { return globalThis.sessionStorage || null } catch { return null } }

/** The path when it is a consent route, otherwise null. */
export const connectRoute = path => (typeof path === 'string' && ROUTE.test(path) ? path : null)

/** Keep a consent route seen while signed out. Any other path is left alone, and so is what was kept. */
export function keepConnect(path, storage = tabStorage(), now = Date.now()) {
  const route = connectRoute(path)
  if (!route || !storage) return false
  try { storage.setItem(RESUME_KEY, JSON.stringify({ route, at: now })); return true } catch { return false }
}

/** The kept route, once: it is forgotten as it is read. Null when there is none, or it is stale or damaged. */
export function takeConnect(storage = tabStorage(), now = Date.now()) {
  if (!storage) return null
  let kept = null
  try { kept = JSON.parse(storage.getItem(RESUME_KEY) || 'null'); storage.removeItem(RESUME_KEY) } catch { return null }
  if (!kept || typeof kept.at !== 'number' || now - kept.at > RESUME_TTL_MS || now < kept.at) return null
  return connectRoute(kept.route)
}
