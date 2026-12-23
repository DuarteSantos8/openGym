import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareAccounts, readFingerprint } from '../scripts/compare-accounts.mjs';

const at = '2026-12-01T00:00:00+00:00', later = '2026-12-23T08:00:00+00:00', backupAt = new Date('2026-12-23T06:00:00Z');
const print = (users, more = {}) => ({ timeZone: 'UTC', server: '17.12', tables: { 'auth.users': users }, schema: { columns: 'c', rowSecurityOff: 0 }, ...more });
const three = [['1', 'a', at], ['2', 'b', at], ['3', 'c', at]];
const run = (a, b, o = { backupAt }) => compareAccounts(a, b, o);

test('the same accounts pass, and a change after the backup is explained', () => {
  assert.equal(run(print(three), print(three)).pass, true);
  const r = run(print([['1', 'new', later], three[1], three[2], ['4', 'd', later]]), print(three));
  assert.equal(r.pass, true);
  assert.deepEqual(r.tables['auth.users'], { first: 4, second: 3, same: 2, changedSinceBackup: 1, addedSinceBackup: 1, unexplained: 0 });
});

test('a lost, altered or extra row fails', () => {
  for (const copy of [three.slice(1), [['1', 'x', at], three[1], three[2]], [...three, ['9', 'z', later]]]) {
    assert.equal(run(print(three), print(copy)).pass, false);
  }
});

test('structure and row security are checked', () => {
  assert.match(run(print(three), print(three, { schema: { columns: 'other', rowSecurityOff: 0 } })).problems[0], /structure differs: columns/);
  assert.match(run(print(three), print(three, { schema: { columns: 'c', rowSecurityOff: 1 } })).problems[0], /row security/);
});

test('across the updates no row may change, however new, while the structure may', () => {
  const updated = { schema: { columns: 'more', rowSecurityOff: 0 } };
  assert.equal(run(print(three), print(three, updated), { updates: true }).pass, true);
  assert.equal(run(print([['1', 'a', later]]), print([['1', 'x', later]], updated), { updates: true }).pass, false);
});

test('an unusable comparison is an error, not a pass', () => {
  assert.throws(() => run(print(three), print([])), /no accounts/);
  assert.throws(() => run(print(three), print(three), {}), /backup-at/);
  assert.throws(() => run(print(three), print(three, { timeZone: 'CET' })), /UTC/);
  assert.throws(() => run(print(three), {}), /not a fingerprint/);
});

test('the wrappings of the SQL editor and the connector are taken off', () => {
  const p = print(three);
  for (const v of [p, [{ fingerprint: p }], { fingerprint: JSON.stringify(p) }]) assert.deepEqual(readFingerprint(JSON.stringify(v)), p);
});
