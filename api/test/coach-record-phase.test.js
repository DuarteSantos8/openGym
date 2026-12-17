/* The Coach's records across a break of 26 weeks (#78, core/record-phase.js): the best is the
 * current phase's, the comeback's date is given, and the all-time best is kept as the reference. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordsOf } from '../coach/core/context.js';

const NOW = Date.parse('2026-11-08T12:00:00Z');
const lift = (id, d, w) => ({ id: 'w' + d, d, entries: [{ id, sets: [{ w, r: 1, done: true }] }] });

test('records: after a 26-week break the best is the comeback phase, with the all-time best beside it', () => {
  const S = { workouts: [
    lift('0025', '2024-12-01', 12),
    lift('0025', '2025-01-10', 14),
    lift('0025', '2026-10-20', 12),
    lift('0025', '2026-11-03', 13),
  ] };
  const [bench] = recordsOf(S, NOW);
  assert.equal(bench.best, 13);
  assert.equal(bench.bestOn, '2026-11-03');
  assert.equal(bench.phaseSince, '2026-10-20');
  assert.deepEqual(bench.allTimeBest, { value: 14, on: '2025-01-10' });
});

test('records: a short break is no new phase, and an all-time best that is not higher is not repeated', () => {
  const S = { workouts: [
    lift('0025', '2026-09-01', 14),
    lift('0025', '2026-10-20', 12),
    lift('0025', '2026-11-03', 13),
  ] };
  const [bench] = recordsOf(S, NOW);
  assert.equal(bench.best, 14);
  assert.equal(bench.bestOn, '2026-09-01');
  assert.equal(bench.phaseSince, undefined);
  assert.equal(bench.allTimeBest, undefined);
});
