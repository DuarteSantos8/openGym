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
