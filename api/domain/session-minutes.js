/* How long a session takes, and which weekdays a week of sessions falls on. Shared by "Find my
 * plan" (frontend/src/lib/planner.js) and the plan generator (plan-generator.js); it lives here
 * because the app may import api/domain/ and the api may not import the app. */

// Weekdays as DAYN indexes (1 Monday … 6 Saturday), with a rest day wherever the count allows.
export const WEEKDAYS = Object.freeze({ 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 5, 6] });

// What the estimate assumes between sets when nothing else is said, in seconds.
export const DEFAULT_REST = 90;
// What the estimate assumes between sets for a starter plan used as written.
const WRITTEN_REST = { '5x5': 180 };
export const writtenRestFor = id => WRITTEN_REST[id] || DEFAULT_REST;

const WORK_SEC = 40, SETUP_SEC = 60, WARMUP_SEC = 300;
const isTimed = line => line[3] === 'time';

/** Roughly how long a session takes, in minutes: the sets, the rests, moving between exercises and a warm-up.
 *  `list` is [id, sets, reps] or [id, sets, seconds, 'time'] lines. `next`, the rest into the next
 *  exercise (Settings, S.nextRestSec), takes the place of the last rest of each exercise another
 *  follows; it defaults to `rest`. `end`, the rest after the final set, defaults to `rest` too, as
 *  this estimate always had it; the Coach draft passes 0, since a workout starts no timer there. */
export function sessionMinutes(list, rest = DEFAULT_REST, next = rest, end = rest) {
  let sec = WARMUP_SEC;
  list.forEach((line, i) => {
    sec += line[1] * ((isTimed(line) ? line[2] : WORK_SEC) + rest) + SETUP_SEC;
    sec += (i < list.length - 1 ? next : end) - rest;
  });
  return Math.round(sec / 60);
}
