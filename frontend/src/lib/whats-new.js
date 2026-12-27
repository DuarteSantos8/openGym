// What's new after an update, and the nudge that one is out (v1.4.6, the owner's idea).
//
// The notes travel inside the app, per version, through t(): an update brings its own words in
// every language and needs nothing from a server. Which version this device last saw is kept on
// the device (localStorage), not in the synced profile: a phone and a browser update apart, and
// each should say it once.
//
// Who sees the sheet: a device that ran an older version (it says so), or one from before this
// existed that already has workouts (an upgrade from 1.4.5). A fresh install has nothing to
// compare with and just notes the version.
import { t } from './i18n.js'
import { compareSemver } from './update.js'

const SEEN_KEY = 'gym_seen_version'
const NUDGE_KEY = 'gym_update_nudged'
const DAY_MS = 24 * 3600 * 1000

/** The top changes of a version, as { icon, text } rows. Functions, so t() reads the language
 *  the sheet is drawn in: call them while drawing (components/WhatsNew.jsx), the pack may load later. */
export const NOTES = {
  '1.4.10': () => [
    { icon: 'chevronsUpDown', text: t('Squat rack taken? Open the workout’s menu and drag your exercises into a new order, all in one short list.') },
    { icon: 'bell', text: t('Your workout reminder can come the evening before. Going on holiday? Pause it until a date you pick.') },
    { icon: 'play', text: t('Start on Home is a proper button now. Easy to spot, even before coffee.') },
    { icon: 'party', text: t('Finish the last planned workout of your week and its dots fill up one by one. Only a new record steals the show.') },
    { icon: 'phoneScreen', text: t('Long lists like the exercise picker scroll again on older Android phones. Yes, all the way to the bottom.') },
  ],
  '1.4.9': () => [
    { icon: 'plate', text: t('Tap the plates on your bar and openGym adds up the weight. Mental maths can take the day off.') },
    { icon: 'hourglass', text: t('The start preview says how long a workout usually takes you. So you know if it fits before dinner.') },
    { icon: 'trophy', text: t('Your heaviest set and best estimated 1RM for every lift, in one list. It’s under Stats, Lifts.') },
    { icon: 'magnifier', text: t('Exercise search speaks gym now: short forms, slang and plurals, in your language too.') },
    { icon: 'gear', text: t('Settings got a good tidy. Can’t find something? The search at the top knows where it went.') },
  ],
  '1.4.8': () => [
    { icon: 'palette', text: t('Four new styles for the whole app, and exercise animations that can go dark. Your eyes at 6 am say thanks.') },
    { icon: 'pencil', text: t('Shoulder acting up? Edit just today’s workout. Your routine never hears about it.') },
    { icon: 'stretch', text: t('Stretching and mobility get routines of their own. Tack one onto any workout as a cool-down.') },
    { icon: 'mapPin', text: t('openGym can ask which gym you are in when you start. And routines have a search, for when the list gets long.') },
    { icon: 'plusCircle', text: t('Spin a number wheel for weight and reps, if you like. The plus and minus buttons are bigger too, for tired thumbs.') },
  ],
  '1.4.7': () => [
    { icon: 'target', text: t('Training max plans like 5/3/1: a top set, back-off sets and sets to failure, all worked out for you.') },
    { icon: 'repeat', text: t('Workout went off script? At the end, tick what to keep and your routine catches up.') },
    { icon: 'calendar', text: t('One date, several routines. Legs in the morning, a run at night, both on the plan.') },
    { icon: 'share', text: t('The new All sets share picture puts every set of your workout on one long image.') },
    { icon: 'history', text: t('Forgot to log a workout? Tap any past day and add it there.') },
  ],
  '1.4.6': () => [
    { icon: 'snowflake', text: t('Shake your phone in December and the snow goes wild, like a snow globe.') },
    { icon: 'dumbbell', text: t('Workouts open on the dumbbells you own. No more 30 kg when your rack stops at 28.') },
    { icon: 'pencil', text: t('Log a past workout by typing it out, the way it sits in your notes.') },
    { icon: 'flame', text: t('Your own warm-up ramp: set it once in Settings, every warm-up follows it.') },
    { icon: 'watch', text: t('Your watch asks a quick check-in before you start and hands you a medal at the end.') },
  ],
}

const base = v => String(v || '').replace(/^v/, '').split('+')[0].split('-')[0]
/** The notes for a version, or null when it has none. */
export const notesFor = version => (NOTES[base(version)] ? NOTES[base(version)]() : null)
/** The version whose notes Settings → About shows: this one, or the newest one before it that
 *  has notes (a patch without its own), or the newest of all on a build that names no version. */
export function latestNoted(version) {
  const all = Object.keys(NOTES).sort((a, b) => compareSemver(b, a))
  const v = base(version)
  if (NOTES[v]) return v
  return all.find(k => /^\d/.test(v) && compareSemver(k, v) <= 0) || all[0]
}

const read = (store, k) => { try { return store?.getItem(k) ?? null } catch { return null } }
const write = (store, k, v) => { try { store?.setItem(k, v) } catch { /* shown again next time, at worst */ } }
const storage = () => (typeof localStorage !== 'undefined' ? localStorage : null)

/**
 * Whether this start should show What's new for `version`, and it notes the version either way.
 * `S` is the profile: with no version seen before, workouts in it mean an upgrade.
 */
export function takeWhatsNew(S, version, store = storage()) {
  const v = base(version)
  if (!v || v === 'test') return false
  const seen = read(store, SEEN_KEY)
  if (seen && compareSemver(v, seen) <= 0) return false
  write(store, SEEN_KEY, v)
  if (!NOTES[v]) return false
  if (seen) return true
  return (S?.workouts?.length || 0) > 0
}

/**
 * Whether to say that `latest` is out: only a newer version, at most once a day, and a version
 * that was already mentioned is not mentioned again. Notes it when it says yes.
 */
export function takeUpdateNudge(latest, current, now = Date.now(), store = storage()) {
  const v = base(latest)
  if (!v || compareSemver(v, base(current)) <= 0) return false
  let last = null
  try { last = JSON.parse(read(store, NUDGE_KEY) || 'null') } catch { last = null }
  if (last?.v === v) return false
  if (Number.isFinite(last?.at) && now - last.at < DAY_MS) return false
  write(store, NUDGE_KEY, JSON.stringify({ v, at: now }))
  return true
}
