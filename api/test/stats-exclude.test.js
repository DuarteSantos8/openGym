/* An exercise left out of statistics and records (R10, frontend/src/lib/stats-exclude.js). The
   Coach honours it where it reads a record: the strength records it is shown, and the PR count of
   a session and of the debrief card. The sessions themselves (the log the coach reads to judge
   progression) keep every set, as the app's History does; so do the stall picture and the
   muscle coverage, which read training as it happened, like progression and recovery.
   isStatsExcluded is a hand copy (api/domain/stats-exclude.js, which core/context.js re-exports):
   the parity test pins it to the app's. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState, D } from './helpers.mjs';
import { isStatsExcluded as appIsStatsExcluded } from '../../frontend/src/lib/stats-exclude.js';
import { isStatsExcluded } from '../domain/stats-exclude.js';

tempData();
const payload = await import('../coach/core/payload.js');
const context = await import('../coach/core/context.js');
const { handleFor } = await import('../coach/handle.js');

const OFF = { exStatsOff: { '0001': { off: true, _ts: 2 } } };
const state = (over = {}) => sampleState({
  workouts: [
    { id: 'w1', d: D('2026-07-13'), name: 'Full body A', start: 1000, end: 1000 + 40 * 60000, vol: 500, prs: [], entries: [{ id: '0001', sets: [{ w: 18, r: 10, done: true }] }] },
    { id: 'w2', d: D('2026-07-20'), name: 'Full body A', start: 1000, end: 1000 + 45 * 60000, vol: 600, prs: ['0001', '0032'], entries: [
      { id: '0001', sets: [{ w: 20, r: 10, done: true }, { w: 20, r: 9, done: true }] },
      { id: '0032', sets: [{ w: 50, r: 8, done: true }] }
    ] }
  ],
  ...over
});

test('isStatsExcluded is the app\'s rule (parity)', () => {
  const cases = [
    [{}, '0001'], [{ exStatsOff: null }, '0001'], [{ exStatsOff: [] }, '0001'], [{ exStatsOff: 'x' }, '0001'],
    [{ exStatsOff: { '0001': true } }, '0001'], [{ exStatsOff: { '0001': { off: 1 } } }, '0001'],
    [{ exStatsOff: { '0001': { off: 'true' } } }, '0001'], [{ exStatsOff: { '0001': { off: false, _ts: 3 } } }, '0001'],
    [{ exStatsOff: { '0001': { off: true, _ts: 3 } } }, '0001'], [{ exStatsOff: { '0001': { off: true } } }, '0002'],
    [{ exStatsOff: { '0001': { off: true } } }, null], [{ exStatsOff: { '0001': [] } }, '0001'],
    [null, '0001'], [undefined, '0001'], [{ exStatsOff: { undefined: { off: true } } }, undefined],
  ];
  for (const [S, id] of cases) assert.equal(isStatsExcluded(S, id), appIsStatsExcluded(S, id), JSON.stringify([S, id]));
});

test('the strength records the Coach is shown skip it', () => {
  const now = Date.parse(D('2026-07-21') + 'T12:00:00Z');
  assert.ok(context.recordsOf(state(), now).some(r => r.id === '0001'));
  const off = context.recordsOf(state(OFF), now);
  assert.equal(off.some(r => r.id === '0001'), false);
  assert.ok(off.some(r => r.id === '0032'));
});

test('a session\'s PR count skips it; its sets stay in the session the Coach reads', () => {
  const on = payload.build(state(), { handle: handleFor('u'), kind: 'debrief', workoutId: 'w2' });
  assert.equal(on.session.prs, 2);
  const p = payload.build(state(OFF), { handle: handleFor('u'), kind: 'debrief', workoutId: 'w2' });
  assert.equal(p.session.prs, 1);
  assert.equal(p.session.entries[0].sets.length, 2);
  const ask = payload.build(state(OFF), { handle: handleFor('u'), kind: 'ask', note: 'how did it go?' });
  assert.deepEqual(ask.window.workouts.map(w => w.prs), [0, 1]);
  const adapt = payload.build(state(OFF), { handle: handleFor('u'), kind: 'adapt', today: { entries: [{ id: '0032', sets: [] }] }, focus: { entry: 0, reason: 'other' } });
  assert.ok(adapt.window.workouts.every(w => w.prs <= 1));
});

test('the debrief card\'s PR count skips it, the volume and sets of the log stay', () => {
  assert.equal(payload.workoutMeta(state(), 'w2').prs, 2);
  const m = payload.workoutMeta(state(OFF), 'w2');
  assert.equal(m.prs, 1);
  assert.equal(m.sets, 3);
  assert.equal(m.vol, 600);
});
