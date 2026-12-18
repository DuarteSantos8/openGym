/* A record of removals from a collection this server does not know (a later app's) is kept and
   merged like the known ones: a server one release behind lost them, and the rows came back. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stampPut, mergeDeletions, visibleOptionalEntries } from '../sync-stamps.js';

test('a write that leaves out a later collection\'s removals keeps them, newest stamp per id', () => {
  const cur = { _rev: 3, nutritionEntries: [{ id: 'e1', _ts: 1 }], deleted: { laterThings: { a: 50, b: -60 } } };
  const next = { _rev: 3, nutritionEntries: [{ id: 'e1', _ts: 1 }], deleted: { laterThings: { a: 40, c: 70 } } };
  const out = stampPut(cur, next, { now: 100 });
  assert.deepEqual(out.deleted.laterThings, { a: 50, b: -60, c: 70 });
  const older = stampPut(cur, { _rev: 3, nutritionEntries: [{ id: 'e1', _ts: 1 }] }, { now: 100 });
  assert.deepEqual(older.deleted.laterThings, { a: 50, b: -60 });
  assert.deepEqual(visibleOptionalEntries(older, 'nutritionEntries').map(x => x.id), ['e1']);
});

test('a full reset does not carry a later collection\'s removals over', () => {
  const cur = { _rev: 3, resetAt: 5, deleted: { laterThings: { a: 50 }, nutritionEntries: { e1: 40 } } };
  const out = stampPut(cur, { _rev: 3, resetAt: 90 }, { now: 100 });
  assert.equal(out.deleted?.laterThings, undefined);
});

test('only plain names and finite non-zero stamps are kept', () => {
  const bad = JSON.parse('{"__proto__": {"x": 1}, "bad key!": {"x": 1}, "laterThings": {"constructor": 5, "s": "7", "n": null, "z": 0, "ok": 9}}');
  assert.deepEqual(mergeDeletions(bad, null), { laterThings: { ok: 9 } });
});
