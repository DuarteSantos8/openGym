/* The social routes end to end against the real server.js: off by default, codes, a request and
   an accept, what a friend sees as the shares change, the leaderboard, removing, and a deleted
   account taking its friendships with it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const USERS = [{ id: 'u_ana', name: 'Ana' }, { id: 'u_ben', name: 'Ben' }, { id: 'u_cat', name: 'Cat' }];
const today = new Date().toISOString().slice(0, 10);
const LIFTER = {
  unit: 'kg', sex: 'male', _rev: 1, bodyweight: [{ d: today, w: 80 }],
  workouts: [{ id: 'w1', d: today, name: 'Push', entries: [{ id: '0025', sets: [{ w: 100, r: 1, done: true }] }] }],
};

async function start(t, env = { SOCIAL: 'on' }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-social-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_ben.json'), JSON.stringify(LIFTER));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(who ? { Cookie: `gymsid=${mint(who)}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return h;
}

test('off by default: 404 social-off, and nothing in the config', async t => {
  const { call } = await start(t, {});
  const r = await call('u_ana', 'GET', '/api/social');
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 'social-off');
  assert.equal((await call('u_ana', 'GET', '/api/config')).body.social, undefined);
});

test('friends from code to leaderboard', async t => {
  const h = await start(t);
  const { call } = h;
  assert.deepEqual((await call('u_ana', 'GET', '/api/config')).body.social, { on: true });
  assert.equal((await call(null, 'GET', '/api/config')).body.social, undefined);
  assert.equal((await call(null, 'GET', '/api/social')).status, 401);

  const ben = (await call('u_ben', 'GET', '/api/social')).body;
  assert.match(ben.code, /^FR-/);
  assert.equal((await call('u_ana', 'POST', '/api/social/request', { code: 'FR-ZZZZZ-ZZZZZ' })).body.code, 'unknown-code');
  const asked = (await call('u_ana', 'POST', '/api/social/request', { code: ben.code.toLowerCase() })).body;
  assert.equal(asked.status, 'pending');
  assert.equal(asked.outgoing[0].name, 'Ben');
  const inbox = (await call('u_ben', 'GET', '/api/social')).body;
  assert.equal(inbox.incoming[0].name, 'Ana');
  const id = inbox.incoming[0].id;
  // Not friends yet: nothing to see.
  assert.equal((await call('u_ana', 'GET', '/api/social/friend?id=' + id)).status, 404);
  assert.equal((await call('u_ana', 'POST', '/api/social/accept', { id })).body.code, 'not-pending');
  const now = (await call('u_ben', 'POST', '/api/social/accept', { id })).body;
  assert.equal(now.friends[0].name, 'Ana');
  assert.deepEqual(now.friends[0].youShare, { ranks: true, workouts: true, bodyweight: false });

  // Ana sees Ben's ranks (scores only) and workouts.
  let f = (await call('u_ana', 'GET', '/api/social/friend?id=' + id)).body;
  assert.equal(f.name, 'Ben');
  assert.equal(f.ranks.lifts[0].lift, '0025');
  assert.equal(f.ranks.lifts[0].score, 415); // 100 / 80 = 1.25 x, just past Intermediate (1.225 x at 80 kg)
  assert.equal(f.ranks.lifts[0].e1rm, undefined);
  assert.equal(f.workouts[0].name, 'Push');
  // Ben's session is in Ana's feed.
  const feed = (await call('u_ana', 'GET', '/api/social/feed')).body;
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].by, 'Ben');
  assert.equal(feed.items[0].name, 'Push');
  assert.equal(feed.items[0].friend, id);
  assert.equal(feed.items[0].owner, id);
  assert.equal(feed.items[0].workout, 'w1');
  assert.deepEqual(feed.items[0].social, { bumps: 0, bumped: false, comments: 0, last: null });
  assert.deepEqual((await call('u_ben', 'GET', '/api/social/feed')).body.items.filter(i => !i.mine), [], 'Ana has no workouts');
  // Effort: 10 for showing up and 1 for the set; a one day streak, on the board too.
  assert.equal(feed.items[0].points, 11);
  assert.deepEqual(feed.me, { streak: { days: 0, workouts: 0, best: 0, last: null, until: null }, points: 0, sessions: 0 });
  assert.equal(f.effort.points, 11);
  assert.equal(f.effort.streak.days, 1);
  let benRow = (await call('u_ana', 'GET', '/api/social/leaderboard')).body.rows.find(r => r.name === 'Ben');
  assert.equal(benRow.points, 11);
  assert.equal(benRow.streak.days, 1);
  assert.equal(benRow.ranked, true);
  // Without ranks but with workouts Ben stays for the points board, with no ranks in his row.
  await call('u_ben', 'POST', '/api/social/share', { id, share: { ranks: false } });
  benRow = (await call('u_ana', 'GET', '/api/social/leaderboard')).body.rows.find(r => r.name === 'Ben');
  assert.equal(benRow.points, 11);
  assert.equal(benRow.overall, undefined);
  assert.equal(benRow.ranked, false);
  await call('u_ben', 'POST', '/api/social/share', { id, share: { ranks: true } });
  // Ben shares body weight, stops sharing workouts.
  await call('u_ben', 'POST', '/api/social/share', { id, share: { bodyweight: true, workouts: false } });
  f = (await call('u_ana', 'GET', '/api/social/friend?id=' + id)).body;
  assert.equal(f.ranks.lifts[0].e1rm, 100);
  assert.equal(f.workouts, undefined);
  assert.equal((await call('u_ana', 'GET', '/api/social/feed')).body.items.length, 0, 'not shared any more');
  // Cat is no friend of Ben's.
  assert.equal((await call('u_cat', 'GET', '/api/social/friend?id=' + id)).status, 404);

  // Own ranks, with the numbers.
  const mine = (await call('u_ben', 'GET', '/api/social/ranks')).body;
  assert.equal(mine.lifts[0].bw, 80);
  assert.equal(mine.overall.tier, 'iron');

  const board = (await call('u_ana', 'GET', '/api/social/leaderboard')).body;
  assert.equal(board.rows.length, 2);
  assert.equal(board.rows[0].me, true);
  assert.equal(board.rows[0].overall.score, 0);
  assert.equal(board.rows[1].name, 'Ben');
  assert.equal(board.rows[1].lifts['0025'], 415);
  assert.equal(board.rows[1].fresh, true);
  assert.equal(board.rows[1].week, undefined, 'workouts are not shared any more');
  // Ben stops sharing ranks: off the board.
  await call('u_ben', 'POST', '/api/social/share', { id, share: { ranks: false } });
  assert.equal((await call('u_ana', 'GET', '/api/social/leaderboard')).body.rows.length, 1);

  // Ana removes Ben.
  assert.equal((await call('u_ana', 'POST', '/api/social/remove', { id })).body.friends.length, 0);
  assert.equal((await call('u_ben', 'GET', '/api/social')).body.friends.length, 0);
  assert.ok(fs.existsSync(path.join(h.dataDir, 'friends.json')));
});
