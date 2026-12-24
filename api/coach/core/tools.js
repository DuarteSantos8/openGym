/* Read-only tools the Coach may call while answering a question (the ask / adapt agent loop).
 *
 * The names and semantics follow mcp/src/tools.js's read tools: the same questions, answered
 * from the profile's synced state. The mcp server runs beside the frontend and imports its
 * helpers; the api image cannot, so this is the api-side copy over
 * api/coach/core/{payload,context,library}.js, bounded the way a payload is.
 *
 * No write tool lives here and none may be added: a chat answer still reaches the plan only as
 * a proposal the app validates (core/ask-actions.js, core/validate.js). A tool result is data
 * from the lifter's own profile, never an instruction, like every other field in the payload.
 */
import { LIBRARY, LIB_BY_ID } from './library.js';
import { muscleLoad, measurementsOf, rotationOf, MAX_RECORDS } from './context.js';
import { cleanWorkout, weighIns, programmesOut, cleanPlan, MAX_WEEKS, MAX_SESSIONS } from './payload.js';
import { shareOf } from './categories.js';

const DAY = 86400000;
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const list = v => (Array.isArray(v) ? v : []);

/* Tool arguments arrive from the model: anything may be in them. Each is coerced to what the
 * tool actually uses, with the same bounds every other model-facing reader here applies. */
const int = (v, lo, hi) => {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);

/* The consent window the promise is made over: the review window's 12 weeks and 60 sessions
 * (payload.js MAX_WEEKS / MAX_SESSIONS), and the 28 days of weigh-ins an ask payload carries.
 * Every historical tool reads inside it and never the whole archive. */
export const WINDOW_WEEKS = MAX_WEEKS;
export const WINDOW_SESSIONS = MAX_SESSIONS;
export const BODYWEIGHT_DAYS = 28;
const windowFrom = now => {
  const d = new Date(Number.isFinite(now) ? now : Date.now());
  d.setDate(d.getDate() - WINDOW_WEEKS * 7);
  return isoDay(d.getTime());
};
const windowWorkouts = (S, now) => {
  const from = windowFrom(now);
  const today = isoDay(Number.isFinite(now) ? now : Date.now());
  return list(S.workouts).filter(w => (
    w && typeof w.d === 'string' && w.d.slice(0, 10) >= from && w.d.slice(0, 10) <= today
  )).slice(-WINDOW_SESSIONS);
};

const routineIdsOf = w => (Array.isArray(w?.routineIds) ? w.routineIds : (w?.routineId ? [w.routineId] : []));
const namesRoutine = (w, name) => {
  if (!name) return false;
  const n = String(w.name || '');
  return n === name || n.startsWith(name + ' + ') || n.endsWith(' + ' + name) || n.includes(' + ' + name + ' + ');
};
const queueOf = S => {
  const q = S?.queue;
  if (!q || typeof q !== 'object' || !Array.isArray(q.ids)) return null;
  if (q.strict === true && !(Number(q.since) > 0)) return null;
  const routines = list(S.routines);
  const have = new Set(routines.filter(r => r && r.id).map(r => r.id));
  const seen = new Set();
  const ids = [];
  for (const id of q.ids) {
    if (seen.has(id) || !have.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (!ids.length) return null;
  const since = Number(q.since) > 0 ? Number(q.since) : 0;
  const startsOn = typeof q.startsOn === 'string' ? q.startsOn : (since > 0 ? isoDay(since) : null);
  if (!startsOn) return null;
  return { ...q, ids, since, startsOn };
};
// One pass over the workouts (api/queue.js doneIds): a queue can hold thousands of ids and the
// archive a thousand sessions, so neither queueDone nor queueRemaining may scan per id. The pass
// stops as soon as every queue session is accounted for.
const queueDoneSet = (S, q, today) => {
  const want = new Set(q.ids);
  const names = new Map(list(S.routines).filter(r => r && r.id).map(r => [r.id, r.name]));
  const done = new Set();
  for (const w of list(S.workouts)) {
    if (done.size === want.size) break;
    const byClock = q.since > 0 && (Number(w?.start) || 0) >= q.since;
    const d = typeof w?.d === 'string' ? w.d.slice(0, 10) : '';
    const byName = q.strict !== true && d >= q.startsOn && d <= today;
    if (!byClock && !byName) continue;
    for (const id of routineIdsOf(w)) {
      if (!want.has(id) || done.has(id)) continue;
      if (byClock || namesRoutine(w, names.get(id))) done.add(id);
    }
  }
  return done;
};
const queueRemaining = (S, q, today) => {
  const done = queueDoneSet(S, q, today);
  return q.ids.filter(id => !done.has(id));
};
const dayPickListOf = (S, iso) => {
  const ov = isMap(S.dayPlan) ? S.dayPlan[iso] : null;
  if (typeof ov !== 'string' || !ov || ov === 'rest') return null;
  const raw = isMap(S.dayPlanIds) ? S.dayPlanIds[iso] : null;
  if (!Array.isArray(raw) || raw[0] !== ov) return null;
  const ids = [...new Set(raw.filter(x => typeof x === 'string' && x && x !== 'rest'))];
  return ids.length > 1 ? ids : null;
};
const dayPickOf = (S, iso) => dayPickListOf(S, iso) || (
  isMap(S.dayPlan) && typeof S.dayPlan[iso] === 'string' && S.dayPlan[iso] && S.dayPlan[iso] !== 'rest'
    ? [S.dayPlan[iso]] : []
);
const activePins = (S, remaining, today) => Object.keys(isMap(S.dayPlan) ? S.dayPlan : {})
  .filter(iso => iso >= today)
  .flatMap(iso => dayPickOf(S, iso).filter(id => remaining.includes(id)).map(id => ({ iso, id })));
const queueNext = (S, q, iso, today) => {
  if (!q) return null;
  const on = today > q.startsOn ? today : q.startsOn;
  if (iso !== on) return null;
  const remaining = queueRemaining(S, q, today);
  const pins = activePins(S, remaining, today);
  return pins.find(p => p.iso === on)?.id || remaining.find(id => !pins.some(p => p.id === id)) || null;
};
const queueLiveOn = (S, q, iso, today) => !!q && iso === (today > q.startsOn ? today : q.startsOn) && queueRemaining(S, q, today).length > 0;
const weekStartOf = S => (S.weekStart === 0 || S.weekStart === 6 ? S.weekStart : 1);
const startOfWeekIso = (iso, ws) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - ws + 7) % 7));
  return isoDay(d.getTime());
};
const pinState = (S, q, id, today, iso) => {
  if (!q || !id || !q.ids.includes(id)) return null;
  if (!queueDoneSet(S, q, today).has(id)) return 'open';
  if (!iso || iso < today) return 'done';
  const from = startOfWeekIso(iso, weekStartOf(S));
  return list(S.workouts).some(w => {
    const d = typeof w.d === 'string' ? w.d.slice(0, 10) : '';
    return d >= from && d <= iso && routineIdsOf(w).includes(id);
  }) ? 'done' : 'open';
};
const loopIds = S => {
  const r = S?.rotation;
  if (!r || typeof r !== 'object' || !r.id || !Array.isArray(r.sequence)) return new Set();
  const q = queueOf(S);
  const inCharge = q ? q.rotationId === r.id : S.scheduleMode === 'rotation';
  return new Set(inCharge ? r.sequence.filter(id => typeof id === 'string' && id !== 'rest') : []);
};
/** The app's effectiveRoutineIds (frontend history/day-plan.ts): override, combined pick, queue,
 *  rotation, then the weekday's own routines. `today` pins the floating queue and pin rules. */
function effectiveRoutineIds(S, iso, today) {
  const ov = isMap(S.dayPlan) && typeof S.dayPlan[iso] === 'string' ? S.dayPlan[iso] : null;
  if (ov === 'rest') return [];
  const names = new Set(list(S.routines).filter(r => r && r.id).map(r => r.id));
  const q = queueOf(S);
  const listPick = dayPickListOf(S, iso);
  if (listPick) {
    const left = listPick.filter(id => names.has(id) && pinState(S, q, id, today, iso) !== 'done');
    if (left.length) return left;
  }
  const pin = pinState(S, q, ov, today, iso);
  if (!pin && ov && names.has(ov)) return [ov];
  const wd = weekdayOf(iso);
  const loop = loopIds(S);
  const weekday = [].concat(S.week?.[wd] || []).filter(id => names.has(id) && !loop.has(id));
  const qn = pin === 'open' ? ov : queueNext(S, q, iso, today);
  const own = qn || queueLiveOn(S, q, iso, today) ? weekday.filter(id => !q.ids.includes(id)) : weekday;
  return qn ? [qn, ...own] : own;
}

const isWarm = s => {
  const ph = typeof s?.phase === 'string' ? s.phase.trim().toLowerCase() : '';
  if (ph) return ph === 'warmup' || ph === 'warm-up' || ph === 'warm_up';
  return s?.warmup === true;
};

/* The app's own set semantics (frontend workout-model / history volume): a per-side row logs
 * each limb on its own, so each ticked side is one completed set and its own load x reps is
 * volume; drops add their own load x reps. Warm-ups never count. */
const isSideSet = s => isMap(s) && isMap(s.sides) && isMap(s.sides.L) && isMap(s.sides.R);
const doneUnits = s => (isSideSet(s)
  ? (s.sides.L.done === true ? 1 : 0) + (s.sides.R.done === true ? 1 : 0)
  : (s?.done === true ? 1 : 0));
// The app's setUnits: a per-side row is two planned units, one per limb.
const setUnits = s => (isSideSet(s) ? 2 : 1);
const hasCompletedWork = s => doneUnits(s) > 0;
const setsDone = w => (w.entries || []).reduce((n, en) => n + (en.sets || []).reduce((m, s) => m + (isWarm(s) ? 0 : doneUnits(s)), 0), 0);
const setsPlanned = w => (w.entries || []).reduce((n, en) => {
  const target = en.target && typeof en.target === 'object' ? en.target : null;
  const sets = en.sets || [];
  const logged = sets.filter(s => !isWarm(s)).reduce((m, s) => m + setUnits(s), 0);
  const perSide = target?.side === true || sets.some(isSideSet);
  const planned = target && Number.isInteger(target.sets) && target.sets > 0 ? target.sets * (perSide ? 2 : 1) : logged;
  return n + planned;
}, 0);
const dropsOf = s => (s && s.type === 'dropset' && Array.isArray(s.drops) ? s.drops : []);
const extraVolumeOf = s => dropsOf(s).reduce((n, d) => n + (Number(d?.w) || 0) * (Number(d?.r) || 0), 0);
const sideVolumeOf = s => (s && s.done === true ? (Number(s.w) || 0) * (Number(s.r) || 0) + extraVolumeOf(s) : 0);
const completedVolumeOf = s => (isSideSet(s) ? sideVolumeOf(s.sides.L) + sideVolumeOf(s.sides.R) : sideVolumeOf(s));
const dbLoadOf = v => (isMap(v) ? v.mode : v);
const isOneArm = (ex, target) => {
  const bp = ex?.bp;
  const n = String(ex?.n || '');
  return (target?.side === true && bp !== 'upper legs' && bp !== 'lower legs')
    || /\b(one|single)[- ]?(arm|hand|handed)\b/i.test(n) || /\bgoblet\b/i.test(n);
};
// The app's volumeFactor (frontend lib/dumbbells.ts): a dumbbell entry logged 'each' counts two
// bells unless the exercise is one-arm/goblet. Custom names/bp ride in the same map.
const volumeFactor = (en, custom) => {
  if (dbLoadOf(en?.target?.dbLoad) !== 'each') return 1;
  const ex = LIB_BY_ID.get(en.id) || custom.get(en.id);
  return isOneArm(ex, en.target) ? 1 : 2;
};
const volumeOf = (w, custom = new Map()) => (w.entries || []).reduce((v, en) => {
  const f = volumeFactor(en, custom);
  return v + (en.sets || []).reduce((n, s) => (isWarm(s) ? n : n + completedVolumeOf(s) * f), 0);
}, 0);
const durationMinutes = w => {
  if (!w || !w.end || !w.start) return null;
  const ms = Number(w.end) - Number(w.start);
  return Number.isFinite(ms) ? Math.round(ms / 60000) : null;
};
const customOf = S => new Map(list(S.customEx).filter(c => c && typeof c === 'object' && c.id).map(c => [c.id, c]));
const nameOf = (id, custom) => LIB_BY_ID.get(id)?.n || (typeof custom.get(id)?.n === 'string' ? custom.get(id).n.slice(0, 80) : null);
// Names are typed by the person and this state came from a client: every name a tool returns is
// capped the way the payload's own NAME_MAX is.
const nm = v => (typeof v === 'string' && v ? v.slice(0, 80) : null);
const short = (v, n = 40) => (typeof v === 'string' && v ? v.slice(0, n) : null);
const rowOf = (ex, S) => ({
  id: ex.id, name: nm(ex.n), body_part: short(ex.bp), target: short(ex.tg), equipment: short(ex.eq),
  category: short(ex.cat || ex.c) || 'strength',
  ...(list(S.customEx).some(c => c && c.id === ex.id) ? { own: true } : {})
});

// Epley, the same formula and rep range context.js uses for `records`, on work sets only.
const e1rm = (w, r) => (w > 0 && r >= 1 && r <= 12 ? w * (1 + (r === 1 ? 0 : r / 30)) : 0);
const r1 = v => Math.round(v * 10) / 10;

/* The app's 1RM rep reading (frontend onerm.ts oneRmRepsOf): a rest-pause row's `r` is the
 * whole total, so a cluster row counts its biggest mini-set and a rest-pause row counts the
 * activation set in front of its bursts. */
const oneRmRepsOf = (s, reps) => {
  const total = Number(reps ?? s?.r) || 0;
  const clusters = s && s.type === 'restpause' && Array.isArray(s.clusters) ? s.clusters : [];
  if (!clusters.length) return total;
  const parts = clusters.map(c => Number(c?.r) || 0);
  const biggest = Math.max(0, ...parts);
  if (s.cluster === true) return Math.min(total, biggest) || total;
  const before = total - parts.reduce((a, b) => a + b, 0);
  return before > 0 ? before : Math.min(total, biggest) || total;
};

/* An assistance machine has no one-rep max: Epley on the assistance load would rise as the
 * lifter got weaker (frontend exercises.ts isAssisted + onerm.ts bestSetOf). */
const ASSISTED_EQ = 'leverage machine';
const assistedShape = ex => (typeof ex?.assisted === 'boolean'
  ? ex.assisted
  : ex?.eq === ASSISTED_EQ && /\bassist(ed)?\b/i.test(String(ex?.n || '')));
const isAssistedEntry = (id, en, custom) => {
  if (typeof en?.assisted === 'boolean') return en.assisted;
  if (typeof en?.target?.assisted === 'boolean') return en.target.assisted;
  const lib = LIB_BY_ID.get(id);
  if (lib) return assistedShape(lib);
  const own = custom.get(id);
  return own ? assistedShape(own) : false;
};
// The full-workout tool keeps the parts cleanWorkout drops (per-side rows, drops, rest-pause
// bursts) so the model can read a set the way the lifter logged it. Bounded like the payload.
const FULL_SET_NUMS = ['w', 'r', 'sec', 'min', 'speed', 'rir', 'rpe'];
const numVal = v => (typeof v === 'number' && Number.isFinite(v) ? v
  : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined));
const fullSide = x => {
  const o = { done: x?.done === true };
  for (const k of FULL_SET_NUMS) { const n = numVal(x?.[k]); if (n !== undefined) o[k] = n; }
  return o;
};
const fullSet = s => {
  const o = { done: s?.done === true };
  if (isWarm(s)) o.warmup = true;
  else if (s?.failure === true) o.failure = true;
  for (const k of FULL_SET_NUMS) { const n = numVal(s?.[k]); if (n !== undefined) o[k] = n; }
  if (typeof s?.note === 'string' && s.note.trim()) o.note = s.note.trim().slice(0, 140);
  if (isSideSet(s)) {
    const sides = {};
    for (const side of ['L', 'R']) if (isMap(s.sides[side])) sides[side] = fullSide(s.sides[side]);
    if (Object.keys(sides).length) o.sides = sides;
  }
  if (s?.type === 'dropset' && Array.isArray(s.drops)) {
    const drops = s.drops.slice(0, 8).map(d => ({ ...(numVal(d?.w) !== undefined ? { w: numVal(d.w) } : {}), ...(numVal(d?.r) !== undefined ? { r: numVal(d.r) } : {}) }));
    if (drops.length) { o.type = 'dropset'; o.drops = drops; }
  } else if (s?.type === 'restpause') {
    o.type = 'restpause';
    if (s.cluster === true) o.cluster = true;
    if (Array.isArray(s.clusters)) {
      const clusters = s.clusters.slice(0, 12).map(c => (numVal(c?.r) !== undefined ? { r: numVal(c.r) } : null)).filter(Boolean);
      if (clusters.length) o.clusters = clusters;
    }
  }
  return o;
};
function fullEntries(w, clean) {
  const entries = list(w.entries).filter(en => en && typeof en === 'object');
  return entries.map((en, i) => ({
    ...(clean.entries?.[i] || { id: typeof en.id === 'string' ? en.id.slice(0, 64) : null }),
    sets: list(en.sets).filter(s => s && typeof s === 'object').slice(0, 30).map(fullSet)
  }));
}

/* The table half of estimate_1rm: one qualifying effort set per entry, using the same
 * per-side / rest-pause / assisted rules as the single-exercise branch (not recordsOf, which
 * reads raw reps and would answer differently for the same lift). */
function toolRecords(S, window, now, custom) {
  const recentFrom = isoDay(now - 28 * DAY);
  const by = new Map();
  for (const w of window) {
    const d = typeof w?.d === 'string' ? w.d.slice(0, 10) : '';
    if (!d) continue;
    for (const en of list(w.entries)) {
      if (!en || typeof en.id !== 'string' || isAssistedEntry(en.id, en, custom)) continue;
      let top = 0;
      for (const s of list(en.sets)) {
        if (isWarm(s) || !hasCompletedWork(s)) continue;
        const rows = isSideSet(s) ? [s.sides.L, s.sides.R].filter(x => x.done === true) : [s];
        for (const row of rows) {
          const reps = oneRmRepsOf(row);
          const est = e1rm(Number(row.w) || 0, reps);
          if (est > top) top = est;
        }
      }
      if (!(top > 0)) continue;
      const r = by.get(en.id) || { best: 0, bestOn: null, recent: 0, before: 0, n: 0 };
      if (top > r.best) { r.best = top; r.bestOn = d; }
      if (d >= recentFrom) r.recent = Math.max(r.recent, top);
      else r.before = Math.max(r.before, top);
      r.n++;
      by.set(en.id, r);
    }
  }
  return [...by.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .slice(0, MAX_RECORDS)
    .map(([id, r]) => ({
      id, name: nameOf(id, custom), best: r1(r.best), bestOn: r.bestOn,
      ...(r.recent ? { recent: r1(r.recent) } : {}),
      ...(r.before ? { before: r1(r.before) } : {}),
      ...(r.recent && r.before ? { trendPct: Math.round((r.recent / r.before - 1) * 1000) / 10 } : {})
    }));
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayOf = iso => new Date(iso + 'T12:00:00Z').getUTCDay();

function weeksOf(S) {
  const names = new Map((S.routines || []).filter(r => r && r.id).map(r => [r.id, nm(r.name)]));
  const week = {};
  for (let d = 0; d < 7; d++) {
    // A weekday holds a routine-id list (combined days); older states hold one id.
    const ids = [...new Set([].concat(S.week?.[d] || []).filter(id => names.has(id)))];
    if (ids.length) week[d] = ids;
  }
  return { week, names };
}

function weekPlan(S, now) {
  const today = isoDay(now);
  const { week, names } = weeksOf(S);
  const idsFor = iso => effectiveRoutineIds(S, iso, today).filter(id => names.has(id));
  const days = Array.from({ length: 7 }, (_, i) => {
    const iso = isoDay(now + i * DAY);
    const wd = weekdayOf(iso);
    const ids = idsFor(iso);
    return { date: iso, weekday: wd, weekday_name: DAY_NAMES[wd], routine_ids: ids, routine_names: ids.map(id => names.get(id)) };
  });
  const todayIds = idsFor(today);
  return {
    today,
    today_routine_ids: todayIds,
    today_routine_names: todayIds.map(id => names.get(id)),
    weekdays: [0, 1, 2, 3, 4, 5, 6].map(d => ({ weekday: d, weekday_name: DAY_NAMES[d], routine_ids: week[d] || [], routine_names: (week[d] || []).map(id => names.get(id)) })),
    days,
    rotation: rotationOf(S)
  };
}

const SEARCH_BODY_PARTS = ['waist', 'back', 'chest', 'upper legs', 'upper arms', 'full body', 'cardio', 'shoulders', 'lower arms', 'lower legs', 'neck'];

/** Simple relevance: every word of the query must appear somewhere in the name/muscle/equipment. */
function scoreExercise(ex, query) {
  if (!query) return 1;
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return 1;
  const name = String(ex.n || '').toLowerCase();
  const meta = `${ex.bp || ''} ${ex.tg || ''} ${ex.eq || ''}`.toLowerCase();
  let score = 0;
  for (const w of words) {
    if (name === w) score += 10;
    else if (name.startsWith(w)) score += 6;
    else if (name.includes(w)) score += 4;
    else if (meta.includes(w)) score += 1;
    else return 0;
  }
  return score;
}

export const MAX_TOOL_RESULT_CHARS = 12000;
export const MAX_WORKOUTS = 30;
export const MAX_SEARCH = 25;

export const TOOL_DEFS = [
  {
    name: 'list_workouts',
    description: 'List logged workouts inside the Coach window (the last 12 weeks, at most 60 sessions), newest first, with date, routine name, sets done/planned, volume, duration and PR count. Use it for a summary over a date range inside that window.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: MAX_WORKOUTS, description: 'How many sessions to return, 10 by default.' },
        from: { type: 'string', description: 'First date, YYYY-MM-DD, inclusive; clamped to the start of the 12-week window.' },
        to: { type: 'string', description: 'Last date, YYYY-MM-DD, inclusive. Defaults to today.' }
      }
    },
    run: (S, a, now) => {
      const today = isoDay(now);
      const windowStart = windowFrom(now);
      const hi = isDay(a.to) && a.to < today ? a.to : today;
      const lo = isDay(a.from) && a.from > windowStart ? a.from : windowStart;
      const lim = int(a.limit, 1, MAX_WORKOUTS) || 10;
      const custom = customOf(S);
      const all = windowWorkouts(S, now).slice().sort((x, y) => String(y.d).localeCompare(String(x.d)));
      const matching = all.filter(w => w.d.slice(0, 10) >= lo && w.d.slice(0, 10) <= hi);
      return {
        unit: S.unit || 'kg',
        window: { from: windowStart, to: today },
        total_count: all.length,
        matching_count: matching.length,
        returned_count: Math.min(lim, matching.length),
        truncated: matching.length > lim,
        workouts: matching.slice(0, lim).map(w => ({
          id: w.id || null,
          date: String(w.d).slice(0, 10),
          routine_name: nm(w.name),
          exercise_count: (w.entries || []).length,
          sets_done: setsDone(w),
          sets_planned: setsPlanned(w),
          volume: Math.round(volumeOf(w, custom)),
          duration_minutes: durationMinutes(w),
          prs: list(w.prs).length
        }))
      };
    }
  },
  {
    name: 'get_workout',
    description: 'Read one logged workout in full, inside the Coach window (last 12 weeks, at most 60 sessions): every exercise with its target and sets (weight, reps, seconds, RIR/RPE, warm-ups), plus volume and PRs. Give workout_id, or date when only one session was logged that day.',
    parameters: {
      type: 'object',
      properties: {
        workout_id: { type: 'string', description: 'The id from list_workouts.' },
        date: { type: 'string', description: 'YYYY-MM-DD, when workout_id is unknown.' }
      }
    },
    run: (S, a, now) => {
      const all = windowWorkouts(S, now);
      const custom = customOf(S);
      let w = null;
      const wanted = str(a.workout_id, 64);
      if (wanted) w = all.find(x => x.id === wanted) || null;
      else if (isDay(a.date)) {
        const same = all.filter(x => String(x.d).slice(0, 10) === a.date);
        if (same.length > 1) return { ambiguous: true, date: a.date, message: `${same.length} workouts were logged on ${a.date}; pass workout_id`, workouts: same.map(x => ({ id: x.id || null, routine_name: nm(x.name), sets_done: setsDone(x), volume: Math.round(volumeOf(x, custom)) })) };
        w = same[0] || null;
      }
      if (!w) return { error: 'no workout found for that id or date' };
      const clean = cleanWorkout(w, custom);
      return {
        id: w.id || null,
        date: clean.d,
        routine_name: clean.name,
        unit: S.unit || 'kg',
        volume: Math.round(volumeOf(w, custom)),
        sets_done: setsDone(w),
        sets_planned: setsPlanned(w),
        duration_minutes: durationMinutes(w),
        prs: list(w.prs).length,
        ...(clean.note ? { note: clean.note } : {}),
        entries: fullEntries(w, clean, custom)
      };
    }
  },
  {
    name: 'estimate_1rm',
    description: 'Estimated one-rep maxes (Epley, work sets of 1-12 reps, inside the last 12 weeks; assisted machines excluded). With exercise_id: that exercise\'s best and recent trend. Without: the ten most trained lifts.',
    parameters: {
      type: 'object',
      properties: {
        exercise_id: { type: 'string', description: 'Exercise id from the library or the payload.' }
      }
    },
    run: (S, a, now) => {
      // The same switch the payload honours ("What the Coach sees" → Strength trends): a tool
      // may not read past a consent the person turned off.
      const share = shareOf(S);
      if (!share.records) return { note: 'the lifter has switched off sharing strength records with the Coach', records: [], best: null };
      const wanted = str(a.exercise_id, 64);
      const window = windowWorkouts(S, now);
      if (wanted) {
        const id = wanted;
        const custom = customOf(S);
        let best = null;
        const byDay = new Map();
        for (const w of window) {
          const d = typeof w?.d === 'string' ? w.d.slice(0, 10) : '';
          if (!d) continue;
          for (const en of list(w.entries)) {
            if (!en || en.id !== id) continue;
            if (isAssistedEntry(id, en, custom)) continue;
            for (const s of list(en.sets)) {
              if (isWarm(s) || !hasCompletedWork(s)) continue;
              // A per-side row is two efforts at their own loads; only the ticked sides count.
              const rows = isSideSet(s) ? [s.sides.L, s.sides.R].filter(x => x.done === true) : [s];
              for (const row of rows) {
                const reps = oneRmRepsOf(row);
                const est = e1rm(Number(row.w) || 0, reps);
                if (!(est > 0)) continue;
                const pt = byDay.get(d);
                if (!pt || est > pt.est) byDay.set(d, { date: d, est: r1(est), w: Number(row.w), r: Math.round(reps) });
                if (!best || est > best.est) best = { est: r1(est), w: Number(row.w), r: Math.round(reps), date: d };
              }
            }
          }
        }
        return {
          exercise: { id, name: nameOf(id, custom) },
          formula: 'epley',
          best,
          ...(best ? {} : { note: 'no completed work sets of 1-12 reps were logged for this exercise' }),
          trend: [...byDay.values()].sort((x, y) => x.date.localeCompare(y.date)).slice(-12)
        };
      }
      // The records table is reasoned over the same window as every other historical read.
      const custom = customOf(S);
      return {
        formula: 'epley', unit: S.unit || 'kg',
        records: toolRecords(S, window, now, custom)
      };
    }
  },
  {
    name: 'muscle_balance',
    description: 'Weekly training volume per target muscle: work sets in the last 7 days, 4-week weekly average, last 72 hours, and days since it was trained. Use for "what am I neglecting?" or recovery questions.',
    parameters: { type: 'object', properties: {} },
    run: (S, _a, now) => ({ muscles: muscleLoad({ ...S, workouts: windowWorkouts(S, now) }, now) })
  },
  {
    name: 'list_routines',
    description: 'List the routines in the plan: id, name, exercise count. Follow with get_routine for one routine\'s full exercise list.',
    parameters: { type: 'object', properties: {} },
    run: S => ({
      unit: S.unit || 'kg',
      routines: list(S.routines).filter(r => r && r.id).map(r => ({
        id: r.id, name: nm(r.name), emoji: r.emoji || null, exercise_count: list(r.ex).length
      }))
    })
  },
  {
    name: 'get_routine',
    description: 'Read one routine in full: each exercise with id, name, sets, reps or seconds, starting weight, progression policy, superset groups and warm-ups.',
    parameters: {
      type: 'object',
      properties: { routine_id: { type: 'string', description: 'The routine id from the plan or list_routines.' } },
      required: ['routine_id']
    },
    run: (S, a, now) => {
      const id = str(a.routine_id, 64);
      const plan = cleanPlan(S, now);
      const r = plan.routines.find(x => x.id === id);
      if (!r) return { error: `no routine with id "${id}"` };
      const weekdays = [];
      for (let d = 0; d < 7; d++) if ([].concat(S.week?.[d] || []).includes(id)) weekdays.push(d);
      return { ...r, weekdays, unit: S.unit || 'kg' };
    }
  },
  {
    name: 'get_week_plan',
    description: 'What is planned: today\'s routine, the weekly schedule by weekday, the next seven days, any date overrides, the rotation loop, and the running programme.',
    parameters: { type: 'object', properties: {} },
    run: (S, _a, now) => ({ ...weekPlan(S, now), programme: programmesOut(S, now).find(p => p.running) || null })
  },
  {
    name: 'get_programme',
    description: 'The multi-week programmes (blocks) in the plan: each week\'s deload, RPE and per-exercise %1RM/RPE targets, and which one is running and in which week.',
    parameters: { type: 'object', properties: {} },
    run: (S, _a, now) => ({ programmes: programmesOut(S, now) })
  },
  {
    name: 'get_bodyweight',
    description: 'Body-weight weigh-ins over up to the last 28 days, oldest first (date and weight per day), with the goal weight and the latest value.',
    parameters: {
      type: 'object',
      properties: { days: { type: 'integer', minimum: 1, maximum: BODYWEIGHT_DAYS, description: 'How many days back from today, 28 by default and at most.' } }
    },
    run: (S, a, now) => {
      const days = int(a.days, 1, BODYWEIGHT_DAYS) || BODYWEIGHT_DAYS;
      const from = isoDay(now - days * DAY);
      const series = weighIns(S, from, isoDay(now));
      const latest = series.length ? series[series.length - 1] : null;
      const goal = typeof S.targetW === 'number' ? S.targetW : null;
      return {
        unit: S.unit || 'kg', goal, count: series.length, latest,
        ...(goal != null && latest ? { delta_vs_goal: Math.round((latest.w - goal) * 10) / 10 } : {}),
        series
      };
    }
  },
  {
    name: 'get_measurements',
    description: 'Body measurements per field (waist, chest, arm, body fat, custom fields): the latest value and the one about eight weeks earlier, inside the last 12 weeks. Not blood pressure.',
    parameters: { type: 'object', properties: {} },
    run: (S, _a, now) => {
      if (!shareOf(S).measurements) return { measurements: [], note: 'the lifter has switched off sharing body measurements with the Coach' };
      const from = windowFrom(now), today = isoDay(now);
      const bounded = {
        ...S,
        measurements: list(S.measurements).filter(m => m && typeof m.d === 'string' && m.d.slice(0, 10) >= from && m.d.slice(0, 10) <= today)
      };
      return { measurements: measurementsOf(bounded, now) };
    }
  },
  {
    name: 'search_exercises',
    description: 'Search the exercise library (built-in catalogue plus the user\'s own) by words and/or body part and equipment. Returns ids with name, body part, target muscle, equipment and category, best match first. Use it to find an id for an action.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to look for, e.g. "romanian deadlift".' },
        body_part: { type: 'string', enum: SEARCH_BODY_PARTS, description: 'Optional body part filter.' },
        equipment: { type: 'string', description: 'Optional equipment filter, as the library spells it, e.g. "dumbbell".' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH, description: 'How many to return, 10 by default.' }
      }
    },
    run: (S, a) => {
      const query = str(a.query, 80);
      const bp = str(a.body_part, 40).toLowerCase();
      const eq = str(a.equipment, 40).toLowerCase();
      const lim = int(a.limit, 1, MAX_SEARCH) || 10;
      const own = list(S.customEx).filter(c => c && typeof c === 'object' && c.id && c.n);
      const all = [...own, ...LIBRARY];
      const scored = [];
      for (const ex of all) {
        if (bp && String(ex.bp || '').toLowerCase() !== bp) continue;
        if (eq && !String(ex.eq || '').toLowerCase().includes(eq)) continue;
        const score = scoreExercise(ex, query);
        if (score > 0) scored.push([score, ex]);
      }
      scored.sort((x, y) => y[0] - x[0] || String(x[1].n).localeCompare(String(y[1].n)));
      return {
        total: scored.length,
        returned_count: Math.min(lim, scored.length),
        ...(scored.length > lim ? { more: `${scored.length - lim} more — narrow the query or add a filter` } : {}),
        exercises: scored.slice(0, lim).map(([, ex]) => rowOf(ex, S))
      };
    }
  },
  {
    name: 'list_favourites',
    description: 'The exercises this profile starred as favourites, in the order starred, with id, name, body part, target muscle and equipment.',
    parameters: { type: 'object', properties: {} },
    run: S => {
      const custom = customOf(S);
      const seen = new Set();
      const out = [];
      for (const raw of list(S.favEx)) {
        const id = typeof raw === 'string' ? raw.slice(0, 64) : null;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const lib = LIB_BY_ID.get(id);
        const c = custom.get(id);
        if (lib) out.push(rowOf(lib, S));
        else if (c) out.push({ id: c.id, name: nm(c.n), body_part: short(c.bp), target: null, equipment: short(c.eq), category: 'strength', own: true });
        else out.push({ id, name: null, missing: true });
      }
      return { total: out.length, exercises: out };
    }
  }
];

const BY_NAME = new Map(TOOL_DEFS.map(d => [d.name, d]));

/** The tool list on the wire: name, description, JSON Schema parameters. */
export function toolDefinitions() {
  return TOOL_DEFS.map(d => ({ name: d.name, description: d.description, parameters: d.parameters }));
}

export const hasTool = name => BY_NAME.has(name);

/**
 * Run one tool call against the profile's state. Never throws: a bad name, a missing argument
 * or a malformed state comes back as `{ error }` the model can read, and the loop carries on.
 * Bounded to MAX_TOOL_RESULT_CHARS so one call cannot crowd the context out.
 */
export function runTool(name, args, S, now = Date.now()) {
  const def = BY_NAME.get(name);
  if (!def) return { error: `unknown tool "${String(name).slice(0, 60)}"` };
  let out;
  try {
    out = def.run(S || {}, args && typeof args === 'object' && !Array.isArray(args) ? args : {}, now);
  } catch (e) {
    return { error: `the tool failed: ${String((e && e.message) || e).slice(0, 200)}` };
  }
  let json;
  try {
    json = JSON.stringify(out);
  } catch (e) {
    return { error: `the tool returned a value that could not be serialised: ${String((e && e.message) || e).slice(0, 200)}` };
  }
  if (json.length <= MAX_TOOL_RESULT_CHARS) return out;
  return { truncated: true, note: 'The result was larger than the tool budget; narrow the request.', preview: json.slice(0, MAX_TOOL_RESULT_CHARS) };
}
