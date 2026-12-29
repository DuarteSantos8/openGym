/* Pure scoring helper for 1:1 friend challenges (docs/FRIENDS.md). */
import { convertLoad, safeWorkoutVolume } from './compare.js';

export const CHALLENGE_METRICS = ['sessions', 'volume', 'e1rm'];
const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};
const num = v => (Number.isFinite(+v) ? +v : 0);
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const e1rm = (w, r) => (r > 0 && w > 0 ? (r === 1 ? w : w * (1 + r / 30)) : 0);

function computeScore(S, metric, exId, startDate, endDate, targetUnit) {
  const srcUnit = S?.unit === 'lb' ? 'lb' : 'kg';
  const ws = records(S?.workouts).filter(w => isISO(w.d) && w.d >= startDate && w.d <= endDate);
  if (metric === 'sessions') return ws.length;
  if (metric === 'volume') {
    const raw = ws.reduce((acc, w) => acc + safeWorkoutVolume(w), 0);
    return Math.round(convertLoad(raw, srcUnit, targetUnit));
  }
  if (metric === 'e1rm') {
    const want = String(exId || '');
    let best = 0;
    for (const w of ws) {
      for (const e of records(w.entries)) {
        if (String(e.id) !== want) continue;
        for (const s of records(e.sets)) {
          if (isWarm(s)) continue;
          if (s.sides && typeof s.sides === 'object') {
            for (const side of ['L', 'R']) {
              const x = s.sides[side];
              if (x?.done) best = Math.max(best, e1rm(num(x.w), num(x.r)));
            }
          } else if (s.done) {
            best = Math.max(best, e1rm(num(s.w), num(s.r)));
          }
        }
      }
    }
    return Math.round(convertLoad(best, srcUnit, targetUnit) * 10) / 10;
  }
  return 0;
}

export function scoreChallenge(ch, stateFrom, stateTo, { unit = 'kg', today } = {}) {
  const u = unit === 'lb' ? 'lb' : 'kg';
  const scoreFrom = computeScore(stateFrom, ch.metric, ch.exId, ch.startDate, ch.endDate, u);
  const scoreTo = computeScore(stateTo, ch.metric, ch.exId, ch.startDate, ch.endDate, u);
  const finished = !!(today && ch.endDate && today > ch.endDate);
  const leader = scoreFrom > scoreTo ? ch.fromId : scoreTo > scoreFrom ? ch.toId : null;
  return { scoreFrom, scoreTo, unit: u, finished, leader };
}
