/* Head-to-head comparison between two friends on the same server (docs/FRIENDS.md).
 * Pure functions, no node imports. Only computes fields permitted by `peerLevels`. */
import { streakWalk } from '../coach/core/streak.js';
import { addDays, weekOf, customNames } from '../trainers/projections.js';

export const KG_TO_LB = 2.20462262185;
const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};
const num = v => (Number.isFinite(+v) ? +v : 0);
const posNum = v => Math.max(0, num(v));
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const e1rm = (w, r) => (r > 0 && w > 0 ? (r === 1 ? w : w * (1 + r / 30)) : 0);
const round1 = v => Math.round(v * 10) / 10;

export function safeWorkoutVolume(w) {
  let vol = 0;
  for (const e of records(w?.entries)) {
    for (const s of records(e.sets)) {
      if (isWarm(s)) continue;
      if (s.sides && typeof s.sides === 'object') {
        for (const side of ['L', 'R']) {
          const x = s.sides[side];
          if (x?.done) vol += posNum(x.w) * posNum(x.r);
        }
      } else if (s.done) {
        vol += posNum(s.w) * posNum(s.r);
      }
    }
  }
  return vol;
}

export function convertLoad(v, fromUnit, toUnit) {
  const f = fromUnit === 'lb' ? 'lb' : 'kg';
  const t = toUnit === 'lb' ? 'lb' : 'kg';
  if (f === t) return num(v);
  return f === 'kg' ? num(v) * KG_TO_LB : num(v) / KG_TO_LB;
}

function summarizeWindow(S, today, days, targetUnit, { includeMetrics, includeWorkouts }) {
  const srcUnit = S?.unit === 'lb' ? 'lb' : 'kg';
  const ws = records(S?.workouts).filter(w => isISO(w.d));
  const since = addDays(today, -(days - 1));
  const weekStart = weekOf(today, S);
  const inWin = ws.filter(w => w.d >= since && w.d <= today);
  const out = {};
  if (includeMetrics) {
    out.streak = streakWalk(S || {}, today).current;
    out.sessions30d = inWin.length;
    out.sessionsWeek = ws.filter(w => w.d >= weekStart && w.d <= addDays(weekStart, 6)).length;
  }
  if (includeWorkouts) {
    const rawVol = inWin.reduce((acc, w) => acc + safeWorkoutVolume(w), 0);
    out.volume30d = Math.round(convertLoad(rawVol, srcUnit, targetUnit));
    out.prs30d = inWin.reduce((acc, w) => acc + (Array.isArray(w.prs) ? w.prs.length : 0), 0);
  }
  return out;
}

function liftMap(S, today, liftDays, targetUnit) {
  const srcUnit = S?.unit === 'lb' ? 'lb' : 'kg';
  const cut = addDays(today, -(liftDays - 1));
  const byEx = new Map();
  for (const w of records(S?.workouts)) {
    if (!isISO(w.d) || w.d < cut || w.d > today) continue;
    for (const e of records(w.entries)) {
      if (e.id == null) continue;
      const eid = String(e.id);
      let dayBest = 0;
      for (const s of records(e.sets)) {
        if (isWarm(s)) continue;
        if (s.sides && typeof s.sides === 'object') {
          for (const side of ['L', 'R']) {
            const x = s.sides[side];
            if (x?.done) dayBest = Math.max(dayBest, e1rm(num(x.w), num(x.r)));
          }
        } else if (s.done) {
          dayBest = Math.max(dayBest, e1rm(num(s.w), num(s.r)));
        }
      }
      if (!dayBest) continue;
      const converted = round1(convertLoad(dayBest, srcUnit, targetUnit));
      let rec = byEx.get(eid);
      if (!rec) { rec = { byDay: new Map(), best: 0, count: 0 }; byEx.set(eid, rec); }
      const prev = rec.byDay.get(w.d) || 0;
      if (converted > prev) rec.byDay.set(w.d, converted);
      if (converted > rec.best) rec.best = converted;
      rec.count++;
    }
  }
  return byEx;
}

const toSeries = rec =>
  [...rec.byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([d, v]) => ({ d, e1rm: v }));

/**
 * Compare caller (`stateMe`) against friend (`statePeer`) strictly within `peerLevels`.
 */
export function compareFriends(stateMe, statePeer, peerLevels = {}, { today, days = 30, liftDays = 180 } = {}) {
  const unit = stateMe?.unit === 'lb' ? 'lb' : 'kg';
  const canMetrics = peerLevels.metrics === 'view';
  const canWorkouts = peerLevels.workouts === 'view';
  const shared = ['metrics', 'workouts'].filter(c => peerLevels[c] === 'view');

  const summary = { me: null, friend: null };
  if (canMetrics || canWorkouts) {
    const opts = { includeMetrics: canMetrics, includeWorkouts: canWorkouts };
    summary.me = summarizeWindow(stateMe, today, days, unit, opts);
    summary.friend = summarizeWindow(statePeer, today, days, unit, opts);
  }

  let commonLifts = [];
  const exIds = new Set();
  if (canWorkouts) {
    const mine = liftMap(stateMe, today, liftDays, unit);
    const theirs = liftMap(statePeer, today, liftDays, unit);
    const both = [];
    for (const [id, m] of mine.entries()) {
      const f = theirs.get(id);
      if (!f) continue;
      both.push({ id, total: m.count + f.count, me: m, friend: f });
    }
    both.sort((a, b) => b.total - a.total);
    commonLifts = both.slice(0, 12).map(x => {
      exIds.add(x.id);
      return {
        id: x.id,
        me: { best: round1(x.me.best), series: toSeries(x.me) },
        friend: { best: round1(x.friend.best), series: toSeries(x.friend) },
      };
    });
  }

  const customEx = [
    ...customNames(stateMe, [...exIds]),
    ...customNames(statePeer, [...exIds]),
  ].filter((c, i, arr) => arr.findIndex(x => String(x.id) === String(c.id)) === i);

  return { unit, today, shared, summary, commonLifts, customEx };
}
