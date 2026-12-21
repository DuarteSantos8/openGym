/* The integrations framework (integrations/): sealing, the outbox's idempotency, backoff and
 * rate limits, the log cap, the address rules a webhook URL meets, the signature, and the hub
 * end to end with a fake transport, so nothing here ever leaves the machine. The routes and the
 * PUT /api/data hook are driven through a real server in server-integrations.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { privateFileCheck } from './file-modes.mjs';
import os from 'node:os';
import path from 'node:path';

const { deriveKey, seal, open, signature, verifySignature, newSecret } = await import('../integrations/crypto.js');
const { createStore, LOG_MAX, capRecord } = await import('../integrations/store.js');
const { createOutbox, createBuckets, backoffDelay, BASE_MS, CAP_MS, MAX_ATTEMPTS } = await import('../integrations/outbox.js');
const { durableAccountGone } = await import('../durable.js');
const { detectEvents, eventData, RECENT_MS } = await import('../integrations/events.js');
const { outboundUrlError, outboundAddrOk, isLanAddr, outboundLookup } = await import('../net-guard.js');
const { judge, maskUrl } = await import('../integrations/providers/webhook.js');
const { createIntegrations, enabledIds } = await import('../integrations/index.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gym-int-'));
const SECRET = 'b'.repeat(64);

/* ---------- sealing ---------- */

test('a sealed value opens with the same key and place only', () => {
  const key = deriveKey(SECRET);
  const s = seal(key, 'https://ha.example.com/api/webhook/abc', 'u1:c1:url');
  assert.match(s, /^v1\./);
  assert.ok(!s.includes('ha.example.com'), 'nothing of the plain text on disk');
  assert.equal(open(key, s, 'u1:c1:url'), 'https://ha.example.com/api/webhook/abc');
  assert.equal(open(key, s, 'u2:c1:url'), null, 'moved to another profile');
  assert.equal(open(key, s, 'u1:c1:secret'), null, 'moved to another field');
  assert.equal(open(deriveKey('c'.repeat(64)), s, 'u1:c1:url'), null, 'another server secret');
  const parts = s.split('.');
  parts[3] = Buffer.from('tampered').toString('base64url');
  assert.equal(open(key, parts.join('.'), 'u1:c1:url'), null, 'tampered');
  assert.notEqual(seal(key, 'x', 'a'), seal(key, 'x', 'a'), 'a fresh nonce every time');
  assert.throws(() => deriveKey(''), /secret/);
});

test('the signature verifies, and refuses another body, secret or an old timestamp', () => {
  const sec = newSecret();
  assert.match(sec, /^ogwh_[A-Za-z0-9_-]{32}$/);
  const body = JSON.stringify({ version: 1, type: 'workout.finished' });
  const ts = Math.floor(Date.now() / 1000);
  const h = signature(sec, body, ts);
  assert.match(h, /^t=\d+,v1=[0-9a-f]{64}$/);
  assert.equal(verifySignature(sec, body, h), true);
  assert.equal(verifySignature(sec, body + ' ', h), false);
  assert.equal(verifySignature(newSecret(), body, h), false);
  assert.equal(verifySignature(sec, body, signature(sec, body, ts - 3600)), false, 'replayed an hour later');
});

/* ---------- the store ---------- */

test('the connections of a profile go with it, and a file that will not go is a failure', () => {
  const dir = tmp();
  const store = createStore({ dir, key: deriveKey(SECRET) });
  store.add('u1', { id: 'c1', provider: 'webhook', label: 'x' });
  assert.equal(fs.existsSync(path.join(dir, 'u-u1.json')), true, 'the connection is on the disk');
  store.removeUser('u1');
  assert.equal(fs.existsSync(path.join(dir, 'u-u1.json')), false, 'the connection went with the profile');
  // A file that is already gone is not a failure.
  store.removeUser('u1');
  // A file that will not go is: the path is a directory, so it cannot be unlinked, and a
  // sealed secret that stayed on the disk must not be reported as a clean removal.
  fs.mkdirSync(path.join(dir, 'u-u2.json'), { recursive: true });
  assert.throws(() => store.removeUser('u2'), /EISDIR|EPERM|EACCES/, 'the failure is not swallowed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('connections are capped on the way in and the log keeps the newest 50', t => {
  const checkPrivate = privateFileCheck(t);
  const dir = tmp();
  const store = createStore({ dir, key: deriveKey(SECRET) });
  const r = store.add('u1', { id: 'c1', provider: 'webhook', label: 'x'.repeat(500), events: Array(40).fill('e').map((e, i) => e + i), info: { url: 'y'.repeat(5000) }, secrets: { url: 'z'.repeat(9000) }, extra: 'dropped' });
  assert.equal(r.label.length, 60);
  assert.equal(r.events.length, 10);
  assert.equal(r.info.url.length, 200);
  assert.deepEqual(r.secrets, {}, 'an oversized sealed value is not stored');
  assert.equal('extra' in r, false);
  for (let i = 0; i < 80; i++) store.log('u1', 'c1', { ev: 'workout.finished', ok: i % 2 === 0, msg: 'm'.repeat(400) + i });
  const back = store.get('u1', 'c1');
  assert.equal(back.log.length, LOG_MAX);
  assert.ok(back.log.every(e => e.msg.length <= 160));
  // Read back from disk the same way, with the mode a secret-holding file gets.
  const file = path.join(dir, 'u-u1.json');
  checkPrivate(file);
  const again = createStore({ dir, key: deriveKey(SECRET) }).get('u1', 'c1');
  assert.equal(again.log.length, LOG_MAX);
  store.removeUser('u1');
  assert.equal(fs.existsSync(file), false);
  assert.equal(capRecord({ log: Array(500).fill({ ev: 'x' }) }).log.length, LOG_MAX);
});

/* ---------- the outbox ---------- */

test('backoff doubles from 30 s up to 6 h, with a quarter of jitter either way', () => {
  const mid = () => 0.5, lo = () => 0, hi = () => 0.999999;
  assert.equal(backoffDelay(1, mid), BASE_MS);
  assert.equal(backoffDelay(2, mid), 2 * BASE_MS);
  assert.equal(backoffDelay(3, mid), 4 * BASE_MS);
  assert.equal(backoffDelay(20, mid), CAP_MS);
  assert.equal(backoffDelay(1, lo), 0.75 * BASE_MS);
  assert.ok(backoffDelay(1, hi) <= 1.25 * BASE_MS && backoffDelay(1, hi) > 1.24 * BASE_MS);
});

test('a token bucket lets a burst through, then makes the rest wait their turn', () => {
  let t = 0;
  const b = createBuckets({ now: () => t });
  const lim = { capacity: 3, refillMs: 1000 };
  assert.deepEqual([b.take('k', lim), b.take('k', lim), b.take('k', lim)], [0, 0, 0]);
  assert.equal(b.take('k', lim), 1000);
  assert.equal(b.take('other', lim), 0, 'per key');
  t += 1000;
  assert.equal(b.take('k', lim), 0);
});

function outboxRig(deliver, extra = {}) {
  let t = 1_000_000;
  const file = path.join(tmp(), 'outbox.json');
  const settled = [];
  const ob = createOutbox({ file, deliver, now: () => t, random: () => 0.5, onSettled: (j, r, f) => settled.push({ ev: j.ev, ...r, ...f }), ...extra });
  return { ob, file, settled, tick: ms => { t += ms; }, now: () => t };
}
const job = (key, extra = {}) => ({ id: 'evt_' + key, key, uid: 'u1', conn: 'c1', provider: 'webhook', ev: 'workout.finished', payload: { k: key }, ...extra });

test('one key is delivered once, whoever queues it again and whenever', async () => {
  const sent = [];
  const r = outboxRig(async j => { sent.push(j.key); return { ok: true }; });
  assert.equal(r.ob.enqueue(job('w1')), 'queued');
  assert.equal(r.ob.enqueue(job('w1')), 'duplicate', 'still queued');
  await r.ob.run();
  assert.equal(r.ob.enqueue(job('w1')), 'duplicate', 'already delivered');
  // A restart reads the same file: still a duplicate.
  const again = createOutbox({ file: r.file, deliver: async () => ({ ok: true }), now: r.now });
  assert.equal(again.enqueue(job('w1')), 'duplicate');
  assert.deepEqual(sent, ['w1']);
});

test('a failure is retried on the backoff schedule, a Retry-After wins, and it gives up after the last attempt', async () => {
  const answers = [];
  const r = outboxRig(async () => answers.shift() || { ok: false, retry: true, msg: 'down' });
  r.ob.enqueue(job('w2'));
  answers.push({ ok: false, retry: true, msg: '503' });
  await r.ob.run();
  let j = r.ob.snapshot().jobs[0];
  assert.equal(j.attempts, 1);
  assert.equal(j.nextAt - r.now(), BASE_MS);
  await r.ob.run();
  assert.equal(r.ob.snapshot().jobs[0].attempts, 1, 'not due yet, not tried');
  r.tick(BASE_MS);
  answers.push({ ok: false, retry: true, retryAfterMs: 10 * 60000 });
  await r.ob.run();
  j = r.ob.snapshot().jobs[0];
  assert.equal(j.nextAt - r.now(), 10 * 60000, 'the receiver asked for ten minutes');
  for (let i = 2; i < MAX_ATTEMPTS; i++) { r.tick(CAP_MS); await r.ob.run(); }
  const s = r.ob.snapshot();
  assert.equal(s.jobs.length, 0);
  assert.equal(s.failed.length, 1);
  assert.equal(r.settled.at(-1).final, true);
  // The Retry button brings it back, from attempt 0, and this time it lands.
  answers.push({ ok: true });
  assert.equal(r.ob.retry('u1', 'c1'), 1);
  await r.ob.run();
  assert.equal(r.ob.snapshot().failed.length, 0);
  assert.ok(r.ob.snapshot().done.w2);
});

test('a refusal that will not change is not retried; a deferral spends no attempt', async () => {
  const r = outboxRig(async j => (j.key === 'w3' ? { ok: false, retry: false, msg: '404' } : { defer: 60000 }));
  r.ob.enqueue(job('w3'));
  r.ob.enqueue(job('w4'));
  await r.ob.run();
  const s = r.ob.snapshot();
  assert.deepEqual(s.failed.map(j => j.key), ['w3']);
  assert.equal(s.jobs[0].attempts, 0);
});

test('the outbox rate limit holds jobs back without counting them as failures', async () => {
  let n = 0;
  const r = outboxRig(async () => { n++; return { ok: true }; }, { rateOf: () => [{ key: 'p', capacity: 2, refillMs: 60000 }] });
  for (const k of ['a', 'b', 'c', 'd']) r.ob.enqueue(job(k));
  await r.ob.run();
  assert.equal(n, 2);
  assert.ok(r.ob.snapshot().jobs.every(j => j.attempts === 0));
  r.tick(120000);
  await r.ob.run();
  assert.equal(n, 4);
});

test('the outbox is bounded per profile and drops what a disconnect leaves behind', () => {
  const r = outboxRig(async () => ({ ok: true }));
  for (let i = 0; i < 200; i++) assert.equal(r.ob.enqueue(job('k' + i)), 'queued');
  assert.equal(r.ob.enqueue(job('k200')), 'full');
  assert.equal(r.ob.enqueue(job('big', { uid: 'u2', payload: { x: 'x'.repeat(70000) } })), 'full', 'a payload past 64 KB');
  r.ob.dropConnection('u1', 'c1');
  assert.equal(r.ob.snapshot().jobs.length, 0);
});

/* ---------- where a webhook may go ---------- */

test('webhook URLs: https to the internet only, unless the admin opened the home network', () => {
  for (const u of ['http://example.com/x', 'ftp://example.com', 'https://user:pw@example.com/', 'https://localhost/x', 'https://127.0.0.1/x',
    'https://10.0.0.5/x', 'https://192.168.1.10:8123/api/webhook/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://[fd00::1]/x',
    'https://[::ffff:127.0.0.1]/x', 'https://0.0.0.0/', 'not a url', '', 'https://x.com/' + 'a'.repeat(3000)]) {
    assert.ok(outboundUrlError(u), u);
  }
  assert.equal(outboundUrlError('https://hooks.example.com/abc'), null);
  assert.equal(outboundUrlError('https://8.8.8.8/x'), null);
  // INTEGRATIONS_ALLOW_LAN: the home network, over http too, and still never loopback or metadata.
  const lan = { allowLan: true };
  for (const u of ['http://192.168.1.10:8123/api/webhook/x', 'https://10.0.0.5/x', 'http://100.101.102.103/x', 'http://[fd00::1]:1880/x', 'http://homeassistant.lan:8123/x']) {
    assert.equal(outboundUrlError(u, lan), null, u);
  }
  for (const u of ['http://127.0.0.1/x', 'https://169.254.169.254/x', 'http://[::1]/x', 'http://8.8.8.8/x', 'http://0.0.0.0/', 'http://224.0.0.1/']) {
    assert.ok(outboundUrlError(u, lan), u);
  }
  assert.equal(isLanAddr('172.20.1.1'), true);
  assert.equal(isLanAddr('172.32.1.1'), false);
  assert.equal(outboundAddrOk('93.184.216.34', { plain: true, allowLan: true }), false, 'plain http never to the internet');
  assert.equal(outboundAddrOk('93.184.216.34'), true);
});

test('the lookup refuses a name that resolves to a private address (DNS rebinding)', async () => {
  const lookup = outboundLookup({});
  const err = await new Promise(res => lookup('localhost', { all: true }, e => res(e)));
  assert.equal(err?.code, 'EBLOCKED');
  const lanLookup = outboundLookup({ allowLan: true, plain: true });
  const err2 = await new Promise(res => lanLookup('localhost', {}, e => res(e)));
  assert.equal(err2?.code, 'EBLOCKED', 'loopback stays shut with the home network open');
});

test('receiver answers in the outbox\'s words, and the URL is shown masked', () => {
  assert.equal(judge({ status: 204 }).ok, true);
  assert.equal(judge({ status: 500, headers: {} }).retry, true);
  assert.equal(judge({ status: 429, headers: { 'retry-after': '120' } }).retryAfterMs, 120000);
  assert.equal(judge({ status: 404 }).retry, false);
  assert.equal(judge({ status: 302 }).retry, false);
  assert.equal(judge({ status: 410 }).gone, true);
  assert.equal(judge(null, Object.assign(new Error('x'), { code: 'EBLOCKED' })).retry, false);
  assert.equal(judge(null, Object.assign(new Error('x'), { code: 'ETIMEDOUT' })).retry, true);
  assert.equal(maskUrl('https://ha.example.com/api/webhook/opengym-9f8e7d6c5b4a'), 'https://ha.example.com/api/webhook/…5b4a');
  assert.equal(maskUrl('https://ntfy.sh/mytopic'), 'https://ntfy.sh/mytopic');
  assert.equal(maskUrl('https://n8n.example.com/webhook/x?token=abc'), 'https://n8n.example.com/webhook/x?…');
});

/* ---------- events ---------- */

const NOW = Date.parse('2026-10-20T18:00:00Z');
const W = (id, endAgo, extra = {}) => ({ id, d: '2026-10-20', name: 'Push', start: NOW - endAgo - 3600_000, end: NOW - endAgo, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }, { w: 40, r: 10, done: true, phase: 'warmup' }, { w: 70, r: 5, done: false }] }], prs: [], ...extra });

test('a new recent workout is an event, a record another, an old or edited one is not', () => {
  const prev = { workouts: [W('old', 0)], bodyweight: [{ d: '2026-10-19', w: 80 }] };
  const next = {
    unit: 'kg',
    workouts: [W('old', 0, { name: 'edited' }), W('new', 60000, { prs: ['0025'] }), W('restored', RECENT_MS + 86400_000)],
    bodyweight: [{ d: '2026-10-19', w: 80 }, { d: '2026-10-20', w: 79.6, t: NOW - 1000 }, { d: '2026-01-02', w: 85 }],
  };
  const evs = detectEvents(prev, next, { now: NOW });
  assert.deepEqual(evs.map(e => e.type + ':' + e.entity), ['workout.finished:new', 'workout.pr:new', 'weighin.logged:2026-10-20:79.6']);
  const data = eventData(evs[0], next);
  assert.equal(data.workout.name, 'Push');
  assert.equal(data.workout.exercises[0].name, 'barbell bench press');
  assert.equal(data.workout.exercises[0].sets.length, 2, 'only done sets');
  assert.deepEqual(data.workout.totals, { exercises: 1, sets: 1, reps: 8, volume: 480 }, 'warm-ups ride along but do not count');
  assert.equal(data.workout.durationMin, 60);
  const pr = eventData(evs[1], next);
  assert.deepEqual(pr.records, [{ id: '0025', name: 'barbell bench press', weight: 60, reps: 8 }]);
  assert.deepEqual(eventData(evs[2], next), { weighin: { date: '2026-10-20', weight: 79.6, unit: 'kg' } });
  // A restored backup of hundreds of workouts is not news.
  const lots = { workouts: Array.from({ length: 300 }, (_, i) => W('r' + i, RECENT_MS * 2)) };
  assert.equal(detectEvents({}, lots, { now: NOW }).length, 0);
  assert.equal(detectEvents(null, { workouts: 'nope', bodyweight: [null, 5] }, { now: NOW }).length, 0, 'junk is ignored');
});

test('a record of an exercise left out of statistics (R10) is no record event and no record in the payload', () => {
  const next = {
    unit: 'kg', exStatsOff: { '0025': { off: true, _ts: 1 } },
    workouts: [W('new', 60000, { prs: ['0025'] }), W('both', 120000, { prs: ['0025', '0043'], entries: [...W('x', 0).entries, { id: '0043', sets: [{ w: 100, r: 5, done: true }] }] })],
  };
  const evs = detectEvents({}, next, { now: NOW });
  assert.deepEqual(evs.map(e => e.type + ':' + e.entity), ['workout.finished:both', 'workout.pr:both', 'workout.finished:new']);
  assert.deepEqual(eventData(evs[0], next).workout.records.map(r => r.id), ['0043']);
  assert.deepEqual(eventData(evs[1], next).records.map(r => r.id), ['0043']);
  assert.deepEqual(eventData(evs[2], next).workout.records, []);
});

/* ---------- the hub ---------- */

function hubRig(env = {}) {
  const dataDir = tmp();
  const calls = [];
  let answer = () => ({ status: 200, headers: {} });
  const transport = async (url, req) => { calls.push({ url, ...req }); const a = answer(); if (a instanceof Error) throw a; return a; };
  let t = NOW;
  const hub = createIntegrations({ dataDir, secret: SECRET, env: { INTEGRATIONS: 'webhook', ...env }, transport, now: () => t });
  return { hub, calls, dataDir, setAnswer: f => { answer = f; }, tick: ms => { t += ms; } };
}

test('INTEGRATIONS decides what exists; unknown names are ignored', () => {
  assert.deepEqual(enabledIds({ INTEGRATIONS: 'webhook, strava ,WEBHOOK' }, ['webhook']), ['webhook']);
  const dataDir = tmp();
  const off = createIntegrations({ dataDir, secret: SECRET, env: {} });
  assert.equal(off.publicConfig(), null);
  assert.deepEqual(off.describe('u1'), { providers: [], connections: [] });
  assert.throws(() => off.connect('u1', 'webhook', { url: 'https://x.example.com/' }), e => e.status === 404);
  assert.equal(off.onStateWrite('u1', {}, { workouts: [W('a', 0)] }), 0);
  assert.equal(fs.existsSync(path.join(dataDir, 'integrations')), false, 'nothing on disk while off');
});

test('connect, deliver signed, fail, retry and disconnect, end to end', async () => {
  const r = hubRig();
  assert.throws(() => r.hub.connect('u1', 'webhook', { url: 'https://192.168.1.4/x' }), e => e.status === 400 && e.code === 'url');
  assert.throws(() => r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/a', events: ['nope'] }), e => e.code === 'events');
  const made = r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/api/webhook/opengym-1234567890', events: ['workout.finished', 'weighin.logged'] });
  const secret = made.reveal.secret;
  assert.match(secret, /^ogwh_/);
  const id = made.connection.id;
  assert.equal(made.connection.status, 'connected');
  assert.equal(made.connection.info.url, 'https://hooks.example.com/api/webhook/…7890');
  // Nothing secret on disk in the clear, and the app never gets it back.
  const disk = fs.readFileSync(path.join(r.dataDir, 'integrations', 'u-u1.json'), 'utf8');
  assert.ok(!disk.includes(secret) && !disk.includes('opengym-1234567890'));
  assert.ok(!JSON.stringify(r.hub.describe('u1')).includes(secret));

  // A finished workout (after the webhook was added) goes out once, signed.
  r.tick(60000);
  const w = W('w1', -1000, { end: NOW + 30000 });
  // Settings → Modules: Integrations off pauses the hub, nothing is queued, nothing disconnected.
  assert.equal(r.hub.onStateWrite('u1', { workouts: [] }, { workouts: [w], modules: { integrations: false } }), 0);
  assert.equal(r.hub.onStateWrite('u1', { workouts: [] }, { workouts: [w] }), 1);
  assert.equal(r.hub.onStateWrite('u1', { workouts: [] }, { workouts: [w] }), 0, 'the same workout again: no second delivery');
  await r.hub._outbox().run();
  assert.equal(r.calls.length, 1);
  const c = r.calls[0];
  assert.equal(c.url, 'https://hooks.example.com/api/webhook/opengym-1234567890');
  assert.equal(c.headers['X-OpenGym-Event'], 'workout.finished');
  assert.equal(verifySignature(secret, c.body, c.headers['X-OpenGym-Signature']), true);
  const body = JSON.parse(c.body);
  assert.equal(body.version, 1);
  assert.equal(body.type, 'workout.finished');
  assert.equal(body.id, c.headers['X-OpenGym-Delivery']);
  assert.equal(body.data.workout.id, 'w1');

  // Not subscribed to records: a PR workout is one delivery, not two.
  r.hub.onStateWrite('u1', { workouts: [w] }, { workouts: [w, W('w2', -2000, { end: NOW + 40000, prs: ['0025'] })] });
  await r.hub._outbox().run();
  assert.deepEqual(r.calls.map(x => x.headers['X-OpenGym-Event']), ['workout.finished', 'workout.finished']);

  // The receiver goes down: logged, retried, and the card says so once it gives up.
  r.setAnswer(() => ({ status: 503, headers: {} }));
  r.hub.onStateWrite('u1', {}, { bodyweight: [{ d: '2026-10-20', w: 80.2, t: NOW + 50000 }] });
  for (let i = 0; i < 8; i++) { await r.hub._outbox().run(); r.tick(7 * 3600_000); }
  let v = r.hub.describe('u1').connections[0];
  assert.equal(v.status, 'attention');
  assert.match(v.lastError.msg, /503/);
  assert.equal(v.failed, 1);
  const log = r.hub.log('u1', id);
  assert.equal(log.log[0].ok, false, 'newest first');
  assert.ok(log.log.length >= 8);

  // Fixed: Retry sends the failed one and clears the warning.
  r.setAnswer(() => ({ status: 200, headers: {} }));
  const back = await r.hub.retry('u1', id);
  assert.equal(back.requeued, 1);
  assert.equal(back.connection.status, 'connected');
  assert.equal(back.connection.failed, 0);

  // Test event: straight through, marked as a test.
  const tst = await r.hub.test('u1', id, 'weighin.logged');
  assert.equal(tst.ok, true);
  assert.equal(JSON.parse(r.calls.at(-1).body).test, true);

  // Another profile cannot see or touch it.
  assert.deepEqual(r.hub.describe('u2').connections, []);
  assert.throws(() => r.hub.disconnect('u2', id), e => e.status === 404);

  // 410: the receiver says it is gone, so it is paused and nothing more is queued for it.
  r.setAnswer(() => ({ status: 410, headers: {} }));
  await r.hub.test('u1', id);
  v = r.hub.describe('u1').connections[0];
  assert.equal(v.paused, true);
  assert.equal(r.hub.onStateWrite('u1', {}, { workouts: [W('w9', -5000, { end: NOW + 99 * 3600_000 })] }), 0);

  r.hub.disconnect('u1', id);
  assert.deepEqual(r.hub.describe('u1').connections, []);
  r.hub.stop();
});

test('at most ten webhooks a profile, and quick taps are slowed down', () => {
  const r = hubRig();
  for (let i = 0; i < 10; i++) r.hub.connect('u1', 'webhook', { url: `https://h${i}.example.com/x` });
  assert.throws(() => r.hub.connect('u1', 'webhook', { url: 'https://h11.example.com/x' }), e => e.status === 409);
  for (let i = 0; i < 9; i++) { try { r.hub.connect('u3', 'webhook', { url: `https://k${i}.example.com/x` }); } catch { /* ten max */ } }
  let limited = false;
  for (let i = 0; i < 30 && !limited; i++) { try { r.hub.update('u3', r.hub.describe('u3').connections[0].id, { label: 'n' + i }); } catch (e) { limited = e.status === 429; } }
  assert.equal(limited, true);
});

test('a connection whose secrets no longer open says so instead of failing quietly', () => {
  const r = hubRig();
  const { connection } = r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/x' });
  // The server secret changed (./data/secret replaced): the same files, another key.
  const other = createIntegrations({ dataDir: r.dataDir, secret: 'd'.repeat(64), env: { INTEGRATIONS: 'webhook' }, transport: async () => ({ status: 200 }) });
  const v = other.describe('u1').connections.find(c => c.id === connection.id);
  assert.equal(v.status, 'attention');
  assert.equal(v.lastError.code, 'sealed');
});

test('deleting a profile takes its connections and its queue with it', () => {
  const r = hubRig();
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/x' });
  r.tick(1000);
  r.hub.onStateWrite('u1', {}, { workouts: [W('w1', -1000, { end: NOW + 5000 })] });
  r.hub.removeUser('u1');
  assert.deepEqual(r.hub.describe('u1').connections, []);
  assert.equal(r.hub._outbox().snapshot().jobs.length, 0);
});

test('deleting a profile says what stayed when its connections or its queue will not go, and tries both', () => {
  // The connections file holds the sealed secrets and the queue holds the profile's own data, so
  // a delete that leaves either on disk must not pass for a clean one.
  const r = hubRig();
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/x' });
  r.tick(1000);
  assert.equal(r.hub.onStateWrite('u1', {}, { workouts: [W('w1', -1000, { end: NOW + 5000 })] }), 1);
  const dir = path.join(r.dataDir, 'integrations');
  const conns = path.join(dir, 'u-u1.json'), queue = path.join(dir, 'outbox.json');
  assert.ok(fs.existsSync(conns) && fs.existsSync(queue));

  // A directory cannot be unlinked, on any platform: the connections stay.
  fs.rmSync(conns);
  fs.mkdirSync(conns);
  assert.throws(() => r.hub.removeUser('u1'), /connections/);
  assert.equal(r.hub._outbox().snapshot().jobs.length, 0, 'the queue went anyway');
  assert.equal(JSON.parse(fs.readFileSync(queue, 'utf8')).jobs.length, 0, 'and was saved without them');

  // A directory where the queue's temporary file goes: it cannot be saved without them.
  const r2 = hubRig();
  r2.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/x' });
  r2.tick(1000);
  assert.equal(r2.hub.onStateWrite('u1', {}, { workouts: [W('w1', -1000, { end: NOW + 5000 })] }), 1);
  fs.mkdirSync(path.join(r2.dataDir, 'integrations', 'outbox.json.tmp'));
  assert.throws(() => r2.hub.removeUser('u1'), /waiting to be sent/);
  assert.equal(fs.existsSync(path.join(r2.dataDir, 'integrations', 'u-u1.json')), false, 'the connections went anyway');
  // The removal never reached the disk, so memory does not claim it either: the job memory still
  // has is the job the disk still has, and the hold on disk is what keeps it from running.
  assert.equal(r2.hub._outbox().snapshot().jobs.length, 1, 'the refused job is still in memory');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r2.dataDir, 'integrations', 'outbox.json.fence'), 'utf8')), ['u1'], 'and the hold on disk keeps it from running');
  assert.throws(() => r2.hub.removeUser('u1'), /waiting to be sent/, 'the first write never reached disk');
  fs.rmdirSync(path.join(r2.dataDir, 'integrations', 'outbox.json.tmp'));
  r2.hub.removeUser('u1');
  assert.equal(JSON.parse(fs.readFileSync(path.join(r2.dataDir, 'integrations', 'outbox.json'), 'utf8')).jobs.length, 0);
});

test('deleting a profile with no outbox records does not rewrite another profile’s queue', t => {
  const r = hubRig();
  t.after(() => fs.rmSync(r.dataDir, { recursive: true, force: true }));
  const file = path.join(r.dataDir, 'integrations', 'outbox.json');
  r.hub._outbox().enqueue(job('webhook:u2:c2:workout.finished:other', { uid: 'u2', conn: 'c2' }));
  const before = fs.readFileSync(file, 'utf8');
  fs.mkdirSync(file + '.tmp');
  assert.doesNotThrow(() => r.hub.removeUser('u1'));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a deleted job in a later delivery batch is not started', async t => {
  const sent = [];
  const { promise, resolve } = Promise.withResolvers();
  const r = outboxRig(async j => { sent.push(j.key); await promise; return { ok: true }; }, { concurrency: 1 });
  t.after(() => fs.rmSync(path.dirname(r.file), { recursive: true, force: true }));
  r.ob.enqueue(job('other', { uid: 'u2' }));
  r.ob.enqueue(job('deleted'));
  const running = r.ob.run();
  try { r.ob.dropUser('u1'); } finally { resolve(); }
  await running;
  assert.deepEqual(sent, ['other']);
});

test('dropping a profile removes its failed deliveries and done keys even with no queued jobs', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const mine = 'webhook:u1:c1:workout.finished:mine';
  const other = 'webhook:u2:c2:workout.finished:other';
  const now = Date.now();
  fs.writeFileSync(file, JSON.stringify({ jobs: [], failed: [job(mine), job(other, { uid: 'u2' })], done: { [mine]: now, [other]: now } }));
  const ob = createOutbox({ file, deliver: async () => assert.fail('nothing should be delivered') });
  ob.dropUser('u1');
  const remaining = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(remaining.failed.map(j => j.uid), ['u2']);
  assert.deepEqual(remaining.done, { [other]: now });
});

test('dropping a profile fails when the persisted outbox was truncated, malformed or unreadable at load', t => {
  // 1. Truncated JSON containing a user's queued payload (exact Codex P2 repro).
  const r = hubRig();
  t.after(() => fs.rmSync(r.dataDir, { recursive: true, force: true }));
  const dir = path.join(r.dataDir, 'integrations');
  fs.mkdirSync(dir, { recursive: true });
  const queue = path.join(dir, 'outbox.json');
  const truncated = '{"jobs":[{"key":"webhook:u1:c1:workout.finished:w1","uid":"u1","payload":{"workouts":[{"id":"w1"';
  fs.writeFileSync(queue, truncated);
  const ob = createOutbox({ file: queue, deliver: async () => ({ ok: true }) });
  assert.throws(() => ob.dropUser('u1'), /outbox unreadable/);
  assert.equal(fs.readFileSync(queue, 'utf8'), truncated, 'malformed file is not silently treated as clean');

  // Through the hub (which builds the outbox on start), removeUser must report incomplete cleanup.
  const hubDataDir = tmp();
  t.after(() => fs.rmSync(hubDataDir, { recursive: true, force: true }));
  const hubDir = path.join(hubDataDir, 'integrations');
  fs.mkdirSync(hubDir, { recursive: true });
  fs.writeFileSync(path.join(hubDir, 'outbox.json'), truncated);
  const hub2 = createIntegrations({ dataDir: hubDataDir, secret: SECRET, env: { INTEGRATIONS: 'webhook' }, now: () => NOW });
  assert.throws(() => hub2.removeUser('u1'), /waiting to be sent/);

  // 2. Valid JSON with invalid outbox shape or unreadable entries.
  for (const bad of ['null', '[]', '{"jobs":"corrupt"}', '{"done":[]}', '{"failed":{}}', '{"jobs":[{"uid":"u1","payload":{"secret":1}}]}']) {
    const d = tmp();
    t.after(() => fs.rmSync(d, { recursive: true, force: true }));
    const f = path.join(d, 'outbox.json');
    fs.writeFileSync(f, bad);
    const badOb = createOutbox({ file: f, deliver: async () => ({ ok: true }) });
    assert.throws(() => badOb.dropUser('u1'), /outbox unreadable/, 'rejected malformed outbox: ' + bad);
  }

  // 3. Unreadable outbox path (directory instead of file -> EISDIR).
  const d3 = tmp();
  t.after(() => fs.rmSync(d3, { recursive: true, force: true }));
  const dirAsFile = path.join(d3, 'outbox.json');
  fs.mkdirSync(dirAsFile);
  const unreadableOb = createOutbox({ file: dirAsFile, deliver: async () => ({ ok: true }) });
  assert.throws(() => unreadableOb.dropUser('u1'), /outbox unreadable/);

  // 4. Once a valid save atomically replaces the malformed file, loadError clears and dropUser works again.
  const d4 = tmp();
  t.after(() => fs.rmSync(d4, { recursive: true, force: true }));
  const f4 = path.join(d4, 'outbox.json');
  fs.writeFileSync(f4, truncated);
  const recovered = createOutbox({ file: f4, deliver: async () => ({ ok: true }) });
  assert.throws(() => recovered.dropUser('u1'), /outbox unreadable/);
  recovered.enqueue(job('webhook:u2:c2:workout.finished:other', { uid: 'u2', conn: 'c2' }));
  assert.doesNotThrow(() => recovered.dropUser('u1'));
  const saved = JSON.parse(fs.readFileSync(f4, 'utf8'));
  assert.deepEqual(saved.jobs.map(j => j.uid), ['u2']);

  // 5. A partial load leaves dropUser read-only: the refusal must not leak a removed record into
  //    the next unrelated save, which would silently finish a deletion reported as incomplete.
  const d5 = tmp();
  t.after(() => fs.rmSync(d5, { recursive: true, force: true }));
  const f5 = path.join(d5, 'outbox.json');
  fs.writeFileSync(f5, JSON.stringify({
    jobs: [job('webhook:u1:c1:workout.finished:w1'), { ...job('webhook:u1:c1:workout.finished:w2'), key: '' }],
    done: {}, failed: [],
  }));
  const partial = createOutbox({ file: f5, deliver: async () => ({ ok: true }) });
  assert.throws(() => partial.dropUser('u1'), /outbox could not be loaded completely/);
  partial.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  const saved5 = JSON.parse(fs.readFileSync(f5, 'utf8'));
  assert.deepEqual(saved5.jobs.map(j => j.uid), ['u1', 'u4'], 'an account whose deletion was refused stays queued');
});

const fenceOf = file => JSON.parse(fs.readFileSync(file + '.fence', 'utf8'));
const dueJob = (key, extra = {}) => ({ ...job(key, extra), attempts: 0, createdAt: 0, nextAt: 0 });

test('a refused account drop holds that account\'s queued deliveries back until a retry removes them', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  // One readable due job for u1, plus an entry the loader has to drop: the queue loads incompletely.
  const onDisk = JSON.stringify({
    jobs: [dueJob('webhook:u1:c1:workout.finished:w1'), { ...job('webhook:u1:c1:workout.finished:w2'), key: '' }],
    done: {}, failed: [],
  });
  fs.writeFileSync(file, onDisk);
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });

  assert.throws(() => ob.dropUser('u1'), /outbox could not be loaded completely/);
  assert.deepEqual(fenceOf(file), ['u1'], 'the refusal is recorded next to the queue');

  // The account asked to be deleted and its connection may still be on disk: nothing of it may
  // reach a receiver while the deletion is only reported incomplete.
  await ob.run();
  await ob.run();
  assert.deepEqual(sent, [], 'nothing is delivered for an account whose deletion was refused');
  assert.equal(fs.readFileSync(file, 'utf8'), onDisk, 'the refusal left the queue file alone');
  assert.deepEqual(ob.snapshot().jobs.map(j => j.uid), ['u1'], 'the records stay queued for the retry');

  // An unrelated save retires the load failure; that must not lift the hold.
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved.jobs.map(j => j.uid), ['u1', 'u4'], 'an account whose deletion was refused stays queued');
  assert.deepEqual(fenceOf(file), ['u1'], 'an unrelated save does not lift the hold');
  await ob.run();
  assert.deepEqual(sent, ['webhook:u4:c4:workout.finished:other'], 'only the other account is delivered');

  // The retry succeeds: the records go, and the hold is lifted.
  assert.doesNotThrow(() => ob.dropUser('u1'));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs, [], 'the refused account\'s queue is gone');
  assert.deepEqual(fenceOf(file), [], 'the hold is lifted once the removal is on disk');
  ob.enqueue(job('webhook:u1:c1:workout.finished:w3'));
  await ob.run();
  assert.deepEqual(sent, ['webhook:u4:c4:workout.finished:other', 'webhook:u1:c1:workout.finished:w3'],
    'a later job for that account is delivered again');
});

test('a delivery already in flight when the drop is refused still lands, and nothing queued behind it does', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({
    jobs: [
      dueJob('webhook:u1:c1:workout.finished:w1'),
      { ...dueJob('webhook:u1:c1:workout.finished:w2'), nextAt: 1 },
      { ...job('webhook:u1:c1:workout.finished:w3'), key: '' },
    ],
    done: {}, failed: [],
  }));
  const sent = [];
  const entered = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const ob = createOutbox({
    file, concurrency: 1,
    deliver: async j => { sent.push(j.key); entered.resolve(); return answer.promise; },
  });

  const pass = ob.run();
  await entered.promise;                      // the first request is at the receiver
  assert.throws(() => ob.dropUser('u1'), /outbox could not be loaded completely/);
  answer.resolve({ ok: true });
  await pass;

  assert.deepEqual(sent, ['webhook:u1:c1:workout.finished:w1'], 'only the request already in flight lands');
  await ob.run();
  await ob.run();
  assert.deepEqual(sent, ['webhook:u1:c1:workout.finished:w1'], 'the pass that was already under way sends nothing more');
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold is still recorded');
  assert.ok(ob.snapshot().jobs.some(j => j.key === 'webhook:u1:c1:workout.finished:w2'),
    'the record behind it is kept for the retry');
});

test('a refused account sends nothing while another account keeps delivering behind it', async t => {
  // The shape the review reproduced: the pass is already under way with another profile's
  // request at the receiver, and the refused profile's own job waits behind it. The hold has to
  // be rechecked when that job starts, because the refusal landed after the pass chose it.
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({
    jobs: [
      dueJob('webhook:u2:c2:workout.finished:other', { uid: 'u2', conn: 'c2' }),
      { ...dueJob('webhook:u1:c1:workout.finished:mine'), nextAt: 1 },
      { ...job('webhook:u1:c1:workout.finished:unreadable'), key: '' },
    ],
    done: {}, failed: [],
  }));
  const sent = [];
  const entered = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const ob = createOutbox({
    file, concurrency: 1,
    deliver: async j => { sent.push(j.key); entered.resolve(); return answer.promise; },
  });

  const pass = ob.run();
  await entered.promise;                      // the other profile's request is at the receiver
  assert.throws(() => ob.dropUser('u1'), /outbox could not be loaded completely/);
  answer.resolve({ ok: true });
  await pass;

  assert.deepEqual(sent, ['webhook:u2:c2:workout.finished:other'],
    'the other profile is delivered; the refused one sends nothing');
  await ob.run();
  assert.deepEqual(sent, ['webhook:u2:c2:workout.finished:other'], 'and nothing more later either');
  assert.ok(ob.snapshot().jobs.some(j => j.key === 'webhook:u1:c1:workout.finished:mine'),
    'the refused profile keeps its record for the retry');
});

test('the delivery hold survives a restart, even when the queue file is replaced by a readable one', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({
    jobs: [dueJob('webhook:u1:c1:workout.finished:w1'), { ...job('webhook:u1:c1:workout.finished:w2'), key: '' }],
    done: {}, failed: [],
  }));
  const first = createOutbox({ file, deliver: async () => ({ ok: true }) });
  assert.throws(() => first.dropUser('u1'), /outbox could not be loaded completely/);

  // An operator restores a readable queue: without the recorded hold, u1 would be delivered again.
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  const sent = [];
  const restarted = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  await restarted.run();
  assert.deepEqual(sent, [], 'the hold is read back from disk');
  assert.deepEqual(fenceOf(file), ['u1']);
});

test('a wrong shape in one part of the queue file does not cost the readable jobs', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const mine = dueJob('webhook:u1:c1:workout.finished:w1');
  fs.writeFileSync(file, JSON.stringify({ jobs: [mine], done: [], failed: {} }));
  const ob = createOutbox({ file, deliver: async () => ({ ok: true }) });
  assert.throws(() => ob.dropUser('u1'), /outbox unreadable/, 'the wrong shape is still a load failure');
  assert.deepEqual(ob.snapshot().jobs.map(j => j.key), [mine.key], 'the readable job is kept');

  // The next unrelated save must not write the readable job away.
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved.jobs.map(j => j.uid), ['u1', 'u4'], 'the readable job survived the save');
});

test('a delivery hold that could not be written is reported, held in memory, and retried on the next save', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({
    jobs: [dueJob('webhook:u1:c1:workout.finished:w1'), { ...job('webhook:u1:c1:workout.finished:w2'), key: '' }],
    done: {}, failed: [],
  }));
  // A directory where the fence's temporary file belongs: the hold cannot be made durable.
  fs.mkdirSync(file + '.fence.tmp');
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  assert.throws(() => ob.dropUser('u1'), /the delivery hold could not be saved/);
  await ob.run();
  assert.deepEqual(sent, [], 'the account is still held in this process');

  // The obstruction goes: the next save of the queue writes the hold.
  fs.rmSync(file + '.fence.tmp', { recursive: true, force: true });
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold is written by the next save');
  const restarted = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  await restarted.run();
  assert.deepEqual(sent, ['webhook:u4:c4:workout.finished:other'], 'a restart still holds the refused account');
});

test('a removal whose save fails leaves the account held after a restart', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const onDisk = JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] });
  fs.writeFileSync(file, onDisk);
  // The queue reads fine; only its write fails.
  fs.mkdirSync(file + '.tmp');
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });

  assert.throws(() => ob.dropUser('u1'), /EISDIR|EPERM|EACCES/);
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold is on disk before the removal was attempted');
  assert.equal(fs.readFileSync(file, 'utf8'), onDisk, 'the queue file is untouched');
  await ob.run();
  assert.deepEqual(sent, [], 'nothing is delivered while the deletion is incomplete');

  // The obstruction goes and the process starts again: the hold is read back.
  fs.rmSync(file + '.tmp', { recursive: true, force: true });
  const restarted = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  await restarted.run();
  assert.deepEqual(sent, [], 'a restart still holds the account');

  // An unrelated write does not lift the hold …
  restarted.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  assert.deepEqual(fenceOf(file), ['u1'], 'an unrelated save does not lift the hold');
  await restarted.run();
  assert.deepEqual(sent, ['webhook:u4:c4:workout.finished:other'], 'only the other account is delivered');

  // … and the retry removes the records and lifts it, leaving no stale hold behind.
  assert.doesNotThrow(() => restarted.dropUser('u1'));
  assert.deepEqual(fenceOf(file), [], 'a successful removal lifts the hold');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs, []);
});

test('a hold that cannot be written refuses the removal instead of risking it', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const onDisk = JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] });
  fs.writeFileSync(file, onDisk);
  // The queue is fine; only the hold cannot be written.
  fs.mkdirSync(file + '.fence.tmp');
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });

  assert.throws(() => ob.dropUser('u1'), /the delivery hold could not be saved/);
  assert.equal(fs.readFileSync(file, 'utf8'), onDisk, 'nothing was removed');
  await ob.run();
  assert.deepEqual(sent, [], 'the account is held in this process');

  // The obstruction goes: the next save of the queue writes the hold, and a restart keeps it.
  fs.rmSync(file + '.fence.tmp', { recursive: true, force: true });
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold is written by the next save');
  const restarted = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  await restarted.run();
  assert.deepEqual(sent, ['webhook:u4:c4:workout.finished:other'], 'a restart still holds the account');
});

test('a fence that cannot be read holds every delivery until it is restored', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({
    jobs: [
      dueJob('webhook:u1:c1:workout.finished:w1'),
      dueJob('webhook:u2:c2:workout.finished:w2', { uid: 'u2', conn: 'c2' }),
    ],
    done: {}, failed: [],
  }));
  const sent = [];
  const deliver = async j => { sent.push(j.key); return { ok: true }; };

  // A wrong shape: which accounts are held cannot be known.
  const wrong = JSON.stringify({ u1: true });
  fs.writeFileSync(file + '.fence', wrong);
  let ob = createOutbox({ file, deliver });
  await ob.run();
  assert.deepEqual(sent, [], 'no delivery while the hold cannot be read');
  assert.throws(() => ob.dropUser('u1'), /deletion fence unreadable/);
  assert.equal(fs.readFileSync(file + '.fence', 'utf8'), wrong, 'the unreadable fence is left as evidence');
  assert.deepEqual(ob.snapshot().jobs.map(j => j.uid), ['u1', 'u2'], 'nothing is removed');

  // Unparseable, and unreadable at all: the same.
  fs.writeFileSync(file + '.fence', '{not json');
  ob = createOutbox({ file, deliver });
  await ob.run();
  assert.deepEqual(sent, [], 'no delivery while the hold cannot be parsed');
  fs.rmSync(file + '.fence');
  fs.mkdirSync(file + '.fence');
  ob = createOutbox({ file, deliver });
  await ob.run();
  assert.deepEqual(sent, [], 'no delivery while the hold cannot be read at all');

  // Restored: a valid list of the held accounts. Delivery resumes for everyone else.
  fs.rmSync(file + '.fence', { recursive: true, force: true });
  fs.writeFileSync(file + '.fence', JSON.stringify(['u1']));
  ob = createOutbox({ file, deliver });
  await ob.run();
  assert.deepEqual(sent, ['webhook:u2:c2:workout.finished:w2'], 'only the account that is not held is delivered');
  assert.deepEqual(ob.snapshot().jobs.map(j => j.uid), ['u1'], 'the held account stays queued');
});

test('no fence file at all is the healthy path', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  await ob.run();
  assert.deepEqual(sent, ['webhook:u1:c1:workout.finished:w1'], 'delivery is not held when there is no fence to read');
});

test('a refused deletion is finished without the account once the queue reads in full', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  // The queue reads fine; only its write fails, so the removal is refused and the account is held.
  fs.mkdirSync(file + '.tmp');
  const sent = [];
  const deliver = async j => { sent.push(j.key); return { ok: true }; };
  const ob = createOutbox({ file, deliver });
  assert.throws(() => ob.dropUser('u1'), /EISDIR|EPERM|EACCES/);
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold is on disk');

  // The obstruction goes, and the profile record went with the deletion: nothing can call dropUser
  // again, so the next pass has to finish the removal itself.
  fs.rmSync(file + '.tmp', { recursive: true, force: true });
  const restarted = createOutbox({ file, deliver, accountGone: uid => uid === 'u1' });
  await restarted.run();
  assert.deepEqual(sent, [], 'nothing is delivered');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs, [], 'the deleted account\'s payloads are gone from disk');
  assert.deepEqual(fenceOf(file), [], 'the hold is lifted once the removal is on disk');
});

test('a held account that still exists keeps its records and its hold', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file + '.fence', JSON.stringify(['u1']));
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; }, accountGone: () => false });
  await ob.run();
  assert.deepEqual(sent, [], 'the account is held');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u1'], 'its records stay on disk');
  assert.deepEqual(fenceOf(file), ['u1'], 'and so does the hold');
});

test('a hold that cannot be lifted is reported, keeps the account held, and is lifted by the next save', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  // The account is held already (this is the retry), and the hold cannot be rewritten: the
  // fence's temporary file is a directory.
  fs.writeFileSync(file + '.fence', JSON.stringify(['u1']));
  fs.mkdirSync(file + '.fence.tmp');
  const sent = [];
  const ob = createOutbox({ file, deliver: async j => { sent.push(j.key); return { ok: true }; } });
  assert.throws(() => ob.dropUser('u1'), /the delivery hold could not be lifted/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs, [], 'the removal itself is on disk');
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold is still on disk');
  await ob.run();
  assert.deepEqual(sent, [], 'the account is still held in this process');

  // The obstruction goes: the next save of the queue lifts the hold.
  fs.rmSync(file + '.fence.tmp', { recursive: true, force: true });
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  assert.deepEqual(fenceOf(file), [], 'the hold is lifted by the next save');
});

test('a disconnect refused by an unreadable fence keeps the connection and its secrets', t => {
  const r = hubRig();
  const { connection } = r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/x' });
  const fence = path.join(r.dataDir, 'integrations', 'outbox.json.fence');
  fs.writeFileSync(fence, '{not json');
  const hub2 = createIntegrations({ dataDir: r.dataDir, secret: SECRET, env: { INTEGRATIONS: 'webhook' }, transport: async () => ({ status: 200, headers: {} }) });
  assert.throws(() => hub2.disconnect('u1', connection.id), /deletion fence unreadable/);
  assert.deepEqual(hub2.describe('u1').connections.map(c => c.id), [connection.id], 'the connection is still there');
  assert.equal(fs.readFileSync(fence, 'utf8'), '{not json', 'the unreadable fence is left as evidence');
});

test('a connection removal whose save fails is refused, and no unrelated save can finish it', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const onDisk = JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] });
  fs.writeFileSync(file, onDisk);
  // The queue reads fine; only its write fails.
  fs.mkdirSync(file + '.tmp');
  const ob = createOutbox({ file, deliver: async () => ({ ok: true }) });

  assert.throws(() => ob.dropConnection('u1', 'c1'), /could not be saved/);
  assert.deepEqual(ob.snapshot().jobs.map(j => j.key), ['webhook:u1:c1:workout.finished:w1'], 'the job is still queued in memory');
  assert.equal(fs.readFileSync(file, 'utf8'), onDisk, 'the queue file is untouched');

  // The obstruction goes: an unrelated save must not carry the refused removal to disk.
  fs.rmSync(file + '.tmp', { recursive: true, force: true });
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u1', 'u4'], 'the refused job survived the unrelated save');

  // The retry removes it, and says so only because it reached the disk.
  assert.doesNotThrow(() => ob.dropConnection('u1', 'c1'));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u4']);
});

test('a refused account removal is not carried to disk by a later unrelated save', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const now = Date.now();
  const mine = 'webhook:u1:c1:workout.finished:already-delivered';
  const other = 'webhook:u4:c4:workout.finished:already-delivered';
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: { [mine]: now, [other]: now }, failed: [] }));
  const ob = createOutbox({ file, deliver: async () => ({ ok: true }) });
  // The queue save fails while the obstruction stands: the removal is refused, not finished, and
  // the profile record may still be on disk.
  fs.mkdirSync(file + '.tmp');
  assert.throws(() => ob.dropUser('u1'));
  assert.deepEqual(ob.snapshot().done, { [mine]: now, [other]: now }, 'the refused removal did not erase idempotency records in memory');
  // The obstruction goes: an unrelated save must not carry the refused removal to disk either.
  fs.rmSync(file + '.tmp', { recursive: true, force: true });
  ob.enqueue(job('webhook:u4:c4:workout.finished:other', { uid: 'u4', conn: 'c4' }));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u1', 'u4'], 'the refused job survived the unrelated save');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).done, { [mine]: now, [other]: now }, 'the refused idempotency record survived the unrelated save');
  // The retry removes it, and says so only because it reached the disk.
  assert.doesNotThrow(() => ob.dropUser('u1'));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u4']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).done, { [other]: now }, 'retry clears only the removed account idempotency records');
});

test('a disconnect whose queue removal cannot be saved keeps the connection and the job', t => {
  const r = hubRig();
  const { connection } = r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/x' });
  r.hub._outbox().enqueue({
    id: 'j1', key: 'webhook:u1:' + connection.id + ':workout.finished:w1', uid: 'u1', conn: connection.id,
    provider: 'webhook', ev: 'workout.finished', payload: { synthetic: true },
  });
  const file = path.join(r.dataDir, 'integrations', 'outbox.json');
  fs.mkdirSync(file + '.tmp');
  assert.throws(() => r.hub.disconnect('u1', connection.id), /could not be saved/);
  assert.deepEqual(r.hub.describe('u1').connections.map(c => c.id), [connection.id], 'the connection and its secrets are still there');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.length, 1, 'the job is still on disk');
});

test('an inventory that proves nothing keeps a held account queued and held', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file + '.fence', JSON.stringify(['u1']));
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  // The server's own record is not a valid inventory, and the backup a restart would fall back to
  // still holds the account: a pass must not finish the refused deletion on that.
  const dbFile = path.join(dir, 'db.json');
  fs.writeFileSync(dbFile, 'null');
  fs.writeFileSync(dbFile + '.bak', JSON.stringify({ users: [{ id: 'u1' }] }));
  const sent = [];
  const ob = createOutbox({
    file,
    deliver: async j => { sent.push(j.key); return { ok: true }; },
    accountGone: uid => durableAccountGone(uid, { users: [] }, dbFile),
  });
  await ob.run();
  assert.deepEqual(sent, [], 'nothing is delivered');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u1'], 'the held payloads stay on disk');
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold stays');
});

test('a users array holding a malformed member keeps a held account queued and held', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file + '.fence', JSON.stringify(['u1']));
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  // The shape gate passes here -- users is an array -- but a member the loader could never look an
  // id up on cannot show who is absent, and the backup a restart would fall back to still holds the account.
  const dbFile = path.join(dir, 'db.json');
  fs.writeFileSync(dbFile, JSON.stringify({ users: [null] }));
  fs.writeFileSync(dbFile + '.bak', JSON.stringify({ users: [{ id: 'u1' }] }));
  const sent = [];
  const ob = createOutbox({
    file,
    deliver: async j => { sent.push(j.key); return { ok: true }; },
    accountGone: uid => durableAccountGone(uid, { users: [] }, dbFile),
  });
  await ob.run();
  assert.deepEqual(sent, [], 'nothing is delivered');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), ['u1'], 'the held payloads stay on disk');
  assert.deepEqual(fenceOf(file), ['u1'], 'the hold stays');
});

test('a well-formed inventory that really lacks the account still finishes the deletion', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file + '.fence', JSON.stringify(['u1']));
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  const dbFile = path.join(dir, 'db.json');
  fs.writeFileSync(dbFile, JSON.stringify({ users: [{ id: 'u2', name: 'Bo' }] }));
  const sent = [];
  const ob = createOutbox({
    file,
    deliver: async j => { sent.push(j.key); return { ok: true }; },
    accountGone: uid => durableAccountGone(uid, { users: [] }, dbFile),
  });
  await ob.run();
  assert.deepEqual(sent, [], 'the held job is dropped, not delivered');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).jobs.map(j => j.uid), [], 'the queue is cleared');
  assert.deepEqual(fenceOf(file), [], 'the hold is lifted');
});

test('a queue refusal is an answer the caller can read, not a server error', t => {
  // The routes answer an error that carries a status and a code; a plain one becomes a 500.
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  fs.writeFileSync(file, JSON.stringify({ jobs: [dueJob('webhook:u1:c1:workout.finished:w1')], done: {}, failed: [] }));
  fs.mkdirSync(file + '.tmp');
  const ob = createOutbox({ file, deliver: async () => ({ ok: true }) });
  assert.throws(() => ob.dropConnection('u1', 'c1'), e => e.status === 503 && e.code === 'queue-not-saved' && /could not be saved/.test(e.message));

  const fenced = path.join(dir, 'fenced.json');
  fs.writeFileSync(fenced + '.fence', '{not json');
  const obFenced = createOutbox({ file: fenced, deliver: async () => ({ ok: true }) });
  assert.throws(() => obFenced.dropConnection('u1', 'c1'), e => e.status === 503 && e.code === 'fence-unreadable');

  const unreadable = path.join(dir, 'unreadable.json');
  fs.writeFileSync(unreadable, '{not json');
  const obUnreadable = createOutbox({ file: unreadable, deliver: async () => ({ ok: true }) });
  assert.throws(() => obUnreadable.dropConnection('u1', 'c1'), e => e.status === 503 && e.code === 'queue-unreadable');
});

test('several connections lose their queue in one save, or none of them does', t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'outbox.json');
  const onDisk = JSON.stringify({
    jobs: [dueJob('webhook:u1:c1:workout.finished:w1'), dueJob('webhook:u1:c2:workout.finished:w2', { conn: 'c2' })],
    done: {}, failed: [],
  });
  fs.writeFileSync(file, onDisk);
  fs.mkdirSync(file + '.tmp');
  const ob = createOutbox({ file, deliver: async () => ({ ok: true }) });
  assert.throws(() => ob.dropConnections([['u1', 'c1'], ['u1', 'c2']]), /could not be saved/);
  assert.deepEqual(ob.snapshot().jobs.map(j => j.conn), ['c1', 'c2'], 'both queues are still in memory');
  assert.equal(fs.readFileSync(file, 'utf8'), onDisk, 'and the file is untouched');
});