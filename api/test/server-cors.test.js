/* What openGym's own answer to a CORS preflight looks like. #329 was a proxy in front that
   answered the preflight itself; these pin the server's answer, so a regression here is never
   the cause. The phone app's WebView origins went with the app (ADR 0016).
   Real server.js in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-cors-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), 'c'.repeat(64), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [], creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'https://gym.example.com', RP_ID: 'gym.example.com' }
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return await boundPort(child, () => log);
}

// node:http, not fetch: the Origin header is the browser's to set, and fetch may refuse it.
function send(port, method, p, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const preflight = (origin, extra = {}) => ({
  Origin: origin,
  'Access-Control-Request-Method': 'POST',
  'Access-Control-Request-Headers': 'content-type',
  ...extra
});

test('a preflight from the app\'s own origin lists the methods and headers, without credentials', async t => {
  const port = await startServer(t);
  const origin = 'https://gym.example.com';
  const r = await send(port, 'OPTIONS', '/api/data', preflight(origin));
  assert.equal(r.status, 204);
  assert.equal(r.headers['access-control-allow-origin'], origin);
  assert.match(r.headers['access-control-allow-methods'], /\bPOST\b/);
  assert.match(r.headers['access-control-allow-methods'], /\bPUT\b/);
  const allowed = r.headers['access-control-allow-headers'].toLowerCase().split(/\s*,\s*/);
  assert.ok(allowed.includes('content-type'), allowed.join());
  assert.ok(allowed.includes('authorization'), allowed.join());
  assert.equal(r.headers['access-control-allow-credentials'], undefined);
  assert.match(String(r.headers.vary), /Origin/);
});

// The phone app's WebView origins used to be named and granted Private Network Access, so a
// phone could pair with a LAN address. The app is gone, and so is the grant: a page on
// http://localhost is any program on the visitor's machine.
for (const origin of ['https://localhost', 'capacitor://localhost', 'http://localhost', 'https://evil.example', 'https://gym.example.com']) {
  test(`no private-network access for ${origin}`, async t => {
    const port = await startServer(t);
    const r = await send(port, 'OPTIONS', '/api/data', preflight(origin, { 'Access-Control-Request-Private-Network': 'true' }));
    assert.equal(r.status, 204);
    assert.equal(r.headers['access-control-allow-private-network'], undefined);
  });
}

// Only the app's own addresses are named in Access-Control-Allow-Origin. Reflecting every origin
// let any website read whatever the API answers without a session, which matters most for an
// instance that is only reachable on a home network.
test('a website on another origin is not named in Access-Control-Allow-Origin', async t => {
  const port = await startServer(t);
  for (const origin of ['https://evil.example', 'null', 'https://gym.example.com.evil.example', 'http://gym.example.com', 'https://localhost', 'capacitor://localhost', 'http://localhost']) {
    const pre = await send(port, 'OPTIONS', '/api/data', preflight(origin));
    assert.equal(pre.headers['access-control-allow-origin'], undefined, origin);
    assert.match(String(pre.headers.vary), /Origin/);
    const get = await send(port, 'GET', '/api/health', { Origin: origin });
    assert.equal(get.status, 200);
    assert.equal(get.headers['access-control-allow-origin'], undefined, origin);
    assert.match(String(get.headers.vary), /Origin/);
  }
});

test('the app\'s own origin is named, still without credentials', async t => {
  const port = await startServer(t);
  const r = await send(port, 'GET', '/api/health', { Origin: 'https://gym.example.com' });
  assert.equal(r.headers['access-control-allow-origin'], 'https://gym.example.com');
  assert.equal(r.headers['access-control-allow-credentials'], undefined);
});

test('the public OAuth client endpoints and discovery stay readable from any origin', async t => {
  const port = await startServer(t);
  for (const p of ['/api/oauth/register', '/api/oauth/token', '/api/oauth/revoke', '/.well-known/oauth-authorization-server']) {
    const r = await send(port, 'OPTIONS', p, preflight('https://client.example'));
    assert.equal(r.headers['access-control-allow-origin'], 'https://client.example', p);
    assert.equal(r.headers['access-control-allow-credentials'], undefined, p);
  }
  // A look-alike path is not the public surface.
  for (const p of ['/api/oauth/authorize', '/api/data?x=/.well-known/', '/api/oauth/token/extra']) {
    const r = await send(port, 'OPTIONS', p, preflight('https://client.example'));
    assert.equal(r.headers['access-control-allow-origin'], undefined, p);
  }
});
