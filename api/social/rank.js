/* Strength ranks for the social module (SOCIAL=on, docs/SOCIAL.md): a score from 1 to 1000 for
 * every exercise you log that has a standard, rolled up per muscle and into one overall rank, on
 * nine tiers from Iron to Legend.
 *
 * Worked out on the server from the profile document, so a friend's rank or a leaderboard place
 * is never a number a phone sent. Pure: no node imports, so it tests without a server, and the app
 * runs the same file for the ranks on the finish screen.
 *
 * WHICH STANDARD. Each catalogue exercise has one (exercise-specs.js, built from classify.js by
 * scripts/social/build-rank-specs.mjs), and your own exercises are classified the same way from
 * their name, equipment and muscles. The standards are published tables (standards.js: Strength
 * Level, Running Level, Rowing Level and two test guides), per sex, read at your body weight.
 *
 * THE SCORE turns what you did into points along the five levels of that standard:
 *
 *   level      0    Beginner  Novice  Intermediate  Advanced  Elite  Elite × 1.25
 *   score      0      150      250        400          600      800      1000
 *
 * linear in between, capped at 1000, and at least 1 once an exercise counts at all. So the middle
 * of the lifting population (Intermediate, the 50th percentile) sits at Gold, Elite (95th) at
 * Grandmaster, and Legend is past Elite. What is measured depends on the standard:
 *   load   estimated 1RM (Epley) ÷ body weight that day, from finished work sets of 1 to 12 reps
 *   body   your body is the load (pull-ups, push-ups, dips...): (body share × body weight ± the
 *          logged weight) × (1 + reps ÷ 30) ÷ body weight, so a belt counts and an assistance
 *          machine takes off; up to 100 reps
 *   hold   seconds, times how much harder the hold is than the table's own, longer with a weight
 *   pace   running and rowing: the speed of a session of at least a kilometre (500 m rowing),
 *          brought to 5 km or 2 km with Riegel's formula
 * Thresholds follow your body weight along BW_EXP (standards.js) and, from 40, your age.
 *
 * PER MUSCLE: the muscles each exercise trains (the app's own muscle map), each muscle the weighted
 * average of its three best exercises: weight = how much the exercise trains it × how sure its
 * standard is (CONF_WEIGHT). A guessed standard ranks only its own exercise. OVERALL: the average
 * over the BOARD muscles, an untrained one counting 0, so nobody tops the board on bench alone. */
import { SOURCED, ENDURANCE, ENDURANCE_AGE, ratioThresholds, levelTimes, referenceTime } from './standards.js';
import { classify } from './classify.js';
import { SPECS, ALIAS } from './exercise-specs.js';
import { decodeSpec, customMuscles } from './spec-code.js';

export const MAX_REPS = 12;
export const MAX_BODY_REPS = 100;
export const BW_REACH_DAYS = 30;
/** A leaderboard reads strength against a weigh-in no older than this. */
export const FRESH_BW_DAYS = 14;
/** How much a standard's exercise counts toward its muscles, by how sure the standard is. */
export const CONF_WEIGHT = { s: 1, d: 1, e: 0.6, g: 0 };
/** Each muscle averages its best few exercises, so an extra lighter one does not pull it down. */
export const TOP_PER_MUSCLE = 3;
const DAY = 86400000;

// McCulloch's masters coefficients (as lib/strength-level.js), interpolated in between.
export const AGE_COEF = [[40, 1], [45, 1.06], [50, 1.13], [55, 1.21], [60, 1.3], [65, 1.43], [70, 1.59], [75, 1.79], [80, 2.03]];
function interp(table, age, under) {
  const a = Number(age);
  if (!Number.isFinite(a) || a <= table[0][0]) return under;
  const last = table[table.length - 1];
  if (a >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    const [a1, c1] = table[i];
    if (a <= a1) { const [a0, c0] = table[i - 1]; return c0 + (c1 - c0) * (a - a0) / (a1 - a0); }
  }
  return under;
}
export const ageCoefficient = age => interp(AGE_COEF, age, 1);
export const enduranceAgeFactor = age => interp(ENDURANCE_AGE, age, 1);

/** The muscles each catalogue exercise ranks, and which muscles the overall rank averages. */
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

export const sexOf = S => (S?.sex === 'female' || S?.sex === 'male' ? S.sex : null);
export function ageOf(S, year = new Date().getUTCFullYear()) {
  const b = Math.round(Number(S?.birthYear));
  return b >= 1900 && b <= year ? year - b : null;
}

const ANCHOR_SCORES = [150, 250, 400, 600, 800];
/** 0 to 1000 for a value against [Beginner … Elite] thresholds (higher is better). */
export function scoreOf(value, th) {
  const r = Number(value);
  if (!(r > 0) || !Array.isArray(th) || th.length !== 5) return 0;
  const xs = [0, ...th, th[4] * 1.25];
  const ys = [0, ...ANCHOR_SCORES, 1000];
  let s = 1000;
  for (let i = 1; i < xs.length; i++) {
    if (r <= xs[i]) { s = xs[i] > xs[i - 1] ? ys[i - 1] + (ys[i] - ys[i - 1]) * (r - xs[i - 1]) / (xs[i] - xs[i - 1]) : ys[i]; break; }
  }
  return Math.max(1, Math.min(1000, Math.round(s)));
}

/* ---------- which standard ---------- */
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const catalogueSpec = id => {
  if (typeof id !== 'string') return null;
  const code = Object.hasOwn(SPECS, id) ? SPECS[id] : Object.hasOwn(ALIAS, id) ? SPECS[ALIAS[id]] : null;
  return code ? decodeSpec(code) : null;
};
const customOf = (S, id) => records(S?.customEx).find(x => x.id === id) || null;

/**
 * The standard exercise `id` is ranked on in profile `S`: `{ std, k, conf, share?, assisted?,
 * uni?, band?, muscles }`, `{ none }` when it is not ranked, null when nobody knows the id.
 * Your own exercises are classified like the catalogue's and count as estimates at best.
 */
export function specOf(id, S) {
  const own = customOf(S, id);
  if (own) {
    const muscles = customMuscles(own);
    const top = Object.entries(muscles).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const spec = classify({ ...own, n: own.n ?? own.name }, top);
    if (spec.none) return spec;
    return { ...spec, conf: spec.conf === 'g' ? 'g' : 'e', muscles, custom: true };
  }
  return catalogueSpec(id);
}
/** Is exercise `id` ranked at all (for the finish screen: did this workout train anything ranked). */
export const isRanked = (id, S) => { const s = specOf(id, S); return !!s && !s.none; };
/** The mode a standard measures: load, body, hold or pace. */
export function modeOf(spec) {
  if (!spec || spec.none) return null;
  if (ENDURANCE[spec.std]) return 'pace';
  const row = SOURCED[spec.std];
  if (!row) return null;
  if (row.kind === 'sec') return 'hold';
  return spec.share != null ? 'body' : 'load';
}

/* ---------- reading the profile ---------- */
const num = v => (Number.isFinite(+v) ? +v : 0);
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

// The resistance of the bands a set names (lib/bands.js: S.bands [{ id, kg }]), 0 when unknown.
function bandKg(S, x) {
  const ids = Array.isArray(x?.bands) ? x.bands : [];
  if (!ids.length) return 0;
  const kg = Object.fromEntries(records(S?.bands).filter(b => num(b.kg) > 0).map(b => [b.id, num(b.kg)]));
  return ids.reduce((a, id) => a + (kg[id] || 0), 0);
}

// The parts of one entry's sets that may count (sides of a one-arm set one by one): finished,
// not warm-ups.
function doneParts(entry) {
  const out = [];
  for (const s of records(entry.sets)) {
    if (isWarm(s)) continue;
    const parts = s.sides && typeof s.sides === 'object' ? [s.sides.L, s.sides.R] : [s];
    for (const x of parts) if (x && x.done === true) out.push({ ...x, bands: x.bands ?? s.bands });
  }
  return out;
}

/** Thresholds for one spec, a lifter of `sex`, `age` and body weight `bw`. Higher is better. */
export function thresholdsOf(spec, { sex = null, age = null, bw = null } = {}) {
  if (ENDURANCE[spec.std]) {
    const e = ENDURANCE[spec.std];
    const f = enduranceAgeFactor(age);
    return levelTimes(spec.std, sex, e.ref).map(sec => e.ref / (sec * f / 3600)); // km/h over the reference distance
  }
  const row = SOURCED[spec.std];
  if (!row) return null;
  const k = ageCoefficient(age);
  const base = row.kind === 'sec' ? row[sex === 'female' ? 'f' : 'm'] : ratioThresholds(row, { sex, bw, k: row.kind === 'kg' ? spec.k : 1 });
  return base.map(v => Math.round(v / k * 10000) / 10000);
}

/* What one finished set measures against its standard, or null when it cannot count:
 * `{ value, e1rm?, w, r?, sec?, km? }`. `bw` may be null for holds and paces. */
function measure(spec, mode, x, entry, bw, S, sex) {
  const w = num(x.w), r = Math.round(num(x.r));
  if (mode === 'pace') {
    let km = num(x.m) > 0 ? num(x.m) / 1000 : num(x.km);
    let sec = num(x.sec) > 0 ? num(x.sec) : num(x.min) * 60;
    if (!(km > 0) && num(x.speed) > 0 && sec > 0) km = num(x.speed) * sec / 3600;
    // A machine's distance in the standard's terms: a BikeErg metre is half a rowing metre.
    const eq = km * (spec.k || 1);
    const e = ENDURANCE[spec.std];
    if (!(eq >= e.min) || !(sec > 0) || !(eq / (sec / 3600) < 60)) return null;
    const T = referenceTime(spec.std, sex, eq, sec);
    return { value: e.ref / (T / 3600), km: Math.round(km * 100) / 100, sec: Math.round(sec) };
  }
  if (mode === 'hold') {
    const sec = num(x.sec);
    if (!(sec > 0)) return null;
    const share = spec.share ?? 0.7;
    const extra = w > 0 && bw > 0 ? 1 + w / (share * bw) : 1;
    return { value: sec * spec.k * extra, sec: Math.round(sec), w };
  }
  if (!(bw > 0) || !(r >= 1)) return null;
  const band = spec.band ? bandKg(S, x) : 0;
  if (mode === 'body') {
    if (r > MAX_BODY_REPS) return null;
    // An assistance machine's weight and an assisting band take off; a belt, a vest or a band
    // against you add.
    const added = spec.assisted ? -w : spec.band === 'assist' ? -band : w + band;
    const total = spec.share * bw + added;
    if (!(total > 0)) return null;
    const reps = SOURCED[spec.std].kind === 'reps' ? total * (1 + r / 30) : epley(total, r);
    return { value: reps / bw, e1rm: Math.round(reps * 10) / 10, w, r };
  }
  // load
  if (r > MAX_REPS) return null;
  let load = spec.band ? band + w : w;
  if (SOURCED[spec.std]?.bell && entry?.target?.dbLoad === 'total') load /= 2;
  if (!(load > 0)) return null;
  const e1rm = epley(load, r);
  return { value: e1rm / bw, e1rm: Math.round(e1rm * 10) / 10, w: load, r };
}

/**
 * The best counting set per ranked exercise: `{ [exId]: { lift, exId, std, conf, mode, score, ...the
 * set } }`, best by score against that day's body weight. A session without a body weight in
 * reach is left out for every standard that reads one (holds without a weight and paces do not).
 */
export function bestLifts(S, { sex = sexOf(S), age = ageOf(S) } = {}) {
  const pts = weighIns(S);
  const out = {};
  const specs = new Map();
  for (const wk of records(S?.workouts)) {
    if (!isISO(wk.d)) continue;
    const t = workoutAt(wk);
    let bw;
    for (const e of records(wk.entries)) {
      if (typeof e.id !== 'string') continue;
      if (!specs.has(e.id)) specs.set(e.id, specOf(e.id, S));
      const spec = specs.get(e.id);
      if (!spec || spec.none) continue;
      const mode = modeOf(spec);
      const parts = doneParts(e);
      if (!parts.length) continue;
      if (bw === undefined) bw = num(wk.bw) > 0 ? num(wk.bw) : (bodyweightAt(pts, t) || null);
      const th = thresholdsOf(spec, { sex, age, bw });
      if (!th) continue;
      for (const x of parts) {
        const m = measure(spec, mode, x, e, bw, S, sex);
        if (!m) continue;
        const score = scoreOf(m.value, th);
        const cur = out[e.id];
        if (cur && (score < cur.score || (score === cur.score && m.value <= cur.value))) continue;
        out[e.id] = {
          lift: e.id, exId: e.id, std: spec.std, conf: spec.conf, mode, score, value: m.value, d: wk.d,
          ...(bw > 0 && mode !== 'pace' ? { bw: Math.round(bw * 10) / 10 } : {}),
          ...(m.e1rm != null ? { e1rm: m.e1rm } : {}), ...(m.w != null ? { w: m.w } : {}), ...(m.r != null ? { r: m.r } : {}),
          ...(m.sec != null ? { sec: m.sec } : {}), ...(m.km != null ? { km: m.km } : {}),
          ...(spec.custom ? { name: String(customOf(S, e.id)?.n ?? customOf(S, e.id)?.name ?? '').slice(0, 80) } : {}),
        };
      }
    }
  }
  return out;
}

/**
 * Every rank of a profile: `{ overall, cardio, lifts[], muscles[], missing, sex, age, unit, bwDays }`.
 * `lifts` and `muscles` come strongest first; `bwDays` is how old the latest weigh-in is (null: none).
 * Runs, rows, rides and walks rank on their own and make the cardio rank (the best of them on a
 * published or derived standard); they do not count toward a muscle, which is strength.
 */
export function ranksOf(S, { now = Date.now() } = {}) {
  const sex = sexOf(S), age = ageOf(S, new Date(now).getUTCFullYear());
  const best = bestLifts(S, { sex, age });
  const lifts = Object.values(best).map(b => {
    const { value, ...rest } = b;
    return { ...rest, ...(b.mode === 'load' || b.mode === 'body' ? { ratio: Math.round(value * 100) / 100 } : {}), tier: tierOf(b.score) };
  }).sort((a, b) => b.score - a.score || a.lift.localeCompare(b.lift));
  // Each muscle: its best exercises, weighted by how much each trains it and how sure its standard is.
  const acc = {};
  for (const l of lifts) {
    if (l.mode === 'pace') continue;
    const spec = specOf(l.exId, S);
    const cw = CONF_WEIGHT[spec?.conf] ?? 0;
    if (!(cw > 0)) continue;
    for (const [m, wt] of Object.entries(spec.muscles || {})) {
      if (!(wt > 0)) continue;
      (acc[m] || (acc[m] = [])).push({ score: l.score, wt: wt * cw, lift: l.lift });
    }
  }
  const muscles = Object.entries(acc).map(([muscle, xs]) => {
    const top = xs.sort((a, b) => b.score - a.score || b.wt - a.wt).slice(0, TOP_PER_MUSCLE);
    const wsum = top.reduce((a, x) => a + x.wt, 0);
    const score = Math.max(1, Math.round(top.reduce((a, x) => a + x.score * x.wt, 0) / wsum));
    return { muscle, score, tier: tierOf(score), lifts: top.map(x => x.lift) };
  }).sort((a, b) => b.score - a.score || a.muscle.localeCompare(b.muscle));
  const ms = Object.fromEntries(muscles.map(m => [m.muscle, m.score]));
  const boardSum = BOARD.reduce((s, m) => s + (ms[m] || 0), 0);
  const overallScore = lifts.some(l => l.mode !== 'pace') ? Math.max(1, Math.round(boardSum / BOARD.length)) : 0;
  const top = lifts.find(l => l.mode === 'pace' && CONF_WEIGHT[l.conf] > 0);
  const pts = weighIns(S);
  const last = pts.length ? pts[pts.length - 1] : null;
  return {
    overall: { score: overallScore, tier: tierOf(overallScore) },
    cardio: top ? { score: top.score, tier: top.tier, lift: top.lift } : null,
    lifts, muscles,
    // The muscles of the board with nothing ranked yet: where to train next.
    missing: BOARD.filter(m => !(ms[m] > 0)),
    sex, age, unit: S?.unit === 'lb' ? 'lb' : 'kg',
    bwDays: last ? Math.max(0, Math.floor((now - last.t) / DAY)) : null,
  };
}
