/* What a trainer or gym lead gets to read of a member: one projection per category, built from the
 * member's state document on the server and never the document itself (docs/TRAINERS.md,
 * "What a trainer sees"). Pure functions, no node imports, so they test without a server.
 *
 *   summarize(S, levels, opts)   one row of the member list: last workout, streak, this week, flags
 *   project(S, levels, opts)     the member detail: only the categories `levels` lets through
 *
 * `levels` is permissions.js levelsFor(): { metrics: 'view', workouts: 'off', ... }. A category at
 * 'off' is simply absent from the answer, so nothing here can leak what was not granted. Media
 * references, photo hashes and notes are stripped from workouts unless their own category is on. */
import { dayPick, effectiveRoutineId } from '../queue.js';
import { excusedOn } from '../nudge.js';
import { streakWalk, weekStartOf } from '../coach/core/streak.js';

const DAY = 86400000;
const records = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const isISO = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(d + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
};
const num = v => (Number.isFinite(+v) ? +v : 0);
const on = (levels, cat) => !!levels && levels[cat] && levels[cat] !== 'off';
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

// Calendar maths on ISO dates at UTC noon, like nudge.js: no zone or DST edge moves a day.
const ms = iso => Date.parse(iso + 'T12:00:00Z');
const iso = t => new Date(t).toISOString().slice(0, 10);
export const addDays = (d, n) => iso(ms(d) + n * DAY);
export const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
/** The first day of the week `d` falls in: Monday, or Sunday/Saturday for a profile that starts weeks then. */
export function weekOf(d, S) {
  const start = weekStartOf(S);
  const wd = new Date(ms(d)).getUTCDay();
  return addDays(d, -((wd - start + 7) % 7));
}

/* ---------- workouts, the numbers ---------- */
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true);
const sideVol = x => (x && x.done ? num(x.w) * num(x.r) : 0);
const setVolume = s => (isWarm(s) ? 0 : s?.sides ? sideVol(s.sides.L) + sideVol(s.sides.R) : s?.done ? num(s.w) * num(s.r) : 0);
const setDone = s => (isWarm(s) ? 0 : s?.sides ? (s.sides.L?.done ? 1 : 0) + (s.sides.R?.done ? 1 : 0) : s?.done ? 1 : 0);
const entriesOf = w => records(w.entries).map(e => ({ ...e, sets: records(e.sets) }));
export const workoutVolume = w => Math.round(entriesOf(w).reduce((v, e) => v + e.sets.reduce((a, s) => a + setVolume(s), 0), 0));
export const workoutSets = w => entriesOf(w).reduce((n, e) => n + e.sets.reduce((a, s) => a + setDone(s), 0), 0);
const minutes = w => (num(w.end) > num(w.start) && num(w.start) > 0 ? Math.round((num(w.end) - num(w.start)) / 60000) : null);
// Epley, the same estimate everywhere a single number is wanted (lib/onerm.js has the rest).
const e1rm = (w, r) => (r > 0 && w > 0 ? (r === 1 ? w : w * (1 + r / 30)) : 0);

const workoutKey = w => String(w?.id ?? `${w?.d}|${w?.start ?? ''}`);
const workoutStartOf = w => {
  const n = Math.floor(num(w?.start));
  if (n > Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER;
  if (n < Number.MIN_SAFE_INTEGER) return Number.MIN_SAFE_INTEGER;
  return n === 0 ? 0 : n;
};
const workoutCursorOf = w => `${w.d}|${workoutStartOf(w)}|${encodeURIComponent(JSON.stringify(workoutKey(w)))}`;
/** Parses either a legacy ISO date cursor (`YYYY-MM-DD`) or a composite cursor (`YYYY-MM-DD|<start>|<encoded-id>`). */
export function parseWorkoutCursor(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (isISO(s)) return { d: s, composite: false };
  const m = /^(\d{4}-\d{2}-\d{2})\|(-?\d{1,16})\|([^\s]+)$/.exec(s);
  if (!m || !isISO(m[1])) return null;
  const start = Number(m[2]);
  if (!Number.isSafeInteger(start)) return null;
  let id;
  try { id = JSON.parse(decodeURIComponent(m[3])); } catch { return null; }
  if (typeof id !== 'string') return null;
  return { d: m[1], start, id, composite: true };
}
const isBeforeCursor = (w, cur) => {
  if (!cur) return true;
  if (!cur.composite) return w.d < cur.d;
  if (w.d !== cur.d) return w.d < cur.d;
  const ws = workoutStartOf(w);
  if (ws !== cur.start) return ws < cur.start;
  return workoutKey(w) < cur.id;
};

const dated = S => records(S?.workouts)
  .filter(w => isISO(w.d))
  .sort((a, b) => {
    if (a.d !== b.d) return a.d < b.d ? 1 : -1;
    const sa = workoutStartOf(a), sb = workoutStartOf(b);
    if (sa !== sb) return sa < sb ? 1 : -1;
    const ka = workoutKey(a), kb = workoutKey(b);
    return ka < kb ? 1 : ka > kb ? -1 : 0;
  });

/* ---------- the streak ---------- */
// The app's own walk (coach/core/streak.js, which lib/streak.js runs too): the freeze rule with its
// history, so the trainer's number matches the member's phone week for week.
export const streakWeeks = (S, today) => streakWalk(S, today).current;

/** Planned days in the last `days` (today left out: it is not over) without a workout or a note. */
export function missedDays(S, today, days = 7) {
  const doc = { ...S, workouts: records(S?.workouts), routines: records(S?.routines) };
  const out = [];
  for (let i = 1; i <= days; i++) {
    const d = addDays(today, -i);
    if (doc.workouts.some(w => w.d === d) || excusedOn(doc, d)) continue;
    let rid = null;
    try { rid = effectiveRoutineId(doc, d, d); } catch { rid = null; }
    if (rid) out.push(d);
  }
  return out;
}

/** How many sessions this week, against how many days the plan has in it. */
function weekCount(S, today) {
  const start = weekOf(today, S);
  const done = records(S?.workouts).filter(w => isISO(w.d) && w.d >= start && w.d <= addDays(start, 6)).length;
  const doc = { ...S, workouts: records(S?.workouts), routines: records(S?.routines) };
  let planned = 0;
  for (let i = 0; i < 7; i++) { try { if (effectiveRoutineId(doc, addDays(start, i))) planned++; } catch { /* unreadable plan: not counted */ } }
  return { done, planned };
}

function weightTrend(S, today, days = 14) {
  const bw = records(S?.bodyweight).filter(e => isISO(e.d) && num(e.w) > 0).sort((a, b) => (a.d < b.d ? -1 : 1));
  if (!bw.length) return null;
  const last = bw[bw.length - 1];
  const from = bw.filter(e => e.d >= addDays(today, -days) && e.d < last.d);
  return { last: num(last.w), d: last.d, delta: from.length ? Math.round((num(last.w) - num(from[0].w)) * 10) / 10 : null, days };
}

/* ---------- one row of the member list ---------- */
/** Last workout, streak, this week and the flags, each only where its category is shared.
 *  `pending` is how many suggestions the member has not answered yet. */
export function summarize(S, levels, { today, inactiveDays = 7, pending = 0 } = {}) {
  const out = { shares: Object.keys(levels || {}).filter(c => on(levels, c)), flags: [] };
  if (!S || typeof S !== 'object') return out;
  if (on(levels, 'metrics')) {
    const ws = dated(S);
    const last = ws[0] || null;
    out.lastWorkout = last ? last.d : null;
    out.streak = streakWeeks(S, today);
    out.week = weekCount(S, today);
    const since4 = addDays(today, -27);
    out.perWeek = Math.round(ws.filter(w => w.d >= since4 && w.d <= today).length / 4 * 10) / 10;
    const missed = missedDays(S, today);
    if (missed.length) out.flags.push({ kind: 'missed', n: missed.length, days: missed });
    const prDays = ws.filter(w => w.d >= addDays(today, -6) && Array.isArray(w.prs) && w.prs.length);
    const prs = [...new Set(prDays.flatMap(w => w.prs.filter(x => typeof x === 'string' || typeof x === 'number').map(String)))];
    if (prs.length) out.flags.push({ kind: 'pr', n: prs.length, ...(on(levels, 'workouts') ? { ex: prs.slice(0, 5) } : {}) });
    const idle = last ? daysBetween(last.d, today) : null;
    if (idle != null && idle >= inactiveDays) out.flags.push({ kind: 'inactive', days: idle });
    out.idleDays = idle;
  }
  if (on(levels, 'bodyweight')) {
    const tr = weightTrend(S, today);
    if (tr) {
      out.weight = tr;
      if (tr.delta != null && Math.abs(tr.delta) >= 1) out.flags.push({ kind: 'weight', delta: tr.delta, days: tr.days });
    }
  }
  if (pending > 0) out.flags.push({ kind: 'pending', n: pending });
  out.unit = S.unit === 'lb' ? 'lb' : 'kg';
  return out;
}

/* ---------- the detail ---------- */
const SET_KEYS = ['w', 'r', 'done', 'phase', 'warmup', 'rpe', 'rir', 't', 'dist', 'kind'];
function cleanSet(s) {
  const o = {};
  for (const k of SET_KEYS) if (s[k] !== undefined && (typeof s[k] !== 'object' || s[k] === null)) o[k] = s[k];
  if (s.sides && typeof s.sides === 'object') {
    o.sides = {};
    for (const side of ['L', 'R']) { const x = s.sides[side]; if (x && typeof x === 'object') o.sides[side] = { w: x.w, r: x.r, done: !!x.done }; }
  }
  return o;
}
const byOf = b => (b && typeof b === 'object' && b.kind === 'trainer' ? { kind: 'trainer', id: str(b.id, 64), name: str(b.name, 60), at: num(b.at) } : null);
/** A workout without media, photos and (unless notes are shared) notes. */
export function cleanWorkout(w, { notes = false } = {}) {
  const entries = entriesOf(w).map(e => ({
    id: e.id, sets: e.sets.map(cleanSet),
    ...(e.topW ? { topW: e.topW } : {}), ...(e.sg ? { sg: e.sg } : {}),
    ...(notes && typeof e.note === 'string' && e.note ? { note: str(e.note, 500) } : {}),
  }));
  const by = byOf(w._by);
  return {
    id: w.id ?? `${w.d}|${w.start}`, d: w.d, start: num(w.start) || null, end: num(w.end) || null, name: str(w.name, 80),
    routineId: w.routineId ?? null, entries, prs: Array.isArray(w.prs) ? w.prs.map(String).slice(0, 40) : [],
    volume: workoutVolume(w), sets: workoutSets(w), mins: minutes(w),
    ...(notes && typeof w.note === 'string' && w.note ? { note: str(w.note, 1000) } : {}),
    ...(by ? { _by: by } : {}), ...(byOf(w._edit) ? { _edit: byOf(w._edit) } : {}),
  };
}

const ROUTINE_DROP = new Set(['photo', 'photos', 'media', 'video', 'img', 'sound', 'sounds', '_f', '_u']);
function cleanRoutine(r, { notes = false } = {}) {
  const o = {};
  for (const [k, v] of Object.entries(r)) {
    if (ROUTINE_DROP.has(k)) continue;
    if (!notes && k === 'note') continue;
    o[k] = v;
  }
  o.ex = records(r.ex).map(e => {
    const x = {};
    for (const [k, v] of Object.entries(e)) {
      if (ROUTINE_DROP.has(k)) continue;
      if (!notes && k === 'note') continue;
      if (k === 'subCfg' && v && typeof v === 'object' && !Array.isArray(v)) {
        const sc = {};
        for (const [sid, cfg] of Object.entries(v)) {
          if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
            const cleaned = {};
            for (const [ck, cv] of Object.entries(cfg)) {
              if (!notes && ck === 'note') continue;
              cleaned[ck] = cv;
            }
            sc[sid] = cleaned;
          } else {
            sc[sid] = cfg;
          }
        }
        x.subCfg = sc;
        continue;
      }
      x[k] = v;
    }
    return x;
  });
  return o;
}
// A custom exercise's name and muscles, never its photo or video.
const cleanCustom = c => {
  const label = str(c.name || c.n, 80);
  return {
    id: c.id,
    name: label,
    ...(c.n ? { n: str(c.n, 80) } : {}),
    ...(c.bp ? { bp: str(c.bp, 40) } : {}),
    ...(c.m ? { m: str(c.m, 40) } : {}),
    ...(c.eq !== undefined ? { eq: str(c.eq, 40) } : {}),
    ...(Array.isArray(c.sm) ? { sm: c.sm.map(x => str(x, 40)).filter(Boolean).slice(0, 12) } : {}),
    ...(Array.isArray(c.muscles) ? { muscles: c.muscles.slice(0, 12) } : {}),
    ...(c.equip ? { equip: c.equip } : {}),
  };
};

/** Names for the custom exercises a projection mentions, so the trainer sees words, not ids. */
export function customNames(S, ids) {
  const want = new Set(ids.map(String));
  return records(S?.customEx).filter(c => want.has(String(c.id))).map(cleanCustom);
}

/** Weekly numbers for the overview: sessions (metrics) and, with workouts, volume and the best e1RM lifts. */
function stats(S, levels, today, weeks = 8) {
  const ws = dated(S);
  const first = weekOf(addDays(today, -7 * (weeks - 1)), S);
  const rows = Array.from({ length: weeks }, (_, i) => ({ week: addDays(first, 7 * i), sessions: 0, volume: 0 }));
  for (const w of ws) {
    if (w.d < first || w.d > today) continue;
    const i = Math.floor(daysBetween(first, weekOf(w.d, S)) / 7);
    if (!rows[i]) continue;
    rows[i].sessions++;
    if (on(levels, 'workouts')) rows[i].volume += workoutVolume(w);
  }
  if (!on(levels, 'workouts')) for (const r of rows) delete r.volume;
  const out = { weeks: rows };
  if (on(levels, 'workouts')) {
    // Best estimated 1RM per exercise in the last 120 days against the 120 before.
    const best = new Map();
    const cut = addDays(today, -120), cut2 = addDays(today, -240);
    for (const w of ws) {
      if (w.d < cut2) continue;
      for (const e of entriesOf(w)) {
        for (const s of e.sets) {
          if (isWarm(s) || !s.done) continue;
          const v = e1rm(num(s.w), num(s.r));
          if (!v) continue;
          const b = best.get(e.id) || { id: e.id, now: 0, before: 0, n: 0 };
          if (w.d >= cut) { b.now = Math.max(b.now, v); b.n++; } else b.before = Math.max(b.before, v);
          best.set(e.id, b);
        }
      }
    }
    out.lifts = [...best.values()].filter(b => b.now > 0).sort((a, b) => b.n - a.n).slice(0, 6)
      .map(b => ({ id: b.id, e1rm: Math.round(b.now * 10) / 10, before: b.before ? Math.round(b.before * 10) / 10 : null }));
  }
  return out;
}

/* ---------- progress photos ---------- */
const HASH = /^[0-9a-f]{64}$/;
const STILL = new Set(['image/jpeg', 'image/png', 'image/webp']);
const stillRef = m => !!m && typeof m === 'object' && typeof m.hash === 'string' && HASH.test(m.hash) && STILL.has(m.mime);
const dims = m => ({ ...(num(m.width) > 0 ? { width: num(m.width) } : {}), ...(num(m.height) > 0 ? { height: num(m.height) } : {}) });
/**
 * What the `photos` category covers, oldest first: stills filed under a day (dayPhotos, keyed by
 * hash) and stills on a workout. Never a form video, a custom exercise's picture, a sound or the
 * profile picture: those are not progress photos and stay the member's own.
 */
export function progressPhotos(S) {
  const out = [], seen = new Set();
  const add = (m, d, extra) => { if (!seen.has(m.hash)) { seen.add(m.hash); out.push({ hash: m.hash, d, ...dims(m), ...extra }); } };
  const map = S?.dayPhotos && typeof S.dayPhotos === 'object' && !Array.isArray(S.dayPhotos) ? S.dayPhotos : {};
  for (const [h, e] of Object.entries(map)) if (e && typeof e === 'object' && isISO(e.d) && stillRef(e.m) && e.m.hash === h) add(e.m, e.d, {});
  for (const w of records(S?.workouts)) {
    if (!isISO(w.d)) continue;
    for (const m of records(w.media)) if (stillRef(m)) add(m, w.d, { workoutId: String(w.id ?? `${w.d}|${w.start}`) });
  }
  return out.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
}

/**
 * The member detail. `opts.before` pages the workouts (composite cursor or ISO date, exclusive),
 * `opts.limit` caps them (default 20). Every key in the answer is one category; `shared` lists them.
 */
export function project(S, levels, { today, before = null, limit = 20, nutrition = null } = {}) {
  const out = { shared: Object.keys(levels || {}).filter(c => on(levels, c)), unit: S?.unit === 'lb' ? 'lb' : 'kg' };
  if (!S || typeof S !== 'object') return out;
  const exIds = new Set();
  if (on(levels, 'metrics')) out.metrics = { ...summarize(S, levels, { today }), stats: stats(S, levels, today) };
  if (on(levels, 'workouts')) {
    const cur = parseWorkoutCursor(before);
    const all = dated(S).filter(w => isBeforeCursor(w, cur));
    const page = all.slice(0, Math.max(1, Math.min(100, limit)));
    const notes = on(levels, 'notes');
    out.workouts = { list: page.map(w => cleanWorkout(w, { notes })), next: all.length > page.length ? workoutCursorOf(page[page.length - 1]) : null };
    for (const w of page) for (const e of records(w.entries)) exIds.add(e.id);
    for (const l of out.metrics?.stats?.lifts || []) exIds.add(l.id);
  }
  if (on(levels, 'plans')) {
    const notes = on(levels, 'notes');
    const routines = records(S.routines).filter(r => r.id != null).map(r => cleanRoutine(r, { notes }));
    for (const r of routines) {
      for (const e of r.ex) {
        exIds.add(e.id);
        if (Array.isArray(e.subs)) for (const subId of e.subs) exIds.add(subId);
        if (e.subCfg && typeof e.subCfg === 'object' && !Array.isArray(e.subCfg)) {
          for (const subId of Object.keys(e.subCfg)) exIds.add(subId);
        }
      }
    }
    const horizon = addDays(today, 28);
    const dayPlan = {};
    for (const [d, v] of Object.entries(S.dayPlan && typeof S.dayPlan === 'object' ? S.dayPlan : {})) if (isISO(d) && d >= addDays(today, -7) && d <= horizon) dayPlan[d] = v;
    // A date's combined pick (frontend lib/day-pick.ts), for the dates shown and only while it holds.
    const dayPlanIds = {};
    for (const d of Object.keys(dayPlan)) { const ids = dayPick(S, d); if (ids.length > 1) dayPlanIds[d] = ids; }
    out.plans = {
      routines, week: S.week && typeof S.week === 'object' ? S.week : {}, dayPlan,
      ...(Object.keys(dayPlanIds).length ? { dayPlanIds } : {}),
      ...(S.queue ? { queue: S.queue } : {}), ...(S.rotation ? { rotation: S.rotation } : {}),
      ...(S.schedule ? { schedule: S.schedule } : {}), weekStart: weekStartOf(S),
    };
  }
  if (on(levels, 'bodyweight')) {
    out.bodyweight = {
      entries: records(S.bodyweight).filter(e => isISO(e.d)).sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-400)
        .map(e => ({ d: e.d, w: num(e.w), ...(byOf(e._by) ? { _by: byOf(e._by) } : {}) })),
      ...(num(S.targetW) ? { targetW: num(S.targetW) } : {}), ...(S.rateGoal && typeof S.rateGoal === 'object' ? { rateGoal: S.rateGoal } : {}),
    };
  }
  if (on(levels, 'measurements')) {
    out.measurements = {
      entries: records(S.measurements).filter(e => isISO(e.d)).sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-200)
        // A check-in's own note (v1.4.5) is a note: it goes along only when notes are shared.
        .map(e => { const { t, _ts, _f, _u, note, ...rest } = e; return on(levels, 'notes') && typeof note === 'string' && note ? { ...rest, note: str(note, 500) } : rest; }),
      custom: records(S.customMeasurements).map(c => ({ id: c.id, name: str(c.name, 60), ...(c.unit ? { unit: c.unit } : {}) })),
    };
  }
  if (on(levels, 'notes')) {
    const days = {};
    for (const [d, v] of Object.entries(S.dayNotes && typeof S.dayNotes === 'object' ? S.dayNotes : {})) {
      if (isISO(d) && d >= addDays(today, -90) && v && typeof v === 'object') days[d] = { ...(v.tag ? { tag: str(v.tag, 20) } : {}), ...(v.text ? { text: str(v.text, 500) } : {}) };
    }
    out.notes = { days };
  }
  if (on(levels, 'photos')) {
    // The newest 60, as references only: the bytes come through GET /api/trainer/member/photo,
    // which checks the same grant again for every single file.
    const ph = progressPhotos(S);
    out.photos = { count: ph.length, last: ph.length ? ph[ph.length - 1].d : null, items: ph.slice(-60).reverse() };
  }
  if (on(levels, 'nutrition')) out.nutrition = nutrition || { status: 'not-linked' };
  out.customEx = customNames(S, [...exIds]);
  return out;
}
