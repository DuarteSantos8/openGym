/* Showing up, counted (docs/SOCIAL.md "Streak and points"): the day streak and effort points.
 * Ranks only read how strong you are; these reward training at all. Pure, read back from the
 * workouts and stored nowhere, like the week streak (api/coach/core/streak.js). The server counts
 * them for friends and the board; the finish screen runs the same file on the phone.
 *
 * THE DAY STREAK. Days from your first workout of a run to your latest one, where a run holds as
 * long as no STREAK_GAP days in a row pass without a workout: train Monday and the streak lives
 * through Thursday; with nothing by the end of Thursday it is over. Rest days inside a run count,
 * so Monday, Thursday, Sunday is a 7 day streak of 3 workouts. Apart from the app's week streak,
 * which counts weeks and has freezes; this one is the stricter, day by day kind.
 *
 * POINTS, for every workout with at least one working set done (warm-ups count for nothing):
 *   10   for showing up, once a day (a second session that day earns only its sets and volume)
 *    1   for each working set, up to 40
 *   volume, up to 50: 1 for each 250 kg lifted (weight x reps; lb turned into kg), 4 for each km
 *        run, rowed or ridden, and 1 for each minute of a set with only a time (a plank, a ride
 *        without distance)
 * So a workout earns at most 100. The week's points are the sum over that week. */
import { weekStartOf } from '../coach/core/streak.js';

export const STREAK_GAP = 3;
export const POINTS = { show: 10, set: 1, setMax: 40, perKg: 1 / 250, perKm: 4, perMin: 1, volumeMax: 50 };

const DAY = 86400000;
const LB = 0.45359237;
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const num = v => (Number.isFinite(+v) && +v > 0 ? +v : 0);
const ms = d => Date.parse(d + 'T00:00:00Z');
const iso = t => new Date(t).toISOString().slice(0, 10);
export const addDays = (d, n) => iso(ms(d) + n * DAY);
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);

/** The first day of the week `d` falls in, in the weeks of profile `S` (Monday unless it picked Sunday or Saturday). */
export function weekOf(d, S) {
  const wd = new Date(ms(d)).getUTCDay();
  return addDays(d, -((wd - weekStartOf(S) + 7) % 7));
}

/** Every done working set of a workout, sides apart. */
function doneSets(w) {
  const out = [];
  for (const e of records(w?.entries)) for (const s of records(e.sets)) {
    if (isWarm(s)) continue;
    for (const x of s.sides && typeof s.sides === 'object' ? [s.sides.L, s.sides.R] : [s]) if (x && x.done === true) out.push(x);
  }
  return out;
}

/**
 * What one workout earns before the once-a-day rule: `{ show, sets, volume, total }`, all 0 for a
 * workout without a done working set. `unit` is the profile's weight unit.
 */
export function workoutPoints(w, unit = 'kg') {
  const sets = doneSets(w);
  if (!sets.length) return { show: 0, sets: 0, volume: 0, total: 0 };
  const toKg = unit === 'lb' ? LB : 1;
  let raw = 0;
  for (const x of sets) {
    const km = num(x.m) ? num(x.m) / 1000 : num(x.km);
    const sec = num(x.sec) || num(x.min) * 60;
    if (num(x.w) && num(x.r)) raw += num(x.w) * toKg * num(x.r) * POINTS.perKg;
    else if (km) raw += km * POINTS.perKm;
    else if (sec) raw += (sec / 60) * POINTS.perMin;
  }
  const out = { show: POINTS.show, sets: Math.min(POINTS.setMax, sets.length * POINTS.set), volume: Math.min(POINTS.volumeMax, Math.floor(raw)) };
  return { ...out, total: out.show + out.sets + out.volume };
}

/** The workouts that count, oldest first: dated, not after `today`, with a working set done. */
function counted(S, today) {
  return records(S?.workouts)
    .filter(w => isISO(w.d) && (!today || w.d <= today) && doneSets(w).length)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : num(a.start) - num(b.start)));
}

/**
 * Points per workout, with the once-a-day rule applied: a Map from each counted workout to its
 * `{ show, sets, volume, total }`.
 */
export function pointsByWorkout(S, today) {
  const unit = S?.unit === 'lb' ? 'lb' : 'kg';
  const shown = new Set(), out = new Map();
  for (const w of counted(S, today)) {
    let p = workoutPoints(w, unit);
    if (shown.has(w.d)) p = { ...p, show: 0, total: p.total - p.show };
    shown.add(w.d);
    out.set(w, p);
  }
  return out;
}

/** Points earned from `from` to `to`, both days included. */
export function pointsBetween(S, from, to) {
  let n = 0;
  for (const [w, p] of pointsByWorkout(S, to)) if (w.d >= from) n += p.total;
  return n;
}

/**
 * The day streak as of `today`:
 *   days      days from the run's first workout to its latest one, both counted; 0 when broken
 *   workouts  training days in the run
 *   best      the longest run ever, in days (the live one included)
 *   last      the latest training day, or null
 *   until     the last day a workout keeps the run alive (null when there is none to keep)
 */
export function dayStreak(S, today) {
  const days = [...new Set(counted(S, today).map(w => w.d))];
  let best = 0, start = null, prev = null, runDays = 0;
  for (const d of days) {
    if (prev && daysBetween(prev, d) > STREAK_GAP) { start = null; runDays = 0; }
    if (!start) start = d;
    runDays++;
    best = Math.max(best, daysBetween(start, d) + 1);
    prev = d;
  }
  const alive = !!prev && daysBetween(prev, today) <= STREAK_GAP;
  if (!alive) return { days: 0, workouts: 0, best, last: prev, until: null };
  return { days: daysBetween(start, prev) + 1, workouts: runDays, best, last: prev, until: addDays(prev, STREAK_GAP) };
}

/**
 * Someone's effort for a week that starts on `weekStart` (the viewer's week, so a board compares
 * the same seven days for everyone): `{ streak, points, sessions }`.
 */
export function effortOf(S, today, weekStart = weekOf(today, S)) {
  const end = addDays(weekStart, 6);
  let points = 0, sessions = 0;
  for (const [w, p] of pointsByWorkout(S, end > today ? today : end)) if (w.d >= weekStart) { points += p.total; sessions++; }
  return { streak: dayStreak(S, today), points, sessions };
}
