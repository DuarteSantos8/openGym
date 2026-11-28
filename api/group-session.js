// Group / coached workout sessions — pure helpers for listing participants on the same routine
// and saving a completed session into each participant's own profile state.
import { effectiveRoutineId } from './queue.js';

const LB_TO_KG = 0.45359237;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const records = v => (Array.isArray(v) ? v.filter(record) : []);

export const normalizeName = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

export function isValidIsoDate(s) {
  return typeof s === 'string' && ISO_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
}

function scalarNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function convertWeight(w, fromUnit, toUnit) {
  const n = scalarNum(w);
  if (n == null || n <= 0) return 0;
  const from = fromUnit === 'lb' ? 'lb' : 'kg';
  const to = toUnit === 'lb' ? 'lb' : 'kg';
  if (from === to) return Math.round(n * 100) / 100;
  const raw = from === 'lb' ? n * LB_TO_KG : n / LB_TO_KG;
  return Math.round(raw * 10) / 10;
}

export function todayRoutinesOf(S, iso) {
  if (!S || typeof S !== 'object') return [];
  const routines = records(S.routines);
  if (!routines.length) return [];
  const byId = new Map(routines.map(r => [r.id, r]));

  const ids = [];
  const first = effectiveRoutineId(S, iso);
  if (first && byId.has(first)) ids.push(first);

  // When today comes from the weekday schedule (no dayPlan override), include combined routines too.
  const ov = S.dayPlan?.[iso];
  if (ov == null) {
    const wd = new Date(iso + 'T12:00:00Z').getUTCDay();
    for (const id of [].concat(S.week?.[wd] || [])) {
      if (byId.has(id) && !ids.includes(id)) ids.push(id);
    }
  } else if (Array.isArray(ov)) {
    for (const id of ov) {
      if (byId.has(id) && !ids.includes(id)) ids.push(id);
    }
  }

  return ids.map(id => {
    const r = byId.get(id);
    const exerciseIds = records(r.ex).map(e => e.id).filter(x => typeof x === 'string' && x);
    return { id: r.id, name: String(r.name || ''), exerciseIds };
  });
}

export function matchRoutine(userRoutines, { routineName = '', exerciseIds = [] } = {}) {
  const targetName = normalizeName(routineName);
  const targetEx = new Set((Array.isArray(exerciseIds) ? exerciseIds : []).filter(x => typeof x === 'string' && x));
  const list = Array.isArray(userRoutines) ? userRoutines : [];

  if (targetName) {
    for (const r of list) {
      if (normalizeName(r.name) === targetName) {
        return { matched: true, reason: 'name', routineId: r.id };
      }
    }
  }

  if (targetEx.size > 0) {
    for (const r of list) {
      const rEx = new Set(r.exerciseIds || []);
      if (!rEx.size) continue;
      let shared = 0;
      for (const id of rEx) if (targetEx.has(id)) shared++;
      const minSize = Math.min(rEx.size, targetEx.size);
      if (shared > 0 && shared / minSize >= 0.5) {
        return { matched: true, reason: 'exercises', routineId: r.id };
      }
    }
  }

  return { matched: false, reason: null, routineId: null };
}

export function lastExerciseDefaults(S, exerciseIds = []) {
  const out = {};
  if (!S || typeof S !== 'object') return out;
  const want = new Set((Array.isArray(exerciseIds) ? exerciseIds : []).filter(x => typeof x === 'string' && x));
  if (!want.size) return out;
  const unit = S.unit === 'lb' ? 'lb' : 'kg';
  const workouts = records(S.workouts);

  for (let i = workouts.length - 1; i >= 0 && Object.keys(out).length < want.size; i--) {
    const entries = records(workouts[i].entries);
    for (const e of entries) {
      if (!e.id || !want.has(e.id) || out[e.id]) continue;
      const sets = records(e.sets).filter(s => s.done && s.phase !== 'warmup' && !s.warmup);
      if (!sets.length) continue;
      const first = sets[0];
      out[e.id] = {
        w: Number(first.w) || 0,
        r: first.r != null ? Number(first.r) || 0 : undefined,
        sec: first.sec != null ? Number(first.sec) || 0 : undefined,
        unit,
      };
    }
  }

  const exWeights = S.exWeights && typeof S.exWeights === 'object' ? S.exWeights : {};
  for (const id of want) {
    if (!out[id] && exWeights[id] && Number(exWeights[id].w) > 0) {
      out[id] = { w: Number(exWeights[id].w), unit };
    }
  }

  return out;
}

export function buildParticipantSummary(u, S, { selfId, date, routineName, exerciseIds, includeTrainingData = true }) {
  const isSelf = u.id === selfId;
  if (!isSelf && !includeTrainingData) {
    return {
      id: u.id,
      name: u.name,
      isSelf: false,
      unit: 'kg',
      todayRoutines: [],
      sameRoutine: false,
      matchReason: null,
      matchedRoutineId: null,
      doneToday: false,
      defaults: {},
    };
  }
  const state = S && typeof S === 'object' ? S : {};
  const todayRoutines = todayRoutinesOf(state, date);
  const match = matchRoutine(todayRoutines, { routineName, exerciseIds });
  const doneToday = records(state.workouts).some(w => w.d === date);
  const unit = state.unit === 'lb' ? 'lb' : 'kg';
  const defaults = lastExerciseDefaults(state, exerciseIds);

  return {
    id: u.id,
    name: u.name,
    isSelf,
    unit,
    todayRoutines: todayRoutines.map(r => ({ id: r.id, name: r.name, count: r.exerciseIds.length })),
    sameRoutine: match.matched,
    matchReason: match.reason,
    matchedRoutineId: match.routineId,
    doneToday,
    defaults,
  };
}

function bestPriorWeight(workouts, exId) {
  let best = 0;
  for (const w of workouts) {
    for (const e of records(w.entries)) {
      if (e.id !== exId) continue;
      for (const s of records(e.sets)) {
        if (s.done && s.phase !== 'warmup' && !s.warmup && Number(s.w) > best) best = Number(s.w);
      }
    }
  }
  return best;
}

function sanitizeSet(s, hostUnit, targetUnit) {
  if (!record(s)) return null;
  const done = !!s.done;
  const row = { done };
  if (s.w != null && scalarNum(s.w) != null) row.w = convertWeight(s.w, hostUnit, targetUnit);
  const rVal = scalarNum(s.r);
  if (rVal != null) row.r = Math.max(0, Math.min(1000, Math.round(rVal)));
  const secVal = scalarNum(s.sec);
  if (secVal != null) row.sec = Math.max(0, Math.min(21600, Math.round(secVal)));
  const minVal = scalarNum(s.min);
  if (minVal != null) row.min = Math.max(0, Math.min(1440, Math.round(minVal * 100) / 100));
  const kmVal = scalarNum(s.km);
  if (kmVal != null) row.km = Math.max(0, Math.min(1000, Math.round(kmVal * 100) / 100));
  const speedVal = scalarNum(s.speed);
  if (speedVal != null) row.speed = Math.max(0, Math.min(200, Math.round(speedVal * 100) / 100));
  if (s.phase === 'warmup' || s.warmup === true) {
    row.phase = 'warmup';
    row.warmup = true;
  }
  if (s.failure === true) row.failure = true;
  if (Number.isFinite(s.at)) row.at = s.at;
  if (typeof s.note === 'string' && s.note.trim()) row.note = s.note.trim().slice(0, 300);
  return row;
}

export function applyGroupWorkout(curState, payload, { hostUnit = 'kg', now = Date.now() } = {}) {
  const base = curState && typeof curState === 'object' ? curState : {};
  const targetUnit = base.unit === 'lb' ? 'lb' : 'kg';
  const existingWorkouts = records(base.workouts);

  const wid = typeof payload.workoutId === 'string' && payload.workoutId.trim()
    ? payload.workoutId.trim().slice(0, 80)
    : `grp_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const existing = existingWorkouts.find(w => w.id === wid);
  if (existing) {
    const setsDone = records(existing.entries).reduce(
      (n, e) => n + records(e.sets).filter(s => s.done).length, 0
    );
    return { alreadySaved: true, workout: existing, nextState: base, setsDone };
  }

  const date = payload.date;
  const start = Number.isFinite(payload.start) && payload.start > 0 ? payload.start : now;
  const end = Number.isFinite(payload.end) && payload.end >= start ? payload.end : now;
  const rawEntries = Array.isArray(payload.entries) ? payload.entries.slice(0, 40) : [];

  const entries = [];
  const prs = [];
  let vol = 0;
  let setsDone = 0;

  for (const raw of rawEntries) {
    if (!record(raw) || typeof raw.id !== 'string' || !raw.id.trim()) continue;
    const exId = raw.id.trim().slice(0, 80);
    const sets = (Array.isArray(raw.sets) ? raw.sets.slice(0, 50) : [])
      .map(s => sanitizeSet(s, hostUnit, targetUnit))
      .filter(Boolean);
    const completedWork = sets.filter(s => s.done && s.phase !== 'warmup' && !s.warmup);
    const completedAll = sets.filter(s => s.done);
    if (!completedAll.length) continue;

    setsDone += completedAll.length;
    let topW = 0;
    for (const s of completedWork) {
      const w = Number(s.w) || 0;
      const r = Number(s.r) || 0;
      if (w > topW) topW = w;
      if (w > 0 && r > 0) vol += w * r;
    }

    if (topW > 0 && topW > bestPriorWeight(existingWorkouts, exId)) {
      prs.push(exId);
    }

    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 500) : '';
    entries.push({
      id: exId,
      sets,
      topW: topW || null,
      target: record(raw.target) ? raw.target : null,
      ...(note ? { note } : {}),
    });
  }

  if (!entries.length) {
    return { empty: true, workout: null, nextState: base, setsDone: 0 };
  }

  // Resolve matching routineId in the participant's own profile so Home marks their day done.
  const exerciseIds = entries.map(e => e.id);
  const todayMatch = matchRoutine(todayRoutinesOf(base, date), { routineName: payload.routineName, exerciseIds });
  const allRoutines = records(base.routines).map(r => ({
    id: r.id,
    name: String(r.name || ''),
    exerciseIds: records(r.ex).map(e => e.id).filter(Boolean),
  }));
  const anyMatch = todayMatch.matched ? todayMatch : matchRoutine(allRoutines, { routineName: payload.routineName, exerciseIds });
  const routineIds = anyMatch.routineId ? [anyMatch.routineId] : [];

  const sessionNote = typeof payload.note === 'string' ? payload.note.trim().slice(0, 1000) : '';
  const workout = {
    id: wid,
    d: date,
    start,
    end,
    routineIds,
    routineId: routineIds[0] ?? null,
    name: String(payload.routineName || '').trim().slice(0, 120) || 'Group session',
    bw: null,
    entries,
    prs,
    vol: Math.round(vol * 10) / 10,
    ...(sessionNote ? { note: sessionNote } : {}),
  };

  const nextExWeights = { ...(base.exWeights && typeof base.exWeights === 'object' ? base.exWeights : {}) };
  for (const e of entries) {
    if (e.topW && e.topW > (Number(nextExWeights[e.id]?.w) || 0)) {
      nextExWeights[e.id] = { w: e.topW, d: date };
    }
  }

  const nextState = {
    ...base,
    unit: targetUnit,
    workouts: [...existingWorkouts, workout],
    exWeights: nextExWeights,
    _ts: now,
  };

  return { alreadySaved: false, workout, nextState, setsDone };
}
