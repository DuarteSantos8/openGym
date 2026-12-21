// Whether the boot entry paints the first-rep screen itself, before any app code has loaded
// (IV07). The app makes its own decision once the store has booted; this is the cheap answer the
// entry can give first, and it says no whenever it cannot tell.
//
// Kept free of imports beyond React so that both the entry and the app chunk can hold it.
import { createContext } from 'react'

// Each of these says the device has been here: the screen was seen, or a profile of some kind
// lives here (an account, or a guest's copy).
export const SEEN = ['iv_first_rep_seen', 'gym_owner', 'gym_user', 'gym_guest']

/**
 * @param {{ demo: boolean, location: { hash: string, search: string },
 *           matchMedia?: (query: string) => { matches: boolean }, storage: { getItem(key: string): string | null } }} env
 */
export function wantsFirstRep(env) {
  try {
    if (env.demo) return false
    if (env.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
    const route = String(env.location.hash || '').replace(/^#/, '')
    const [path, query] = route.split('?')
    if (query !== undefined || (path !== '' && path !== '/' && path !== '/home')) return false
    const search = new URLSearchParams(env.location.search || '')
    if (search.has('oidc') || search.has('oidc-error')) return false
    return SEEN.every(key => env.storage.getItem(key) === null)
  } catch { return false }
}

/**
 * What the entry tells the app about the first-rep screen it already drew:
 * `owned` — the entry mounted FirstRep and the app renders the sign-in panel into it;
 * `release` — the app found this is not an entrance after all (someone is signed in, the demo,
 * a deep link) and wants its normal mount instead.
 */
export const EntranceContext = createContext(null)
