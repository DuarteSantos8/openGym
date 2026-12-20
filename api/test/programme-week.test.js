/* Where a running programme stands (R7, B10): the week the app shows, by the calendar from the
 * profile's week start, or by sessions done with this week's count; a programme whose weeks move
 * on by sessions says so. api/domain/programme-week.js only finds the running programme and hands
 * it to programme-progress.js (tested in programme-progress.test.js), so what is pinned here is
 * that hand-over. The copy is pinned to the app's programmeStatus by
 * frontend/src/lib/programme-week-parity.test.js. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { programmeWeek } from '../domain/programme-week.js';

const TODAY = '2026-10-29';   // a Thursday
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
  assert.equal(programmeWeek(S, TODAY).week, 2);
  assert.equal(programmeWeek(S, TODAY).advance, 'calendar');
  assert.equal(programmeWeek({ ...S, weekStart: 0 }, '2026-10-25').week, 2);
  assert.equal(programmeWeek(S, '2026-11-16').done, true);
  assert.notEqual(programmeWeek(S, TODAY).done, true);
});

test('by the calendar: a week repeated runs again next week, and says so', () => {
  const S = base({}, { startedOn: '2026-10-19', from: { week: 2, d: '2026-11-02' } });
  const now = programmeWeek(S, TODAY);
  assert.equal(now.week, 2);
  assert.equal(now.again, true);
  const later = programmeWeek(S, '2026-11-03');
  assert.equal(later.week, 2);
  assert.notEqual(later.again, true);
});

test('by sessions: the programme says so, and the running one counts this week\'s sessions', () => {
  const S = base({ advance: 'sessions' }, { startedOn: '2026-10-19', from: { week: 1, n: 0, d: '2026-10-19', ts: Date.parse('2026-10-19T08:00:00Z') } }, {
    workouts: [W('2026-10-19', 'push', '06'), W('2026-10-20', 'push'), W('2026-10-22', 'legs'), W('2026-10-27', 'push')]
  });
  const st = programmeWeek(S, TODAY);
  assert.equal(st.advance, 'sessions');
  assert.equal(st.week, 2);
  assert.deepEqual({ done: st.sessions.done, of: st.sessions.of }, { done: 1, of: 2 });
});

test('by each scheduled routine (B10): the programme says so, and what this week still owes is named', () => {
  const S = base({ advance: 'sessions_each', days: { 1: ['push'], 3: ['push'], 4: ['legs'] } },
    { startedOn: '2026-10-19', from: { week: 1, n: 0, r: {}, d: '2026-10-19', ts: Date.parse('2026-10-19T08:00:00Z') } },
    { workouts: [W('2026-10-19', 'push'), W('2026-10-20', 'push'), W('2026-10-21', 'push')] });
  const st = programmeWeek(S, TODAY);
  assert.equal(st.advance, 'sessions_each');
  assert.equal(st.week, 1);
  // Push twice a week and Legs once: three Push sessions are capped at Push's two slots, so Legs is what is owed.
  assert.deepEqual({ done: st.sessions.done, of: st.sessions.of }, { done: 2, of: 3 });
  assert.deepEqual(st.sessions.remaining.map(r => ({ id: r.id, need: r.need })), [{ id: 'legs', need: 1 }]);
});

test('it answers null with nothing running, its programme gone, or no date', () => {
  assert.equal(programmeWeek({ programme: null }, TODAY), null);
  assert.equal(programmeWeek(base({}, { id: 'gone', startedOn: '2026-10-19' }), TODAY), null);
  assert.equal(programmeWeek(base({}, { startedOn: '2026-10-19' }), undefined), null);
});
