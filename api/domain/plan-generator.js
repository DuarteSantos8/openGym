/* The rule-based plan generator (roadmap O7). Design and the reasons for every rule:
 * docs/superpowers/specs/2026-12-08-plan-generator-design.md (section numbers below are its).
 *
 * A pure, deterministic function of its input and the generated pool (plan-pool-data.js): the
 * same answers give the same plan. It builds each session from movement patterns, then makes
 * sure each muscle is trained on two days, then fills sets toward each muscle's weekly floor
 * within the minutes given. The rules come from published principles (weekly hard-set ranges per
 * muscle, twice-a-week frequency, compounds before isolation) and this repository's own numbers.
 */
import { POOL, TARGETS, TARGET_MUSCLES } from './plan-pool-data.js';
import { kitFits } from './plan-kit.js';
import { STARTER_PLANS, AWAY_PLANS } from './starter-plans.js';
import { WEEKDAYS, sessionMinutes } from './session-minutes.js';

const GRACE = 2;           // minutes over the answer an estimate may run (as planner.js trims)
const MIN_EXERCISES = 3;
const TRAINED = 1 - 1e-9;  // a day counts for a muscle at one full set of credit (§5.4)
const MINUTE_STEPS = [30, 45, 60];

// §5.2: the sessions for each day count, and the patterns each covers, in order.
const FULL = [['full-a', ['squat', 'push-h', 'pull-v', 'core']], ['full-b', ['hinge', 'push-v', 'pull-h', 'core']], ['full-c', ['lunge', 'push-h', 'pull-h', 'core']]];
const UPPER = ['push-h', 'push-v', 'pull-h', 'pull-v'], LOWER = ['squat', 'hinge', 'lunge', 'core'];
const session = (key, kind, patterns) => Object.freeze({ key, kind, patterns: Object.freeze(patterns) });
export const SPLITS = Object.freeze({
  2: FULL.slice(0, 2).map(([key, p]) => session(key, 'full', p)),
  3: FULL.map(([key, p]) => session(key, 'full', p)),
  4: [session('upper-1', 'upper', UPPER), session('lower-1', 'lower', LOWER), session('upper-2', 'upper', UPPER), session('lower-2', 'lower', LOWER)],
  5: [session('upper', 'upper', UPPER), session('lower', 'lower', LOWER), session('push', 'push', ['push-h', 'push-v']), session('pull', 'pull', ['pull-h', 'pull-v']), session('legs', 'legs', ['squat', 'hinge', 'lunge'])],
});

// §5.2: a pattern with nothing in the pool takes its nearest neighbour.
const FALLBACK = { 'pull-v': 'pull-h', 'push-v': 'push-h', lunge: 'squat', squat: 'lunge' };
// §5.5 ranking key 4: the muscle each pattern leads with.
const LEAD = { squat: 'quadriceps', lunge: 'quadriceps', hinge: 'hamstring', 'push-h': 'chest', 'push-v': 'front-delts', 'pull-h': 'upper-back', 'pull-v': 'lats', core: 'abs' };

// The starter plans written for the same kind of kit: the gym plans for a gym plan, an away plan alone.
const groupOf = planId => (AWAY_PLANS.includes(planId) ? [planId]
  : [planId, ...Object.keys(STARTER_PLANS).filter(id => id !== planId && !AWAY_PLANS.includes(id)).sort()]);

// Holds written in seconds in any starter plan (a plank): a pick of one keeps its seconds.
const TIMED = new Map();
for (const id of Object.keys(STARTER_PLANS).sort()) for (const [, , , list] of STARTER_PLANS[id].routines) {
  for (const [exId, , seconds, mode] of list) if (mode === 'time' && !TIMED.has(exId)) TIMED.set(exId, seconds);
}

/** The starter plan `planId`'s exercises in plan order, then those of the other plans written for the
 *  same kind of kit (ids sorted), each once: the hand-picked choices §5.5 ranks first. */
export function preferredLines(planId) {
  const out = [], seen = new Set();
  for (const id of groupOf(planId)) {
    for (const [, , , list] of STARTER_PLANS[id]?.routines || []) for (const [exId, , amount, mode] of list) {
      if (seen.has(exId)) continue;
      seen.add(exId);
      out.push(mode === 'time' ? { id: exId, mode: 'time', seconds: amount } : { id: exId });
    }
  }
  return out;
}

const linesOf = items => items.map(i => (i.mode === 'time' ? [i.id, i.sets, i.seconds, 'time'] : [i.id, i.sets, i.reps]));
// A dose may carry `next`, the rest into the next exercise (the Coach draft: the person's setting).
const minutesOf = (items, dose) => sessionMinutes(linesOf(items), dose.rest, dose.next ?? dose.rest, dose.end ?? dose.rest);

// The pool this input may use (§5.5): the kit, and the level rule.
const usable = (input, pool) => pool.filter(e => kitFits(e, input.kit, input.machines) &&
  (input.caution ? e.level === 'beginner' : e.level !== 'advanced'));

// §5.5: the best exercise for a slot. `slotKey` is 'pattern:<p>' or 'muscle:<m>'; `used` maps a
// slot key to the ids it already holds on other days.
function pick(ctx, candidates, slotKey, lead, taken) {
  const usedHere = ctx.used.get(slotKey) || new Set();
  let best = null, bestKey = null;
  for (const e of candidates) {
    if (taken.has(e.id)) continue;
    const pref = ctx.prefIndex.has(e.id) ? ctx.prefIndex.get(e.id) : Infinity;
    const key = [pref === Infinity ? 1 : 0, usedHere.has(e.id) ? 1 : 0, pref, e.tier, -(e.mu[lead] || 0)];
    if (!best || less(key, e.id, bestKey, best.id)) { best = e; bestKey = key; }
  }
  return best;
}
function less(a, aId, b, bId) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return aId < bId;
}

function itemFor(ctx, e, sets, why) {
  return TIMED.has(e.id)
    ? { id: e.id, sets, reps: ctx.dose.reps, mode: 'time', seconds: TIMED.get(e.id), why }
    : { id: e.id, sets, reps: ctx.dose.reps, why };
}

function remember(ctx, slotKey, id) {
  if (!ctx.used.has(slotKey)) ctx.used.set(slotKey, new Set());
  ctx.used.get(slotKey).add(id);
}

// §5.3: one exercise per pattern, then shrink to the minutes.
function compounds(ctx, split, floor) {
  return split.map(({ key, kind, patterns }, i) => {
    const items = [], taken = new Set();
    for (const pattern of patterns) {
      let e = null;
      for (const p of [pattern, FALLBACK[pattern]].filter(Boolean)) {
        e = pick(ctx, ctx.byPattern.get(p) || [], 'pattern:' + pattern, LEAD[pattern], taken);
        if (e) break;
      }
      if (!e) { ctx.missing.add('no-exercise:' + pattern); continue; }
      taken.add(e.id);
      remember(ctx, 'pattern:' + pattern, e.id);
      // The single-set run (§9) starts every slot at one set; the fill gives sets back where minutes allow.
      items.push(itemFor(ctx, e, floor === 1 ? 1 : ctx.dose.sets, 'pattern:' + pattern));
    }
    shrink(ctx, items, floor);
    return { key, kind, day: WEEKDAYS[split.length][i], items };
  });
}

function shrink(ctx, items, floor) {
  const over = () => minutesOf(items, ctx.dose) > ctx.minutes + GRACE;
  while (over() && items.some(i => i.sets > floor)) for (const i of items) if (i.sets > floor) i.sets--;
  const core = items.findIndex(i => i.why === 'pattern:core');
  if (over() && core >= 0 && items.length > MIN_EXERCISES) items.splice(core, 1);
  while (over() && items.length > MIN_EXERCISES) items.pop();
}

function context(input, pool, floor) {
  const prefs = preferredLines(input.planId);
  const ctx = {
    dose: input.dose, minutes: input.minutes, floor,
    // With a limitation ticked, no exercise goes past the gentle dose's sets (§3: only ever gentler).
    cap: input.caution ? Math.max(1, input.dose.sets) : input.goal === 'strength' ? 6 : 5,
    used: new Map(), missing: new Set(), byId: new Map(pool.map(e => [e.id, e])),
    prefIndex: new Map(prefs.map((p, i) => [p.id, i])), byPattern: new Map(), byMuscle: new Map(),
  };
  for (const e of usable(input, pool)) {
    if (!ctx.byPattern.has(e.pattern)) ctx.byPattern.set(e.pattern, []);
    ctx.byPattern.get(e.pattern).push(e);
    // A muscle slot takes an isolation exercise with the muscle as primary, else a compound with it as primary.
    for (const [m, w] of Object.entries(e.mu)) if (w >= 1) {
      if (!ctx.byMuscle.has(m)) ctx.byMuscle.set(m, [[], []]);
      ctx.byMuscle.get(m)[e.pattern === 'isolation' ? 0 : 1].push(e);
    }
  }
  return ctx;
}

/** Each target muscle's [low, high]: the person's own where it is a usable range, else the default. */
export function targetsFor(targets) {
  const out = {};
  for (const m of TARGET_MUSCLES) {
    const t = targets && targets[m];
    const ok = Array.isArray(t) && t.length === 2 && t.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0) && t[0] <= t[1];
    out[m] = ok ? [t[0], t[1]] : [...TARGETS[m]];
  }
  return out;
}

const round1 = n => Math.round(n * 10) / 10;

/** Per target muscle: { sets (hard-set credit, to 0.1), days (days at one full set or more), low, goal (middle of range) }. */
export function coverageOf(sessions, targets, pool = POOL) {
  const byId = pool === POOL ? POOL_BY_ID : new Map(pool.map(e => [e.id, e]));
  const out = {};
  for (const m of TARGET_MUSCLES) {
    const [low, high] = targets[m] || TARGETS[m];
    let sets = 0, days = 0;
    for (const s of sessions) {
      const day = creditOn(s.items, m, byId);
      sets += day;
      if (day >= TRAINED) days++;
    }
    out[m] = { sets: round1(sets), days, low, goal: (low + high) / 2 };
  }
  return out;
}
const POOL_BY_ID = new Map(POOL.map(e => [e.id, e]));
const creditOn = (items, m, byId) => items.reduce((n, i) => n + i.sets * ((byId.get(i.id) || { mu: {} }).mu[m] || 0), 0);
const creditOf = (ctx, sessions, m) => sessions.reduce((n, s) => n + creditOn(s.items, m, ctx.byId), 0);
const left = (ctx, s) => ctx.minutes + GRACE - minutesOf(s.items, ctx.dose);
// Sessions with the most minutes left first; ties keep the week's order.
const roomiest = (ctx, sessions) => sessions.map((s, i) => [left(ctx, s), i, s]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(x => x[2]);

// A new exercise for muscle `m` on session `s`, if one exists and fits. Returns whether it was added.
function addFor(ctx, s, m, maxCredit) {
  const taken = new Set(s.items.map(i => i.id));
  const [iso, comp] = ctx.byMuscle.get(m) || [[], []];
  const e = pick(ctx, iso, 'muscle:' + m, m, taken) || pick(ctx, comp, 'muscle:' + m, m, taken);
  if (!e) return false;
  const item = itemFor(ctx, e, ctx.floor, 'muscle:' + m);
  if (maxCredit !== undefined && item.sets * e.mu[m] > maxCredit + 1e-9) return false;
  s.items.push(item);
  if (left(ctx, s) < 0) { s.items.pop(); return false; }
  remember(ctx, 'muscle:' + m, e.id);
  return true;
}

// §5.4 step 1: every muscle with a floor on at least two days.
function frequency(ctx, sessions, targets) {
  if (sessions.length < 2) return;
  for (const m of TARGET_MUSCLES) {
    if (targets[m][0] <= 0) continue;
    for (;;) {
      const days = sessions.filter(s => creditOn(s.items, m, ctx.byId) >= TRAINED).length;
      if (days >= 2) break;
      const open = roomiest(ctx, sessions.filter(s => creditOn(s.items, m, ctx.byId) < TRAINED));
      if (!open.some(s => addFor(ctx, s, m))) break;
    }
  }
}

// §9, single-set run only: before anything else, each muscle under one hard set gets an exercise
// of its own, the lowest first, on the session with the most minutes left.
function cover(ctx, sessions, targets) {
  const closed = new Set();
  for (;;) {
    let m = null, best = Infinity;
    for (const k of TARGET_MUSCLES) {
      if (targets[k][0] <= 0 || closed.has(k)) continue;
      const credit = creditOf(ctx, sessions, k);
      if (credit < TRAINED && credit < best) { best = credit; m = k; }
    }
    if (!m) return;
    if (!roomiest(ctx, sessions).some(s => addFor(ctx, s, m))) closed.add(m);
  }
}

// §5.4 steps 2 and 3: serve the muscle furthest below `goalOf(m)` (as a share of it), one set at a
// time, until every muscle is there or nothing more fits. Never past the top of a range.
function fill(ctx, sessions, targets, goalOf) {
  const closed = new Set();
  for (;;) {
    let m = null, best = Infinity;
    for (const k of TARGET_MUSCLES) {
      const goal = goalOf(targets[k]);
      if (goal <= 0 || closed.has(k)) continue;
      const credit = creditOf(ctx, sessions, k);
      if (credit >= goal - 1e-9) continue;
      if (credit / goal < best) { best = credit / goal; m = k; }
    }
    if (!m) return;
    const room = targets[m][1] - creditOf(ctx, sessions, m);
    let done = false;
    for (const s of roomiest(ctx, sessions)) {
      const item = s.items.find(i => (ctx.byId.get(i.id).mu[m] || 0) >= 1 && i.sets < ctx.cap);
      if (item && ctx.byId.get(item.id).mu[m] <= room + 1e-9) {
        item.sets++;
        if (left(ctx, s) >= 0) { done = true; break; }
        item.sets--;
      }
      if (addFor(ctx, s, m, room)) { done = true; break; }
    }
    if (!done) closed.add(m);
  }
}

function build(input, pool, floor) {
  const ctx = context(input, pool, floor);
  const targets = targetsFor(input.targets);
  const sessions = compounds(ctx, SPLITS[input.days], floor);
  if (floor === 1) cover(ctx, sessions, targets);
  frequency(ctx, sessions, targets);
  fill(ctx, sessions, targets, ([low]) => low);
  // Toward the middle of each range only without a limitation: with one, the lows are enough.
  if (!input.caution) fill(ctx, sessions, targets, ([low, high]) => (low + high) / 2);
  const coverage = coverageOf(sessions, targets, pool);
  const floored = TARGET_MUSCLES.filter(m => targets[m][0] > 0);
  // "At zero" is under one hard set: what the user asked every muscle to get (§9).
  const zeros = floored.filter(m => coverage[m].sets < TRAINED).length;
  const share = Math.min(1, ...floored.map(m => Math.min(1, coverage[m].sets / targets[m][0])));
  return { sessions, ctx, coverage, floored, zeros, share: round2(share) };
}
const round2 = n => Math.round(n * 100) / 100;

// §9: with two sets as the floor first; if that leaves a muscle at zero, one set as the floor, kept
// only when it leaves fewer muscles at zero.
function bestBuild(input, pool) {
  const two = build(input, pool, 2);
  if (!two.zeros) return two;
  const one = build(input, pool, 1);
  return one.zeros < two.zeros ? { ...one, single: true } : two;
}

const SPLIT_CODE = { 2: 'gen-split-full', 3: 'gen-split-full', 4: 'gen-split-upper-lower', 5: 'gen-split-ppl' };

/** The plan for `input` (§5.1), from `pool` (the generated POOL unless a test passes its own). */
export function generatePlan(input, pool = POOL) {
  const b = bestBuild(input, pool);
  const why = [SPLIT_CODE[input.days], b.share === 1 ? 'gen-floors-met' : 'gen-floors-scaled'];
  if (input.days >= 2 && b.floored.every(m => b.coverage[m].days >= 2)) why.push('gen-twice-weekly');
  if (b.single) why.push('gen-single-sets');
  why.push(...b.ctx.missing);
  return {
    sessions: b.sessions,
    dose: { ...input.dose },
    minutes: Math.max(...b.sessions.map(s => minutesOf(s.items, input.dose))),
    coverage: b.coverage,
    share: b.share,
    short: b.floored.filter(m => b.coverage[m].sets < b.coverage[m].low).map(m => ({ muscle: m, sets: b.coverage[m].sets, low: b.coverage[m].low })),
    extra: b.share < 1 ? extraFor(input, pool) : null,
    why,
  };
}

// §5.9: the smallest longer session, and separately the fewest more days up to the cap, at which
// every floor is met.
function extraFor(input, pool) {
  const minutes = MINUTE_STEPS.find(n => n > input.minutes && bestBuild({ ...input, minutes: n }, pool).share === 1) ?? null;
  let days = null;
  for (let d = input.days + 1; d <= Math.min(input.maxDays, 5); d++) {
    if (bestBuild({ ...input, days: d }, pool).share === 1) { days = d; break; }
  }
  return minutes === null && days === null ? null : { minutes, days };
}
