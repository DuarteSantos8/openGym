/* B10: a programme whose weeks move on by sessions can ask for EACH scheduled routine
 * (advance: 'sessions_each') instead of any N sessions (advance: 'sessions', R7, unchanged).
 *
 * api/coach/core/programme-progress.js is the canonical engine: the app's programmeStatus and the
 * Coach's programmeWeek are thin callers of it, so there is one implementation of the rule, not
 * two. frontend/src/lib/programme-week-parity.test.js pins the two callers together. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { programmeProgress, requirementsOf, advanceOf } from '../coach/core/programme-progress.js';

const routines = [{ id: 'A', name: 'A', ex: [] }, { id: 'B', name: 'B', ex: [] }, { id: 'C', name: 'C', ex: [] }];
const ms = (d, hh = 10) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:00:00Z`);
let seq = 0;
const W = (d, rids, hh = 10) => ({ id: 'w' + (++seq), d, start: ms(d, hh), routineIds: [].concat(rids), name: 'x', entries: [] });
// Routine A twice a week, B once, C once: four sessions, three routines.
const programme = (extra = {}) => ({ id: 'P', name: 'Block', at: 1, days: { 1: ['A'], 3: ['A'], 4: ['B'], 5: ['C'] }, weeks: [{}, {}, {}], ...extra });
const run = (extra = {}) => ({ id: 'P', startedOn: '2026-10-19', cycle: 1, bump: 0, from: { week: 1, n: 0, d: '2026-10-19', ts: ms('2026-10-19', 8) }, ...extra });
const S = (workouts = [], extra = {}) => ({ unit: 'kg', weekStart: 1, routines, week: {}, workouts, programmes: {}, programme: null, ...extra });
const at = (workouts, p = programme({ advance: 'sessions_each' }), r = run(), today = '2026-12-31') =>
  programmeProgress(S(workouts), p, r, today);

test('advanceOf reads the three ways a programme moves on', () => {
  assert.equal(advanceOf({}), 'calendar');
  assert.equal(advanceOf({ advance: 'sessions' }), 'sessions');
  assert.equal(advanceOf({ advance: 'sessions_each' }), 'sessions_each');
  assert.equal(advanceOf({ advance: 'moon' }), 'calendar', 'a value a newer app wrote is not one of ours');
});

test('the requirements come from the scheduled slots, repeats kept, unknown routines left out', () => {
  assert.deepEqual([...requirementsOf(programme(), new Set(['A', 'B', 'C'])).entries()], [['A', 2], ['B', 1], ['C', 1]]);
  assert.deepEqual([...requirementsOf(programme({ days: { 1: ['A', 'A'], 4: ['Z'] } }), new Set(['A'])).entries()], [['A', 2]]);
  assert.deepEqual([...requirementsOf(programme({ days: undefined, sequence: ['A', 'rest', 'B', 'rest'] }), new Set(['A', 'B'])).entries()], [['A', 1], ['B', 1]]);
  assert.deepEqual([...requirementsOf(programme({ days: {} }), new Set(['A'])).entries()], []);
});

test('surplus sessions of one routine never stand in for another', () => {
  const st = at([W('2026-10-19', 'A'), W('2026-10-20', 'A'), W('2026-10-21', 'A'), W('2026-10-22', 'A')]);
  assert.equal(st.week, 1, 'four sessions of A do not end a week that also asks for B and C');
  assert.deepEqual(st.sessions, { done: 2, of: 4, credited: { A: 2 }, remaining: [{ id: 'B', need: 1 }, { id: 'C', need: 1 }] });
});

test('the week advances once every routine has met its requirement, and only then', () => {
  const w = [W('2026-10-19', 'A'), W('2026-10-20', 'A'), W('2026-10-21', 'B')];
  assert.equal(at(w).week, 1);
  assert.deepEqual(at(w).sessions.remaining, [{ id: 'C', need: 1 }]);
  const st = at([...w, W('2026-10-22', 'C')]);
  assert.equal(st.week, 2);
  assert.deepEqual(st.sessions, { done: 0, of: 4, credited: {}, remaining: [{ id: 'A', need: 2 }, { id: 'B', need: 1 }, { id: 'C', need: 1 }] });
});

test('a routine counts at most once per workout, and a merged session credits each of its routines', () => {
  const st = at([W('2026-10-19', ['A', 'A']), W('2026-10-20', ['A', 'B'])]);
  assert.deepEqual(st.sessions.credited, { A: 2, B: 1 });
  assert.equal(st.week, 1);
});

test('credits are capped at the requirement', () => {
  const st = at([W('2026-10-19', 'A'), W('2026-10-20', 'A'), W('2026-10-21', 'A'), W('2026-10-22', 'A'), W('2026-10-23', 'A')]);
  assert.deepEqual(st.sessions.credited, { A: 2 });
  assert.equal(st.sessions.done, 2);
});

test('a workout that ends a week is not reused in the next one', () => {
  const p = programme({ days: { 1: ['A'], 4: ['B'] }, advance: 'sessions_each' });
  const ended = at([W('2026-10-19', ['A', 'B'])], p);
  assert.equal(ended.week, 2);
  assert.deepEqual(ended.sessions.credited, {}, 'the same workout does not also open the next week');
  const surplus = at([W('2026-10-19', ['A', 'B']), W('2026-10-20', ['A', 'A'])], p);
  assert.equal(surplus.week, 2);
  assert.deepEqual(surplus.sessions.credited, { A: 1 }, 'the second workout credits A once, never twice');
  assert.deepEqual(surplus.sessions.remaining, [{ id: 'B', need: 1 }]);
});

test('out-of-order records are read the same way as ordered ones', () => {
  const ordered = [W('2026-10-19', 'A'), W('2026-10-20', 'A'), W('2026-10-21', 'B'), W('2026-10-22', 'C'), W('2026-10-23', 'A')];
  const shuffled = [ordered[4], ordered[1], ordered[3], ordered[0], ordered[2]];
  assert.deepEqual(at(shuffled), at(ordered));
});

test('two workouts on one day are ordered by their start, and the order of the log breaks a tie', () => {
  const p = programme({ days: { 1: ['A'], 4: ['B'] }, advance: 'sessions_each' });
  const early = W('2026-10-19', 'A', 8), late = W('2026-10-19', 'B', 20);
  assert.deepEqual(at([late, early], p), at([early, late], p));
});

test('a deleted workout stops counting, so a finished week steps back', () => {
  const w = [W('2026-10-19', 'A'), W('2026-10-20', 'A'), W('2026-10-21', 'B'), W('2026-10-22', 'C')];
  assert.equal(at(w).week, 2);
  assert.equal(at(w.slice(0, 3)).week, 1);
});

test('a session before the mark does not count, and nothing counts while paused', () => {
  // A twice a week and B once: the 06:00 session, counted, would have met A's second slot and
  // ended the week with the B that follows.
  const p = programme({ days: { 1: ['A'], 3: ['A'], 4: ['B'] }, advance: 'sessions_each' });
  const before = at([W('2026-10-19', 'A', 6), W('2026-10-19', 'A', 18), W('2026-10-20', 'B')], p);
  assert.equal(before.week, 1, 'the 06:00 session is before the 08:00 mark');
  assert.deepEqual(before.sessions.credited, { A: 1, B: 1 });
  assert.deepEqual(before.sessions.remaining, [{ id: 'A', need: 1 }]);
  // The same programme without the early session ends the week.
  assert.equal(at([W('2026-10-19', 'A', 18), W('2026-10-20', 'A'), W('2026-10-21', 'B')], p).week, 2);
  const paused = at([W('2026-10-19', 'A', 18), W('2026-10-20', 'A'), W('2026-10-21', 'B')], p, run({ pausedOn: '2026-10-21' }), '2026-11-30');
  assert.equal(paused.paused, true);
  assert.equal(paused.week, 1);
  assert.deepEqual(paused.sessions.credited, { A: 2 }, 'the session of the pause does not count');
  assert.deepEqual(paused.sessions.remaining, [{ id: 'B', need: 1 }]);
});

test('a programme with no sessions scheduled never advances', () => {
  const st = at([W('2026-10-19', 'A')], programme({ days: {}, advance: 'sessions_each' }));
  assert.equal(st.week, 1);
  assert.equal(st.done, false);
  assert.deepEqual(st.sessions, { done: 0, of: 0, credited: {}, remaining: [] });
});

test('a mark carries per-routine credit, and one that satisfies the week ends it', () => {
  const p = programme({ advance: 'sessions_each', weeks: [{}, {}, {}, {}, {}, {}] });
  const partly = at([W('2026-10-19', 'B')], p, run({ from: { week: 3, n: 2, r: { A: 2 }, d: '2026-10-19', ts: ms('2026-10-19', 8) } }));
  assert.equal(partly.week, 3);
  assert.deepEqual(partly.sessions.credited, { A: 2, B: 1 });
  assert.deepEqual(partly.sessions.remaining, [{ id: 'C', need: 1 }]);
  const whole = at([], p, run({ from: { week: 3, n: 4, r: { A: 2, B: 1, C: 1 }, d: '2026-10-19', ts: ms('2026-10-19', 8) } }));
  assert.equal(whole.week, 4);
});

test('a mark without per-routine credit is not read as credit for the new mode', () => {
  const st = at([W('2026-10-19', 'A')], programme({ advance: 'sessions_each' }), run({ from: { week: 2, n: 3, d: '2026-10-19', ts: ms('2026-10-19', 8) } }));
  assert.equal(st.week, 2);
  assert.deepEqual(st.sessions.credited, { A: 1 });
});

test('the legacy mode still counts any N sessions, exactly as before', () => {
  const p = programme({ advance: 'sessions' });
  const st = at([W('2026-10-19', 'A'), W('2026-10-20', 'A'), W('2026-10-21', 'A'), W('2026-10-22', 'A')], p);
  assert.equal(st.week, 2, 'four sessions of any routine end a week that asks for four');
  assert.deepEqual(st.sessions, { done: 0, of: 4 });
  const merged = at([W('2026-10-19', ['A', 'B']), W('2026-10-20', 'C')], p);
  assert.equal(merged.week, 1);
  assert.deepEqual(merged.sessions, { done: 3, of: 4 });
  const marked = at([W('2026-10-19', 'A')], p, run({ from: { week: 2, n: 3, d: '2026-10-19', ts: ms('2026-10-19', 8) } }));
  assert.equal(marked.week, 3);
  assert.deepEqual(marked.sessions, { done: 0, of: 4 });
});

test('the engine is pure: the same input answers the same, and nothing is written', () => {
  const w = [W('2026-10-19', 'A'), W('2026-10-20', 'B')];
  const s = S(w), p = programme({ advance: 'sessions_each' }), r = run();
  const before = JSON.stringify({ s, p, r });
  const first = programmeProgress(s, p, r, '2026-12-31');
  const second = programmeProgress(s, p, r, '2026-12-31');
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify({ s, p, r }), before);
});

test('every week of the block can be completed, and then the programme is done', () => {
  const w = [];
  for (const d of ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22']) w.push(W(d, d === '2026-10-21' ? 'B' : d === '2026-10-22' ? 'C' : 'A'));
  const three = [...w, ...w.map(x => ({ ...x, id: x.id + 'b', d: '2026-11-02' })), ...w.map(x => ({ ...x, id: x.id + 'c', d: '2026-11-09' }))];
  const st = at(three, programme({ advance: 'sessions_each', weeks: [{}, {}, {}] }), run(), '2026-11-30');
  assert.equal(st.done, true);
  assert.equal(st.week, 3);
  assert.equal(st.sessions, undefined, 'a finished programme has no open week');
});

test('nothing running, its programme gone, or no date', () => {
  assert.equal(programmeProgress(S([]), null, run(), '2026-10-29'), null);
  assert.equal(programmeProgress(S([]), programme(), { id: 'gone', startedOn: '2026-10-19' }, '2026-10-29'), null);
  assert.equal(programmeProgress(S([]), programme(), run(), undefined), null);
  assert.equal(programmeProgress(S([]), programme(), { id: 'P' }, '2026-10-29'), null);
});
