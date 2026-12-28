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
import { SPORT_LABEL, activitiesOf } from '../../frontend/src/lib/activities.js'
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
  description: 'List the user\'s activities, sport outside the gym (a run, a ride, a climbing night, a match), from `from` to `to`, at most 31 days, newest first: date, sport, minutes, distance, start time, title, note and `source` (manual, or the health store or import it came from). They tire the muscles they use in the recovery model (get_recovery) unless `activity_recovery` is false, and add no sets. `revision` is what update_activity takes as expected_revision.',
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

export const ACTIVITY_TOOLS = [listActivities, getRecovery]
