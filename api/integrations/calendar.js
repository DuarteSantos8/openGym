/* The calendar feed (v1.4.5): a private ICS address of a profile's planned sessions, and, if the
 * person wants, the workouts they finished, for Apple Calendar, Google Calendar, Outlook or
 * anything else that subscribes to an iCalendar URL. Settings → Integrations → Calendar feed.
 *
 * The address carries a scoped token (tokens.js) of its own kind, `calendar`: it can read the
 * plan (and the workouts when asked) through this one route and nothing else, the API token routes
 * refuse it, and it ends with "sign out everywhere" like every token. A calendar app cannot send
 * a header, so the token is in the path; it is sealed in db.json (crypto.js) so Settings can show
 * the address again, and a new address ends the old one.
 *
 * What a day holds is the reminder's own rule (queue.js effectiveRoutineId): a per-date override,
 * then a coach week or rotation's next session, then the weekday plan with its combined routines.
 * A floating coach-week or rotation session is today's alone, so on every other day, gone by or to
 * come, only pins, overrides and the weekdays of routines outside the loop show. Planned days are all-day
 * events (they have no time); finished workouts are timed events in UTC.
 *
 * Pure, so the tests can feed it documents. docs/CALENDAR.md is the reference. */
import { dayPick, effectiveRoutineId, loopIds, pinState, queueLiveOn, queueStartsOn, weekIdsOn } from '../queue.js';
import { libraryName } from '../coach/core/library.js';
import { routineEmoji } from '../push-messages.js';
import { workoutTime } from './events.js';

export const PAST_DAYS = 7;
export const AHEAD_DAYS = 56;
export const DONE_DAYS = 90;
const MAX_EVENTS = 400;
const NAME_MAX = 80;
// A routine's icon is a key or an old emoji, a few characters; whatever else is there is cut to this.
const ICON_MAX = 32;

const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);

/** The calendar date of an instant in `tz` (UTC when unset or unknown). */
export function dayIn(ms, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
    const g = t => parts.find(x => x.type === t)?.value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch { return new Date(ms).toISOString().slice(0, 10); }
}
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** RFC 5545 text: backslash, semicolon, comma and line breaks escaped, controls dropped. */
export function icsText(v) {
  return String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
/** A content line folded at 75 octets, continuation lines starting with a space. */
export function fold(line) {
  const out = [];
  let cur = '', n = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const dateValue = iso => iso.replace(/-/g, '');

// The name of an exercise: the person's own one with that id, then the catalogue's, then the id.
// The feed asks for a name per exercise of every routine and workout it lists, so the person's own
// exercises are read once into a Map (the first with an id is the one, as a search would find it),
// never searched again for each name: that walk, of a list as long as a 5 MB PUT allows inside
// another as long, held the event loop for seconds per fetch of a crafted profile's feed.
function exerciseNames(doc) {
  const own = new Map();
  for (const c of list(doc?.customEx)) { const k = String(c.id); if (!own.has(k)) own.set(k, c); }
  return id => {
    const c = own.get(String(id));
    return String(c?.n || c?.name || libraryName(String(id)) || id).slice(0, NAME_MAX);
  };
}

// The exercises routine `id` was given for `iso` alone, or null (frontend lib/day-edit.ts dayEditOf).
function dayEditEx(S, iso, id) {
  const days = S?.dayEdits;
  const day = days && typeof days === 'object' && Object.hasOwn(days, iso) ? days[iso] : null;
  const e = day && typeof day === 'object' && Object.hasOwn(day, id) ? day[id] : null;
  return e && Array.isArray(e.ex) ? list(e.ex).filter(x => typeof x.id === 'string' && x.id) : null;
}

/** The routine ids a day holds, in the reminder's order of precedence. */
export function dayRoutines(S, iso, today) {
  const routines = list(S?.routines);
  const known = new Set(routines.map(r => r.id));
  const ov = S?.dayPlan?.[iso];
  if (ov === 'rest') return [];
  // A routine of the loop the app runs has no weekday of its own (#1913): only its pins show.
  const loop = loopIds(S);
  // A date given several routines by hand (dayPick) trains them all, the fulfilled pins aside.
  const pick = dayPick(S, iso);
  if (pick.length > 1) {
    const left = pick.filter(id => known.has(id) && pinState(S, id, today, iso) !== 'done');
    if (left.length) return left;
  }
  // A floating session has no day of its own but today (#2008): asked about any other day the
  // reminder's rule answers with the next one, so a week gone by read as the same session daily. A
  // pin on a session done since counts as no pin (pinState), so it must not fall through to it.
  const pinned = known.has(ov) && pinState(S, ov, today, iso) !== 'done';
  if (iso !== today && !pinned && queueLiveOn(S, iso)) {
    // A weekday keeps a routine that is in the queue too, as in the app. It gives way only on the
    // queue's own day: today, or startsOn while that is still ahead (lib/history/day-plan.ts).
    const queued = new Set(iso > today && iso === queueStartsOn(S) ? S.queue.ids : []);
    return weekIdsOn(S, iso).filter(id => known.has(id) && !queued.has(id) && !loop.has(id));
  }
  const first = effectiveRoutineId(S, iso, today);
  if (!first) return [];
  // A plain weekday can combine routines; an override or a queue session is one.
  const week = weekIdsOn(S, iso).filter(id => known.has(id) && !loop.has(id));
  if (!ov && week.includes(first) && !queueLiveOn(S, iso)) return week;
  return [first];
}

/**
 * The feed's text. `opts`: { uid, now, tz, done (with finished workouts), name (the profile's) }.
 * Every event has a stable UID, so a calendar updates an event in place instead of doubling it.
 */
export function buildIcs(S, { uid = 'u', now = Date.now(), tz = S?.reminder?.tz, done = false, name = '' } = {}) {
  const today = dayIn(now, tz);
  const routines = new Map(list(S?.routines).map(r => [r.id, r]));
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//openGym//Calendar feed//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + icsText(name ? `openGym · ${name}` : 'openGym'),
    'X-PUBLISHED-TTL:PT1H', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
  ];
  let n = 0;
  const event = props => {
    if (n >= MAX_EVENTS) return;
    n++;
    lines.push('BEGIN:VEVENT', ...props, 'END:VEVENT');
  };
  const exerciseName = exerciseNames(S);
  const doneDays = new Set();
  if (done) {
    const since = now - DONE_DAYS * 86400000;
    for (const w of list(S?.workouts)) {
      const at = workoutTime(w);
      if (!at || at < since || at > now + 86400000) continue;
      // A full feed takes no more events, plan or workout, so the rest is not read.
      if (n >= MAX_EVENTS) break;
      const start = Number(w.start) || at, end = Number(w.end) > start ? Number(w.end) : start + 3600000;
      const names = list(w.entries).slice(0, 40).map(e => exerciseName(e.id));
      const sets = list(w.entries).reduce((a, e) => a + list(e.sets).filter(s => s.done === true || s.sides?.L?.done || s.sides?.R?.done).length, 0);
      if (typeof w.d === 'string') doneDays.add(w.d.slice(0, 10));
      event([
        'UID:' + icsText(`done-${String(w.id).slice(0, 60)}-${uid}@opengym`),
        'DTSTAMP:' + stamp(now),
        'DTSTART:' + stamp(start), 'DTEND:' + stamp(end),
        'SUMMARY:' + icsText('✓ ' + (String(w.name || '').slice(0, NAME_MAX) || 'Workout')),
        'DESCRIPTION:' + icsText([`${sets} ${sets === 1 ? 'set' : 'sets'}`, ...names].join('\n')),
        'CATEGORIES:openGym,Workout', 'TRANSP:TRANSPARENT',
      ]);
    }
  }
  // A routine's exercises are read once: a weekday can name a routine any number of times, and each
  // naming read them again.
  const planNames = new Map();
  for (let i = -PAST_DAYS; i <= AHEAD_DAYS && n < MAX_EVENTS; i++) {
    const iso = addDays(today, i);
    // A past day that has its workout already shows that one, not the plan as well.
    if (done && iso <= today && doneDays.has(iso)) continue;
    for (const id of dayRoutines(S, iso, today)) {
      if (n >= MAX_EVENTS) break;
      const r = routines.get(id);
      if (!r) continue;
      // A date whose exercises were edited on their own ("Edit for this day", frontend
      // lib/day-edit.ts): the workout that day starts with those, so the event names those.
      const edited = dayEditEx(S, iso, id);
      if (!edited && !planNames.has(r)) planNames.set(r, list(r.ex).slice(0, 40).map(e => exerciseName(e.id)));
      const exNames = edited ? edited.slice(0, 40).map(e => exerciseName(e.id)) : planNames.get(r);
      const icon = r.emoji ? routineEmoji(String(r.emoji).slice(0, ICON_MAX)).slice(0, ICON_MAX) : '';
      event([
        'UID:' + icsText(`plan-${iso}-${String(id).slice(0, 60)}-${uid}@opengym`),
        'DTSTAMP:' + stamp(now),
        'DTSTART;VALUE=DATE:' + dateValue(iso), 'DTEND;VALUE=DATE:' + dateValue(addDays(iso, 1)),
        'SUMMARY:' + icsText([icon, String(r.name || 'Workout').slice(0, NAME_MAX)].filter(Boolean).join(' ')),
        ...(exNames.length ? ['DESCRIPTION:' + icsText(exNames.join('\n'))] : []),
        'CATEGORIES:openGym,Plan', 'TRANSP:TRANSPARENT',
      ]);
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
