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
const USERS = [{ id: 'u_ana', name: 'Ana' }, { id: 'u_bo', name: 'Bo' }, { id: 'u_cy', name: 'Cy' }];
const today = new Date().toISOString().slice(0, 10);

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-leaderboard-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS.map(u => ({ ...u, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, 'state-u_ana.json'), JSON.stringify({
    unit: 'kg', _rev: 1, workouts: [{ id: 'w1', d: today, entries: [{ id: 'bench', sets: [{ w: 100, r: 5, done: true }] }] }]
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', LEADERBOARD: 'on', ...env }
  });
  const h = { log: '' };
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
  assert.deepEqual((await call('u_ana', 'GET', '/api/config')).body.leaderboard, { on: true, joined: false });

  // Not joined: no rows, only how many are on it.
  assert.deepEqual((await call('u_ana', 'GET', '/api/leaderboard')).body, { joined: false, people: 0 });
  assert.equal((await call('u_ana', 'POST', '/api/leaderboard/join', { join: 'yes' })).status, 400);
  assert.deepEqual((await call('u_ana', 'POST', '/api/leaderboard/join', { join: true })).body, { joined: true });
  assert.equal((await call('u_bo', 'POST', '/api/leaderboard/join', { join: true })).status, 200);
  assert.deepEqual((await call('u_ana', 'GET', '/api/config')).body.leaderboard, { on: true, joined: true });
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
  assert.equal((await call('u_bo', 'GET', '/api/leaderboard?period=nope')).body.period, 'month');

  // Leaving takes Ana off the board for everyone.
  assert.deepEqual((await call('u_ana', 'POST', '/api/leaderboard/join', { join: false })).body, { joined: false });
  assert.deepEqual((await call('u_bo', 'GET', '/api/leaderboard')).body.rows.map(r => r.name), ['Bo']);
});
