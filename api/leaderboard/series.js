/* The leaderboard's charts (docs/LEADERBOARD.md): one line per person over the period, so the
 * screen shows who is where and who is catching up. Pure, no node imports.
 *
 *   bucketsFor(period, today, first)   the x axis: days (1W, 1M), weeks (1Y) or months (All)
 *   personSeries(S, kind, buckets, o)  one person's points: [{ d, y }] for each bucket with a value
 *
 * Kinds, each a running figure so the lines read as a race:
 *   workouts   sessions so far in the period
 *   volume     kg lifted so far in the period
 *   lift       best estimated 1RM so far of one exercise (kg), from the first time it shows up
 *   weight     body weight change since the start of the period (kg), for those who share it */
import { addDays, workoutVolume } from '../trainers/projections.js';
import { periodRange, bestLifts, withoutHidden } from './metrics.js';

export const KINDS = ['workouts', 'volume', 'lift', 'weight'];
const LB_TO_KG = 0.45359237;
// The most months the All chart reaches back: five years is plenty on a phone screen.
const MAX_MONTHS = 60;

const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const num = v => (Number.isFinite(+v) ? +v : 0);
const round1 = n => Math.round(n * 10) / 10;
const weekday = d => new Date(Date.parse(d + 'T12:00:00Z')).getUTCDay();
const monday = d => addDays(d, -((weekday(d) + 6) % 7));
const monthOf = d => d.slice(0, 7) + '-01';
const nextMonth = d => { const [y, m] = d.split('-').map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`; };

/** The start day of each bucket, oldest first. `first` is the earliest day anyone logged (for All). */
export function bucketsFor(period, today, first) {
  const { from } = periodRange(period, today);
  const out = [];
  if (period === 'week' || period === 'month') for (let d = from; d <= today; d = addDays(d, 1)) out.push(d);
  else if (period === 'year') for (let d = monday(from); d <= today; d = addDays(d, 7)) out.push(d);
  else {
    let d = monthOf(isISO(first) && first < today ? first : today);
    while (d <= today) { out.push(d); d = nextMonth(d); }
    return out.slice(-MAX_MONTHS);
  }
  return out;
}

// The bucket a day falls in: the last bucket start on or before it.
const bucketIndex = (buckets, d) => {
  let lo = 0, hi = buckets.length - 1, at = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (buckets[mid] <= d) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  return at;
};

/** One person's running line for `kind`. o: { today, from (the period's first day: the 1Y
 *  buckets start on a Monday before it), ex (lift), hide (Set) }. */
export function personSeries(S, kind, buckets, { today, from = null, ex = null, hide = null } = {}) {
  if (!buckets.length) return [];
  const start = from && from > buckets[0] ? from : buckets[0];
  const toKg = S?.unit === 'lb' ? LB_TO_KG : 1;
  const ws = records(S?.workouts).filter(w => isISO(w.d) && w.d <= today);
  const per = buckets.map(() => []);
  const inWindow = list => { for (const w of list) { const i = bucketIndex(buckets, w.d); if (i >= 0 && w.d >= start) per[i].push(w); } };

  if (kind === 'weight') {
    const log = records(S?.bodyweight).filter(e => isISO(e.d) && e.d <= today && num(e.w) > 0).sort((a, b) => (a.d < b.d ? -1 : 1));
    const before = log.filter(e => e.d < start);
    const inside = log.filter(e => e.d >= start);
    const base = before.length ? before[before.length - 1] : inside[0];
    if (!base) return [];
    const last = buckets.map(() => null);
    for (const e of inside) last[bucketIndex(buckets, e.d)] = e;
    // A weigh-in before the period anchors the line at zero on its first day.
    const out = before.length && !last[0] ? [{ d: buckets[0], y: 0 }] : [];
    last.forEach((e, i) => { if (e) out.push({ d: buckets[i], y: round1((num(e.w) - num(base.w)) * toKg) }); });
    return out;
  }

  if (kind === 'lift') {
    if (!ex || hide?.has(ex)) return [];
    const shown = withoutHidden(ws, hide);
    // The best before the period starts the line, so a lift trained all along does not begin at zero.
    let best = bestLifts(shown.filter(w => w.d < start)).get(ex) || 0;
    inWindow(shown);
    const out = [];
    per.forEach((list, i) => {
      const b = bestLifts(list).get(ex) || 0;
      if (b > best) best = b;
      if (best > 0) out.push({ d: buckets[i], y: round1(best * toKg) });
    });
    return out;
  }

  inWindow(ws);
  let run = 0;
  return per.map((list, i) => {
    run += kind === 'volume' ? list.reduce((n, w) => n + workoutVolume(w), 0) * toKg : list.length;
    return { d: buckets[i], y: Math.round(run) };
  });
}

/** The earliest day in a state's log, for the All axis. */
export const firstDay = S => records(S?.workouts).reduce((m, w) => (isISO(w.d) && (!m || w.d < m) ? w.d : m), null);
