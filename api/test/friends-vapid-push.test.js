/* End-to-end Web Push (VAPID + aes128gcm) delivery test for Friends events against server.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};
const TODAY = new Date().toISOString().slice(0, 10);
const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function waitFor(fn, ms = 4000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (fn()) return true;
    await new Promise(r => setTimeout(r, 40));
  }
  return false;
}

test('Friends events send real VAPID-signed aes128gcm Web Push requests and respect opt-out', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-friends-vapid-'));
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-keyout', keyFile, '-out', certFile,
  ], { stdio: 'ignore' });

  const received = [];
  const pushServer = https.createServer({
    key: fs.readFileSync(keyFile),
    cert: fs.readFileSync(certFile),
  }, (req, res) => {
    const chunks = [];
    req.on('data', d => chunks.push(d));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(201, { Connection: 'close' });
      res.end();
    });
  });
  await new Promise(resolve => pushServer.listen(0, '127.0.0.1', resolve));
  const pushPort = pushServer.address().port;
  t.after(() => { pushServer.closeAllConnections?.(); pushServer.close(); });

  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { mode: 0o700 });
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [
      { id: 'u_alice', name: 'Alice', created: new Date().toISOString() },
      { id: 'u_bob', name: 'Bob', created: new Date().toISOString() },
    ],
    creds: [], subs: [], invites: [],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_alice.json'), JSON.stringify({
    unit: 'kg', _rev: 1, workouts: [], routines: [],
  }));
  fs.writeFileSync(path.join(dataDir, 'state-u_bob.json'), JSON.stringify({
    unit: 'kg', _rev: 1, routines: [],
    workouts: [{
      id: 'wb1', name: 'Push Day', d: TODAY, start: 1000, end: 3601000, prs: [],
      entries: [{ id: '0025', sets: [{ w: 80, r: 8, done: true }] }],
    }],
  }));

  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: '0',
      DATA_DIR: dataDir,
      ORIGIN: 'http://localhost:8080',
      RP_ID: 'localhost',
      FRIENDS: 'on',
      ALLOWED_PRIVATE_IPS: '127.0.0.1',
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
    },
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

  const port = await boundPort(child, () => log);
  const call = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: `gymsid=${mint(who)}` },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  // Subscribe Bob with real ECDH p256dh + auth keys pointing at our local HTTPS push endpoint.
  const bobKeys = {
    p256dh: crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      .publicKey.export({ type: 'spki', format: 'der' }).subarray(-65).toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url'),
  };
  const sub = await call('u_bob', 'POST', '/api/push/subscribe', {
    subscription: { endpoint: `https://127.0.0.1:${pushPort}/push/bob`, keys: bobKeys },
    deviceId: 'dev_bob_vapid',
  });
  assert.equal(sub.status, 200);

  // Enable Friends for Alice and Bob; read current consent token.
  const sA = await call('u_alice', 'POST', '/api/friends/settings', { enabled: true, discoverable: false });
  const sB = await call('u_bob', 'POST', '/api/friends/settings', { enabled: true, discoverable: true, notifications: true });
  assert.equal(sA.status, 200);
  assert.equal(sB.status, 200);
  const listA = await call('u_alice', 'GET', '/api/friends');
  const consent = { kind: listA.body.consent.kind, v: listA.body.consent.v, hash: listA.body.consent.hash };
  const scopes = { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' };

  // 1) Friend request push
  const req = await call('u_alice', 'POST', '/api/friends/request', { userId: 'u_bob', scopes, consent });
  assert.equal(req.status, 200);
  assert.equal(await waitFor(() => received.length >= 1), true, `expected request push, log: ${log}`);

  // Bob accepts
  const ans = await call('u_bob', 'POST', '/api/friends/request/answer', { id: req.body.id, accept: true, scopes, consent });
  assert.equal(ans.status, 200);
  assert.equal(ans.body.status, 'active');

  // 2) Kudos push
  const beforeKudos = received.length;
  const k = await call('u_alice', 'POST', '/api/friends/kudos', { friendId: 'u_bob', workoutId: 'wb1', kind: 'fire' });
  assert.equal(k.status, 200);
  assert.equal(await waitFor(() => received.length >= beforeKudos + 1), true, `expected kudos push, log: ${log}`);

  // 3) Challenge push
  const beforeCh = received.length;
  const ch = await call('u_alice', 'POST', '/api/friends/challenges', {
    friendId: 'u_bob', metric: 'sessions', title: 'Weekly Sprint',
    startDate: TODAY, endDate: addDays(TODAY, 6), today: TODAY,
  });
  assert.equal(ch.status, 200);
  assert.equal(await waitFor(() => received.length >= beforeCh + 1), true, `expected challenge push, log: ${log}`);

  // Verify every captured request is a genuine VAPID-signed encrypted Web Push payload.
  assert.equal(received.length, 3);
  for (const r of received) {
    assert.equal(r.method, 'POST');
    assert.equal(r.url, '/push/bob');
    assert.match(String(r.headers.authorization || ''), /^vapid t=[^,]+,\s*k=/i);
    assert.equal(r.headers['content-encoding'], 'aes128gcm');
    assert.ok(r.body.length > 0, 'encrypted payload must be non-empty');
  }

  // 4) Opt-out: turning off Bob's notifications suppresses further friend pushes.
  const off = await call('u_bob', 'POST', '/api/friends/settings', { notifications: false });
  assert.equal(off.status, 200);
  const ch2 = await call('u_alice', 'POST', '/api/friends/challenges', {
    friendId: 'u_bob', metric: 'volume', title: 'Volume Race',
    startDate: TODAY, endDate: addDays(TODAY, 6), today: TODAY,
  });
  assert.equal(ch2.status, 200);
  await new Promise(r => setTimeout(r, 350));
  assert.equal(received.length, 3, 'no push should arrive when notifications=false');
});
