/* Strength ranks for the social module (SOCIAL=on, docs/SOCIAL.md): a score from 1 to 1000 per
 * lift, rolled up per muscle and into one overall rank, on nine tiers from Iron to Legend.
 *
 * Worked out on the server from the profile document, so a friend's rank or a leaderboard place
 * is never a number a phone sent. Pure: no node imports, so it tests without a server.
 *
 * THE GRADE comes from the app's own strength standards (frontend/src/lib/strength-level.js,
 * Beginner to Elite as bodyweight ratios per lift and sex, age-adjusted from 40). The API image
 * cannot import the frontend, so STANDARDS and AGE_COEF are a hand copy, and
 * frontend/src/lib/social-rank-parity.test.js holds the two together. Change both sides.
 *
 * THE SCORE turns a ratio (estimated 1RM ÷ body weight that day) into points along the standards:
 *
 *   ratio      0    Beginner  Novice  Intermediate  Advanced  Elite  Elite × 1.25
 *   score      0      150      250        400          600      800      1000
 *
 * linear in between, capped at 1000, and at least 1 once a lift counts at all. So the middle of
 * the lifting population (Intermediate, the 50th percentile) sits at Gold, Elite (95th) at
 * Grandmaster, and Legend is past Elite.
 *
 * WHAT COUNTS: finished work sets only (no warm-ups), 1 to 12 reps, a weight above zero, and a
 * body weight for the session: the one checked in with it, else the weigh-in log within 30 days.
 * The estimate is Epley, the same single number trainers/projections.js uses. Dumbbell lifts are
 * graded per dumbbell, so a set logged as the total of two bells is halved.
 *
 * PER MUSCLE: the weighted average of the lifts that train it (LIFT_MUSCLES: 1 for a main mover,
 * 0.5 for a helper). OVERALL: the average over the BOARD muscles, an untrained one counting 0, so
 * nobody tops the board on bench alone. */

export const MAX_REPS = 12;
export const BW_REACH_DAYS = 30;
/** A leaderboard reads strength against a weigh-in no older than this. */
export const FRESH_BW_DAYS = 14;
const DAY = 86400000;

// ---- hand copy of frontend/src/lib/strength-level.js (parity test) ----
export const STANDARDS = {
  squat: { ids: ['0043', '3593'], m: [0.75, 1.25, 1.5, 2.25, 2.75], f: [0.5, 0.75, 1.25, 1.5, 2] },
  bench: { ids: ['0025'], m: [0.5, 0.75, 1, 1.5, 2], f: [0.25, 0.5, 0.75, 1, 1.5] },
  deadlift: { ids: ['0032', '0117'], m: [1, 1.5, 2, 2.5, 3], f: [0.5, 1, 1.25, 1.75, 2.5] },
  press: { ids: ['1162'], m: [0.35, 0.55, 0.8, 1.05, 1.35], f: [0.2, 0.35, 0.5, 0.75, 1] },
  row: { ids: ['0027'], m: [0.5, 0.75, 1, 1.5, 1.75], f: [0.25, 0.4, 0.65, 0.9, 1.2] },
  frontSquat: { ids: ['0042'], m: [0.55, 0.8, 1.2, 1.6, 2], f: [0.35, 0.55, 0.85, 1.15, 1.5] },
  incline: { ids: ['0047'], m: [0.4, 0.65, 0.85, 1.2, 1.5], f: [0.2, 0.4, 0.6, 0.85, 1.1] },
  rdl: { ids: ['0085'], m: [0.6, 1, 1.4, 1.9, 2.4], f: [0.4, 0.65, 1, 1.4, 1.8] },
  hipThrust: { ids: ['1060'], m: [0.5, 1, 1.75, 2.5, 3.25], f: [0.5, 1, 1.5, 2.25, 3] },
  curl: { ids: ['0031'], m: [0.2, 0.4, 0.6, 0.85, 1.15], f: [0.1, 0.2, 0.4, 0.6, 0.85] },
  dbBench: { ids: ['0289'], perBell: true, m: [0.2, 0.35, 0.5, 0.75, 1], f: [0.1, 0.2, 0.35, 0.5, 0.7] },
  dbPress: { ids: ['0405'], perBell: true, m: [0.15, 0.25, 0.4, 0.6, 0.8], f: [0.1, 0.15, 0.25, 0.4, 0.55] },
  dbCurl: { ids: ['0294'], perBell: true, m: [0.1, 0.2, 0.3, 0.45, 0.6], f: [0.05, 0.1, 0.2, 0.3, 0.4] },
};
export const AGE_COEF = [[40, 1], [45, 1.06], [50, 1.13], [55, 1.21], [60, 1.3], [65, 1.43], [70, 1.59], [75, 1.79], [80, 2.03]];
// ---- end of the hand copy ----

const LIFT_OF = Object.fromEntries(Object.entries(STANDARDS).flatMap(([k, v]) => v.ids.map(id => [id, k])));
export const liftOf = exId => LIFT_OF[exId] || null;

/** The muscles each graded lift ranks (names from frontend/src/lib/muscles.js MUSCLES). */
export const LIFT_MUSCLES = {
  squat: { quadriceps: 1, gluteal: 1, adductors: 0.5, hamstring: 0.5, 'lower-back': 0.5 },
  frontSquat: { quadriceps: 1, gluteal: 0.5, 'upper-back': 0.5, abs: 0.5 },
  bench: { chest: 1, triceps: 0.5, 'front-delts': 0.5 },
  incline: { chest: 1, 'front-delts': 0.5, triceps: 0.5 },
  dbBench: { chest: 1, triceps: 0.5, 'front-delts': 0.5 },
  deadlift: { hamstring: 1, gluteal: 1, 'lower-back': 1, quadriceps: 0.5, 'upper-back': 0.5, trapezius: 0.5, forearm: 0.5 },
  rdl: { hamstring: 1, gluteal: 1, 'lower-back': 0.5 },
  hipThrust: { gluteal: 1, hamstring: 0.5 },
  press: { 'front-delts': 1, 'side-delts': 0.5, triceps: 0.5, trapezius: 0.5 },
  dbPress: { 'front-delts': 1, 'side-delts': 0.5, triceps: 0.5 },
  row: { lats: 1, 'upper-back': 1, 'rear-delts': 0.5, biceps: 0.5 },
  curl: { biceps: 1, forearm: 0.5 },
  dbCurl: { biceps: 1, forearm: 0.5 },
};
/** The muscles the overall rank averages over, head to toe. */
export const BOARD = ['chest', 'front-delts', 'lats', 'upper-back', 'biceps', 'triceps', 'lower-back', 'gluteal', 'quadriceps', 'hamstring'];

/** Nine tiers, each from its `min` score. Our own names, not another app's. */
export const TIERS = [
  { id: 'iron', min: 1 }, { id: 'bronze', min: 200 }, { id: 'silver', min: 300 },
  { id: 'gold', min: 400 }, { id: 'platinum', min: 500 }, { id: 'diamond', min: 600 },
  { id: 'master', min: 700 }, { id: 'grandmaster', min: 800 }, { id: 'legend', min: 900 },
];
/** The tier id of a score, or null for 0 (unranked). */
export function tierOf(score) {
  if (!(score >= 1)) return null;
  let t = TIERS[0].id;
  for (const x of TIERS) if (score >= x.min) t = x.id;
  return t;
}

export function ageCoefficient(age) {
  const a = Number(age);
  if (!Number.isFinite(a) || a <= 40) return 1;
  if (a >= 80) return 2.03;
  for (let i = 1; i < AGE_COEF.length; i++) {
    const [a1, c1] = AGE_COEF[i];
    if (a <= a1) { const [a0, c0] = AGE_COEF[i - 1]; return c0 + (c1 - c0) * (a - a0) / (a1 - a0); }
  }
  return 1;
}
export const sexOf = S => (S?.sex === 'female' || S?.sex === 'male' ? S.sex : null);
export function ageOf(S, year = new Date().getUTCFullYear()) {
  const b = Math.round(Number(S?.birthYear));
  return b >= 1900 && b <= year ? year - b : null;
}
export function thresholdsFor(lift, { sex = null, age = null } = {}) {
  const st = STANDARDS[lift];
  if (!st) return null;
  const k = ageCoefficient(age);
  return (sex === 'female' ? st.f : st.m).map(r => Math.round(r / k * 1000) / 1000);
}

const ANCHOR_SCORES = [150, 250, 400, 600, 800];
/** 0 to 1000 for a bodyweight ratio against [Beginner … Elite] thresholds. */
export function scoreOf(ratio, th) {
  const r = Number(ratio);
  if (!(r > 0) || !Array.isArray(th) || th.length !== 5) return 0;
  const xs = [0, ...th, th[4] * 1.25];
  const ys = [0, ...ANCHOR_SCORES, 1000];
  let s = 1000;
  for (let i = 1; i < xs.length; i++) {
    if (r <= xs[i]) { s = ys[i - 1] + (ys[i] - ys[i - 1]) * (r - xs[i - 1]) / (xs[i] - xs[i - 1]); break; }
  }
  return Math.max(1, Math.min(1000, Math.round(s)));
}

/* ---------- reading the profile ---------- */
const num = v => (Number.isFinite(+v) ? +v : 0);
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const noon = d => Date.parse(d + 'T12:00:00Z');
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const epley = (w, r) => (r === 1 ? w : w * (1 + r / 30));
const workoutAt = w => (num(w.start) > 0 ? num(w.start) : isISO(w.d) ? noon(w.d) : NaN);

/** The weigh-in log as sorted { t, w } points. */
export function weighIns(S) {
  return records(S?.bodyweight)
    .filter(b => num(b.w) > 0 && (isISO(b.d) || num(b.t) > 0))
    .map(b => ({ t: num(b.t) > 0 ? num(b.t) : noon(b.d), w: num(b.w) }))
    .filter(p => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
}
/** Body weight at moment t: between the weigh-ins either side, else the nearest, within `days`. */
export function bodyweightAt(pts, t, days = BW_REACH_DAYS) {
  if (!pts.length || !Number.isFinite(t)) return null;
  let before = null, after = null;
  for (const p of pts) { if (p.t <= t) before = p; else { after = p; break; } }
  const lim = days * DAY;
  const b = before && t - before.t <= lim ? before : null;
  const a = after && after.t - t <= lim ? after : null;
  if (b && a && a.t !== b.t) return b.w + (a.w - b.w) * (t - b.t) / (a.t - b.t);
  return (b || a)?.w ?? null;
}

// The sets of one entry that may count, as { w, r } (sides of a unilateral set one by one).
function countingSets(entry, perBell) {
  const half = perBell && entry?.target?.dbLoad === 'total';
  const out = [];
  for (const s of records(entry.sets)) {
    if (isWarm(s)) continue;
    const parts = s.sides && typeof s.sides === 'object' ? [s.sides.L, s.sides.R] : [s];
    for (const x of parts) {
      if (!x || x.done !== true) continue;
      const r = Math.round(num(x.r));
      let w = num(x.w);
      if (half) w /= 2;
      if (w > 0 && r >= 1 && r <= MAX_REPS) out.push({ w, r });
    }
  }
  return out;
}

/**
 * The best counting set per graded lift: `{ [lift]: { lift, exId, e1rm, w, r, d, bw, ratio } }`,
 * best by ratio. A session without a body weight in reach is left out.
 */
export function bestLifts(S) {
  const pts = weighIns(S);
  const out = {};
  for (const wk of records(S?.workouts)) {
    if (!isISO(wk.d)) continue;
    const t = workoutAt(wk);
    let bw = null;
    for (const e of records(wk.entries)) {
      const lift = liftOf(e.id);
      if (!lift) continue;
      const sets = countingSets(e, !!STANDARDS[lift].perBell);
      if (!sets.length) continue;
      if (bw == null) bw = num(wk.bw) > 0 ? num(wk.bw) : (bodyweightAt(pts, t) || 0);
      if (!(bw > 0)) break;
      for (const s of sets) {
        const e1rm = epley(s.w, s.r);
        const ratio = e1rm / bw;
        const cur = out[lift];
        if (!cur || ratio > cur.ratio) out[lift] = { lift, exId: e.id, e1rm: Math.round(e1rm * 10) / 10, w: s.w, r: s.r, d: wk.d, bw: Math.round(bw * 10) / 10, ratio };
      }
    }
  }
  return out;
}

/**
 * Every rank of a profile: `{ overall, lifts[], muscles[], sex, age, unit, bwDays }`.
 * `lifts` and `muscles` come strongest first; `bwDays` is how old the latest weigh-in is (null: none).
 */
export function ranksOf(S, { now = Date.now() } = {}) {
  const sex = sexOf(S), age = ageOf(S, new Date(now).getUTCFullYear());
  const best = bestLifts(S);
  const lifts = Object.values(best).map(b => {
    const score = scoreOf(b.ratio, thresholdsFor(b.lift, { sex, age }));
    return { ...b, ratio: Math.round(b.ratio * 100) / 100, score, tier: tierOf(score) };
  }).sort((a, b) => b.score - a.score || a.lift.localeCompare(b.lift));
  const byLift = Object.fromEntries(lifts.map(l => [l.lift, l]));
  const acc = {};
  for (const [lift, ms] of Object.entries(LIFT_MUSCLES)) {
    const l = byLift[lift];
    if (!l) continue;
    for (const [m, wt] of Object.entries(ms)) {
      const a = acc[m] || (acc[m] = { sum: 0, wt: 0, lifts: [] });
      a.sum += l.score * wt; a.wt += wt; a.lifts.push(lift);
    }
  }
  const muscles = Object.entries(acc).map(([muscle, a]) => {
    const score = Math.round(a.sum / a.wt);
    return { muscle, score, tier: tierOf(score), lifts: a.lifts };
  }).sort((a, b) => b.score - a.score || a.muscle.localeCompare(b.muscle));
  const ms = Object.fromEntries(muscles.map(m => [m.muscle, m.score]));
  const overallScore = lifts.length ? Math.max(1, Math.round(BOARD.reduce((s, m) => s + (ms[m] || 0), 0) / BOARD.length)) : 0;
  const pts = weighIns(S);
  const last = pts.length ? pts[pts.length - 1] : null;
  return {
    overall: { score: overallScore, tier: tierOf(overallScore) },
    lifts, muscles,
    // The muscles of the board with nothing ranked yet: where to train next.
    missing: BOARD.filter(m => !(ms[m] > 0)),
    sex, age, unit: S?.unit === 'lb' ? 'lb' : 'kg',
    bwDays: last ? Math.max(0, Math.floor((now - last.t) / DAY)) : null,
  };
}
