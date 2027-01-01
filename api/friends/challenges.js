/* Pure scoring helper for 1:1 friend challenges (docs/FRIENDS.md). */
import { convertLoad, safeWorkoutVolume, bestEntryE1rm } from './compare.js';

export const CHALLENGE_METRICS = ['sessions', 'volume', 'e1rm'];
const TIE_EPS = 1e-6;
const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);

/** Computes unrounded canonical score (count for sessions, kg for volume/e1rm). */
function computeCanonicalScore(S, metric, exId, startDate, endDate) {
  const srcUnit = S?.unit === 'lb' ? 'lb' : 'kg';
  const ws = records(S?.workouts).filter(w => isISO(w.d) && w.d >= startDate && w.d <= endDate);
  if (metric === 'sessions') return ws.length;
  if (metric === 'volume') {
    const raw = ws.reduce((acc, w) => acc + safeWorkoutVolume(w, S), 0);
    return convertLoad(raw, srcUnit, 'kg');
  }
  if (metric === 'e1rm') {
    const want = String(exId || '');
    let best = 0;
    for (const w of ws) {
      for (const e of records(w.entries)) {
        if (String(e.id) !== want) continue;
        best = Math.max(best, bestEntryE1rm(e, S, 'total'));
      }
    }
    return convertLoad(best, srcUnit, 'kg');
  }
  return 0;
}

function formatScore(canonical, metric, targetUnit) {
  if (metric === 'sessions') return canonical;
  const converted = convertLoad(canonical, 'kg', targetUnit);
  if (metric === 'volume') return Math.round(converted);
  if (metric === 'e1rm') return Math.round(converted * 10) / 10;
  return 0;
}

export function scoreChallenge(ch, stateFrom, stateTo, { unit = 'kg', today } = {}) {
  const u = unit === 'lb' ? 'lb' : 'kg';
  const rawFrom = computeCanonicalScore(stateFrom, ch.metric, ch.exId, ch.startDate, ch.endDate);
  const rawTo = computeCanonicalScore(stateTo, ch.metric, ch.exId, ch.startDate, ch.endDate);
  const scoreFrom = formatScore(rawFrom, ch.metric, u);
  const scoreTo = formatScore(rawTo, ch.metric, u);
  const finished = !!(today && ch.endDate && today > ch.endDate);
  const diff = rawFrom - rawTo;
  const leader = Math.abs(diff) <= TIE_EPS ? null : (diff > 0 ? ch.fromId : ch.toId);
  return { scoreFrom, scoreTo, unit: u, finished, leader };
}
