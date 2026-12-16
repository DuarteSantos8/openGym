// Run from the repo root: node --test api/test/server-ops-drill.test.js
// Uses only loopback and a fresh temporary directory; never takes a DATA_DIR argument.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { boundPort, softPasskey } from './helpers.mjs';

const ORIGIN = 'http://localhost:8080';

const windows = process.platform === 'win32';
function requestStop(child) {
  if (windows) assert.equal(child.send('SIGTERM'), true);
  else assert.equal(child.kill('SIGTERM'), true);
}

async function start(t, root, dataDir) {
  const args = windows ? ['--import', './test/windows-sigterm.mjs', 'server.js'] : ['server.js'];
  const child = spawn(process.execPath, args, {
    cwd: new URL('../', import.meta.url), stdio: ['ignore', 'pipe', 'pipe', ...(windows ? ['ipc'] : [])],
    env: { PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', ADMIN_SOCKET_DIR: path.join(root, 'admin') }
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL');
    await exited;
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  const port = await boundPort(child, () => log);
  const api = `http://127.0.0.1:${port}`;
  return {
    child, exited, port, api, log: () => log,
    async request(method, p, { cookie, body, status = 200 } = {}) {
      const response = await fetch(api + p, {
        method, signal: AbortSignal.timeout(5000),
        headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body && JSON.stringify(body)
      });
      const result = await response.json();
      assert.equal(response.status, status, `${method} ${p}`);
      return { result, cookie: response.headers.getSetCookie().find(c => c.startsWith('gymsid='))?.split(';')[0] };
    }
  };
}

async function register(server, name) {
  const key = softPasskey(ORIGIN);
  const { result: { cid, options } } = await server.request('POST', '/api/register/options', { body: { name } });
  const { result, cookie } = await server.request('POST', '/api/register/verify', {
    body: { cid, credential: key.attestation(options.challenge) }
  });
  assert.ok(cookie, 'registration issued a session');
  return { cookie, id: result.user.id };
}

async function listenerClosed(port) {
  const signal = AbortSignal.timeout(5000);
  for (;;) {
    const socket = net.connect({ host: '127.0.0.1', port });
    try { await once(socket, 'connect', { signal }); }
    catch (e) {
      if (e.code === 'ECONNREFUSED') return;
      // A probe the kernel queued just before close() is reset, not refused: still closing, so look again.
      if (e.code !== 'ECONNRESET') throw e;
    }
    finally { socket.destroy(); }
    await delay(10, undefined, { signal });
  }
}

async function stop(server) {
  requestStop(server.child);
  const outcome = await Promise.race([server.exited, delay(5000, null, { ref: false })]);
  assert.deepEqual(outcome, [0, null], `the server exits cleanly after SIGTERM:\n${server.log()}`);
}

async function writeDuringShutdown(server, cookie, state) {
  const body = JSON.stringify({ state, baseRev: 1 });
  const agent = new http.Agent({ keepAlive: true });
  const request = http.request(server.api + '/api/data', {
    method: 'PUT', agent, signal: AbortSignal.timeout(5000),
    headers: { Origin: ORIGIN, Cookie: cookie, Expect: '100-continue', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  });
  const result = (async () => {
    const [response] = await once(request, 'response');
    let text = '';
    for await (const chunk of response) text += chunk;
    return { status: response.statusCode, body: JSON.parse(text) };
  })();
  // Wire up rejections now: on a crash the socket can reset while the listener check is pending.
  result.catch(() => {});
  const continued = once(request, 'continue');
  request.flushHeaders();
  try {
    await continued; // Node has accepted this HTTP request, but the body cannot yet be committed.
    request.write(body.slice(0, 1));
    const stopped = stop(server);
    stopped.catch(() => {});
    await listenerClosed(server.port);
    assert.equal(server.child.signalCode, null, 'SIGTERM must not kill an accepted write');
    request.end(body.slice(1));
    const saved = await result;
    assert.equal(saved.status, 200, 'the accepted write is acknowledged during drain');
    assert.equal(saved.body.rev, 2);
    await stopped;
  } finally { agent.destroy(); }
}

const fixture = id => ({ workouts: [{ id, d: '2026-01-01', name: id }], routines: [], unit: 'kg' });
const read = (s, user) => s.request('GET', '/api/data', { cookie: user.cookie });

test('ops drill: a pending rest timer does not block a clean SIGTERM exit', { timeout: 20000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-rest-drain-'));
  try {
    const server = await start(t, root, path.join(root, 'data'));
    const user = await register(server, 'Rest timer drill profile');
    const { result } = await server.request('POST', '/api/push/rest-timer', { ...user, body: { seconds: 600 } });
    assert.deepEqual(result, { ok: true });
    // Observe the exit status even on the broken path, where the server hits its 8 s cutoff.
    const closed = once(server.child, 'close');
    requestStop(server.child);
    assert.deepEqual(await closed, [0, null], `an idle API must exit cleanly with a pending rest timer:\n${server.log()}`);
  } finally {
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  }
});

test('ops drill: late requests on an active socket get a readable cross-origin drain response', { timeout: 20000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-drain-cors-'));
  try {
    const server = await start(t, root, path.join(root, 'data'));
    const user = await register(server, 'CORS drain drill profile');
    const socket = net.connect(server.port, '127.0.0.1');
    socket.setTimeout(5000, () => socket.destroy(new Error('timed out waiting for drain response')));
    const body = JSON.stringify({ state: fixture('first-write'), baseRev: 0 });
    const origin = ORIGIN; // an origin on the allow-list, so the drain answer names it
    let wire = '', stopped;
    try {
      socket.write(`PUT /api/data HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: ${user.cookie}\r\n`
        + `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nExpect: 100-continue\r\n\r\n`);
      for await (const chunk of socket) {
        wire += chunk.toString();
        if (!stopped && wire.includes('HTTP/1.1 100 Continue\r\n\r\n')) {
          stopped = stop(server);
          stopped.catch(() => {});
          await listenerClosed(server.port);
          // The first request keeps this connection open. Send a second request behind its body.
          socket.write(body + `GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: ${origin}\r\n\r\n`);
        }
      }
      assert.ok(stopped, 'the first request was accepted');
      await stopped;
      const [first, late] = wire.split('HTTP/1.1 503 Service Unavailable\r\n');
      assert.match(first, /HTTP\/1\.1 200 OK/);
      assert.ok(late, 'the late request got 503');
      const [headers, response] = late.split('\r\n\r\n');
      assert.match(headers, /^Connection: close$/im);
      assert.match(headers, /^Access-Control-Allow-Origin: http:\/\/localhost:8080$/im);
      assert.match(headers, /^Vary: Origin$/im);
      assert.doesNotMatch(headers, /^Access-Control-Allow-Credentials:/im);
      assert.match(response, /\{"error":"server is shutting down, try again shortly"\}/);
    } finally { socket.destroy(); }
  } finally {
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  }
});

test('ops drill: accept a write through SIGTERM, restart, then recover both profiles from a cold backup', { timeout: 30000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-ops-drill-'));
  try {
    const dataDir = path.join(root, 'data');
    const backup = path.join(root, 'backup');
    const first = await start(t, root, dataDir);
    const users = [await register(first, 'Drill profile A'), await register(first, 'Drill profile B')];
    assert.notEqual(users[0].id, users[1].id);
    const baseline = [];
    for (const [i, user] of users.entries()) {
      const state = fixture(`initial-${i}`);
      const put = await first.request('PUT', '/api/data', { ...user, body: { state, baseRev: 0 } });
      const { result } = await read(first, user);
      assert.equal(put.result.rev, 1);
      assert.equal(result.rev, 1);
      assert.deepEqual(result.state.workouts, state.workouts);
      baseline.push(result);
    }
    const final = fixture('written-during-shutdown');
    await writeDuringShutdown(first, users[0].cookie, final);
    t.diagnostic('PASS: SIGTERM closed the listener, acknowledged the in-flight PUT, then exited 0');

    const restarted = await start(t, root, dataDir);
    const saved = (await Promise.all(users.map(user => read(restarted, user)))).map(x => x.result);
    assert.equal(saved[0].rev, 2);
    assert.deepEqual(saved[0].state.workouts, final.workouts);
    assert.deepEqual(saved[1], baseline[1]);
    t.diagnostic('PASS: restart preserved both profiles, including the write acknowledged during drain');
    await stop(restarted);

    // docs/SELF_HOSTING.md §6: copy the whole data directory, including the signing secret.
    fs.cpSync(dataDir, backup, { recursive: true });
    const [damaged, missing] = users.map(user => path.join(dataDir, `state-${user.id}.json`));
    const truncatedState = '{"workouts":[';
    const truncatedDb = '{"users":[';
    fs.writeFileSync(damaged, truncatedState);
    fs.unlinkSync(missing);
    fs.writeFileSync(path.join(dataDir, 'db.json'), truncatedDb);
    const impaired = await start(t, root, dataDir);
    // A damaged db.json falls back to db.json.bak, not to an empty account database.
    for (const user of users) {
      const { result } = await impaired.request('GET', '/api/me', user);
      assert.equal(result.user.id, user.id);
    }
    const aside = fs.readdirSync(dataDir).find(name => name.startsWith('db.json.unreadable-'));
    assert.ok(aside, 'the corrupt database was kept aside');
    assert.equal(fs.readFileSync(path.join(dataDir, aside), 'utf8'), truncatedDb);
    const { result: unreadable } = await impaired.request('GET', '/api/data', { ...users[0], status: 503 });
    assert.deepEqual(unreadable, { error: 'state unreadable' });
    assert.equal(fs.readFileSync(damaged, 'utf8'), truncatedState);
    assert.deepEqual((await read(impaired, users[1])).result, { state: null, rev: 0 });
    await stop(impaired);
    fs.rmSync(dataDir, { recursive: true });
    fs.cpSync(backup, dataDir, { recursive: true });
    const restored = await start(t, root, dataDir);
    for (const [i, user] of users.entries()) assert.deepEqual((await read(restored, user)).result, saved[i]);
    await stop(restored);
    t.diagnostic('PASS: db.json.bak preserved both accounts; missing and corrupt state were distinguishable; full restore recovered both records and sessions');
  } finally {
    // node:test runs the per-child cleanup hooks first, so no child can still be writing here.
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  }
});
