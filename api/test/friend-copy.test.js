// friends/push-copy.js is generated from frontend/src/lib/friend-notices.js and the locale packs
// (the api image has no frontend). A string changed on one side only fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('api/friends/push-copy.js matches the frontend strings (node scripts/build-friend-copy.mjs)', async t => {
  if (!fs.existsSync(path.join(API, '..', 'frontend', 'src', 'lib', 'friend-notices.js'))) return t.skip('no frontend next to the api');
  const { buildFriendCopy } = await import('../scripts/build-friend-copy.mjs');
  assert.equal(fs.readFileSync(path.join(API, 'friends', 'push-copy.js'), 'utf8'), await buildFriendCopy(),
    'api/friends/push-copy.js is out of date: run node scripts/build-friend-copy.mjs in api/');
});
