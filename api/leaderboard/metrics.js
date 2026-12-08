/* The leaderboard's numbers (docs/LEADERBOARD.md): one row per profile that joined, built on the
 * server from that profile's state document. Only these few numbers ever leave the server, never
 * the workouts themselves. Pure functions, no node imports, so they test without a server.
 *
 *   periodRange(period, today)        the window a board covers: from, to (ISO days, inclusive)
 *   windowRow(S, { from, to, weight, ratio, hide })   the same over any days (challenges)
 *   boardRow(S, { period, today, weight, ratio, hide })
 *        workouts, active days, minutes, volume, sets, PRs, streak, progress (median e1RM gain per
 *        exercise, in percent), the lifts behind it (liftChanges), the latest records (recentPrs)
 *        and, only when the profile chose to share it, the body weight change (weightChange)
 *
 * The windows roll (the last 7, 30 or 365 days, today included) rather than follow calendar weeks,
 * so friends with different week starts are measured over the same days. */
import { addDays, workoutVolume, workoutSets, streakWeeks } from '../trainers/projections.js';
import { LIB_BY_ID } from '../coach/core/library.js';

export const PERIODS = ['week', 'month', 'year', 'all'];
const DAYS = { week: 7, month: 30, year: 365 };
const LB_TO_KG = 0.45359237;
// Past this many reps an e1RM says more about endurance than strength, so those sets are not used.
const MAX_E1RM_REPS = 12;
// With the 'all' board the first four weeks of someone's log are where they started.
const BASELINE_DAYS = 28;
// How many lifts and records one row carries: enough for a profile page, small for a whole board.
const MAX_LIFTS = 12;
const MAX_PRS = 10;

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

const idOf = e => (typeof e?.id === 'string' || typeof e?.id === 'number' ? String(e.id) : null);

// An assistance machine's load is the help given, so its e1RM would rise as someone got weaker.
// As frontend lib/exercises.js isAssisted: the entry's own flag, else the catalogue's shape.
// shortcut: a custom exercise counts only through the entry's flag, as the server has no catalogue of them.
const assistedShape = ex => (typeof ex?.assisted === 'boolean' ? ex.assisted : ex?.eq === 'leverage machine' && /\bassist(ed)?\b/i.test(String(ex?.n || '')));
export function isAssistedEntry(e) {
  if (typeof e?.assisted === 'boolean') return e.assisted;
  if (typeof e?.target?.assisted === 'boolean') return e.target.assisted;
  return !!assistedShape(LIB_BY_ID.get(idOf(e)));
}

// The sets an e1RM is read from: a set done per side counts each done side on its own (its
// aggregate adds both sides' reps), as frontend lib/onerm.js bestSetOf does.
const liftSets = e => records(e.sets).flatMap(s => (s.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R
  ? [s.sides.L, s.sides.R].filter(x => x && x.done === true).map(x => ({ ...x, phase: s.phase, warmup: s.warmup }))
  : [s]));

/** The best e1RM of each exercise over `workouts`: Map<exerciseId, number>. */
export function bestLifts(workouts) {
  const best = new Map();
  for (const w of workouts) {
    for (const e of records(w.entries)) {
      const id = idOf(e);
      if (!id || isAssistedEntry(e)) continue;
      for (const s of liftSets(e)) {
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

/** Each exercise's best e1RM in the window against before it, in kg, most trained first.
 *  `before` is null for a lift new in the window; `pct` only when there is a before. */
export function liftChanges(before, inside, toKg = 1, keep = null) {
  const now = bestLifts(inside);
  const sessions = new Map();
  for (const w of inside) for (const id of new Set(records(w.entries).map(idOf).filter(Boolean))) sessions.set(id, (sessions.get(id) || 0) + 1);
  const was = bestLifts(before);
  const all = [...now].map(([id, cur]) => {
    const base = was.get(id) || 0;
    return { id, sessions: sessions.get(id) || 0, now: round1(cur * toKg), before: base ? round1(base * toKg) : null, pct: base ? round1((cur - base) / base * 100) : null };
  }).sort((a, b) => b.sessions - a.sessions || Math.abs(b.pct || 0) - Math.abs(a.pct || 0));
  // `keep`: a lift a challenge scores stays in, however many others were trained more.
  const top = all.slice(0, MAX_LIFTS);
  const kept = keep && !top.some(l => l.id === keep) ? all.find(l => l.id === keep) : null;
  return kept ? [...top, kept] : top;
}

/** How body weight moved over the window, in kg: the last weigh-in before it (else the first
 *  inside it) against the last one inside. Only the change and its days, never the weight itself.
 *  Null without two weigh-ins to compare. */
export function weightChange(S, from, today, toKg = 1) {
  const log = records(S?.bodyweight).filter(e => isISO(e.d) && e.d <= today && num(e.w) > 0).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const inside = from ? log.filter(e => e.d >= from) : log;
  if (!inside.length) return null;
  const earlier = from ? log.filter(e => e.d < from) : [];
  const start = earlier.length ? earlier[earlier.length - 1] : inside[0];
  const end = inside[inside.length - 1];
  if (start === end) return null;
  return { delta: round1((num(end.w) - num(start.w)) * toKg), since: start.d, d: end.d };
}

/** The records set in the window, newest first: { d, id }. */
export function recentPrs(inside) {
  const out = [];
  for (const w of [...inside].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0))) {
    for (const id of Array.isArray(w.prs) ? w.prs : []) if (typeof id === 'string' || typeof id === 'number') out.push({ d: w.d, id: String(id) });
    if (out.length >= MAX_PRS) break;
  }
  return out.slice(0, MAX_PRS);
}

/** Names for the custom exercises a row mentions; catalogue ids the app names itself. */
function customNames(S, ids) {
  const want = new Set(ids);
  return Object.fromEntries(records(S?.customEx).filter(c => want.has(String(c.id)) && typeof c.name === 'string').map(c => [String(c.id), c.name.slice(0, 80)]));
}

const minutesOf = w => (num(w.end) > num(w.start) && num(w.start) > 0 ? (num(w.end) - num(w.start)) / 60000 : 0);
const prCount = w => (Array.isArray(w.prs) ? w.prs.filter(x => typeof x === 'string' || typeof x === 'number').length : 0);

// The big three, by catalogue id (as frontend lib/strength-level.js and views/Tools.jsx name them).
export const BIG_THREE = { squat: ['0043', '3593'], bench: ['0025'], deadlift: ['0032', '0117'] };

/** Workouts without the exercises someone keeps off the board: their sets and their records. */
export function withoutHidden(workouts, hide) {
  if (!hide || !hide.size) return workouts;
  return workouts.map(w => ({
    ...w,
    entries: records(w.entries).filter(e => !hide.has(idOf(e))),
    prs: Array.isArray(w.prs) ? w.prs.filter(id => !hide.has(String(id))) : w.prs,
  }));
}

/** Body weight on or before `day`, in the profile unit, or null. */
export function weightOn(S, day) {
  const log = records(S?.bodyweight).filter(e => isISO(e.d) && e.d <= day && num(e.w) > 0);
  return log.length ? num(log.reduce((a, b) => (b.d > a.d ? b : a)).w) : null;
}

/** Big three total (best e1RM of each) over body weight, as "times body weight", or null without
 *  all three lifts or a weigh-in. Units cancel out. */
export function strengthRatio(S, workouts, day) {
  const best = bestLifts(workouts);
  const top = ids => Math.max(0, ...ids.map(id => best.get(id) || 0));
  const lifts = Object.values(BIG_THREE).map(top);
  const bw = weightOn(S, day);
  if (!bw || lifts.some(v => !v)) return null;
  return Math.round(lifts.reduce((a, b) => a + b, 0) / bw * 100) / 100;
}

/** One profile's numbers over [from, to] (from null: everything up to `to`).
 *  opts: weight (share the body weight change), ratio (share the strength ratio), hide (a Set of
 *  exercise ids kept off the board: no lift, record or progress from them; totals still count),
 *  keepLift (an exercise id whose lift stays in the list past its length, for a lift challenge). */
export function windowRow(S, { from, to, weight = false, ratio = false, hide = null, keepLift = null }) {
  const all = records(S?.workouts).filter(w => isISO(w.d) && w.d <= to);
  const inside = from ? all.filter(w => w.d >= from) : all;
  const toKg = S?.unit === 'lb' ? LB_TO_KG : 1;
  const shown = withoutHidden(all, hide);
  const shownInside = from ? shown.filter(w => w.d >= from) : shown;

  // With no start the first four weeks are where someone started, and everything after is compared.
  let base = [], compared = shownInside;
  if (from) base = shown.filter(w => w.d < from);
  else if (shown.length) {
    const cut = addDays(shown.reduce((m, w) => (w.d < m ? w.d : m), shown[0].d), BASELINE_DAYS);
    base = shown.filter(w => w.d < cut);
    compared = shown.filter(w => w.d >= cut);
  }
  const progress = shown.length ? progressPct(bestLifts(base), bestLifts(compared)) : null;
  const lifts = liftChanges(base, compared, toKg, keepLift);
  const prList = recentPrs(shownInside);

  return {
    workouts: inside.length,
    activeDays: new Set(inside.map(w => w.d)).size,
    minutes: Math.round(inside.reduce((n, w) => n + minutesOf(w), 0)),
    volumeKg: Math.round(inside.reduce((n, w) => n + workoutVolume(w), 0) * toKg),
    sets: inside.reduce((n, w) => n + workoutSets(w), 0),
    prs: shownInside.reduce((n, w) => n + prCount(w), 0),
    streak: streakWeeks(S || {}, to),
    progress,
    lifts,
    prList,
    names: customNames(S, [...lifts.map(l => l.id), ...prList.map(p => p.id)]),
    ...(weight ? { weight: weightChange(S, from, to, toKg) } : {}),
    ...(ratio ? { ratio: strengthRatio(S, shownInside, to) } : {}),
  };
}

/** One profile's row for a board. `today` is an ISO day; the streak counts weeks up to it. */
export function boardRow(S, { period, today, ...opts }) {
  return windowRow(S, { from: periodRange(period, today).from, to: today, ...opts });
}
