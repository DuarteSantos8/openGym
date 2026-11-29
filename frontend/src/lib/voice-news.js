// Picks which facts the voice says at a workout's start and finish, and keeps the list of what it said.
export const RARITY = {
  milestone: 100, records: 80, weekVsSamePoint: 60, weekTotal: 50, trend4w: 40,
  streak: 30, todayVsUsual: 25, weekLeft: 20, weekCount: 10,
};

const FRESH_WORKOUTS = 3;
const STALE_FACTOR = 0.3;
const SAID_CAP = 30;
const EVENTS = ['records', 'milestone'];
// A fact that already says another's number: "3 workouts this week, 2 at this point last week" is the week count too.
const COVERS = { weekCount: ['weekVsSamePoint', 'planToday'] };

// The facts that close a recap, after the ranked ones and outside the word budget: week done, then what comes next.
export const closing = (f) => f.kind === 'planNext' || (f.kind === 'weekLeft' && !f.vals?.left);

// said: [{ kind, at }], newest first. A workout's start and finish share one `at`.
// `at`: the workout being spoken for; a kind already said at this `at` (its start) is not said again at its finish.
export function rankFacts(facts, said, { max, at }) {
  // This workout's own `at` is left out: its start is not a past workout, so the cool-down looks back at real ones.
  const recentAts = [...new Set(said.filter((s) => s.at !== at).map((s) => s.at))].sort((a, b) => b - a).slice(0, FRESH_WORKOUTS);
  const recent = new Set(said.filter((s) => recentAts.includes(s.at)).map((s) => s.kind));
  const score = (f) => (RARITY[f.kind] ?? 0) * (recent.has(f.kind) ? STALE_FACTOR : 1);
  // Cool-down: a kind said in each of the last 3 workouts is left out, so a start may be only the greeting. Events (records, milestone) are exempt.
  const cooled = (k) => !EVENTS.includes(k) && recentAts.length === FRESH_WORKOUTS && recentAts.every((a) => said.some((s) => s.at === a && s.kind === k));
  // The plan lines are never ranked or cooled: the greeting and today's place in the week lead, "week done" and what comes next close.
  const head = facts.filter((f) => f.kind === 'dayPart' || f.kind === 'planToday');
  const tail = [...facts.filter((f) => f.kind === 'weekLeft' && closing(f)), ...facts.filter((f) => f.kind === 'planNext')];
  const ranked = facts.filter((f) => !head.includes(f) && !tail.includes(f) && !cooled(f.kind) && !said.some((s) => s.at === at && [f.kind, ...(COVERS[f.kind] || [])].includes(s.kind))).sort((a, b) => score(b) - score(a));
  // Covered only by a fact that is said: one cut by `max` covers nothing.
  const picked = [];
  for (const f of ranked) if (picked.length < max && !(COVERS[f.kind] || []).some((k) => [...head, ...picked].some((g) => g.kind === k))) picked.push(f);
  return [...head, ...picked, ...tail];
}

export function noteSaid(said, kinds, at) {
  // A workout where nothing was said still counts as a workout for the cool-down.
  return [...(kinds.length ? kinds : ['none']).map((kind) => ({ kind, at })), ...said].slice(0, SAID_CAP);
}
