/* The read-only tools the ask/adapt loop lets the model call (core/tools.js): the same
 * questions as mcp/src/tools.js's read tools, answered from the profile's synced state. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState, D } from './helpers.mjs';

tempData();
const { runTool, toolDefinitions, TOOL_DEFS } = await import('../coach/core/tools.js');

const NOW = Date.now();
const S = sampleState();

test('every tool is offered with a name, a description and an object schema, and none is a write', () => {
  const defs = toolDefinitions();
  assert.equal(defs.length, TOOL_DEFS.length);
  const names = defs.map(d => d.name);
  for (const want of ['list_workouts', 'get_workout', 'estimate_1rm', 'muscle_balance', 'list_routines', 'get_routine', 'get_week_plan', 'get_programme', 'get_bodyweight', 'get_measurements', 'search_exercises', 'list_favourites']) {
    assert.ok(names.includes(want), want);
  }
  for (const d of defs) {
    assert.ok(d.name && d.description && d.parameters, d.name);
    assert.equal(d.parameters.type, 'object', d.name);
  }
  assert.ok(!names.some(n => /log_|create_|update_|delete_|save_|write_/.test(n)), 'no write tool in the loop');
});

test('list_workouts: dates, summary numbers, and limit', () => {
  const out = runTool('list_workouts', { limit: 1 }, S, NOW);
  assert.equal(out.total_count, 1);
  assert.equal(out.workouts[0].date, D('2026-07-20'));
  assert.equal(out.workouts[0].routine_name, 'Full body A');
  assert.equal(out.workouts[0].sets_done, 3);
  assert.equal(out.workouts[0].sets_planned, 3);
  assert.equal(out.workouts[0].duration_minutes, 45);
  assert.equal(runTool('list_workouts', { from: '2999-01-01' }, S, NOW).matching_count, 0);
  assert.equal(runTool('list_workouts', { limit: 'nope' }, S, NOW).workouts.length, 1, 'bad args fall back to the default');
});

test('get_workout: one session in full, by id or date, and an honest error otherwise', () => {
  const full = runTool('get_workout', { workout_id: 'w1' }, S, NOW);
  assert.equal(full.date, D('2026-07-20'));
  assert.equal(full.entries[0].id, '0001');
  assert.equal(full.entries[0].sets.length, 3);
  assert.equal(full.entries[0].sets[0].w, 20);
  assert.equal(runTool('get_workout', { date: D('2026-07-20') }, S, NOW).id, 'w1');
  assert.ok(runTool('get_workout', { workout_id: 'nope' }, S, NOW).error);
  assert.ok(runTool('get_workout', {}, S, NOW).error);
});

test('estimate_1rm: Epley best for one exercise, and a table without one', () => {
  const one = runTool('estimate_1rm', { exercise_id: '0001' }, S, NOW);
  assert.equal(one.formula, 'epley');
  assert.equal(one.best.w, 20);
  assert.equal(one.best.r, 10);
  assert.equal(one.best.est, 26.7);
  assert.equal(one.trend.length, 1);
  const table = runTool('estimate_1rm', {}, S, NOW);
  assert.ok(Array.isArray(table.records) && table.records[0].id === '0001');
  const unknown = runTool('estimate_1rm', { exercise_id: '9999' }, S, NOW);
  assert.equal(unknown.best, null);
  assert.ok(unknown.note);
});

test('muscle_balance and list_routines/get_routine', () => {
  const balance = runTool('muscle_balance', {}, S, NOW);
  assert.ok(balance.muscles.some(m => m.muscle === 'abs'), JSON.stringify(balance.muscles));
  const routines = runTool('list_routines', {}, S, NOW);
  assert.deepEqual(routines.routines.map(r => [r.id, r.name, r.exercise_count]), [['r1', 'Full body A', 2]]);
  const routine = runTool('get_routine', { routine_id: 'r1' }, S, NOW);
  assert.equal(routine.id, 'r1');
  assert.deepEqual(routine.ex.map(e => e.id), ['0001', '0007']);
  assert.deepEqual(routine.weekdays, [1, 3, 5]);
  assert.ok(runTool('get_routine', { routine_id: 'nope' }, S, NOW).error);
});

test('get_week_plan: today, weekdays and the next seven days', () => {
  const wp = runTool('get_week_plan', {}, S, NOW);
  const today = new Date(NOW).toISOString().slice(0, 10);
  const wd = new Date(today + 'T12:00:00Z').getUTCDay();
  assert.equal(wp.today, today);
  assert.deepEqual(wp.today_routine_ids, [1, 3, 5].includes(wd) ? ['r1'] : []);
  assert.deepEqual(wp.weekdays.find(d => d.weekday === 1).routine_ids, ['r1']);
  assert.equal(wp.days.length, 7);
  assert.equal(wp.days[0].date, today);
  assert.equal(wp.days[0].weekday, wd);
  assert.deepEqual(wp.days[0].routine_ids, [1, 3, 5].includes(wd) ? ['r1'] : []);
});

test('get_bodyweight, get_measurements, get_programme', () => {
  const bw = runTool('get_bodyweight', { days: 30 }, S, NOW);
  assert.equal(bw.count, 2);
  assert.equal(bw.latest.w, 78.5);
  assert.equal(bw.goal, 80);
  assert.equal(runTool('get_measurements', {}, S, NOW).measurements.length, 0);
  assert.deepEqual(runTool('get_programme', {}, S, NOW).programmes, []);
});

test('search_exercises: by words and filters, returning library ids', () => {
  const bench = runTool('search_exercises', { query: 'bench press', limit: 5 }, S, NOW);
  assert.ok(bench.total >= 1 && bench.exercises.length <= 5);
  assert.ok(bench.exercises.every(e => e.id && e.name && 'body_part' in e && 'equipment' in e));
  assert.ok(bench.exercises.some(e => /bench press/i.test(e.name)));
  const dumbbell = runTool('search_exercises', { query: 'curl', equipment: 'dumbbell', limit: 3 }, S, NOW);
  assert.ok(dumbbell.exercises.every(e => /dumbbell/i.test(e.equipment || '')));
});

test('list_favourites: the starred ids, and a note when one no longer exists', () => {
  const withFav = { ...S, favEx: ['0001', 'gone-forever'] };
  const fav = runTool('list_favourites', {}, withFav, NOW);
  assert.equal(fav.total, 2);
  assert.equal(fav.exercises[0].id, '0001');
  assert.equal(fav.exercises[1].missing, true);
});

test('an unknown tool or malformed arguments come back as an error, never a throw', () => {
  assert.match(runTool('log_workout', {}, S, NOW).error, /unknown tool/);
  assert.ok(runTool('get_week_plan', null, S, NOW).today);
  assert.ok(runTool('get_week_plan', 'nonsense', S, NOW).today);
  assert.ok(runTool('get_routine', { routine_id: { evil: 1 } }, S, NOW).error);
});

test('the body-measurements and strength-records switches ("What the Coach sees") gate their tools too', () => {
  const S2 = { ...S, coach: { ...S.coach, share: { records: false, measurements: false } } };
  const rec = runTool('estimate_1rm', { exercise_id: '0001' }, S2, NOW);
  assert.equal(rec.best, null);
  assert.match(rec.note, /switched off/);
  assert.deepEqual(runTool('estimate_1rm', {}, S2, NOW).records, []);
  const meas = runTool('get_measurements', {}, S2, NOW);
  assert.deepEqual(meas.measurements, []);
  assert.match(meas.note, /switched off/);
});

test('every historical tool reads inside the consent window (12 weeks, 60 sessions, 28 days of weigh-ins)', () => {
  const old = new Date(NOW - 85 * 86400000).toISOString().slice(0, 10);
  const future = new Date(NOW + 3 * 86400000).toISOString().slice(0, 10);
  const S2 = {
    ...S,
    bodyweight: [{ d: old, w: 90 }, ...S.bodyweight],
    workouts: [...S.workouts, {
      id: 'w-old', d: old, name: 'Old session',
      entries: [{ id: '0001', sets: [{ w: 100, r: 5, done: true }] }]
    }, {
      id: 'w-future', d: future, name: 'Future session',
      entries: [{ id: '0001', sets: [{ w: 500, r: 5, done: true }] }]
    }]
  };
  const listed = runTool('list_workouts', { from: '2000-01-01' }, S2, NOW);
  assert.equal(listed.total_count, 1, 'the old session is outside the window');
  assert.ok(listed.workouts.every(w => w.id !== 'w-old'));
  assert.ok(listed.workouts.every(w => w.id !== 'w-future'), 'a future-dated session is outside the window');
  assert.ok(listed.workouts.every(w => w.date >= listed.window.from), 'from is clamped to the window start');
  assert.ok(runTool('get_workout', { workout_id: 'w-old' }, S2, NOW).error);
  assert.ok(runTool('get_workout', { workout_id: 'w-future' }, S2, NOW).error);
  assert.ok(runTool('get_workout', { date: old }, S2, NOW).error);
  assert.equal(runTool('estimate_1rm', { exercise_id: '0001' }, S2, NOW).best.w, 20, 'the older heavy set is not seen');
  const bw = runTool('get_bodyweight', { days: 365 }, S2, NOW);
  assert.ok(bw.series.every(p => p.date !== old), 'weigh-ins older than 28 days are outside the window');
  assert.equal(bw.count, S.bodyweight.length);
});

test('sets/volume/1RM follow the app for per-side, drops and assisted machines', () => {
  const S2 = {
    ...S,
    customEx: [{ id: 'cx-assisted', n: 'Assisted pull-up', eq: 'leverage machine', bp: 'back', tg: 'lats' }],
    workouts: [
      { id: 'w-side', d: D('2026-07-20'), name: 'Side day', start: 0, end: 60000, prs: [], entries: [{
        id: '0001', target: { sets: 2, reps: 10 },
        sets: [
          { w: 10, r: 10, done: true, sides: { L: { w: 10, r: 10, done: true }, R: { w: 10, r: 8, done: false } } },
          { w: 10, r: 10, done: true, sides: { L: { w: 10, r: 10, done: true }, R: { w: 10, r: 10, done: true } } }
        ]
      }] },
      { id: 'w-assisted', d: D('2026-07-20'), name: 'Assisted day', start: 0, end: 60000, prs: [], entries: [{
        id: 'cx-assisted', target: { sets: 1, reps: 10 }, sets: [{ w: 40, r: 10, done: true }]
      }] }
    ]
  };
  const listed = runTool('list_workouts', {}, S2, NOW);
  const side = listed.workouts.find(w => w.id === 'w-side');
  assert.equal(side.sets_done, 3, 'each ticked side is one completed set');
  assert.equal(side.sets_planned, 4, 'a per-side target of two sets is four planned units');
  assert.equal(side.volume, 300, 'one side on the first set, both on the second');
  const full = runTool('get_workout', { workout_id: 'w-side' }, S2, NOW);
  assert.equal(full.sets_done, 3);
  assert.equal(full.sets_planned, 4);
  assert.equal(full.volume, 300);
  const one = runTool('estimate_1rm', { exercise_id: '0001' }, S2, NOW);
  assert.equal(one.best.w, 10);
  assert.equal(one.best.est, 13.3, 'the unticked side is not a completed effort');
  // An assisted machine has no 1RM (the load is assistance, not weight lifted).
  assert.equal(runTool('estimate_1rm', { exercise_id: 'cx-assisted' }, S2, NOW).best, null);
  assert.ok(!runTool('estimate_1rm', {}, S2, NOW).records.some(r => r.id === 'cx-assisted'));
});

test('a per-side warm-up row adds neither done sets nor volume', () => {
  const S2 = {
    ...S,
    workouts: [{ id: 'w-warm', d: D('2026-07-21'), name: 'Warm day', start: 0, end: 60000, prs: [], entries: [{
      id: '0001', target: { sets: 2, side: true },
      sets: [
        { phase: 'warmup', sides: { L: { w: 20, r: 10, done: true }, R: { w: 20, r: 10, done: true } } },
        { sides: { L: { w: 30, r: 8, done: true }, R: { w: 30, r: 8, done: false } } }
      ]
    }] }]
  };
  const full = runTool('get_workout', { workout_id: 'w-warm' }, S2, NOW);
  assert.equal(full.sets_done, 1);
  assert.equal(full.sets_planned, 4);
  assert.equal(full.volume, 240);
});

test('estimate_1rm reads rest-pause clusters the way the app does, and drops add only volume', () => {
  const S2 = {
    ...S,
    customEx: [{ id: 'cx-drop', n: 'Cable fly', bp: 'chest', tg: 'chest' }],
    workouts: [{ id: 'w-rp', d: D('2026-07-20'), name: 'Rest-pause', start: 0, end: 60000, prs: [], entries: [
      { id: '0001', sets: [{ w: 30, r: 9, done: true, type: 'restpause', clusters: [{ r: 2 }, { r: 2 }] }] },
      { id: 'cx-drop', sets: [{ w: 20, r: 10, done: true, type: 'dropset', drops: [{ w: 10, r: 10 }] }] }
    ] }]
  };
  const rp = runTool('estimate_1rm', { exercise_id: '0001' }, S2, NOW);
  assert.equal(rp.best.r, 5, 'the activation set before the bursts, not the 9-rep total');
  assert.equal(rp.best.est, 35);
  const listed = runTool('list_workouts', {}, S2, NOW).workouts[0];
  assert.equal(listed.volume, 570, 'the 30x9 set plus the drops (20x10 + 10x10)');
  const one = runTool('estimate_1rm', { exercise_id: 'cx-drop' }, S2, NOW);
  assert.equal(one.best.w, 20);
  assert.equal(one.best.r, 10);
});

test('get_week_plan honours a combined day (dayPlanIds) and ignores a stale list', () => {
  const today = new Date(NOW).toISOString().slice(0, 10);
  const routines = [
    ...S.routines,
    { id: 'r2', name: 'Upper', ex: [{ id: '0001', sets: 3, reps: 8, mode: 'reps' }] },
    { id: 'r3', name: 'Lower', ex: [{ id: '0001', sets: 3, reps: 8, mode: 'reps' }] }
  ];
  const combined = { ...S, routines, dayPlan: { [today]: 'r2' }, dayPlanIds: { [today]: ['r2', 'r3'] } };
  assert.deepEqual(runTool('get_week_plan', {}, combined, NOW).today_routine_ids, ['r2', 'r3']);
  // An older client that rewrites dayPlan alone leaves a stale list that must not win.
  const stale = { ...combined, dayPlan: { [today]: 'r1' } };
  assert.deepEqual(runTool('get_week_plan', {}, stale, NOW).today_routine_ids, ['r1']);
});

test('get_week_plan follows an active queue and a pinned queue session', () => {
  const today = new Date(NOW).toISOString().slice(0, 10);
  const routines = [...S.routines, { id: 'r2', name: 'Upper', ex: [{ id: '0001', sets: 3, reps: 8, mode: 'reps' }] }];
  const S2 = {
    ...S, routines, week: {}, dayPlan: {},
    queue: { ids: ['r1', 'r2'], since: NOW - 1000, startsOn: today }
  };
  assert.deepEqual(runTool('get_week_plan', {}, S2, NOW).today_routine_ids, ['r1']);
  const pinned = { ...S2, dayPlan: { [today]: 'r2' } };
  assert.deepEqual(runTool('get_week_plan', {}, pinned, NOW).today_routine_ids, ['r2']);
  const done = {
    ...S2,
    workouts: [...S.workouts, {
      id: 'w-r1', d: today, name: 'Full body A', start: NOW + 10, end: NOW + 1000, routineIds: ['r1'], entries: []
    }]
  };
  assert.deepEqual(runTool('get_week_plan', {}, done, NOW).today_routine_ids, ['r2']);
});

test('dumbbell volume counts both bells for a non-one-arm "each" entry, and one for one-arm', () => {
  const S2 = {
    ...S,
    workouts: [
      { id: 'w-db-each', d: D('2026-07-20'), name: 'DB each', start: 0, end: 60000, prs: [], entries: [{
        id: '0289', target: { sets: 1, reps: 10, dbLoad: 'each' }, sets: [{ w: 20, r: 10, done: true }]
      }] },
      { id: 'w-db-one', d: D('2026-07-20'), name: 'DB one-arm', start: 0, end: 60000, prs: [], entries: [{
        id: '0289', target: { sets: 1, reps: 10, dbLoad: 'each', side: true }, sets: [{ w: 20, r: 10, done: true }]
      }] },
      { id: 'w-db-total', d: D('2026-07-20'), name: 'DB total', start: 0, end: 60000, prs: [], entries: [{
        id: '0289', target: { sets: 1, reps: 10, dbLoad: 'total' }, sets: [{ w: 20, r: 10, done: true }]
      }] }
    ]
  };
  const byId = Object.fromEntries(runTool('list_workouts', {}, S2, NOW).workouts.map(w => [w.id, w.volume]));
  assert.equal(byId['w-db-each'], 400);
  assert.equal(byId['w-db-one'], 200);
  assert.equal(byId['w-db-total'], 200);
});

test('get_measurements keeps only values inside the 12-week window', () => {
  const old = new Date(NOW - 100 * 86400000).toISOString().slice(0, 10);
  const S2 = {
    ...S,
    measurements: [
      { d: old, v: { waist: 100 } },
      { d: D('2026-07-20'), v: { waist: 80 } }
    ]
  };
  const out = runTool('get_measurements', {}, S2, NOW);
  assert.equal(out.measurements.length, 1);
  assert.equal(out.measurements[0].last, 80);
  const onlyOld = runTool('get_measurements', {}, { ...S, measurements: [{ d: old, v: { waist: 100 } }] }, NOW);
  assert.deepEqual(onlyOld.measurements, []);
});

test('get_workout keeps per-side rows, drops and rest-pause clusters', () => {
  const S2 = {
    ...S,
    workouts: [{ id: 'w-struct', d: D('2026-07-20'), name: 'Structured', start: 0, end: 60000, prs: [], entries: [{
      id: '0001', target: { sets: 3, reps: 10 }, sets: [
        { w: 10, r: 10, done: true, sides: { L: { w: 10, r: 10, done: true }, R: { w: 10, r: 8, done: false } } },
        { w: 30, r: 9, done: true, type: 'restpause', clusters: [{ r: 2 }, { r: 2 }] },
        { w: 20, r: 10, done: true, type: 'dropset', drops: [{ w: 10, r: 10 }] }
      ]
    }] }]
  };
  const sets = runTool('get_workout', { workout_id: 'w-struct' }, S2, NOW).entries[0].sets;
  assert.deepEqual(sets[0].sides, { L: { done: true, w: 10, r: 10 }, R: { done: false, w: 10, r: 8 } });
  assert.equal(sets[1].type, 'restpause');
  assert.deepEqual(sets[1].clusters, [{ r: 2 }, { r: 2 }]);
  assert.equal(sets[2].type, 'dropset');
  assert.deepEqual(sets[2].drops, [{ w: 10, r: 10 }]);
});

test('estimate_1rm table uses the same rest-pause and assisted rules as the detail branch', () => {
  const S2 = {
    ...S,
    customEx: [{ id: 'cx-assisted', n: 'Assisted pull-up', eq: 'leverage machine', bp: 'back', tg: 'lats' }],
    workouts: [{ id: 'w-rp', d: D('2026-07-20'), name: 'Rest-pause', start: 0, end: 60000, prs: [], entries: [
      { id: '0001', sets: [{ w: 30, r: 9, done: true, type: 'restpause', clusters: [{ r: 2 }, { r: 2 }] }] },
      { id: 'cx-assisted', sets: [{ w: 40, r: 10, done: true }] }
    ] }]
  };
  const one = runTool('estimate_1rm', { exercise_id: '0001' }, S2, NOW);
  const table = runTool('estimate_1rm', {}, S2, NOW);
  const row = table.records.find(r => r.id === '0001');
  assert.equal(one.best.est, 35);
  assert.equal(row.best, one.best.est);
  assert.ok(!table.records.some(r => r.id === 'cx-assisted'));
});

test('muscle_balance counts only sessions inside the 60-session consent window', () => {
  const workouts = Array.from({ length: 61 }, (_, i) => ({
    id: 'w-m' + i, d: D('2026-07-20'), name: 'Muscle ' + i, start: 0, end: 60000, prs: [],
    entries: [{ id: '0001', sets: [{ w: 10, r: 10, done: true }] }]
  }));
  const out = runTool('muscle_balance', {}, { ...S, workouts }, NOW);
  const abs = out.muscles.find(m => m.muscle === 'abs');
  assert.ok(abs);
  assert.equal(abs.sets7d, 60);
});
