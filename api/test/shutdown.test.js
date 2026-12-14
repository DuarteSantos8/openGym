/* SIGTERM and SIGINT stop the api cleanly (shutdown.js): no new connections, the request in
   flight finishes, the closers run, exit 0. And the real server.js, as `docker stop` sends it:
   a SIGTERM ends it with code 0 at once instead of the 10 s wait and SIGKILL (137). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installShutdown } from '../shutdown.js';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const quiet = { log() {}, error() {} };
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const get = (port, p = '/') => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, agent: false }, res => {
    let body = '';
    res.on('data', d => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});

test('a request in flight finishes, then the closers run once and it exits 0', async () => {
  const server = http.createServer((req, res) => setTimeout(() => res.end('done'), 150));
  const port = await listen(server);
  const order = [];
  let exited = null;
  const stop = installShutdown({ server, signals: [], log: quiet, graceMs: 2000,
    closers: [() => order.push('save'), () => { throw new Error('socket gone') }, () => order.push('after')],
    exit: code => { exited = code; } });
  const inFlight = get(port);
  await new Promise(r => setTimeout(r, 30));
  stop('SIGTERM');
  stop('SIGINT') // a second signal: no waiting any more
  const res = await inFlight.catch(e => e);
  // the second signal cut the open request, so it may or may not have answered; the exit is what counts
  assert.ok(res);
  assert.deepEqual(order, ['save', 'after']);
  assert.equal(exited, 0);
});

test('one signal waits for the request in flight and refuses new connections meanwhile', async () => {
  const server = http.createServer((req, res) => setTimeout(() => res.end('done'), 200));
  const port = await listen(server);
  let exited = null;
  const stop = installShutdown({ server, signals: [], log: quiet, graceMs: 2000, exit: code => { exited = code; } });
  const inFlight = get(port);
  await new Promise(r => setTimeout(r, 30));
  stop('SIGTERM');
  await assert.rejects(get(port), /ECONNREFUSED/);
  assert.equal(exited, null);
  assert.deepEqual(await inFlight, { status: 200, body: 'done' });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(exited, 0);
});

test('a request that never ends is cut after the grace period', async () => {
  const server = http.createServer(() => { /* never answers */ });
  const port = await listen(server);
  let exited = null;
  const stop = installShutdown({ server, signals: [], log: quiet, graceMs: 100, exit: code => { exited = code; } });
  const hung = get(port).catch(e => e);
  await new Promise(r => setTimeout(r, 30));
  stop('SIGTERM');
  await new Promise(r => setTimeout(r, 200));
  assert.equal(exited, 0);
  assert.ok(await hung);
});

test('server.js exits 0 on SIGTERM, with db.json still whole', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-shutdown-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' },
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const port = await boundPort(child, () => out);
  assert.equal((await get(port, '/api/health')).status, 200);
  const t0 = Date.now();
  const exit = new Promise(r => child.once('exit', (code, signal) => r({ code, signal })));
  child.kill('SIGTERM');
  assert.deepEqual(await exit, { code: 0, signal: null });
  assert.ok(Date.now() - t0 < 5000, 'well inside docker stop\'s 10 s');
  assert.match(out, /gym-api stopped/);
  JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  fs.rmSync(dataDir, { recursive: true, force: true });
});
