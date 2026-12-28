// "Your year in openGym" (frontend lib/wrapped.js): the one December web push for people who use
// openGym in a browser against this server. The phones plan a local notification of their own
// (frontend lib/wrapped-notify.js) and say so in the profile (S.wrappedPhones per phone, rolled
// into S.wrapped.phone), so nobody gets both.
//
// THE RULE. On Dec 1, from 18:00 to the end of the day on the server's clock, every user who
//   - has a push subscription (sendPush has somewhere to send it),
//   - has not switched it off (S.wrappedNotify !== false, Settings → Notifications),
//   - has the Motivation module on (S.modules.motivation !== false, Settings → Modules),
//   - logged at least one workout that counts as strength training that year,
//   - and has no phone that planned its own for that year,
// gets one push, once: `user.wrappedPush` in db.json holds the year it went out for, so a restart,
// a second tick or a redeploy that evening sends nothing more. A server down all evening sends
// none that year; the in-app card on Home is there either way.
//
// Nothing here reads more than it needs or keeps more than a few numbers: the summary holds a
// flag, a year, at most a few claimed years and at most a few years with workouts, whatever the
// state file says.
import { WRAPPED_COPY } from './wrapped-copy.js';
import { LIB_BY_ID, EXALIAS } from './coach/core/library.js';

export const WRAPPED_HOUR = 18;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
// The years kept per user in the summary: the newest few are all the push ever asks about.
const MAX_YEARS = 3;
// The newest claimed phone years kept in the summary, whatever S.wrappedPhones holds.
const MAX_PHONES = 16;

/** Format a Date as YYYY-MM-DD in local time (mirrors frontend lib/format.ts isoOf). */
const isoOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
/** A text field, coerced the way the app does with String(): null and undefined read as '', and a conversion that throws also reads as ''. */
const safeText = (value) => {
  if (value == null) return '';
  try {
    return String(value);
  } catch (e) {
    return '';
  }
};
/** Extract a finite timestamp from a workout's start field (mirrors frontend lib/history/volume.ts timestampOf). */
const timestampOf = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
/** Get the local calendar day of a workout, validating `d` and falling back to `start` (mirrors frontend lib/history/volume.ts workoutDay). */
function workoutDay(w) {
  const day = safeText(w?.d);
  if (ISO.test(day)) {
    const date = new Date(day + 'T12:00:00');
    if (isoOf(date) === day) return day;
  }
  const start = timestampOf(w?.start);
  if (start === null) return null;
  const zone = typeof w?.tz === 'string' ? w.tz.trim() : '';
  if (zone) {
    const zoned = dayInZone(start, zone);
    if (zoned) return zoned;
  }
  const date = new Date(start);
  if (!Number.isNaN(date.getTime())) return isoOf(date);
  return null;
}
/** The calendar day `ms` falls on in the IANA zone `tz`, or null when the zone is unusable (mirrors frontend dayInZone). */
function dayInZone(ms, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
    const part = type => parts.find(p => p.type === type)?.value ?? '';
    const y = part('year');
    const m = part('month');
    const d = part('day');
    if (!/^\d{4}$/.test(y) || !/^\d{2}$/.test(m) || !/^\d{2}$/.test(d)) return null;
    return y + '-' + m + '-' + d;
  } catch (e) {
    return null;
  }
}

/* The annual rule, hand-copied from frontend/src/lib/wrapped.js, health-connect.js and
   workout-model.ts because the API cannot import the frontend. A Wrapped year counts a workout
   only when the frontend's isWrappedWorkout accepts it: sessionType is strength_training (a
   strength entry with something done, not cardio) and at least one completed set that is not a
   warm-up. The parity test (test/wrapped-parity.test.js) runs both rules on the same cases, so a
   change on one side belongs on the other. */
const CARDIO_TYPES = new Set(['3666', '0685', '0684', '3656', '2138', '0798', '2141', '2331', '2311']);
const MODES = new Set(['reps', 'time', 'cardio', 'distance']);
const isRow = value => !!value && typeof value === 'object' && !Array.isArray(value);
const objectOf = value => (isRow(value) ? value : {});
const isMode = token => MODES.has(token);
const modeFromUnit = value => {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (['rep', 'reps', 'repetition', 'repetitions'].includes(token)) return 'reps';
  if (['sec', 'secs', 'second', 'seconds'].includes(token)) return 'time';
  if (['min', 'mins', 'minute', 'minutes'].includes(token)) return 'cardio';
  return null;
};
function explicitMode(source) {
  const value = objectOf(source).mode;
  const token = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return isMode(token) ? token : modeFromUnit(objectOf(source).unit);
}
function inferredMode(source) {
  const value = objectOf(source);
  const explicit = explicitMode(value);
  if (explicit) return explicit;
  if (safeText(value.mode).trim().toLowerCase() === 'amrap') return 'reps';
  if (value.min != null || value.speed != null) return 'cardio';
  if (value.sec != null || value.seconds != null || value.durationSec != null) return 'time';
  if (value.m != null && value.r == null) return 'distance';
  if (value.r != null || value.reps != null || value.actualReps != null) return 'reps';
  return null;
}
const modeForSet = (set, target) => explicitMode(set) || inferredMode(target) || inferredMode(set) || 'reps';
function modeForEntry(entry) {
  const source = objectOf(entry);
  const target = objectOf(source.target || source);
  // Malformed rows carry no evidence (mirrors frontend workout-model.ts modeForEntry).
  const sets = Array.isArray(source.sets) ? source.sets.filter(isRow) : [];
  const work = sets.filter(set => !isWarmupRow(set));
  const observed = work.length ? work : sets;
  const modes = [...new Set(observed.map(set => modeForSet(set, target)))];
  if (modes.length > 1) return null;
  if (modes.length === 1) return modes[0];
  const targetMode = inferredMode(target);
  if (targetMode) return targetMode;
  return modeForSet(source, target);
}
function normalizedPhase(value, fallback = 'work') {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (token === 'warmup' || token === 'warm-up' || token === 'warm_up') return 'warmup';
  if (token === 'work') return 'work';
  return fallback === 'warmup' ? 'warmup' : 'work';
}
function isWarmupRow(set) {
  const source = objectOf(set);
  if (source.phase != null && source.phase !== '') return normalizedPhase(source.phase) === 'warmup';
  return source.warmup === true;
}
// Side sets complete per limb; everything else completes with its own tick. Truthy flags, not
// strict booleans, because doneUnits and isSideSet on the frontend read them that way.
const hasCompletedWork = set => {
  const row = objectOf(set);
  if (row.sides && typeof row.sides === 'object' && row.sides.L && row.sides.R) {
    return !!(row.sides.L.done || row.sides.R.done);
  }
  return !!row.done;
};
// Profile exercises shadow a catalogue id; the frontend's registerCustom does the same.
function customById(list) {
  const out = new Map();
  for (const ex of Array.isArray(list) ? list : []) {
    if (!ex || typeof ex !== 'object' || ex.id == null) continue;
    const id = safeText(ex.id);
    if (id) out.set(id, ex);
  }
  return out;
}
function canonicalId(id) {
  const to = EXALIAS[id];
  return to && LIB_BY_ID.has(to) ? to : id;
}
function exerciseCat(id, custom) {
  if (custom?.has(id)) return custom.get(id);
  const resolved = canonicalId(id);
  const ex = LIB_BY_ID.get(resolved);
  return ex ? { cat: ex.c || 'strength', bp: ex.bp } : null;
}
/** Whether `entry` counts as strength work for Wrapped, mirroring frontend exerciseType. */
function entryIsStrength(entry, custom) {
  const id = safeText(entry?.id);
  if (CARDIO_TYPES.has(id)) return false;
  const ex = exerciseCat(id, custom);
  if (ex?.cat === 'yoga' || ex?.cat === 'stretching' || ex?.cat === 'mobility') return false;
  if (ex && (ex.cat === 'cardio' || ex.cat === 'plyometrics' || ex.bp === 'cardio')) return false;
  return modeForEntry(entry) !== 'cardio';
}
// A completed row that is not a warm-up: the set the year card and the push count (frontend
// workSets in lib/wrapped.js). A restored entry whose only completed row is a warm-up has none.
const isWorkSet = set => isRow(set) && !isWarmupRow(set) && hasCompletedWork(set);
/** Whether a workout makes its year eligible for Wrapped (frontend lib/wrapped.js isWrappedWorkout). */
export function isWrappedWorkout(w, customEx) {
  const entries = Array.isArray(w?.entries) ? w.entries : [];
  const custom = customEx instanceof Map ? customEx : customById(customEx);
  // One strength entry has to hold the completed, non-warm-up work itself, and that finished work
  // has to read as strength (frontend isWrappedWorkout): a finished strength warm-up beside a
  // cardio work set is not a year, a mixed session whose strength entry has the work still is, and
  // a category-less custom entry with its cardio row done and a rep row left open does not count.
  return entries.some(e => {
    if (!isRow(e) || !Array.isArray(e.sets)) return false;
    const done = e.sets.filter(isWorkSet);
    return done.length > 0 && entryIsStrength({ ...e, sets: done }, custom);
  });
}

/** The year the push is due for at `now` (server local time), or null outside Dec 1 18:00–23:59. */
export function wrappedPushYear(now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  return now.getMonth() === 11 && now.getDate() === 1 && now.getHours() >= WRAPPED_HOUR ? now.getFullYear() : null;
}

// A claims map is an object, not an array (frontend lib/wrapped-notify.js claimsOf): an empty map
// says no phone holds an alarm, which is different from a profile with no map at all.
const hasClaimsMap = (S) => {
  const m = S?.wrappedPhones;
  return !!m && typeof m === 'object' && !Array.isArray(m);
};

/** The newest distinct years any phone claims in S.wrappedPhones, capped to keep the summary small. */
function claimedYears(S) {
  if (!hasClaimsMap(S)) return [];
  const years = new Set();
  for (const v of Object.values(S.wrappedPhones)) {
    if (!Number.isInteger(v)) continue;
    years.add(v);
    if (years.size > MAX_PHONES) {
      let oldest = Infinity;
      for (const y of years) if (y < oldest) oldest = y;
      years.delete(oldest);
    }
  }
  return [...years].sort((a, b) => b - a);
}

/** The few facts about a state the push needs, small whatever the state holds. */
export function wrappedSummary(S) {
  const years = new Set();
  const list = Array.isArray(S?.workouts) ? S.workouts : [];
  const custom = customById(S?.customEx);
  for (let i = list.length - 1; i >= 0; i--) {
    try {
      const w = list[i];
      const day = workoutDay(w);
      if (day && isWrappedWorkout(w, custom)) years.add(Number(day.slice(0, 4)));
    } catch (e) {
      // One malformed record is skipped: the other years still count.
    }
  }
  // With a claims map, the map decides who holds an alarm and `phones` is authoritative; the scalar
  // is only the rollup for a profile without one. A stale scalar must not suppress the push.
  const phone = hasClaimsMap(S) ? null
    : (S?.wrapped && typeof S.wrapped === 'object' && Number.isInteger(S.wrapped.phone) ? S.wrapped.phone : null);
  const lang = typeof S?.lang === 'string' && /^[A-Za-z-]{2,10}$/.test(S.lang) ? S.lang : 'en';
  return {
    // Settings → Modules: with Motivation off, the year in review is not news to push.
    notify: S?.wrappedNotify !== false && S?.modules?.motivation !== false,
    phone,
    phones: claimedYears(S),
    lang,
    years: [...years].sort((a, b) => b - a).slice(0, MAX_YEARS),
  };
}

/**
 * wrappedSummary for the shared state summary. A classifier exception must not stop consent,
 * reminders or Coach cadence from reading the rest of the state: on failure the push is treated
 * as off, so nothing is pushed by mistake from a summary nobody could compute.
 */
export function safeWrappedSummary(S) {
  try {
    return wrappedSummary(S);
  } catch (e) {
    return { notify: false, phone: null, phones: [], lang: 'en', years: [] };
  }
}

/** Whether `user` is owed the push for `year`, given their state's summary. */
export function wrappedPushOwed(user, sum, year) {
  if (!year || !user || user.disabled || !sum) return false;
  if (user.wrappedPush === year) return false;
  if (!sum.notify || sum.phone === year) return false;
  if (Array.isArray(sum.phones) && sum.phones.includes(year)) return false;
  return sum.years.includes(year);
}

// de-CH is de with ß written ss, as in the frontend (lib/i18n-core.js DERIVED_LOCALES).
const copyFor = lang => {
  if (lang === 'de-CH') {
    const de = WRAPPED_COPY.de || WRAPPED_COPY.en;
    return { title: de.title.replace(/ß/g, 'ss'), body: de.body.replace(/ß/g, 'ss') };
  }
  return WRAPPED_COPY[lang] || WRAPPED_COPY.en;
};
/** The push itself: a fixed title and body with the year in, nothing from the profile. */
export function wrappedPush(lang, year) {
  const c = copyFor(lang);
  return { title: c.title.replace('{0}', () => String(year)), body: c.body, tag: 'wrapped' };
}
