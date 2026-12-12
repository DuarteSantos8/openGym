/* Where a running programme stands: which week of the block, and for one whose weeks move on by
 * the sessions it asks for, what is still owed this week.
 *
 * THE CANONICAL ENGINE (B10). The app (frontend/src/lib/programmes.js programmeStatus) and the
 * Coach (api/coach/core/programme-week.js) both call this file, so the rule has one
 * implementation, not two that can drift. It lives in coach/core because that is the folder every
 * build already shares with the frontend (see core/streak.js). Pure: no node or DOM imports.
 *
 * Three ways a programme's weeks move on:
 *   'calendar'      the calendar week (every programme before R7)
 *   'sessions'      any N sessions: a week ends once the sessions it asks for are done (R7)
 *   'sessions_each' each scheduled routine: a week ends only when every routine its schedule holds
 *                   has been done as often as the schedule asks for it (B10). Repeats of one
 *                   routine cover only that routine's own slots; a surplus never stands in for
 *                   another routine, and a workout is never counted twice.
 *
 * Read-only and pure: dates are calendar dates (YYYY-MM-DD), so the arithmetic is done at noon
 * UTC and a clock change cannot move a day. `today` is the caller's date. */
const REST = 'rest';
const MAX_WEEKS = 16;
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const count = v => Math.max(0, Math.round(Number(v)) || 0);

const noon = iso => Date.parse(iso + 'T12:00:00Z');
const isoAt = ms => new Date(ms).toISOString().slice(0, 10);
// The first day of the week `iso` is in, for a week that starts on weekday `ws` (getDay index).
const weekKey = (iso, ws) => { const t = noon(iso); return isoAt(t - ((new Date(t).getUTCDay() - ws + 7) % 7) * 86400000); };
const weeksBetween = (a, b, ws) => Math.round((noon(weekKey(b, ws)) - noon(weekKey(a, ws))) / (7 * 86400000));

/** How a programme's weeks move on. A value a newer app wrote is kept on the programme but is
 *  read as the calendar, so an older reader never has to understand it. */
export const advanceOf = p => (p?.advance === 'sessions' ? 'sessions' : p?.advance === 'sessions_each' ? 'sessions_each' : 'calendar');

/** Whether a programme's weeks move on by the sessions it asks for, whichever way. */
export const isSessionsAdvance = advance => advance === 'sessions' || advance === 'sessions_each';

/** The schedule a programme runs by, as the app normalises it: a loop when it has a session, else
 *  weekdays; every slot in a stable order, rest days included. */
export function slotsOf(p) {
  const seq = Array.isArray(p?.sequence) ? p.sequence.filter(x => typeof x === 'string' && x) : [];
  if (seq.some(x => x !== REST)) return seq;
  const days = {};
  if (isMap(p?.days)) {
    for (const d of [0, 1, 2, 3, 4, 5, 6]) {
      const ids = [].concat(p.days[d] ?? []).filter(x => typeof x === 'string' && x);
      if (ids.length) days[d] = ids;
    }
  }
  return Object.keys(days).sort().flatMap(d => days[d]);
}

/** What one week of `p` asks for, per routine: every scheduled slot whose routine still exists,
 *  repeats kept (A on Monday and Wednesday asks for two). A Map in schedule order. */
export function requirementsOf(p, have) {
  const need = new Map();
  for (const id of slotsOf(p)) {
    if (id === REST || !have.has(id)) continue;
    need.set(id, (need.get(id) || 0) + 1);
  }
  return need;
}

/** The sessions a week asks for in total: what sessionsPerWeek counted before B10. */
export const sessionsPerWeekOf = (p, have) => [...requirementsOf(p, have).values()].reduce((n, v) => n + v, 0);

const routinesIn = w => (Array.isArray(w?.routineIds) ? w.routineIds : (w?.routineId ? [w.routineId] : []));

/** The workouts that count from `from` (`{ d, ts? }`: on day `d` only from the moment `ts`) up to
 *  and including `to`, and before `before` when given, each with the programme's own routines in
 *  it once each. In a stable chronological order: by day, then by the moment it started, then by
 *  the order of the log, so the same records always read the same way. */
function countingWorkouts(workouts, ids, from, to, before) {
  const out = [];
  const list = Array.isArray(workouts) ? workouts : [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    const d = w?.d;
    if (!isISO(d) || d < from.d || d > to || (before && d >= before)) continue;
    if (d === from.d && Number.isFinite(from.ts) && Number.isFinite(w.start) && w.start < from.ts) continue;
    const rids = [...new Set(routinesIn(w).filter(id => ids.has(id)))];
    if (rids.length) out.push({ d, start: Number.isFinite(w.start) ? w.start : -Infinity, i, rids });
  }
  return out.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.start === b.start ? a.i - b.i : a.start < b.start ? -1 : 1));
}

/**
 * Where the running programme `p` stands on `today`: `{ week (1-based, capped at the block),
 * weeks, done, paused, advance, sessions?, again? }`. Null with nothing running, with a run that
 * is not this programme's, or without a date.
 *
 * By sessions `sessions` is `{ done, of }`: this week's, done so far of asked for. By each
 * scheduled routine it is `{ done, of, credited, remaining }` as well: what this week has been
 * credited per routine, and what it still owes (`[{ id, need }]`, schedule order).
 */
export function programmeProgress(S, p, run, today) {
  if (!isMap(run) || !isISO(run.startedOn) || !isISO(today)) return null;
  if (!isMap(p) || typeof p.id !== 'string' || !p.id || run.id !== p.id) return null;
  const ws = S?.weekStart === 0 ? 0 : 1;
  const paused = isISO(run.pausedOn);
  const at = paused && run.pausedOn < today ? run.pausedOn : today;
  const advance = advanceOf(p);
  const f = run.from;
  const mark = isMap(f) && isISO(f.d) ? { week: Math.max(1, count(f.week)), n: count(f.n), d: f.d, ...(Number.isFinite(f.ts) ? { ts: f.ts } : {}), ...(isMap(f.r) ? { r: f.r } : {}) } : null;
  const weeks = Math.max(1, Math.min(MAX_WEEKS, Array.isArray(p.weeks) ? p.weeks.length : 0));
  let week, sessions = null, again = false;
  if (isSessionsAdvance(advance)) {
    const have = new Set((Array.isArray(S?.routines) ? S.routines : []).map(r => r?.id).filter(Boolean));
    const need = requirementsOf(p, have);
    const of = [...need.values()].reduce((n, v) => n + v, 0);
    const from = mark || { week: 1, n: 0, d: run.startedOn };
    const list = countingWorkouts(S?.workouts, new Set(need.keys()), from, at, paused ? run.pausedOn : null);
    if (advance === 'sessions') {
      // Any N sessions: the count is read from the log, the mark keeps what was already done.
      const n = from.n + list.reduce((sum, w) => sum + w.rids.length, 0);
      const asked = Math.max(1, of);
      week = from.week + Math.floor(n / asked);
      sessions = { done: n % asked, of: asked };
    } else {
      // Each scheduled routine: a week ends only when every requirement is met. Credits are
      // capped at a routine's own requirement, a surplus never crosses to another routine, and a
      // workout is never reused for the next week.
      let left = new Map(need);
      let credited = {};
      let done = 0;
      const owed = () => [...left.values()].reduce((n, v) => n + v, 0);
      const credit = (rid, cap) => {
        const have = left.get(rid) || 0;
        const use = Math.min(have, cap);
        if (use <= 0) return;
        left.set(rid, have - use);
        credited[rid] = (credited[rid] || 0) + use;
        done += use;
      };
      const closeWeek = () => { left = new Map(need); credited = {}; done = 0; };
      let closed = 0;
      for (const [rid, c] of Object.entries(from.r || {})) credit(rid, count(c));
      if (of > 0 && owed() === 0) { closed++; closeWeek(); }
      for (const w of list) {
        for (const rid of w.rids) credit(rid, 1);
        if (of > 0 && owed() === 0) { closed++; closeWeek(); }
      }
      week = from.week + closed;
      sessions = {
        done, of,
        credited,
        remaining: [...need.keys()].filter(id => (left.get(id) || 0) > 0).map(id => ({ id, need: left.get(id) })),
      };
    }
  } else if (mark) {
    const since = weeksBetween(mark.d, at, ws);
    week = mark.week + Math.max(0, since);
    again = since < 0;
  } else {
    week = Math.max(1, weeksBetween(run.startedOn, at, ws) + 1);
  }
  const done = week > weeks;
  return {
    week: Math.min(week, weeks), weeks, done, paused, advance,
    ...(sessions && !done ? { sessions } : {}),
    ...(again && !done ? { again: true } : {}),
  };
}
