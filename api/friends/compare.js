/* Head-to-head comparison between two friends on the same server (docs/FRIENDS.md).
 * Pure functions, no node imports. Only computes fields permitted by `peerLevels`. */
import { streakWalk } from '../coach/core/streak.js';
import { LIB_BY_ID } from '../coach/core/library.js';
import { addDays, weekOf, customNames } from '../trainers/projections.js';

export const KG_TO_LB = 2.20462262185;
const REP_CAP = 12;
const ASSISTED_EQ = 'leverage machine';
const ASSISTED_NAME = /\bassist(ed)?\b/i;
const ONE_ARM = /\b(one|single)[- ]?(arm|hand|handed)\b/i;
const GOBLET = /\bgoblet\b/i;
const LEG_BP = new Set(['upper legs', 'lower legs']);

const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};
const num = v => (Number.isFinite(+v) ? +v : 0);
const posNum = v => Math.max(0, num(v));
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const round1 = v => Math.round(v * 10) / 10;

const customMapOf = S => {
  const m = new Map();
  for (const c of records(S?.customEx)) {
    if (c.id != null) m.set(String(c.id), c);
  }
  return m;
};
const exerciseMeta = (exId, customMap) => LIB_BY_ID.get(String(exId)) || customMap?.get(String(exId)) || null;

function dbLoadOf(v) {
  const m = v && typeof v === 'object' && !Array.isArray(v) ? v.mode : v;
  return m === 'each' || m === 'total' || m === 'as' ? m : null;
}
function entryDbLoad(entry) {
  return dbLoadOf(entry?.target?.dbLoad) || 'as';
}
function stateDbLoad(S, exId) {
  return dbLoadOf(S?.dbLoad?.[String(exId)]) || 'as';
}
function bellsInEntry(entry, ex) {
  const n = String(ex?.n || ex?.name || '');
  const oneArm = (!!entry?.target?.side && !LEG_BP.has(ex?.bp)) || ONE_ARM.test(n) || GOBLET.test(n);
  return oneArm ? 1 : 2;
}
function volumeFactor(entry, ex) {
  return entryDbLoad(entry) === 'each' ? bellsInEntry(entry, ex) : 1;
}
function meaningFactor(from, to, entry, ex) {
  if (!from || !to || from === to || from === 'as' || to === 'as') return 1;
  const n = bellsInEntry(entry, ex);
  if (n === 1) return 1;
  return from === 'each' ? n : 1 / n;
}
function isAssistedEntry(entry, ex) {
  if (typeof entry?.assisted === 'boolean') return entry.assisted;
  if (typeof entry?.target?.assisted === 'boolean') return entry.target.assisted;
  if (typeof ex?.assisted === 'boolean') return ex.assisted;
  return ex?.eq === ASSISTED_EQ && ASSISTED_NAME.test(String(ex?.n || ex?.name || ''));
}

function dropsVolumeOf(row) {
  if (row?.type !== 'dropset' || !Array.isArray(row.drops)) return 0;
  let v = 0;
  for (const d of row.drops) {
    if (d && typeof d === 'object') v += posNum(d.w) * posNum(d.r);
  }
  return v;
}

/** Matches frontend workout-model.ts completedVolumeOf + dumbbells.ts volumeFactor. */
export function safeWorkoutVolume(w, S = null) {
  const cMap = S ? customMapOf(S) : null;
  let vol = 0;
  for (const e of records(w?.entries)) {
    const ex = e.id != null ? exerciseMeta(e.id, cMap) : null;
    const factor = volumeFactor(e, ex);
    let entryVol = 0;
    for (const s of records(e.sets)) {
      if (isWarm(s)) continue;
      if (s.sides && typeof s.sides === 'object' && (s.sides.L || s.sides.R)) {
        for (const side of ['L', 'R']) {
          const x = s.sides[side];
          if (x?.done) entryVol += posNum(x.w) * posNum(x.r) + dropsVolumeOf(x);
        }
      } else if (s.done) {
        entryVol += posNum(s.w) * posNum(s.r) + dropsVolumeOf(s);
      }
    }
    vol += entryVol * factor;
  }
  return vol;
}

/** Matches frontend onerm.ts oneRmRepsOf (activation set for rest-pause, biggest mini-set for cluster). */
export function oneRmRepsOf(row) {
  const total = posNum(row?.r);
  if (row?.type !== 'restpause' || !Array.isArray(row.clusters) || !row.clusters.length) return total;
  const parts = row.clusters.map(c => posNum(c?.r));
  const biggest = Math.max(0, ...parts);
  if (row.cluster === true) return Math.min(total, biggest) || total;
  const before = total - parts.reduce((a, b) => a + b, 0);
  return before > 0 ? before : Math.min(total, biggest) || total;
}

const estimateE1rm = (w, r) => (w > 0 && r >= 1 && r <= REP_CAP ? (r === 1 ? w : w * (1 + Math.round(r) / 30)) : 0);

/**
 * Best unrounded e1RM (in the workout's own unit) for one entry, matching frontend onerm.ts rules:
 * skips assisted lifts, enforces REP_CAP, uses oneRmRepsOf for rest-pause/cluster, and normalizes
 * dumbbell `each`/`total` loads to `targetDbLoad` (`'total'` by default so cross-user lifts match).
 */
export function bestEntryE1rm(entry, S = null, targetDbLoad = 'total', customMap = null) {
  if (!entry || entry.id == null) return 0;
  const cMap = customMap || (S ? customMapOf(S) : null);
  const ex = exerciseMeta(entry.id, cMap);
  if (isAssistedEntry(entry, ex)) return 0;
  const loadScale = meaningFactor(entryDbLoad(entry), targetDbLoad, entry, ex);
  let best = 0;
  for (const s of records(entry.sets)) {
    if (isWarm(s)) continue;
    const rows = s.sides && typeof s.sides === 'object' && (s.sides.L || s.sides.R)
      ? ['L', 'R'].map(k => s.sides[k]).filter(x => x?.done)
      : (s.done ? [s] : []);
    for (const row of rows) {
      const w = posNum(row.w) * loadScale;
      const r = oneRmRepsOf(row);
      const est = estimateE1rm(w, r);
      if (est > best) best = est;
    }
  }
  return best;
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
    const rawVol = inWin.reduce((acc, w) => acc + safeWorkoutVolume(w, S), 0);
    out.volume30d = Math.round(convertLoad(rawVol, srcUnit, targetUnit));
    out.prs30d = inWin.reduce((acc, w) => acc + (Array.isArray(w.prs) ? w.prs.length : 0), 0);
  }
  return out;
}

function liftMap(S, today, liftDays, targetUnit, viewerState = null) {
  const srcUnit = S?.unit === 'lb' ? 'lb' : 'kg';
  const cut = addDays(today, -(liftDays - 1));
  const cMap = customMapOf(S);
  const byEx = new Map();
  for (const w of records(S?.workouts)) {
    if (!isISO(w.d) || w.d < cut || w.d > today) continue;
    for (const e of records(w.entries)) {
      if (e.id == null) continue;
      const eid = String(e.id);
      const pref = viewerState ? stateDbLoad(viewerState, eid) : 'as';
      const targetDbLoad = pref === 'each' ? 'each' : 'total';
      const dayBest = bestEntryE1rm(e, S, targetDbLoad, cMap);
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
    const mine = liftMap(stateMe, today, liftDays, unit, stateMe);
    const theirs = liftMap(statePeer, today, liftDays, unit, stateMe);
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
