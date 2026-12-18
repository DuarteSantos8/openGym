// Age policy (owner decision, 2026-12): who may use what, by a self-declared age band.
//
// THE RULES
//   - Minimum age 13. Hosted accounts (sign-up, sign-in, device link, sync, the AI Coach) from 16.
//     Paid plans from 18. Anyone under 18 gets the teen defaults below.
//   - Only a band is ever kept, never a birth date and never the exact age:
//       'adult' 18 or older, 'teen' 16 or 17, 'young' 13 to 15.
//     Under 13 is never stored: the app stops at a screen that says it is for 13 and older.
//   - The band lives in two places: on the device (localStorage gym_age_band), so the gate works
//     before anyone signs in, and in the profile state (S.ageBand), a plain setting stamped and
//     synced like S.experience, so a 16 or 17 year old's account takes its band to other devices.
//     It merges like any other setting (lib/sync-merge.js stamps): the last answer on any device
//     wins. That is acceptable for an age the person declares themselves, and teen defaults that
//     were already applied are not undone by a later, older band.
//   - No band yet (null) is a profile from before this rule. It is not locked out of anything:
//     accounts and payment stay allowed until the one-time question is answered, so an existing
//     adult customer is never cut off by an app update. The question closes that gap.
//
// Pure: no imports with side effects, so the store, the screens and the tests can all use it.
import { presetModules } from './modules.js'
import { isLevel } from './experience.js'

export const BANDS = ['young', 'teen', 'adult']
/** The four answers to "How old are you?", in the order the question shows them. */
export const ANSWERS = ['under13', 'young', 'teen', 'adult']
/** The device's own copy of the band (localStorage). */
export const DEVICE_KEY = 'gym_age_band'

/**
 * "Under 13" picked again in Settings → Account → Age range, by someone who had answered before.
 * Nothing is stored for that answer (see THE RULES), yet the old band must not quietly come back
 * when the sheet is swiped away: the app keeps showing the stop screen (App.jsx) until another
 * answer is given. The flag lives in sessionStorage only, never in gym_state_v1 or on the server:
 * a reload in the same tab keeps the stop screen, a new visit asks nothing more than it would.
 */
export const STOP_KEY = 'gym_age_stop'

/** Whether this tab's session is stopped at the under-13 screen. `store`: sessionStorage. */
export function readStop(store) {
  try { return store?.getItem(STOP_KEY) === '1' } catch { return false }
}

/** Sets or clears the under-13 stop for this session. Only ever writes '1' or removes the key. */
export function writeStop(store, on) {
  try { on ? store?.setItem(STOP_KEY, '1') : store?.removeItem(STOP_KEY) } catch { /* private mode: in memory only */ }
}

export const isBand = v => BANDS.includes(v)

/** The band an answer stands for; 'under13' (and anything unknown) is never stored: null. */
export const bandFor = answer => (isBand(answer) ? answer : null)

/** 16 or older, or not known yet (a profile from before the question). */
export const canHaveAccount = band => band !== 'young'

/** 18 or older, or not known yet (see THE RULES: an existing customer is never cut off). */
export const canPay = band => band !== 'young' && band !== 'teen'

export const isUnder18 = band => band === 'young' || band === 'teen'

const RANK = { young: 0, teen: 1, adult: 2 }

/**
 * The band that decides, from the profile's (`state`, S.ageBand) and the device's (`device`).
 * Signed in, only the account's band counts: a device answer is somebody's at this device, maybe
 * not the account holder's, so it never stands in for the account (a legacy account with no band
 * is asked once). Signed out (a guest), the younger of the two counts: the device answer may be a
 * parent's, and the guest profile here may be a 13 to 15 year old's, whose limits stay.
 */
export function effectiveBand({ state, device, signedIn = false } = {}) {
  const s = isBand(state) ? state : null
  if (signedIn) return s
  const d = isBand(device) ? device : null
  if (!s || !d) return s || d
  return RANK[s] <= RANK[d] ? s : d
}

/**
 * The teen defaults: what a profile set up by someone under 18 starts with. Weigh-ins before a
 * workout off; the "Just training" modules (lib/modules.js), so body tracking, nutrition, the
 * Community, streaks and the yearly recap start off; and the Beginner level (lib/experience.js),
 * which Find my plan still replaces with whatever the answers stand for.
 */
export function teenDefaults() {
  return { weighIn: false, experience: 'beginner', modules: presetModules('training') }
}

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Writes the teen defaults into a draft state (useStore update), only where nobody chose yet:
 * a module with a switch of its own keeps it, a level someone picked stays, and a weigh-in step
 * turned on by hand (stamped in S.edited) stays on.
 *
 * `fresh`: a profile with nothing logged, the first run. That is where the whole set applies. A
 * profile with history is somebody's app already: there only the weigh-in step and the Community
 * (which shares with other people on the server) are switched off, and the rest is left as it is.
 * Returns the keys it changed.
 */
export function applyTeenDefaults(s, { fresh = true } = {}) {
  if (!s || typeof s !== 'object') return []
  const d = teenDefaults()
  const changed = []
  const edited = isMap(s.edited) ? s.edited : {}
  if (s.weighIn !== false && !edited.weighIn) { s.weighIn = false; changed.push('weighIn') }
  const mods = isMap(s.modules) ? { ...s.modules } : {}
  const want = fresh ? d.modules : { community: false }
  let modsChanged = false
  for (const [id, on] of Object.entries(want)) {
    if (typeof mods[id] === 'boolean') continue
    mods[id] = on
    modsChanged = true
  }
  if (modsChanged) { s.modules = mods; changed.push('modules') }
  if (fresh && !isLevel(s.experience)) { s.experience = d.experience; changed.push('experience') }
  return changed
}

/** The limits Find my plan offers (lib/planner.js LIMITS): "Pregnant or recently gave birth" is
    not among them for someone under 18. */
export const limitsFor = (band, limits) => (isUnder18(band) ? limits.filter(l => l !== 'pregnancy') : limits)
