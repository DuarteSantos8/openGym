/* Home Assistant mode (home-assistant.js): nothing of it exists unless HOME_ASSISTANT is on, and
   with it on, whoever can open the Unix socket gets the profile of a Home Assistant user and a
   one-minute session for it. The public server gains no route either way. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bindHost, homeAssistantOn, homeAssistantRoutes, haSocketPath, startHomeAssistant } from '../home-assistant.js';
import { assertMode, boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const skip = process.platform === 'win32' ? 'Windows: the listener is a Unix socket, and the server does not start it there' : false;
const ROUTES = ['POST /internal/ha-session', 'POST /internal/session', 'GET /internal/users', 'POST /internal/coach-profile'];

// node:http rather than fetch, which cannot reach a Unix socket.
const call = (target, method, p, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const req = http.request({
    ...target, method, path: p, agent: false,
    headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers }
  }, res => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', d => { text += d; });
    res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, body: json }); });
  });
  req.on('error', reject);
  req.end(data);
});

async function start(t, { env = {}, users = [], dir } = {}) {
  dir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'gym-ha-'));
  const data = path.join(dir, 'data'), run = path.join(dir, 'run');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(run, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(data, 'secret'), SECRET, { mode: 0o600 });
  if (users.length) fs.writeFileSync(path.join(data, 'db.json'), JSON.stringify({ users, creds: [], subs: [], invites: [] }));
  const sock = path.join(run, 'ha.sock');
  const childEnv = {
    ...process.env, PORT: '0', DATA_DIR: data, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', FIRST_USER_ADMIN: '1',
    AUDIT_LOG: '1', INVITE_ONLY: '', ADMIN_UIDS: '', ADMIN_SOCKET_DIR: path.join(dir, 'admin'),
    HOME_ASSISTANT: 'on', HA_INTERNAL_SOCKET: sock, HOST: '127.0.0.1', ...env
  };
  const child = spawn(process.execPath, ['server.js'], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv });
  const h = { dir, data, run, sock, env: childEnv, child, log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  h.port = await boundPort(child, () => h.log);
  h.tcp = (method, p, opts) => call({ host: '127.0.0.1', port: h.port }, method, p, opts);
  h.internal = (method, p, body, socketPath = sock) => call({ socketPath }, method, p, { body });
  h.ha = (ha_user_id, name) => h.internal('POST', '/internal/ha-session', { ha_user_id, name });
  h.as = (token, method, p, body) => h.tcp(method, p, { body, headers: { Cookie: `gymsid=${token}`, 'Sec-Fetch-Site': 'same-origin' } });
  h.db = () => JSON.parse(fs.readFileSync(path.join(data, 'db.json'), 'utf8'));
  h.audit = () => fs.readFileSync(path.join(data, 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  return h;
}
const person = (id, name, extra = {}) => ({ id, name, created: new Date().toISOString(), ...extra });
const fieldsOf = token => token.slice(0, token.lastIndexOf('.')).split(':');

test('off unless asked for, and HOST and the socket path mean nothing without it', () => {
  for (const v of [undefined, '', '0', 'off', 'false', 'no', 'maybe']) {
    assert.equal(homeAssistantOn({ HOME_ASSISTANT: v }), false, String(v));
    assert.equal(bindHost({ HOME_ASSISTANT: v, HOST: '127.0.0.1' }), undefined);
  }
  for (const v of ['1', 'on', 'true', 'YES']) assert.equal(homeAssistantOn({ HOME_ASSISTANT: v }), true, v);
  assert.equal(bindHost({ HOME_ASSISTANT: 'on', HOST: '127.0.0.1' }), '127.0.0.1');
  assert.equal(bindHost({ HOME_ASSISTANT: 'on' }), undefined, 'every interface, as always');
  assert.equal(haSocketPath({ HA_INTERNAL_SOCKET: '/run/x.sock' }), '/run/x.sock');
  assert.equal(path.basename(haSocketPath({ ADMIN_SOCKET_DIR: '/run/og' })), 'home-assistant.sock');
});

test('the image carries the flag switched off', () => {
  const df = fs.readFileSync(path.join(API, 'Dockerfile'), 'utf8');
  assert.match(df, /^ARG HOME_ASSISTANT=off$/m);
  assert.match(df, /^ENV HOME_ASSISTANT=\$HOME_ASSISTANT$/m);
});

test('flag off: no socket even with a path set, and the public server has no such route', { skip }, async t => {
  const h = await start(t, { env: { HOME_ASSISTANT: '' } });
  assert.deepEqual(fs.readdirSync(h.run), []);
  assert.deepEqual(fs.readdirSync(path.join(h.dir, 'admin')), ['admin.sock'], 'only the admin socket');
  assert.equal((await h.tcp('GET', '/api/health')).status, 200);
  assert.doesNotMatch(h.log, /home assistant/i);
  for (const r of ROUTES) assert.equal((await h.tcp(...r.split(' '), { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 404, r);
});

test('flag on: the public server still has none of the routes', { skip }, async t => {
  const h = await start(t);
  for (const r of ROUTES) {
    const [method, p] = r.split(' ');
    for (const target of [p, '/api' + p]) {
      const body = method === 'POST' ? { ha_user_id: 'probe', uid: 'x', handle: 'x' } : undefined;
      assert.equal((await h.tcp(method, target, { body, headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 404, `${method} ${target}`);
    }
  }
  assert.deepEqual((await h.internal('GET', '/internal/users')).body, { users: [] }, 'nothing was made by any of that');
  assert.equal((await h.internal('GET', '/api/health')).status, 404, 'and the socket serves only its own');
  assert.equal((await h.internal('GET', '/internal/ha-session')).status, 404);
});

test('flag on with nothing else set: the socket goes next to the admin socket', { skip }, async t => {
  const h = await start(t, { env: { HA_INTERNAL_SOCKET: '' } });
  const sock = path.join(h.dir, 'admin', 'home-assistant.sock');
  assertMode(t, sock, 0o600);
  assert.equal((await h.internal('GET', '/internal/users', undefined, sock)).status, 200);
});

test('a Home Assistant user gets one profile, found again after that, and a one-minute cookie session', { skip }, async t => {
  const h = await start(t, { env: { INVITE_ONLY: '1' } });
  const before = Date.now();
  const r = await h.ha('8f2c1e0a9b7d4c3e', '  Ana  ');
  assert.equal(r.status, 200);
  assert.equal(r.body.created, true);
  assert.deepEqual(r.body.user, { id: r.body.user.id, name: 'Ana', admin: true, disabled: false }, 'the first profile is the admin');
  const [uid, exp, sv, kind] = fieldsOf(r.body.token);
  assert.deepEqual([uid, sv, kind], [r.body.user.id, '0', 'c']);
  assert.ok(+exp >= before + 60000 && +exp <= Date.now() + 60000);
  assert.equal((await h.as(r.body.token, 'GET', '/api/me')).body.user.id, uid);
  // Replayed as a phone's bearer it is not traded for a long one.
  const bearer = await h.tcp('GET', '/api/me', { headers: { Authorization: `Bearer ${r.body.token}` } });
  assert.equal('token' in bearer.body, false);

  const again = await h.ha('8f2c1e0a9b7d4c3e', 'Somebody else');
  assert.equal(again.body.created, false);
  assert.deepEqual([again.body.user.id, again.body.user.name], [uid, 'Ana']);
  const second = await h.ha('second', '');
  assert.deepEqual([second.body.user.name, second.body.user.admin], ['Home Assistant user', false]);
  assert.deepEqual(h.db().users.map(u => u.ha), ['8f2c1e0a9b7d4c3e', 'second']);
  const row = h.audit().find(e => e.ev === 'auth.register.ok');
  assert.deepEqual([row.uid, row.msg], [uid, 'ha-ingress']);
});

test('ten first requests at once make one profile', { skip }, async t => {
  const h = await start(t);
  // Pipelined on one connection, so every handler reaches the lookup before any carries on.
  const raw = await new Promise((resolve, reject) => {
    let got = '';
    const s = net.connect(h.sock);
    s.on('data', d => { got += d; if ((got.match(/^HTTP\/1\.1 /gm) || []).length === 10) s.end(); });
    s.on('error', reject);
    s.on('close', () => resolve(got));
    const body = JSON.stringify({ ha_user_id: 'burst', name: 'Bea' });
    s.write(`POST /internal/ha-session HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`.repeat(10));
  });
  assert.equal((raw.match(/"created":true/g) || []).length, 1);
  assert.equal((raw.match(/"created":false/g) || []).length, 9);
  assert.equal(h.db().users.length, 1);
});

test('a profile that could not be saved is not kept: the next request makes and saves it', async () => {
  const users = [];
  let full = true, out;
  const route = homeAssistantRoutes({
    users: () => users, readBody: async () => ({ ha_user_id: 'ana', name: 'Ana' }), text: String,
    claimFirstAdmin() {}, isAdmin: () => false, audit() {}, makeSession: u => 'session-' + u.id,
    saveDb() { if (full) throw new Error('disk full'); }, json: (res, code, body) => { out = { code, body }; }
  })['POST /internal/ha-session'];
  await assert.rejects(route({}, {}), /disk full/);
  assert.deepEqual(users, []);
  assert.equal(out, undefined, 'no session for it');
  full = false;
  await route({}, {});
  assert.equal(out.body.created, true);
  assert.equal(users.length, 1);
});

test('a bad id is a 400 and never matches a profile that came from somewhere else', { skip }, async t => {
  const h = await start(t, { users: [person('pk', 'Pat', { admin: true })] });
  for (const id of [undefined, null, '', 'a b', '../etc', 'x'.repeat(129), 42, ['a'], { id: 'a' }]) {
    assert.equal((await h.ha(id, 'X')).status, 400, JSON.stringify(id));
  }
  assert.deepEqual(h.db().users.map(u => u.id), ['pk']);
  assert.equal((await h.ha('big', 'x'.repeat(6 * 1024 * 1024))).status, 413);
});

test('signing out everywhere and disabling end these sessions too, and the lock stays', { skip }, async t => {
  const h = await start(t);
  const admin = (await h.ha('admin', 'Ana')).body, member = (await h.ha('member', 'Bea')).body;
  assert.equal((await h.as(member.token, 'POST', '/api/logout/all', {})).status, 200);
  assert.equal((await h.as(member.token, 'GET', '/api/me')).status, 401);
  const fresh = (await h.ha('member', 'Bea')).body;
  assert.equal((await h.as(fresh.token, 'GET', '/api/me')).status, 200);

  assert.equal((await h.as(admin.token, 'POST', '/api/admin/user/disable', { id: member.user.id, disabled: true })).status, 200);
  assert.equal((await h.as(fresh.token, 'GET', '/api/me')).status, 401);
  const locked = (await h.ha('member', 'Bea')).body;
  assert.deepEqual([locked.user.disabled, locked.token, locked.created], [true, null, false]);
  assert.equal((await h.internal('POST', '/internal/session', { uid: member.user.id })).status, 404);
});

test('sessions by uid, the list with who is training, and whose Coach handle it is', { skip }, async t => {
  const h = await start(t, { users: [person('u1', 'Ana', { admin: true }), person('u2', 'Bea'), person('u3', 'Off', { disabled: true })] });
  const s = await h.internal('POST', '/internal/session', { uid: 'u2' });
  assert.equal((await h.as(s.body.token, 'GET', '/api/me')).body.user.id, 'u2');
  for (const uid of ['u3', 'nobody', '', undefined, ['u2']]) assert.equal((await h.internal('POST', '/internal/session', { uid })).status, 404);

  const startedAt = Date.now() - 600000;
  await h.as(s.body.token, 'POST', '/api/activity', { active: true, name: 'Push Day', exIdx: 1, exTotal: 5, setsDone: 3, setsTotal: 15, startedAt });
  const { users } = (await h.internal('GET', '/internal/users')).body;
  assert.deepEqual(users[1], { id: 'u2', name: 'Bea', admin: false, disabled: false, ha: null, live: { startedAt } }, 'never the routine or the sets');
  assert.equal(users[0].live, null);

  const handle = uid => crypto.createHmac('sha256', SECRET).update('coach-handle:' + uid).digest('base64url').slice(0, 16);
  assert.deepEqual((await h.internal('POST', '/internal/coach-profile', { handle: handle('u2') })).body, { uid: 'u2' });
  for (const x of [handle('u3'), 'u2']) assert.equal((await h.internal('POST', '/internal/coach-profile', { handle: x })).status, 404);
  assert.equal((await h.internal('POST', '/internal/coach-profile', { handle: 'a/b' })).status, 400);
});

test('a second server on the same socket does not start, and the first keeps answering', { skip }, async t => {
  const h = await start(t);
  await assert.rejects(start(t, { env: { HA_INTERNAL_SOCKET: h.sock } }), /another server is already listening/);
  assert.equal((await h.internal('GET', '/internal/users')).status, 200);
});

test('it is listening once started, and a folder that is not there is an error for the caller', { skip }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-ha-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const go = file => startHomeAssistant({ env: { HOME_ASSISTANT: 'on', HA_INTERNAL_SOCKET: file }, log: { log() {}, error() {} } });
  const server = await go(path.join(dir, 'ha.sock'));
  t.after(() => server.close());
  assert.equal(server.listening, true);
  assertMode(t, path.join(dir, 'ha.sock'), 0o600);
  await assert.rejects(go(path.join(dir, 'missing', 'ha.sock')), { code: /ENOENT|EACCES/ });
});

test('the socket is 0600, one left by a killed server is replaced, and any other file stops the boot', { skip }, async t => {
  const h = await start(t);
  assertMode(t, h.sock, 0o600);
  const made = await h.ha('stays', 'Ana');
  const gone = new Promise(r => h.child.once('exit', r));
  h.child.kill('SIGKILL');
  await gone;
  assert.ok(fs.statSync(h.sock).isSocket(), 'left behind');
  const next = await start(t, { dir: h.dir });
  assert.equal((await next.ha('stays', 'Ana')).body.user.id, made.body.user.id);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-ha-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'keep.txt');
  fs.writeFileSync(file, 'mine');
  await assert.rejects(start(t, { env: { HA_INTERNAL_SOCKET: file } }), /server exited/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
});
