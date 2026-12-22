/* log_bodyweight (#1736): a weigh-in the user tells the assistant, into their body-weight log, the
   way the weigh-in sheet saves it. It writes through the api like the routine tools (writePlan: the
   profile read, changed, and PUT over the revision it was read at), with a paired session or a
   scoped token that holds Body weight at "Change directly".

   The weigh-in itself is the app's (lib/weigh-ins.js addWeighIn): a day holds several readings,
   each with its time, the day's one value picked by the profile's "Daily value" setting, and a
   second save at the same time of the same day corrects the first instead of adding a twin. A
   weight far off the last weigh-in is asked about first, as the sheet asks (lib/weigh-in-check.js). */
import { z } from 'zod'
import { isoDate } from './tools.js'
import { writePlan } from './routine-tools.js'
import { addWeighIn, cleanTime, dailyModeOf, defaultTimeFor, readingsOf } from '../../frontend/src/lib/weigh-ins.js'
import { weighInOff, WEIGH_IN_OFF } from '../../frontend/src/lib/weigh-in-check.js'

const LB_TO_KG = 0.45359237
// The heaviest body weight the app takes (sheets.jsx bwMax): past any person, a slip of a finger.
const BW_MAX = { kg: 700, lb: 1500 }

const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const round1 = n => Math.round(n * 10) / 10

/**
 * The weigh-in into `S` (mutated), or { problems }. `p`: { weight, unit?, date?, time?, confirmed? }.
 * `now` is the clock of the call, the same on a retry.
 */
export function addBodyweight(S, p, now) {
  const profileUnit = S.unit === 'lb' ? 'lb' : 'kg'
  const unit = p.unit === 'lb' || p.unit === 'kg' ? p.unit : profileUnit
  const w = Number(p.weight)
  if (!(w > 0)) return { problems: [{ field: 'weight', problem: 'must be more than 0' }] }
  const n = round1(unit === profileUnit ? w : unit === 'lb' ? w * LB_TO_KG : w / LB_TO_KG)
  if (n > BW_MAX[profileUnit]) return { problems: [{ field: 'weight', problem: `that looks too heavy for a body weight: at most ${BW_MAX[profileUnit]} ${profileUnit}` }] }
  const today = localIso(new Date(now))
  const d = p.date || today
  if (d > today) return { problems: [{ field: 'date', problem: 'not in the future' }] }
  if (p.time != null && !cleanTime(p.time)) return { problems: [{ field: 'time', problem: 'HH:MM, 24 h' }] }
  // Now for today; another day the time of its first weigh-in, or 08:00, as the sheet starts.
  const at = cleanTime(p.time) || defaultTimeFor(S, d, today, now)
  const days = Array.isArray(S.bodyweight) ? S.bodyweight : []
  const last = days.length ? days[days.length - 1] : null
  if (p.confirmed !== true && last && weighInOff(n, last.w)) {
    return { problems: [{ field: 'weight', problem: `${n} ${profileUnit} is more than ${Math.round(WEIGH_IN_OFF * 100)}% off the last weigh-in, ${last.w} ${profileUnit} on ${last.d}. Ask the user whether that is right (a slip like 7.8 for 78?), then call again with confirmed: true, or with the right weight.` }] }
  }
  const before = days.find(b => b && b.d === d)
  const existing = before && readingsOf(before).find(r => r.at === at && !r.src)
  const corrected = !!existing
  // A same-time correction keeps the reading's id. If a device with a fast clock tombstoned that
  // id after this clock, stamp the correction past the tombstone so settleDay keeps the reading.
  const goneAt = existing && before.gone ? Number(before.gone[existing.id]) || 0 : 0
  // Past the tombstone and past this reading's last stamp, so two corrections from the same
  // clock still get strictly increasing timestamps.
  const t = goneAt >= now ? Math.max(now, goneAt, Number(existing?.t) || 0) + 1 : now
  const reading = addWeighIn(S, { d, at, w: n, t })
  if (!reading) return { problems: [{ field: 'weight', problem: 'not a weight the log takes' }] }
  const day = (S.bodyweight || []).find(b => b && b.d === d)
  if (!readingsOf(day).some(x => x.id === reading.id)) {
    return { problems: [{ field: 'weight', problem: 'the weigh-in did not survive the save; nothing was saved' }] }
  }
  return { reading, d, unit: profileUnit, corrected, what: `weigh-in ${d} ${at}` }
}

export const logBodyweight = {
  name: 'log_bodyweight',
  description: [
    'Log a weigh-in the user tells you ("I weighed 78.4 this morning") into their openGym body-weight log; it syncs to all their devices.',
    'A day can hold several weigh-ins, each at its time: without `time`, one logged for today is at the current time, one for an earlier day at the time of that day\'s first weigh-in (or 08:00). Saving again at the same time of the same day corrects that weigh-in instead of adding a second one.',
    'The day\'s value on the charts (`day.weight`) is the one the profile\'s daily-value setting picks: the first of the day, the average or the last.',
    'A weight more than 15% off the last weigh-in is not saved: ask the user, then call again with confirmed: true. Call with dry_run: true when you had to interpret the number.',
  ].join(' '),
  schema: {
    weight: z.number().positive().describe('The body weight, in `unit`.'),
    unit: z.enum(['kg', 'lb']).optional().describe('The unit the user said it in; defaults to the profile\'s. Converted when it differs.'),
    date: isoDate().optional().describe('YYYY-MM-DD of the weigh-in; defaults to today. Not in the future.'),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24 h').optional().describe('Local time of the weigh-in, HH:MM, if the user said it.'),
    confirmed: z.boolean().optional().describe('The user confirmed a weight far off their last weigh-in.'),
    dry_run: z.boolean().optional(),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now()
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true,
      change: S => addBodyweight(S, p, now),
      view: (S, out) => {
        const day = (S.bodyweight || []).find(b => b && b.d === out.d)
        return {
          weigh_in: { date: out.d, time: out.reading.at, weight: out.reading.w, unit: out.unit, reading_id: out.reading.id, ...(out.corrected ? { corrected: true } : {}) },
          day: { date: out.d, weight: day?.w ?? out.reading.w, daily_value: dailyModeOf(S), readings: readingsOf(day).map(r => ({ time: r.at || null, weight: r.w })) },
        }
      },
    })
  },
}

export const BODYWEIGHT_TOOLS = [logBodyweight]
