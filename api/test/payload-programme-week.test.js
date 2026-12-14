/* What the Coach is told about a running programme (R7): the week the app shows, by the calendar
 * from the profile's week start, or by sessions done with this week's count; a programme whose
 * weeks move on by sessions says so. The copy itself is pinned to the app's programmeStatus by
 * frontend/src/lib/programme-week-parity.test.js. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers.mjs';

tempData();
const payload = await import('../coach/core/payload.js');
const { programmeWeek } = await import('../domain/programme-week.js');
const { validateReview } = await import('../coach/core/validate-output.js');

const NOW = Date.parse('2026-10-29T12:00:00Z');   // a Thursday
const routines = [{ id: 'push', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 80 }] }, { id: 'legs', name: 'Legs', ex: [{ id: '0043', sets: 3, reps: 5, weight: 100 }] }];
const base = (programme, run, extra = {}) => ({
  unit: 'kg', routines, week: { 1: ['push'], 4: ['legs'] }, workouts: [],
  programmes: { p1: { id: 'p1', name: 'Block', at: 1, days: { 1: ['push'], 4: ['legs'] }, weeks: [{}, {}, {}], ...programme } },
  programme: { id: 'p1', cycle: 1, bump: 0, ...run }, ...extra
});
const W = (d, rid, hh = 10) => ({ id: d + rid, d, start: Date.parse(`${d}T${hh}:00:00Z`), routineIds: [rid], name: rid, entries: [] });

test('by the calendar: the calendar week from the week start, not whole weeks since the start day', () => {
  // Started on a Thursday a week ago tomorrow: the app is in week 2 since Monday.
  const S = base({}, { startedOn: '2026-10-23' });
  assert.deepEqual(payload.cleanPlan(S, NOW).programmes[0].running, { startedOn: '2026-10-23', week: 2 });
  assert.equal(payload.cleanPlan({ ...S, weekStart: 0 }, Date.parse('2026-10-25T12:00:00Z')).programmes[0].running.week, 2);
  assert.equal(payload.cleanPlan(S, Date.parse('2026-11-16T12:00:00Z')).programmes[0].running.done, true);
});

test('by the calendar: a week repeated runs again next week, and says so', () => {
  const S = base({}, { startedOn: '2026-10-19', from: { week: 2, d: '2026-11-02' } });
  assert.deepEqual(payload.cleanPlan(S, NOW).programmes[0].running, { startedOn: '2026-10-19', week: 2, again: true });
  assert.deepEqual(payload.cleanPlan(S, Date.parse('2026-11-03T12:00:00Z')).programmes[0].running, { startedOn: '2026-10-19', week: 2 });
});

test('by sessions: the programme says so, and the running one counts this week\'s sessions', () => {
  const S = base({ advance: 'sessions' }, { startedOn: '2026-10-19', from: { week: 1, n: 0, d: '2026-10-19', ts: Date.parse('2026-10-19T08:00:00Z') } }, {
    workouts: [W('2026-10-19', 'push', '06'), W('2026-10-20', 'push'), W('2026-10-22', 'legs'), W('2026-10-27', 'push')]
  });
  const [p] = payload.cleanPlan(S, NOW).programmes;
  assert.equal(p.advance, 'sessions');
  assert.deepEqual(p.running, { startedOn: '2026-10-19', week: 2, sessions: { done: 1, of: 2 } });
  assert.equal(payload.cleanPlan({ ...S, programmes: { p1: { ...S.programmes.p1, advance: undefined } } }, NOW).programmes[0].advance, undefined);
});

test('by each scheduled routine (B10): the programme says so, and what this week still owes is named', () => {
  const S = base({ advance: 'sessions_each', days: { 1: ['push'], 3: ['push'], 4: ['legs'] } },
    { startedOn: '2026-10-19', from: { week: 1, n: 0, r: {}, d: '2026-10-19', ts: Date.parse('2026-10-19T08:00:00Z') } },
    { workouts: [W('2026-10-19', 'push'), W('2026-10-20', 'push'), W('2026-10-21', 'push')] });
  const [p] = payload.cleanPlan(S, NOW).programmes;
  assert.equal(p.advance, 'sessions_each');
  // Push twice a week and Legs once: three Push sessions are capped at Push's two slots, so Legs is what is owed.
  assert.deepEqual(p.running, { startedOn: '2026-10-19', week: 1, sessions: { done: 2, of: 3 }, remaining: [{ routineId: 'legs', need: 1 }] });
});

test('the copy answers null with nothing running, its programme gone, or no date', () => {
  assert.equal(programmeWeek({ programme: null }, '2026-10-29'), null);
  assert.equal(programmeWeek(base({}, { id: 'gone', startedOn: '2026-10-19' }), '2026-10-29'), null);
  assert.equal(programmeWeek(base({}, { startedOn: '2026-10-19' }), undefined), null);
});

test('the Coach writes a programme\'s weeks, not how they move on: `advance` does not pass the validator', () => {
  const S = base({ advance: 'sessions' }, { startedOn: '2026-10-19' });
  const plan = payload.cleanPlan(S, NOW);
  const x = validateReview({ coach_contract: 1, summary: 's', changes: [{ id: 'c1', type: 'programme', target: { programmeId: 'p1' },
    after: { advance: 'calendar', weeks: [{ rpe: 8 }, {}, { deload: true }] }, why: 'A lighter last week after two hard ones.' }] }, plan, {});
  assert.equal(x.ok, true, JSON.stringify(x.errors));
  assert.deepEqual(Object.keys(x.proposal.changes[0].after).sort(), ['name', 'weeks']);
  const fresh = validateReview({ coach_contract: 1, summary: 's', changes: [{ id: 'c1', type: 'programme', target: {},
    after: { name: 'New', advance: 'sessions', weeks: [{}] }, why: 'You asked for a block.' }] }, plan, {});
  assert.equal(fresh.ok, true, JSON.stringify(fresh.errors));
  assert.equal(fresh.proposal.changes[0].after.advance, undefined);
});
