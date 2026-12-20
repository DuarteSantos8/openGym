/* An exercise left out of statistics and records (R10, frontend/src/lib/stats-exclude.js).
   isStatsExcluded is a hand copy (api/domain/stats-exclude.js, read by the integration events and
   the trainer projections): the parity test pins it to the app's. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isStatsExcluded as appIsStatsExcluded } from '../../frontend/src/lib/stats-exclude.js';
import { isStatsExcluded } from '../domain/stats-exclude.js';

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
