/* durableAccountGone (durable.js) is the proof the outbox finishes a refused deletion on, so it has
 * to fail closed: only an inventory of the shape loadDb keeps — an object with a `users` array —
 * can show that an account is gone. A primary that is missing, unreadable or parses to anything
 * else proves nothing, because db.json.bak is what a restart falls back to and it may still hold
 * the profile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { durableAccountGone } from '../durable.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gym-gone-'));

test('a valid inventory is the only proof that an account is gone', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbFile = path.join(dir, 'db.json');
  const db = { users: [] };

  fs.writeFileSync(dbFile, JSON.stringify({ users: [{ id: 'u1' }, { id: 'u2' }], creds: [], subs: [], invites: [] }));
  assert.equal(durableAccountGone('u3', db, dbFile), true, 'a valid inventory without the account proves it gone');
  assert.equal(durableAccountGone('u1', db, dbFile), false, 'a valid inventory holding the account proves nothing of the sort');
  fs.writeFileSync(dbFile, JSON.stringify({ users: [] }));
  assert.equal(durableAccountGone('u1', db, dbFile), true, 'a valid empty inventory is still a valid one');

  // Memory is not proof either way: an account still in memory is never gone.
  assert.equal(durableAccountGone('u1', { users: [{ id: 'u1' }] }, dbFile), false, 'memory holds the account');
});

test('a missing, unreadable or wrong-shaped inventory proves nothing', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbFile = path.join(dir, 'db.json');
  const db = { users: [] };

  // No primary at all, and the backup a restart would fall back to still holds the account.
  fs.writeFileSync(dbFile + '.bak', JSON.stringify({ users: [{ id: 'u1' }] }));
  assert.equal(durableAccountGone('u1', db, dbFile), false, 'a missing primary with a backup that holds the account');
  assert.equal(durableAccountGone('u9', db, dbFile), false, 'and no primary is no proof for an account it never held');

  for (const [what, text] of [
    ['null', 'null'],
    ['an empty object', '{}'],
    ['a users that is not an array', JSON.stringify({ users: 'oops' })],
    ['a users that is null', JSON.stringify({ users: null })],
    ['an array', '[]'],
    ['a number', '0'],
    ['a string', '"nope"'],
    ['something that is not JSON', '{not json'],
    // A malformed member makes the whole inventory untrustworthy: it cannot show who is absent.
    ['a users array holding null', JSON.stringify({ users: [null] })],
    ['a users array holding an entry without an id', JSON.stringify({ users: [{}] })],
    ['a users array holding a non-string id', JSON.stringify({ users: [{ id: 42 }] })],
    ['a users array holding an empty id', JSON.stringify({ users: [{ id: '' }] })],
    ['a users array holding an array', JSON.stringify({ users: [[]] })],
    ['a users array with one good member and one malformed', JSON.stringify({ users: [{ id: 'u2' }, null] })],
  ]) {
    fs.writeFileSync(dbFile, text);
    assert.equal(durableAccountGone('u1', db, dbFile), false, `${what} proves nothing`);
  }

  // A well-formed inventory is still the proof it was.
  fs.writeFileSync(dbFile, JSON.stringify({ users: [{ id: 'u2', name: 'Ana' }] }));
  assert.equal(durableAccountGone('u1', db, dbFile), true, 'a well-formed inventory still proves absence');
  // Nor does a malformed in-memory list prove anything.
  assert.equal(durableAccountGone('u1', { users: [null] }, dbFile), false, 'a malformed in-memory list proves nothing');
});
