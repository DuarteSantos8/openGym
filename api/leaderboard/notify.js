/* The leaderboard's notifications (docs/LEADERBOARD.md), decided here and sent by server.js:
 *
 *   passed   "Jelena passed you this week": someone moved above you in this week's workouts.
 *            Once per pair per week, and only between two people who both trained this week.
 *   weekly   Monday from 09:00 (server clock): where you ended last week. Once per week.
 *   kudos    someone clapped for one of your records (sent straight from the route).
 *
 * Each kind has its own switch per profile (users[].leaderboardPush, every one on until switched
 * off). Pure: the tick takes the state and the numbers, and returns the new state and the pushes. */
import { addDays } from '../trainers/projections.js';

export const PUSH_KINDS = ['passed', 'weekly', 'kudos'];
export const WEEKLY_HOUR = 9;

const weekday = d => new Date(Date.parse(d + 'T12:00:00Z')).getUTCDay();
/** The Monday of the week a day falls in: the board's weeks are the same for everyone. */
export const weekKeyOf = d => addDays(d, -((weekday(d) + 6) % 7));

/** { uid: rank } by workouts, highest first; ties share a rank; nobody without a workout is ranked. */
export function weekRanks(rows) {
  const list = rows.filter(r => r.workouts > 0).sort((a, b) => b.workouts - a.workouts);
  return Object.fromEntries(list.map(r => [r.id, list.findIndex(x => x.workouts === r.workouts) + 1]));
}

/** [mover, passed] for everyone who was not above someone last tick and is now strictly above them. */
export function passedPairs(prev, next) {
  const out = [];
  for (const [a, ra] of Object.entries(next)) {
    for (const [b, rb] of Object.entries(next)) {
      if (a === b || !(ra < rb)) continue;
      const pa = prev[a], pb = prev[b];
      if (pb == null) continue;                 // b only just started this week: nothing to lose
      if (pa == null || pa >= pb) out.push([a, b]);
    }
  }
  return out;
}

export const wantsPush = (user, kind) => user?.leaderboardPush?.[kind] !== false;

/**
 * One tick. `members` are the users on the board ({ id, name, leaderboardPush }); `thisWeek` and
 * `lastWeek` are rows ({ id, workouts }) for the current and the previous week; `now` gives the
 * server's day and hour. Returns { state, pushes: [{ to, kind, args }] }.
 */
export function tick(state, { members, thisWeek, lastWeek, today, hour }) {
  const week = weekKeyOf(today);
  const fresh = state?.week === week;
  const prevRanks = fresh ? state.ranks || {} : {};
  const passed = new Set(fresh ? state.passed || [] : []);
  const weekly = { ...(state?.weekly || {}) };
  const byId = new Map(members.map(m => [m.id, m]));
  const ranks = weekRanks(thisWeek);
  const pushes = [];

  for (const [a, b] of passedPairs(prevRanks, ranks)) {
    const key = a + '>' + b;
    if (passed.has(key)) continue;
    passed.add(key);
    if (wantsPush(byId.get(b), 'passed')) pushes.push({ to: b, kind: 'passed', args: { name: byId.get(a)?.name || '' } });
  }

  // Monday morning: where everyone ended last week.
  if (weekday(today) === 1 && hour >= WEEKLY_HOUR) {
    const last = weekRanks(lastWeek);
    const ranked = Object.keys(last).length;
    for (const m of members) {
      if (weekly[m.id] === week) continue;
      weekly[m.id] = week;
      const row = lastWeek.find(r => r.id === m.id);
      if (!last[m.id] || !wantsPush(m, 'weekly')) continue;
      pushes.push({ to: m.id, kind: 'weekly', args: { rank: last[m.id], of: ranked, workouts: row?.workouts || 0 } });
    }
  }
  // Only the people still on the board are remembered.
  for (const uid of Object.keys(weekly)) if (!byId.has(uid)) delete weekly[uid];
  return { state: { week, ranks, passed: [...passed], weekly }, pushes };
}

/** The push itself, in plain English (the server has no copy of the app's translations). */
export function pushFor(kind, args) {
  if (kind === 'passed') return { title: 'Leaderboard', body: `${args.name} passed you this week. Your move 💪`, tag: 'leaderboard-passed', url: '#/leaderboard' };
  if (kind === 'weekly') return { title: 'Last week on the leaderboard', body: `#${args.rank} of ${args.of}, with ${args.workouts} workout${args.workouts === 1 ? '' : 's'}.`, tag: 'leaderboard-weekly', url: '#/leaderboard' };
  if (kind === 'kudos') return { title: 'Leaderboard', body: `${args.name} gave you kudos for a record 👏`, tag: 'leaderboard-kudos', url: '#/leaderboard' };
  return null;
}
