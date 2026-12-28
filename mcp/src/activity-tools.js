/* Activities and recovery through the MCP (#116). list_activities and get_recovery read;
   log_activity and update_activity write as the app's activity sheet does
   (components/ActivitySheet.jsx, lib/activities.js withActivity): one entry per session in
   S.activities, stamped with its own edit time, which is what every device's merge goes by (the
   server leaves the map to them, api/sync-stamps.js STAMPED_MAPS). The writers save through the
   api like the routine tools (writePlan), with Workouts at "Change directly". Deleting one stays in
   the app. get_recovery is the recovery view's model (lib/profile-fatigue.ts). */
import { z } from 'zod'
import { isoDate, withCustomsIndexed, scopeReads } from './tools.js'
import { getState } from './state.js'
import { muscleName } from './labels.js'
import { t } from './i18n.js'
import { writePlan } from './routine-tools.js'
import { SPORTS, SPORT_LABEL, ACTIVITY_MIN_MAX, TITLE_MAX, activitiesOf, readActivity, withActivity, findActivityDuplicate } from '../../frontend/src/lib/activities.js'
import { NOTE_MAX } from '../../frontend/src/lib/history.ts'
import { uid } from '../../frontend/src/lib/format.ts'
import { profileFatigue, profileBodyweightKg } from '../../frontend/src/lib/profile-fatigue.ts'
import { fatigueStateOf, fatigueRecoveryMs } from '../../frontend/src/lib/recovery-view.js'

const pad = n => String(n).padStart(2, '0')
const localIso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
const plusDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return localIso(d) }
const hhmm = ms => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()) }
const stamp = ms => localIso(new Date(ms)) + ' ' + hhmm(ms)
const round2 = n => Math.round(n * 100) / 100
const invalid = message => Object.assign(new Error(message), { code: 'EINVAL' })
// Kilometres in a mile (components/ActivitySheet.jsx): distances in miles on a profile in lb.
export const MI = 1.609344
export const LIST_DAYS_MAX = 31
export const RECOVERY_AHEAD_DAYS = 14
// The fatigue a muscle has to show to be listed: rounded, it reads 0.01.
const SHOWN_FROM = 0.005
export const distUnitOf = (S, u) => (u === 'km' || u === 'mi' ? u : S?.unit === 'lb' ? 'mi' : 'km')

// What get_recovery adds when the token reads no weigh-ins, named as HISTORY_NOT_READABLE is.
export const BODYWEIGHT_NOT_READABLE = {
  bodyweight: 'not_readable',
  bodyweight_note: 'This token cannot read body weight, so bodyweight exercises without a logged weight count a 75 kg reference; the app may show slightly different numbers. Give the token Body weight: See to match it.',
}

/** One activity (activitiesOf's shape) as the tools answer with it. */
export function activityView(a, unit) {
  return {
    id: a.id, date: a.d, sport: a.sport, sport_name: SPORT_LABEL[a.sport] || SPORT_LABEL.other, minutes: a.min,
    ...(a.km ? { distance: round2(unit === 'mi' ? a.km / MI : a.km), distance_unit: unit } : {}),
    ...(a.at ? { start: hhmm(a.at) } : {}),
    ...(a.title ? { title: a.title } : {}),
    ...(a.note ? { note: a.note } : {}),
    source: a.src,
  }
}

export const listActivities = {
  name: 'list_activities',
  description: 'List the user\'s activities, sport outside the gym (a run, a ride, a climbing night, a match), from `from` to `to`, at most 31 days, newest first: date, sport, minutes, distance, start time, title, note and `source` (manual, or the health store or import it came from). They tire the muscles they use in the recovery model (get_recovery) unless `activity_recovery` is false, and add no sets. `revision` is what log_activity and update_activity take as expected_revision.',
  schema: {
    from: isoDate().optional().describe('Inclusive start date YYYY-MM-DD. Defaults to six days before `to`.'),
    to: isoDate().optional().describe('Inclusive end date YYYY-MM-DD. Defaults to today.'),
    distance_unit: z.enum(['km', 'mi']).optional().describe('Unit for distances; defaults to the profile\'s (miles on a profile in lb).'),
  },
  handler: (p = {}) => {
    const S = getState()
    if (!S) return { error: t('no_state') }
    const to = p.to || localIso(new Date())
    const from = p.from || plusDays(to, -6)
    if (from > to) throw invalid(t('from_after_to', { from, to }))
    if (from < plusDays(to, -(LIST_DAYS_MAX - 1))) throw invalid(`at most ${LIST_DAYS_MAX} days at a time: ask for ${from} to ${to} in parts`)
    const unit = distUnitOf(S, p.distance_unit)
    return {
      from, to,
      revision: typeof S._rev === 'number' ? S._rev : null,
      activity_recovery: S.activityRecovery !== false,
      activities: activitiesOf(S).filter(a => a.d >= from && a.d <= to).map(a => activityView(a, unit)),
    }
  },
}

export const getRecovery = {
  name: 'get_recovery',
  description: 'Per-muscle fatigue as the app\'s recovery view shows it (Stats → Muscles → Fatigue): from the logged workouts and, unless the user turned it off, the activities, with each muscle\'s state (ready below 0.25, recovering up to 0.5, fatigued above) and when it will be ready again. A later `date`, up to 14 days ahead, is the same model run forward with no new training, for planning around it. A muscle not listed is fully recovered. `bodyweight` says which body weight bodyweight exercises counted: the last weigh-in, none logged, or not readable by this token (then `bodyweight_note` says what that changes).',
  schema: {
    date: isoDate().optional().describe('YYYY-MM-DD: today (the default, read at the current time) or a later date up to 14 days ahead, read at 08:00.'),
  },
  handler: (p = {}) => {
    const S = getState()
    if (!S) return { error: t('no_state') }
    const now = Date.now()
    const today = localIso(new Date(now))
    const date = p.date || today
    if (date < today) throw invalid('today or a later date: the model reads forward from now, and on a past day it would count the workouts logged after it')
    if (date > plusDays(today, RECOVERY_AHEAD_DAYS)) throw invalid(`at most ${RECOVERY_AHEAD_DAYS} days ahead`)
    const atMs = date === today ? now : new Date(date + 'T08:00:00').getTime()
    // The profile's own exercises carry their muscles: indexed for this one synchronous read.
    const fatigue = withCustomsIndexed(S, () => profileFatigue(S, atMs))
    const muscles = Object.entries(fatigue)
      .filter(([, v]) => v >= SHOWN_FROM)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([slug, v]) => {
        const { toReadyMs } = fatigueRecoveryMs(v, slug)
        return {
          muscle: slug, name: muscleName(slug), fatigue: round2(v), state: fatigueStateOf(v),
          ...(toReadyMs > 0 ? { ready_in_hours: Math.round(toReadyMs / 3600000), ready_at: stamp(atMs + toReadyMs) } : {}),
        }
      })
    // Body weight is its own token category (api/tokens.js KEY_CATEGORY): a token holding Workouts
    // only reads no weigh-ins, and fatigue then takes recovery.ts's reference body mass for a
    // bodyweight set that carries no weight of its own. Said, rather than widening what it needs.
    // The read fills in an empty list for it (state.js), so the scopes tell, not the document.
    const bodyweight = !scopeReads('bodyweight') ? BODYWEIGHT_NOT_READABLE : { bodyweight: profileBodyweightKg(S) == null ? 'none_logged' : 'last_weigh_in' }
    return { date, at: stamp(atMs), activities_counted: S.activityRecovery !== false, ...bodyweight, muscles }
  },
}

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const problem = (field, text) => ({ problems: [{ field, problem: text }] })
const atOf = (d, start) => new Date(`${d}T${start}:00`).getTime()
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24 h')
// readActivity keeps a distance under 1000 km, rounded to 10 m, and drops one that is not: a
// distance that rounds to nothing or to 1000 km is a slip, said rather than dropped.
const KM_MAX = 1000
const kmKept = km => round2(km) > 0 && round2(km) < KM_MAX
const KM_RANGE = `from 0.01 to ${KM_MAX - 0.01} km, rounded to 10 m`
const shown = (S, id, unit) => activityView({ id, ...readActivity(S.activities[id]) }, unit)
// findActivityDuplicate compares day, sport, minutes and start strictly, so it is only ever given
// what readActivity made of the entry (minutes rounded and capped, the start a number), the same
// shape activitiesOf reads the stored ones in. The tools read and write a start to the minute
// (HH:MM), while a health import keeps its seconds: both sides are compared to the minute, or a
// session listed at 06:00 and logged again would not match its stored 06:00:30. `except` is the
// entry being corrected.
const toMinute = a => (a?.at ? { ...a, at: Math.floor(a.at / 60000) * 60000 } : a)
const duplicateOf = (S, a, except) => {
  const kept = Object.entries(isMap(S.activities) ? S.activities : {}).filter(([id]) => id !== except)
  return findActivityDuplicate({ activities: Object.fromEntries(kept.map(([id, x]) => [id, toMinute(readActivity(x)) || x])) }, toMinute(a))
}
const duplicate = dup => ({ problems: [{ field: 'activity', activity_id: dup.id, problem: `already logged as ${dup.id}: the same day, sport, minutes and start. Nothing was saved; a second session that day needs its own start time.` }] })

/** A new activity `p` into `S` (mutated), as the activity sheet logs one, or { problems }. */
export function addActivity(S, p, { now, id }) {
  const today = localIso(new Date(now))
  const d = p.date || today
  if (d > today) return problem('date', 'not in the future')
  const at = p.start ? atOf(d, p.start) : null
  if (at != null && at > now) return problem('start', 'not in the future')
  const unit = distUnitOf(S, p.distance_unit)
  const km = p.distance ? (unit === 'mi' ? p.distance * MI : p.distance) : null
  if (km != null && !kmKept(km)) return problem('distance', KM_RANGE)
  const a = readActivity({
    d, sport: p.sport, min: p.minutes, ...(km ? { km } : {}), ...(at != null ? { at } : {}),
    ...(p.title ? { title: p.title } : {}), ...(p.note ? { note: p.note } : {}), src: 'manual',
  })
  if (!a) return problem('activity', 'not an activity the log takes')
  const dup = duplicateOf(S, a)
  if (dup) return duplicate(dup)
  S.activities = withActivity(S.activities, id, a, now)
  return { id, what: `activity ${id} for ${d}` }
}

/** The correction `p` of one activity into `S` (mutated), or { problems }. */
export function changeActivity(S, p, now) {
  const map = isMap(S.activities) ? S.activities : {}
  const stored = Object.hasOwn(map, p.activity_id) ? map[p.activity_id] : undefined
  const had = readActivity(stored)
  if (!had) return problem('activity_id', `no activity with id ${p.activity_id}: use an id from list_activities`)
  const today = localIso(new Date(now))
  const next = { ...had }
  if (p.date != null) {
    if (p.date > today) return problem('date', 'not in the future')
    next.d = p.date
    // The same clock time on the new day, unless a start comes with it.
    if (had.at && p.start == null) next.at = atOf(p.date, hhmm(had.at))
  }
  if (p.sport != null) next.sport = p.sport
  if (p.minutes != null) next.min = p.minutes
  if (p.distance === 0) delete next.km
  else if (p.distance != null) {
    next.km = distUnitOf(S, p.distance_unit) === 'mi' ? p.distance * MI : p.distance
    if (!kmKept(next.km)) return problem('distance', KM_RANGE)
  }
  if (p.start === '') delete next.at
  else if (p.start != null) next.at = atOf(next.d, p.start)
  // Only a date or start passed now is checked: a stored start ahead of this clock (a health
  // store's clock skew) still takes a note or a title.
  if ((p.date != null || p.start != null) && next.at && next.at > now) return problem('start', 'not in the future')
  if (p.title != null) { if (p.title.trim()) next.title = p.title.trim(); else delete next.title }
  if (p.note != null) { if (p.note.trim()) next.note = p.note.trim(); else delete next.note }
  const clean = readActivity(next)
  if (!clean) return problem('activity', 'not an activity the log takes')
  if (JSON.stringify(clean) === JSON.stringify(had)) return problem('activity', 'it is like that already: nothing to change')
  // Only a correction that changes what makes a session one (day, sport, minutes, start) is checked
  // for a twin: the Log activity sheet takes no start and checks no duplicates, so two classes of
  // the same length that day are stored alike, and a note on one of them still saves.
  const moved = clean.d !== had.d || clean.sport !== had.sport || clean.min !== had.min || (clean.at || 0) !== (had.at || 0)
  const dup = moved && duplicateOf({ activities: map }, clean, p.activity_id)
  if (dup) return duplicate(dup)
  // Its own stamp is what every device's merge goes by (S.activities merges per entry): past the
  // one it has, whatever this machine's clock says.
  S.activities = withActivity(map, p.activity_id, clean, Math.max(now, (Number(stored._ts) || 0) + 1))
  return { id: p.activity_id, before: had, what: `activity ${p.activity_id} corrected` }
}

const sportSchema = z.enum(SPORTS).describe(`The sport, one of ${SPORTS.join(', ')}: fight is boxing and martial arts, racket is tennis, padel and the like, ball is team ball games other than football, other is anything else.`)

export const logActivity = {
  name: 'log_activity',
  description: [
    'Log an activity the user did, sport outside the gym ("45 min run this morning, 8 km"), as the app\'s Log activity sheet does: it shows in History and the calendar, tires the muscles it uses (get_recovery) and adds no sets. A gym session is log_workout instead.',
    'The same session again (same day, sport, minutes and start) is refused with its id; a second session of the same sport that day needs its own start time.',
    'Call with dry_run: true when you had to interpret anything, show the user, and log it once they agree, passing the revision the dry run gave as expected_revision.',
  ].join(' '),
  schema: {
    sport: sportSchema,
    minutes: z.number().int().min(1).max(ACTIVITY_MIN_MAX).describe('How long, in whole minutes.'),
    date: isoDate().optional().describe('YYYY-MM-DD it was done; defaults to today. Not in the future.'),
    start: HHMM.optional().describe('Start time HH:MM, if the user said it.'),
    distance: z.number().positive().optional().describe('Distance covered, in distance_unit, if the user said it.'),
    distance_unit: z.enum(['km', 'mi']).optional().describe('The unit of distance; defaults to the profile\'s (miles on a profile in lb).'),
    title: z.string().max(TITLE_MAX).optional().describe('A name for it ("Parkrun"); without one the app shows the sport.'),
    note: z.string().max(NOTE_MAX).optional().describe('How it went, in the user\'s words.'),
    expected_revision: z.number().int().min(0).optional().describe('The revision list_activities (or the dry run) read: if the profile moved since, nothing is saved and you get a conflict to read again.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    // One clock and one id for every attempt: a retry after a conflict files the same activity.
    const now = Date.now(), id = 'm' + uid()
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null, reread: ['the activities', 'list_activities'],
      change: S => addActivity(S, p, { now, id }),
      view: (S, out) => ({ activity: shown(S, out.id, distUnitOf(S, p.distance_unit)) }),
    })
  },
}

const CHANGES = ['sport', 'minutes', 'date', 'start', 'distance', 'title', 'note']

export const updateActivity = {
  name: 'update_activity',
  description: [
    'Correct one activity by its id (list_activities): sport, minutes, date, start time, distance, title or note. Only what you pass changes; "" clears a start, title or note, and distance 0 clears the distance. A correction that would make it the same session as another (same day, sport, minutes and start) is refused with that one\'s id. Removing an activity stays in the app.',
    'Pass expected_revision (from list_activities) when the user confirmed the change against what they saw; call with dry_run: true first and save once they agree.',
  ].join(' '),
  schema: {
    activity_id: z.string().min(1).describe('The id from list_activities.'),
    sport: sportSchema.optional(),
    minutes: z.number().int().min(1).max(ACTIVITY_MIN_MAX).optional(),
    date: isoDate().optional().describe('YYYY-MM-DD, not in the future. The start keeps its clock time.'),
    start: z.union([HHMM, z.literal('')]).optional().describe('Start time HH:MM; "" clears it.'),
    distance: z.number().min(0).optional().describe('Distance in distance_unit; 0 clears it.'),
    distance_unit: z.enum(['km', 'mi']).optional(),
    title: z.string().max(TITLE_MAX).optional().describe('"" clears it.'),
    note: z.string().max(NOTE_MAX).optional().describe('"" clears it.'),
    expected_revision: z.number().int().min(0).optional().describe('The revision list_activities (or the dry run) read: if the profile moved since, nothing is saved and you get a conflict to read again.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    if (CHANGES.every(k => p[k] == null)) return { saved: false, problems: [{ field: 'activity', problem: `nothing to change: pass ${CHANGES.join(', ')}` }], next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a number) and call again.' }
    const now = Date.now()
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true, exact: p.expected_revision ?? null, reread: ['the activities', 'list_activities'],
      change: S => changeActivity(S, p, now),
      view: (S, out) => {
        const unit = distUnitOf(S, p.distance_unit)
        return { activity: shown(S, out.id, unit), was: activityView({ id: out.id, ...out.before }, unit) }
      },
    })
  },
}

export const ACTIVITY_TOOLS = [listActivities, getRecovery, logActivity, updateActivity]
