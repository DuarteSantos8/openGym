/* The leaderboard routes end to end against the real server.js in a child process: the switch off,
   config, joining, who sees what, leaving, and a bad body. */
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
const USERS = [{ id: 'u_ana', name: 'Ana' }, { id: 'u_bo', name: 'Bo' }, { id: 'u_cy', name: 'Cy' }, { id: 'u_admin', name: 'Adm', admin: true }];
const today = new Date().toISOString().slice(0, 10);

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-leaderboard-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_ana.json'), JSON.stringify({
    unit: 'kg', _rev: 1, workouts: [{ id: 'w1', d: today, prs: ['bench'], entries: [{ id: 'bench', sets: [{ w: 100, r: 5, done: true }] }] }],
    bodyweight: [{ d: '2026-01-01', w: 70 }, { d: today, w: 68 }]
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', LEADERBOARD: 'on', ...env }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => h.log);
  h.call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080', ...(who ? { Cookie: `gymsid=${mint(who)}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return h;
}

test('off by default: 404 leaderboard-off and nothing in config', async t => {
  const { call } = await start(t, { LEADERBOARD: '' });
  assert.equal((await call('u_ana', 'GET', '/api/config')).body.leaderboard, undefined);
  const r = await call('u_ana', 'GET', '/api/leaderboard');
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 'leaderboard-off');
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/join', { join: true })).status, 404);
});

test('join, see only those who joined, leave', async t => {
  const { call } = await start(t);
  assert.equal((await call(null, 'GET', '/api/leaderboard')).status, 401);
  assert.equal((await call(null, 'GET', '/api/config')).body.leaderboard, undefined);
  assert.deepEqual((await call('u_ana', 'GET', '/api/config')).body.leaderboard, { on: true, joined: false, weight: false });

  // Not joined: no rows, only how many are on it.
  assert.deepEqual((await call('u_ana', 'GET', '/api/leaderboard')).body, { joined: false, people: 0 });
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/join', { join: 'yes' })).status, 400);
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/join', { join: true, weight: 'yes' })).status, 400);
  assert.deepEqual((await call('u_ana', 'POST', '/api/leaderboard/join', { join: true })).body, { joined: true, weight: false });
  assert.equal((await call('u_bo', 'POST', '/api/leaderboard/join', { join: true })).status, 200);
  assert.deepEqual((await call('u_ana', 'GET', '/api/config')).body.leaderboard, { on: true, joined: true, weight: false });
  assert.deepEqual((await call('u_cy', 'GET', '/api/leaderboard')).body, { joined: false, people: 2 });

  const board = (await call('u_bo', 'GET', `/api/leaderboard?period=week&today=${today}`)).body;
  assert.equal(board.joined, true);
  assert.equal(board.period, 'week');
  assert.equal(board.to, today);
  assert.deepEqual(board.rows.map(r => r.name).sort(), ['Ana', 'Bo']);
  const ana = board.rows.find(r => r.id === 'u_ana');
  assert.equal(ana.me, false);
  assert.equal(ana.workouts, 1);
  assert.equal(ana.volumeKg, 500);
  assert.equal(board.rows.find(r => r.id === 'u_bo').me, true);
  assert.equal('weight' in ana, false);
  // Ana shares her body weight: the row has the change, never the weight.
  assert.deepEqual((await call('u_ana', 'POST', '/api/leaderboard/join', { join: true, weight: true })).body, { joined: true, weight: true });
  assert.deepEqual((await call('u_bo', 'GET', `/api/leaderboard?today=${today}`)).body.rows.find(r => r.id === 'u_ana').weight, { delta: -2, since: '2026-01-01', d: today });
  assert.equal((await call('u_bo', 'GET', '/api/leaderboard?period=nope')).body.period, 'month');

  // Leaving takes Ana off the board for everyone.
  assert.deepEqual((await call('u_ana', 'POST', '/api/leaderboard/join', { join: false })).body, { joined: false, weight: false });
  assert.deepEqual((await call('u_bo', 'GET', '/api/leaderboard')).body.rows.map(r => r.name), ['Bo']);
});

test('settings, charts, kudos, challenges and the admin', async t => {
  const { call, dataDir } = await start(t);
  for (const u of ['u_ana', 'u_bo']) await call(u, 'POST', '/api/leaderboard/join', { join: true });
  // Only people on the board.
  assert.equal((await call('u_cy', 'GET', '/api/leaderboard/series')).body.code, 'not-joined');
  assert.equal((await call('u_cy', 'POST', '/api/leaderboard/settings', { weight: true })).status, 403);

  // Settings: validation, then the board follows them.
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/settings', { hide: 'bench' })).status, 400);
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/settings', { push: { nope: true } })).status, 400);
  const set = (await call('u_ana', 'POST', '/api/leaderboard/settings', { weight: true, push: { weekly: false } })).body;
  assert.deepEqual(set, { weight: true, ratio: false, hide: [], push: { passed: true, weekly: false, kudos: true } });
  let board = (await call('u_bo', 'GET', `/api/leaderboard?today=${today}`)).body;
  const ana = board.rows.find(r => r.id === 'u_ana');
  assert.equal(ana.weight.delta, -2);
  assert.deepEqual(ana.prList, [{ d: today, id: 'bench', kudos: 0, mine: false }]);
  assert.equal(board.admin, false);

  // Charts: one line per person; weight only for those who share it; a lift needs an exercise.
  const wk = (await call('u_bo', 'GET', `/api/leaderboard/series?period=week&kind=workouts&today=${today}`)).body;
  assert.equal(wk.buckets.length, 7);
  assert.equal(wk.series.find(x => x.id === 'u_ana').points.at(-1).y, 1);
  assert.deepEqual((await call('u_bo', 'GET', '/api/leaderboard/series?kind=weight')).body.series.map(x => x.id), ['u_ana']);
  assert.equal((await call('u_bo', 'GET', '/api/leaderboard/series?kind=lift')).status, 400);
  assert.equal((await call('u_bo', 'GET', `/api/leaderboard/series?kind=lift&ex=bench&today=${today}`)).body.series[0].points.at(-1).y, 116.7);

  // Kudos: on a real record only, never your own, counted once per person.
  assert.equal((await call('u_bo', 'POST', '/api/leaderboard/kudos', { to: 'u_ana', d: today, id: 'squat', on: true })).status, 404);
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/kudos', { to: 'u_ana', d: today, id: 'bench', on: true })).body.code, 'self');
  assert.deepEqual((await call('u_bo', 'POST', '/api/leaderboard/kudos', { to: 'u_ana', d: today, id: 'bench', on: true })).body, { kudos: 1, mine: true });
  assert.deepEqual((await call('u_bo', 'POST', '/api/leaderboard/kudos', { to: 'u_ana', d: today, id: 'bench', on: true })).body, { kudos: 1, mine: true });
  board = (await call('u_bo', 'GET', `/api/leaderboard?today=${today}`)).body;
  assert.deepEqual(board.rows.find(r => r.id === 'u_ana').prList[0], { d: today, id: 'bench', kudos: 1, mine: true });
  // Hiding the lift takes the record (and its kudos) off the board.
  await call('u_ana', 'POST', '/api/leaderboard/settings', { hide: ['bench'] });
  assert.deepEqual((await call('u_bo', 'GET', `/api/leaderboard?today=${today}`)).body.rows.find(r => r.id === 'u_ana').prList, []);
  assert.equal((await call('u_bo', 'POST', '/api/leaderboard/kudos', { to: 'u_ana', d: today, id: 'bench', on: false })).status, 404);
  await call('u_ana', 'POST', '/api/leaderboard/settings', { hide: [] });

  // Challenges: make, join, standings, only the maker or an admin ends it.
  const end = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/challenges', { title: '', metric: 'workouts', start: today, end, today })).body.code, 'title');
  const made = (await call('u_ana', 'POST', '/api/leaderboard/challenges', { title: 'Ten days', metric: 'workouts', start: today, end, today })).body.challenge;
  assert.equal(made.status, 'live');
  assert.equal(made.joined, true);
  assert.deepEqual(made.standings.map(r => [r.name, r.value, r.rank]), [['Ana', 1, 1]]);
  const joinedC = (await call('u_bo', 'POST', '/api/leaderboard/challenges/join', { id: made.id, join: true, today })).body.challenge;
  assert.deepEqual(joinedC.standings.map(r => [r.name, r.rank]), [['Ana', 1], ['Bo', 2]]);
  assert.equal(joinedC.canDelete, false);
  const list = (await call('u_bo', 'GET', `/api/leaderboard/challenges?today=${today}`)).body.challenges;
  assert.equal(list.length, 1);
  assert.equal((await call('u_bo', 'POST', '/api/leaderboard/challenges/delete', { id: made.id })).status, 403);

  // The admin: ends the challenge, takes Ana off the board; a non-admin cannot.
  await call('u_admin', 'POST', '/api/leaderboard/join', { join: true });
  assert.equal((await call('u_bo', 'POST', '/api/leaderboard/remove', { id: 'u_ana' })).status, 403);
  assert.equal((await call('u_admin', 'GET', '/api/leaderboard')).body.admin, true);
  assert.equal((await call('u_admin', 'POST', '/api/leaderboard/challenges/delete', { id: made.id })).status, 200);
  assert.deepEqual((await call('u_admin', 'POST', '/api/leaderboard/remove', { id: 'u_ana' })).body, { removed: true });
  assert.deepEqual((await call('u_ana', 'GET', '/api/config')).body.leaderboard, { on: true, joined: false, weight: false });
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'leaderboard.json'), 'utf8'));
  assert.equal(stored.challenges.length, 0);
  assert.deepEqual(Object.values(stored.kudos), [['u_bo']]);
});
