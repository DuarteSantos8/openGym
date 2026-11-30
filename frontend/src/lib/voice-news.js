import { CLOSERS } from './voice-styles.js';
// Picks which facts the voice says at a workout's start and finish, and keeps the list of what it said.
export const RARITY = {
  milestone: 100, records: 80, weekVsSamePoint: 60, weekTotal: 50, trend4w: 40,
  streak: 30, todayVsUsual: 25, weekLeft: 20, weekCount: 10,
};

const FRESH_WORKOUTS = 3;
const STALE_FACTOR = 0.3;
const SAID_CAP = 30;
const EVENTS = ['records', 'milestone'];
const TREND_DAYS = 14;
const DAY = 86400000;
// The calendar day of a timestamp, as a number: a window counted in days never moves with the hour or a clock change.
const dayNo = (ms) => { const d = new Date(ms); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };
// A fact that already says another's number: "3 workouts this week, 2 at this point last week" is the week count too.
const COVERS = { weekCount: ['weekVsSamePoint', 'planToday'], weekTotal: ['weekVsSamePoint'], weekVsSamePoint: ['weekTotal'] };

// The facts that close a recap, after the ranked ones and outside the word budget: week done, then what comes next.
export const closing = (f) => f.kind === 'planNext' || (f.kind === 'weekLeft' && !f.vals?.left);

// R98 (trainer mode): a finish reads at most one counter, the best ranked; the others are not said, so they are not noted either.
const COUNTERS = ['streak', 'weekCount', 'weekLeft', 'weekVsSamePoint', 'weekTotal'];
export function oneCounter(facts, said, { at }) {
  const best = rankFacts(facts, said, { max: facts.length, at }).find((f) => COUNTERS.includes(f.kind) && !closing(f));
  return facts.filter((f) => !COUNTERS.includes(f.kind) || closing(f) || f.kind === best?.kind); // by kind: the ranker may hand back a rewritten copy
}

// R98: style plain's closer in trainer mode. Never one used in the last two workouts (the said list's own 'closer' rows, whatever
// closer they hold), else the one used longest ago, so each shows in at most 2 of any 5 workouts.
export const CLOSER_ROTATION = [CLOSERS.plain, 'Well done today.', 'Nice work today.'];
export function pickCloser(said, at) {
  const used = said.filter((s) => s.kind === 'closer' && s.at !== at); // newest first
  const lastTwo = used.slice(0, 2).map((s) => s.n);
  const age = (c) => { const i = used.findIndex((s) => s.n === c); return i < 0 ? Infinity : i; };
  return CLOSER_ROTATION.filter((c) => !lastTwo.includes(c)).sort((a, b) => age(b) - age(a))[0];
}

// said: [{ kind, at }], newest first. A workout's start and finish share one `at`. A trend row also holds the lift
// and the number said ({ id, n }), a milestone row what it was ({ what, n }): those are matched by subject, not by kind.
// `at`: the workout being spoken for; a kind already said at this `at` (its start) is not said again at its finish.
export function rankFacts(facts, said, { max, at }) {
  // This workout's own `at` is left out: its start is not a past workout, so the cool-down looks back at real ones.
  const recentAts = [...new Set(said.filter((s) => s.at !== at).map((s) => s.at))].sort((a, b) => b - a).slice(0, FRESH_WORKOUTS);
  const recent = new Set(said.filter((s) => recentAts.includes(s.at)).map((s) => s.kind));
  const score = (f) => (RARITY[f.kind] ?? 0) * (recent.has(f.kind) ? STALE_FACTOR : 1);
  // Cool-down: a kind said in each of the last 3 workouts is left out, so a start may be only the greeting. Events (records, milestone) are exempt.
  const cooled = (k) => !EVENTS.includes(k) && k !== 'trend4w' && recentAts.length === FRESH_WORKOUTS && recentAts.every((a) => said.some((s) => s.at === a && s.kind === k));
  // The plan lines are never ranked or cooled: the greeting and today's place in the week lead, "week done" and what comes next close.
  const head = facts.filter((f) => f.kind === 'dayPart' || f.kind === 'planToday');
  const tail = [...facts.filter((f) => f.kind === 'weekLeft' && closing(f)), ...facts.filter((f) => f.kind === 'planNext')];
  // A trend is left out while its lift's same number was said within two weeks (R43); a milestone is the same only with the same what and n (R45).
  const heard = (f) => f.kind === 'trend4w'
    ? said.some((s) => s.kind === f.kind && s.id === f.vals.id && s.n === f.vals.n && s.at <= at && dayNo(at) - dayNo(s.at) <= TREND_DAYS)
    : f.kind === 'milestone'
      ? said.some((s) => s.at === at && s.kind === f.kind && s.what === f.vals.what && s.n === f.vals.n)
      : said.some((s) => s.at === at && [f.kind, ...(COVERS[f.kind] || [])].includes(s.kind));
  const ranked = facts.filter((f) => !head.includes(f) && !tail.includes(f) && !cooled(f.kind) && !heard(f)).sort((a, b) => score(b) - score(a));
  // Covered only by a fact that is said: one cut by `max` covers nothing.
  const picked = [];
  for (const f of ranked) if (picked.length < max && !(COVERS[f.kind] || []).some((k) => [...head, ...picked].some((g) => g.kind === k))) picked.push(f);
  // The start already said this week's count: the finish says only last week's (R63).
  const countSaid = said.some((s) => s.at === at && s.kind === 'planToday');
  return [...head, ...picked.map((f) => (f.kind === 'weekVsSamePoint' && countSaid ? { ...f, vals: { ...f.vals, beforeOnly: true } } : f)), ...tail];
}

// `used`: the facts that were said (or bare kinds). A trend keeps its lift and number, a milestone its rung.
export function noteSaid(said, used, at) {
  const row = (u) => {
    if (typeof u === 'string') return { kind: u, at };
    const v = u.vals || {};
    return { kind: u.kind, ...(u.kind === 'trend4w' ? { id: v.id, n: v.n } : u.kind === 'closer' ? { n: v.n } : u.kind === 'milestone' ? { what: v.what, n: v.n } : {}), at };
  };
  // A workout where nothing was said still counts as a workout for the cool-down.
  return [...(used.length ? used : ['none']).map(row), ...said].slice(0, SAID_CAP);
}
