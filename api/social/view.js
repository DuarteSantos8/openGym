/* What a friend gets to see of you, built on the server from your profile document and never the
 * document itself (the trainers' projection idea, trainers/projections.js). Pure.
 *
 *   ranks       your tiers and scores per lift and muscle, overall and cardio
 *   bodyweight  with ranks: the numbers behind them (estimated 1RM, the set, your weight that day).
 *               Without it a friend sees scores only, since a ratio and a lift give your weight away.
 *   workouts    your last sessions: day, name, length, sets, volume, points, the exercises and best
 *               sets; and your day streak and this week's points (effort.js) */
import crypto from 'node:crypto';
import { ranksOf } from './rank.js';
import { pointsByWorkout, effortOf } from './effort.js';
import { workoutVolume, workoutSets, weekOf, addDays } from '../trainers/projections.js';

const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const num = v => (Number.isFinite(+v) ? +v : 0);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);

/** Ranks as a friend sees them: with or without the numbers behind them. */
export function ranksFor(R, { numbers = false } = {}) {
  const lift = l => (numbers ? l : {
    lift: l.lift, exId: l.exId, std: l.std, conf: l.conf, mode: l.mode, score: l.score, tier: l.tier, d: l.d, ...(l.name ? { name: l.name } : {}),
    // A run's distance and time say nothing about body weight.
    ...(l.mode === 'pace' ? { km: l.km, sec: l.sec } : {}),
  });
  return { overall: R.overall, cardio: R.cardio, lifts: R.lifts.map(lift), muscles: R.muscles, missing: R.missing, unit: R.unit, ...(numbers ? { sex: R.sex } : {}) };
}

/** A workout's key for bumps and comments: its own id, or for one without a usable id a hash of
 *  its day, start and name, made here so a phone never names a workout it may not see. */
export function workoutKey(w) {
  if (typeof w?.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(w.id)) return w.id;
  return 'h_' + crypto.createHash('sha256').update(`${w?.d}|${num(w?.start)}|${str(w?.name, 80)}`).digest('base64url').slice(0, 16);
}

/** The keys of the workouts a friend who shares workouts sees: the last `n`, as recentWorkouts. */
export const visibleWorkoutKeys = (S, n = 10) => new Set(dated(S).slice(0, n).map(workoutKey));
/** Every workout of the profile, for its owner. */
export const ownWorkoutKeys = S => new Set(dated(S).map(workoutKey));

const dated = S => records(S?.workouts).filter(w => isISO(w.d)).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : num(b.start) - num(a.start)));

/** The last `n` sessions, summed up. Custom exercises carry their own name, since the friend's app does not know them. */
export function recentWorkouts(S, n = 10) {
  const points = pointsByWorkout(S);
  const custom = Object.fromEntries(records(S?.customEx).filter(x => typeof x.id === 'string').map(x => [x.id, str(x.n ?? x.name, 80)]));
  return dated(S).slice(0, n).map(w => {
    const minutes = num(w.end) > num(w.start) && num(w.start) > 0 ? Math.round((num(w.end) - num(w.start)) / 60000) : null;
    const entries = records(w.entries).slice(0, 20).map(e => {
      let best = null, sets = 0;
      for (const s of records(e.sets)) {
        if (isWarm(s)) continue;
        for (const x of s.sides && typeof s.sides === 'object' ? [s.sides.L, s.sides.R] : [s]) {
          if (!x || x.done !== true) continue;
          sets++;
          const wt = num(x.w), r = Math.round(num(x.r));
          if (r > 0 && (!best || wt > best.w || (wt === best.w && r > best.r))) best = { w: wt, r };
        }
      }
      return { id: str(e.id, 64), ...(custom[e.id] ? { name: custom[e.id] } : {}), sets, ...(best ? { best } : {}) };
    }).filter(e => e.sets > 0);
    return {
      workout: workoutKey(w), d: w.d, name: str(w.name, 80), minutes, sets: workoutSets(w), volume: workoutVolume(w),
      prs: Array.isArray(w.prs) ? w.prs.length : 0, points: points.get(w)?.total || 0, entries,
    };
  });
}

/** Sessions in the week `today` falls in. */
export function workoutsThisWeek(S, today) {
  const start = weekOf(today, S), end = addDays(start, 6);
  return records(S?.workouts).filter(w => isISO(w.d) && w.d >= start && w.d <= end).length;
}

/** A friend's page: only what `share` lets through. */
export function friendView(S, share, { now = Date.now(), today, weekStart } = {}) {
  const out = {};
  if (!S || typeof S !== 'object') return out;
  if (share.ranks) out.ranks = ranksFor(ranksOf(S, { now }), { numbers: !!share.bodyweight });
  if (share.workouts) {
    out.workouts = recentWorkouts(S);
    out.unit = S.unit === 'lb' ? 'lb' : 'kg';
    if (today) { out.week = workoutsThisWeek(S, today); out.effort = effortOf(S, today, weekStart || undefined); }
  }
  return out;
}
