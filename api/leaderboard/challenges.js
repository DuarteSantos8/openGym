/* Challenges on the leaderboard (docs/LEADERBOARD.md): someone on the board names a goal and the
 * days it runs ("December: most workouts", "Bench press: biggest gain"), others join, and the
 * standings come from the same numbers as the board (metrics.js windowRow) over exactly those
 * days. Pure: validation and standings, no node imports. */
import { addDays, daysBetween } from '../trainers/projections.js';

export const CHALLENGE_METRICS = ['workouts', 'activeDays', 'volumeKg', 'minutes', 'prs', 'progress', 'lift'];
const MAX_DAYS = 366;
// How far back a challenge may start: a month, so "this month" can be made on the 20th.
const MAX_BACK_DAYS = 31;
const TITLE_MAX = 60;

// A real calendar day: 2027-02-30 parses (as March 2) but does not come back as itself.
const isISO = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T12:00:00Z'))
  && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, n) : '');

export class ChallengeError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** A new challenge from a request body, or a ChallengeError saying what is wrong with it. */
export function parseChallenge(body, today) {
  const title = clean(body?.title, TITLE_MAX);
  if (!title) throw new ChallengeError('a challenge needs a title', 'title');
  const metric = body?.metric;
  if (!CHALLENGE_METRICS.includes(metric)) throw new ChallengeError('unknown metric', 'metric');
  const ex = metric === 'lift' ? clean(body?.ex, 64) : null;
  if (metric === 'lift' && !/^[A-Za-z0-9_-]{1,64}$/.test(ex || '')) throw new ChallengeError('a lift challenge needs an exercise', 'ex');
  const { start, end } = body || {};
  if (!isISO(start) || !isISO(end) || end < start) throw new ChallengeError('start and end must be days, end not before start', 'dates');
  if (end < today) throw new ChallengeError('that challenge would be over already', 'dates');
  if (start < addDays(today, -MAX_BACK_DAYS)) throw new ChallengeError('a challenge can start at most a month ago', 'dates');
  if (daysBetween(start, end) + 1 > MAX_DAYS) throw new ChallengeError('a challenge runs a year at most', 'dates');
  return { title, metric, ex, start, end };
}

export const statusOf = (c, today) => (today < c.start ? 'upcoming' : today > c.end ? 'done' : 'live');

/** One member's score: the metric over the challenge's days; for a lift, its e1RM gain in percent. */
export function scoreOf(c, row) {
  if (!row) return null;
  if (c.metric === 'lift') return row.lifts?.find(l => l.id === c.ex)?.pct ?? null;
  const v = row[c.metric];
  return typeof v === 'number' ? v : null;
}

/** Members ranked highest first; equal scores share a rank, no score last and unranked.
 *  `rows` maps uid → { name, row } for members still on the board. */
export function standings(c, rows) {
  const list = (c.members || []).filter(uid => rows.has(uid)).map(uid => ({ id: uid, name: rows.get(uid).name, value: scoreOf(c, rows.get(uid).row) }));
  list.sort((a, b) => (a.value == null ? (b.value == null ? 0 : 1) : b.value == null ? -1 : b.value - a.value || a.name.localeCompare(b.name)));
  return list.map((x, i) => ({ ...x, rank: x.value == null ? 0 : list.findIndex(y => y.value === x.value) + 1 }));
}
