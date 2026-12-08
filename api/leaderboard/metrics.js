/* The leaderboard's numbers (docs/LEADERBOARD.md): one row per profile that joined, built on the
 * server from that profile's state document. Only these few numbers ever leave the server, never
 * the workouts themselves. Pure functions, no node imports, so they test without a server.
 *
 *   periodRange(period, today)        the window a board covers: from, to (ISO days, inclusive)
 *   boardRow(S, { period, today })    workouts, active days, minutes, volume, sets, PRs, streak,
 *                                     progress (median e1RM gain per exercise, in percent)
 *
 * The windows roll (the last 7, 30 or 365 days, today included) rather than follow calendar weeks,
 * so friends with different week starts are measured over the same days. */
import { addDays, workoutVolume, workoutSets, streakWeeks } from '../trainers/projections.js';

export const PERIODS = ['week', 'month', 'year', 'all'];
const DAYS = { week: 7, month: 30, year: 365 };
const LB_TO_KG = 0.45359237;
// Past this many reps an e1RM says more about endurance than strength, so those sets are not used.
const MAX_E1RM_REPS = 12;
// With the 'all' board the first four weeks of someone's log are where they started.
const BASELINE_DAYS = 28;

const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const num = v => (Number.isFinite(+v) ? +v : 0);
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const round1 = n => Math.round(n * 10) / 10;

/** The days a board covers. 'all' starts at the beginning of time (from: null). */
export function periodRange(period, today) {
  const days = DAYS[period];
  return { from: days ? addDays(today, -(days - 1)) : null, to: today };
}

// Epley, as in trainers/projections.js and lib/onerm.js.
const e1rm = (w, r) => (r === 1 ? w : w * (1 + r / 30));

/** The best e1RM of each exercise over `workouts`: Map<exerciseId, number>. */
export function bestLifts(workouts) {
  const best = new Map();
  for (const w of workouts) {
    for (const e of records(w.entries)) {
      const id = typeof e.id === 'string' || typeof e.id === 'number' ? String(e.id) : null;
      if (!id) continue;
      for (const s of records(e.sets)) {
        const kg = num(s.w), reps = num(s.r);
        if (!s.done || isWarm(s) || kg <= 0 || reps < 1 || reps > MAX_E1RM_REPS) continue;
        const v = e1rm(kg, reps);
        if (v > (best.get(id) || 0)) best.set(id, v);
      }
    }
  }
  return best;
}

const median = xs => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** How much stronger: the median gain of best e1RM per exercise, `now` against `before`, in percent.
 *  Only exercises present in both count; null when there are none. Units cancel out. */
export function progressPct(before, now) {
  const gains = [];
  for (const [id, cur] of now) {
    const base = before.get(id);
    if (base > 0) gains.push((cur - base) / base * 100);
  }
  return gains.length ? round1(median(gains)) : null;
}

const minutesOf = w => (num(w.end) > num(w.start) && num(w.start) > 0 ? (num(w.end) - num(w.start)) / 60000 : 0);
const prCount = w => (Array.isArray(w.prs) ? w.prs.filter(x => typeof x === 'string' || typeof x === 'number').length : 0);

/** One profile's row for a board. `today` is an ISO day; the streak counts weeks up to it. */
export function boardRow(S, { period, today }) {
  const all = records(S?.workouts).filter(w => isISO(w.d) && w.d <= today);
  const { from } = periodRange(period, today);
  const inside = from ? all.filter(w => w.d >= from) : all;
  const toKg = S?.unit === 'lb' ? LB_TO_KG : 1;

  let progress = null;
  if (from) progress = progressPct(bestLifts(all.filter(w => w.d < from)), bestLifts(inside));
  else if (all.length) {
    const first = all.reduce((m, w) => (w.d < m ? w.d : m), all[0].d);
    const cut = addDays(first, BASELINE_DAYS);
    progress = progressPct(bestLifts(all.filter(w => w.d < cut)), bestLifts(all.filter(w => w.d >= cut)));
  }

  return {
    workouts: inside.length,
    activeDays: new Set(inside.map(w => w.d)).size,
    minutes: Math.round(inside.reduce((n, w) => n + minutesOf(w), 0)),
    volumeKg: Math.round(inside.reduce((n, w) => n + workoutVolume(w), 0) * toKg),
    sets: inside.reduce((n, w) => n + workoutSets(w), 0),
    prs: inside.reduce((n, w) => n + prCount(w), 0),
    streak: streakWeeks(S || {}, today),
    progress,
  };
}
