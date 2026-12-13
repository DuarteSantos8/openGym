/* The integrations framework (integrations/): sealing, the outbox's idempotency, backoff and
 * rate limits, the log cap, the address rules a webhook URL meets, the signature, and the hub
 * end to end with a fake transport, so nothing here ever leaves the machine. The routes and the
 * PUT /api/data hook are driven through a real server in server-integrations.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertMode } from './helpers.mjs';

const { deriveKey, seal, open, signature, verifySignature, newSecret } = await import('../integrations/crypto.js');
const { createStore, LOG_MAX, capRecord } = await import('../integrations/store.js');
const { createOutbox, createBuckets, backoffDelay, BASE_MS, CAP_MS, MAX_ATTEMPTS } = await import('../integrations/outbox.js');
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

test('connections are capped on the way in and the log keeps the newest 50', t => {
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
  assertMode(t, file, 0o600);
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

test('one profile whose receiver never answers does not hold up another profile\'s deliveries', async () => {
  const hung = [], sent = [];
  let live = 0, peak = 0;
  const r = outboxRig(j => {
    if (j.uid !== 'u1') { sent.push(j.key); return Promise.resolve({ ok: true }); }
    live++; peak = Math.max(peak, live);
    return new Promise(res => hung.push(() => { live--; res({ ok: true }); }));
  });
  for (const k of ['a1', 'a2', 'a3']) r.ob.enqueue(job(k));
  r.ob.enqueue(job('b1', { uid: 'u2', conn: 'c2' }));
  const pass = r.ob.run();
  await new Promise(res => setImmediate(res));
  assert.deepEqual(sent, ['b1'], 'the other profile is served while the first still waits');
  assert.equal(hung.length, 1, 'one slot at a time for a profile');
  // A job queued mid-pass by another profile does not wait for the pass to end.
  r.ob.enqueue(job('c1', { uid: 'u3', conn: 'c3' }));
  await new Promise(res => setImmediate(res));
  assert.deepEqual(sent, ['b1', 'c1'], 'sent while the first profile still waits');
  hung.shift()();
  await new Promise(res => setImmediate(res));
  while (hung.length || live) { hung.shift()?.(); await new Promise(res => setImmediate(res)); }
  await pass;
  assert.equal(peak, 1);
  assert.equal(r.ob.snapshot().jobs.length, 0);
});

test('another profile\'s retry comes round in the same pass, behind a receiver that never answers', async () => {
  const hung = [], tries = [];
  const r = outboxRig(j => {
    if (j.uid === 'u1') return new Promise(res => hung.push(() => res({ ok: true })));
    tries.push(j.key);
    return Promise.resolve(tries.length === 1 ? { ok: false, retry: true, msg: '503' } : { ok: true });
  });
  r.ob.enqueue(job('a1'));
  r.ob.enqueue(job('a2'));
  r.ob.enqueue(job('b1', { uid: 'u2', conn: 'c2' }));
  const pass = r.ob.run();
  await new Promise(res => setImmediate(res));
  assert.deepEqual(tries, ['b1'], 'failed once, due again in 30 s');
  r.tick(BASE_MS);
  hung.shift()();
  await new Promise(res => setImmediate(res));
  assert.deepEqual(tries, ['b1', 'b1'], 'retried without waiting for the pass to end');
  while (hung.length) { hung.shift()(); await new Promise(res => setImmediate(res)); }
  await pass;
  assert.ok(r.ob.snapshot().done.b1);
});

test('a newer version of a workout replaces the older one still waiting to be sent or retried', async () => {
  let rule = () => ({ ok: true });
  const r = outboxRig(async j => rule(j));
  const upd = (rev, extra = {}) => job(`webhook:u1:c1:workout.updated:w1:r${rev}`, { ev: 'workout.updated', subject: 'w1', supersedes: ['workout.updated', 'workout.deleted'], ...extra });
  assert.equal(r.ob.enqueue(upd(5)), 'queued');
  rule = () => ({ ok: false, retry: true, msg: '503' });
  await r.ob.run();
  assert.equal(r.ob.snapshot().jobs[0].attempts, 1, 'r5 waits for its retry');
  // Left alone: the finished event of the same workout, another workout, another connection.
  r.ob.enqueue(job('webhook:u1:c1:workout.finished:w1', { subject: 'w1' }));
  r.ob.enqueue(upd(5, { key: 'webhook:u1:c1:workout.updated:w2:r5', subject: 'w2' }));
  r.ob.enqueue(upd(5, { key: 'webhook:u1:c2:workout.updated:w1:r5', conn: 'c2' }));
  assert.equal(r.ob.enqueue(upd(6)), 'queued');
  assert.deepEqual(r.ob.snapshot().jobs.map(j => j.key).sort(), [
    'webhook:u1:c1:workout.finished:w1', 'webhook:u1:c1:workout.updated:w1:r6',
    'webhook:u1:c1:workout.updated:w2:r5', 'webhook:u1:c2:workout.updated:w1:r5',
  ], 'the retry of r5 for w1 on c1 is gone, nothing else');
  // A failed version cannot be brought back over a newer one by the Retry button.
  rule = j => (j.key.endsWith(':c1:workout.updated:w1:r6') ? { ok: false, retry: false, msg: '400' } : { ok: true });
  await r.ob.run();
  assert.deepEqual(r.ob.snapshot().failed.map(j => j.key), ['webhook:u1:c1:workout.updated:w1:r6']);
  assert.equal(r.ob.enqueue(upd(7)), 'queued');
  assert.equal(r.ob.snapshot().failed.some(j => j.subject === 'w1' && j.conn === 'c1' && j.ev === 'workout.updated'), false);
  // A deletion supersedes a waiting update the same way.
  assert.equal(r.ob.enqueue(job('webhook:u1:c1:workout.deleted:w1:r8', { ev: 'workout.deleted', subject: 'w1', supersedes: ['workout.updated', 'workout.deleted'] })), 'queued');
  assert.deepEqual(r.ob.snapshot().jobs.filter(j => j.subject === 'w1' && j.conn === 'c1').map(j => j.key), ['webhook:u1:c1:workout.deleted:w1:r8'], 'the waiting r7 update is gone');
  assert.ok(r.ob.snapshot().done['webhook:u1:c1:workout.finished:w1'], 'the finished event went out untouched');
  // Still a duplicate when the same version comes again, and nothing is dropped for it.
  assert.equal(r.ob.enqueue(job('webhook:u1:c1:workout.deleted:w1:r8', { ev: 'workout.deleted', subject: 'w1', supersedes: ['workout.deleted'] })), 'duplicate');
  // Survives a restart.
  const again = createOutbox({ file: r.file, deliver: async () => ({ ok: true }), now: r.now });
  assert.ok(again.snapshot().jobs.some(j => j.subject === 'w1' && j.ev === 'workout.deleted'));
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

test('a new recent workout is an event, a record another, an old one is not, an edited one is an update', () => {
  const prev = { workouts: [W('old', 0)], bodyweight: [{ d: '2026-10-19', w: 80 }] };
  const next = {
    unit: 'kg',
    workouts: [W('old', 0, { name: 'edited' }), W('new', 60000, { prs: ['0025'] }), W('restored', RECENT_MS + 86400_000)],
    bodyweight: [{ d: '2026-10-19', w: 80 }, { d: '2026-10-20', w: 79.6, t: NOW - 1000 }, { d: '2026-01-02', w: 85 }],
  };
  const evs = detectEvents(prev, next, { now: NOW }).filter(e => e.type !== 'workout.updated');
  assert.deepEqual(detectEvents(prev, next, { now: NOW, revision: 7 }).filter(e => e.type === 'workout.updated').map(e => e.entity), ['old:r7']);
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

test('workout.started: the session running on the pushing device, once, and only while it is new (#1152)', () => {
  const routines = [{ id: 'r1', name: 'Push day' }];
  const A = (extra = {}) => ({ id: 'live1', name: 'Push day', d: '2026-10-20', start: NOW - 60000, routineIds: ['r1'], cur: 0, entries: [{ id: '0025', sets: [] }, { id: 'cx1' }], ...extra });
  const doc = { unit: 'kg', routines, customEx: [{ id: 'cx1', name: 'Band pull-apart' }], workouts: [] };
  let evs = detectEvents(doc, doc, { now: NOW, active: A() });
  assert.deepEqual(evs.map(e => e.type + ':' + e.entity), ['workout.started:live1']);
  assert.deepEqual(eventData(evs[0], doc), { workout: {
    id: 'live1', name: 'Push day', date: '2026-10-20', startedAt: new Date(NOW - 60000).toISOString(),
    routine: { id: 'r1', name: 'Push day' }, unit: 'kg',
    exercises: [{ id: '0025', name: 'barbell bench press' }, { id: 'cx1', name: 'Band pull-apart' }],
  } });
  // No session running, or a push from before this field: nothing, as before.
  assert.equal(detectEvents(doc, doc, { now: NOW }).length, 0);
  // Started hours ago (a phone back online with yesterday's open session), an old workout opened
  // to edit, one typed in after the fact, one already in the log: none of them is starting now.
  for (const a of [A({ start: NOW - 7 * 3600_000 }), A({ editingWorkoutId: 'w0' }), A({ backfill: true }), A({ start: null })]) {
    assert.equal(detectEvents(doc, doc, { now: NOW, active: a }).length, 0, JSON.stringify(a).slice(0, 60));
  }
  const finished = { ...doc, workouts: [W('live1', 0)] };
  assert.equal(detectEvents(doc, finished, { now: NOW, active: A() }).filter(e => e.type === 'workout.started').length, 0);
  // The finishing push itself still says workout.finished.
  assert.deepEqual(detectEvents(doc, finished, { now: NOW, active: A() }).map(e => e.type), ['workout.finished']);
  assert.equal(detectEvents(doc, doc, { now: NOW, active: [1, 2] }).length, 0, 'junk is ignored');
});

// The detection tests below give each document a `_rev` as a handy place for the revision the
// hub hands detectEvents for that write (a server-clock number, not the document's own `_rev`).
const atRev = (prev, next, opts) => detectEvents(prev, next, { ...opts, revision: next?._rev ?? 0 });

test('workout.updated: a logged workout whose delivered content changed, once per revision', () => {
  const ex = (w, extra = {}) => ({ entries: [{ id: '0025', sets: [{ w, r: 8, done: true }, { w: 70, r: 5, done: false }] }], ...extra });
  const v = (rev, extra = {}, doc = {}) => ({ unit: 'kg', _rev: rev, ...doc, workouts: [W('w1', 3600_000, extra)] });
  const ids = evs => evs.map(e => e.type + ':' + e.entity);
  const a = v(4, ex(60));
  const b = v(5, ex(62.5, { _ts: NOW }));
  let evs = atRev(a, b, { now: NOW });
  assert.deepEqual(ids(evs), ['workout.updated:w1:r5']);
  const data = eventData(evs[0], b);
  assert.equal(data.workout.id, 'w1');
  assert.equal(data.workout.revision, 5, 'the stored revision orders the versions');
  assert.equal(data.workout.totals.volume, 500);
  assert.equal(evs[0].createdAt, NOW, 'the envelope says when the edit reached the server, not when the workout was');
  // The same content again, only bookkeeping moved, or a set that is not done changed: nothing.
  assert.deepEqual(ids(atRev(b, v(6, ex(62.5, { _ts: NOW + 1, _f: { entries: NOW + 1 } })), { now: NOW })), []);
  assert.deepEqual(ids(atRev(b, v(6, { entries: [{ id: '0025', sets: [{ w: 62.5, r: 8, done: true }, { w: 99, r: 5, done: false }] }] }), { now: NOW })), []);
  // Back to an earlier version is a new revision, so it is sent again (a hash of the content
  // would have been a duplicate of the earlier delivery).
  assert.deepEqual(ids(atRev(b, v(6, ex(60)), { now: NOW })), ['workout.updated:w1:r6']);
  // A custom exercise renamed: the names the receiver gets changed, the workout itself did not.
  // The app keeps the name in `n` (sheets.jsx).
  const cx = n => ({ customEx: [{ id: 'cx1', n, custom: true }] });
  const withCx = (rev, name) => v(rev, { entries: [{ id: 'cx1', sets: [{ w: 10, r: 10, done: true }] }] }, cx(name));
  evs = atRev(withCx(7, 'Band pull-apart'), withCx(8, 'Band pull-aparts'), { now: NOW });
  assert.deepEqual(ids(evs), ['workout.updated:w1:r8']);
  assert.equal(eventData(evs[0], withCx(8, 'Band pull-aparts')).workout.exercises[0].name, 'Band pull-aparts');
  // Editing old history is not news.
  const old = (rev, w) => ({ _rev: rev, workouts: [W('o1', RECENT_MS + 86400_000, ex(w))] });
  assert.deepEqual(ids(atRev(old(1, 60), old(2, 65), { now: NOW })), []);
  // A recent workout whose date is corrected to two weeks ago: one update with the new date, so the
  // receiver does not keep it on the old one. After that it is old history.
  const twoWeeks = NOW - 14 * 86400_000;
  const redated = rev => ({ unit: 'kg', _rev: rev, workouts: [W('w1', 3600_000, { ...ex(62.5), d: '2026-10-06', start: twoWeeks - 3600_000, end: twoWeeks })] });
  evs = atRev(b, redated(9), { now: NOW });
  assert.deepEqual(ids(evs), ['workout.updated:w1:r9']);
  assert.equal(eventData(evs[0], redated(9)).workout.date, '2026-10-06');
  assert.deepEqual(ids(atRev(redated(9), redated(10), { now: NOW })), []);
  // A new workout is still finished, never updated.
  assert.deepEqual(ids(atRev({ _rev: 1, workouts: [] }, v(2), { now: NOW })), ['workout.finished:w1']);
});

test('workout.deleted, and a deleted workout that comes back is an update', () => {
  const ids = evs => evs.map(e => e.type + ':' + e.entity);
  const tomb = { workouts: { w1: NOW - 1000 } };
  const there = (rev, extra = {}) => ({ unit: 'kg', _rev: rev, workouts: [W('w1', 3600_000, { prs: ['0025'] })], ...extra });
  const gone = rev => ({ unit: 'kg', _rev: rev, workouts: [], deleted: tomb });
  let evs = atRev(there(4), gone(5), { now: NOW });
  assert.deepEqual(ids(evs), ['workout.deleted:w1:r5']);
  assert.deepEqual(eventData(evs[0], gone(5)), { workout: { id: 'w1', date: '2026-10-20', revision: 5 } });
  // Missing from a document without a deletion on record (a partial document) is not a deletion.
  assert.deepEqual(ids(atRev(there(4), { _rev: 5, workouts: [] }, { now: NOW })), []);
  // Restored (Undo, or the sync putting it back): an update, not a second finished, and no record.
  evs = atRev(gone(5), there(6, { deleted: tomb }), { now: NOW });
  assert.deepEqual(ids(evs), ['workout.updated:w1:r6']);
  assert.equal(eventData(evs[0], there(6)).workout.revision, 6);
  // Deleted again (a newer stamp): sent again.
  const again = { unit: 'kg', _rev: 7, workouts: [], deleted: { workouts: { w1: NOW - 10 } } };
  assert.deepEqual(ids(atRev(there(6, { deleted: tomb }), again, { now: NOW })), ['workout.deleted:w1:r7']);
  // Brought back, then taken out of the log by Reopen with no new deletion: the old stamp (or the
  // add-back's negative one) never goes away, and it is no deletion.
  const back = { workouts: { w1: -(NOW - 500) } };
  assert.deepEqual(ids(atRev(there(8, { deleted: back }), { unit: 'kg', _rev: 9, workouts: [], deleted: back }, { now: NOW })), []);
  assert.deepEqual(ids(atRev(there(8, { deleted: tomb }), { unit: 'kg', _rev: 9, workouts: [], deleted: tomb }, { now: NOW })), []);
  // An old workout deleted is not news.
  const oldW = rev => ({ _rev: rev, workouts: [W('o1', RECENT_MS + 86400_000)] });
  assert.deepEqual(ids(atRev(oldW(1), { _rev: 2, workouts: [], deleted: { workouts: { o1: NOW } } }, { now: NOW })), []);
  // "Reset everything" records what it wiped in resetIds, not deleted.workouts: the recent
  // workouts a newer reset took away are deletions too. The same reset seen again is not.
  const reset = { resetAt: NOW - 500, resetIds: { workouts: ['w1'] } };
  assert.deepEqual(ids(atRev(there(4), { _rev: 5, workouts: [], ...reset }, { now: NOW })), ['workout.deleted:w1:r5']);
  assert.deepEqual(ids(atRev(there(4, { resetAt: NOW - 500 }), { _rev: 5, workouts: [], ...reset }, { now: NOW })), []);
  // A backup restored after the reset brings the workout back with no deletion of its own on
  // record: an update, not a second finished. A workout the reset never had is still finished.
  const afterReset = { unit: 'kg', _rev: 5, workouts: [], ...reset };
  const restored = { ...there(6, reset), workouts: [W('w1', 3600_000), W('w2', 1800_000)] };
  assert.deepEqual(ids(atRev(afterReset, restored, { now: NOW })), ['workout.updated:w1:r6', 'workout.finished:w2']);
  // Reopen takes the workout out of the log with a deletion stamp like any removal, but the
  // running workout pushed with it is that same one: no deletion.
  const reopenedDoc = { unit: 'kg', _rev: 9, workouts: [], deleted: { workouts: { w1: NOW } } };
  assert.deepEqual(ids(atRev(there(8), reopenedDoc, { now: NOW, active: { id: 'w1', start: NOW - 7200_000, reopenedAt: NOW } })), []);
  assert.deepEqual(ids(atRev(there(8), reopenedDoc, { now: NOW, active: { id: 'other', start: NOW } })), ['workout.deleted:w1:r9', 'workout.started:other']);
});

test('updates and deletions are not capped and do not crowd out what is new', () => {
  const cx = name => [{ id: 'cx1', name }];
  const many = (rev, name, extra = []) => ({
    _rev: rev, customEx: cx(name),
    workouts: [...Array.from({ length: 14 }, (_, i) => W('h' + i, (i + 1) * 3600_000, { entries: [{ id: 'cx1', sets: [{ w: 10, r: 10, done: true }] }] })), ...extra],
  });
  let evs = atRev(many(1, 'Band'), many(2, 'Bands', [W('new', 0, { prs: ['0025'] })]), { now: NOW });
  assert.equal(evs.filter(e => e.type === 'workout.updated').length, 14, 'every recent workout the rename touched');
  assert.ok(evs.some(e => e.type === 'workout.finished' && e.entity === 'new'), 'the new workout is not crowded out');
  assert.ok(evs.some(e => e.type === 'workout.pr' && e.entity === 'new'));
  assert.deepEqual(evs.map(e => e.at), [...evs.map(e => e.at)].sort((a, b) => a - b), 'oldest first');
  // Eleven deletions and an older workout synced late in the same write: all of them.
  const elevenThen = { _rev: 1, workouts: Array.from({ length: 11 }, (_, i) => W('d' + i, (i + 1) * 60000)) };
  const allGone = { _rev: 2, workouts: [W('late', 5 * 3600_000)], deleted: { workouts: Object.fromEntries(Array.from({ length: 11 }, (_, i) => ['d' + i, NOW])) } };
  evs = atRev(elevenThen, allGone, { now: NOW });
  assert.equal(evs.filter(e => e.type === 'workout.deleted').length, 11);
  assert.deepEqual(evs.filter(e => e.type === 'workout.finished').map(e => e.entity), ['late']);
  // The cap on the other kinds still holds, and with cap: false the hub gets them all to cap per
  // connection after its own filtering.
  const weighins = { bodyweight: Array.from({ length: 14 }, (_, i) => ({ d: '2026-10-20', w: 80 + i / 10, t: NOW - i * 1000 })) };
  assert.equal(atRev({}, { _rev: 1, ...weighins }, { now: NOW }).length, 10);
  assert.equal(atRev({}, { _rev: 1, ...weighins }, { now: NOW, cap: false }).length, 14);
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

test('workout.started goes out once per session to a webhook that asked for it, every set push after is a duplicate', async () => {
  const r = hubRig();
  const asked = r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/started', events: ['workout.started'] });
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/finished-only', events: ['workout.finished'] });
  r.tick(60000);
  const active = { id: 'live9', name: 'Legs', start: NOW + 30000, entries: [] };
  assert.equal(r.hub.onStateWrite('u1', {}, { workouts: [] }, { active }), 1, 'only the webhook that asked');
  assert.equal(r.hub.onStateWrite('u1', {}, { workouts: [] }, { active }), 0, 'the next set\'s push: the same session');
  assert.equal(r.hub.onStateWrite('u1', {}, { workouts: [] }), 0, 'no session: nothing');
  await r.hub._outbox().run();
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].url, 'https://hooks.example.com/started');
  assert.equal(r.calls[0].headers['X-OpenGym-Event'], 'workout.started');
  assert.equal(JSON.parse(r.calls[0].body).data.workout.id, 'live9');
  const tst = await r.hub.test('u1', asked.connection.id, 'workout.started');
  assert.equal(tst.ok, true);
  assert.equal(JSON.parse(r.calls.at(-1).body).data.workout.name, 'Test workout');
  r.hub.stop();
});

test('workout.updated and workout.deleted reach a webhook that asked, the newest waiting version only', async () => {
  const r = hubRig();
  const asked = r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/edits', events: ['workout.updated', 'workout.deleted'] });
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/finished-only', events: ['workout.finished'] });
  r.tick(60000);
  // Ends after the connection was made, as a workout logged from now on does.
  const w = (extra = {}) => W('w1', -120000, extra);
  const doc = (rev, extra = {}) => ({ unit: 'kg', _rev: rev, workouts: [w(extra)] });
  assert.equal(r.hub.onStateWrite('u1', doc(1), doc(2, { name: 'Legs' })), 1, 'only the webhook that asked');
  assert.equal(r.hub.onStateWrite('u1', doc(2, { name: 'Legs' }), doc(3, { name: 'Legs and core' })), 1);
  assert.equal(r.hub.onStateWrite('u1', doc(3, { name: 'Legs and core' }), doc(4, { name: 'Legs and core' })), 0, 'nothing changed');
  await r.hub._outbox().run();
  assert.equal(r.calls.length, 1, 'r2 was replaced by r3 before it went out');
  assert.equal(r.calls[0].url, 'https://hooks.example.com/edits');
  assert.equal(r.calls[0].headers['X-OpenGym-Event'], 'workout.updated');
  const body = JSON.parse(r.calls[0].body);
  assert.equal(body.data.workout.name, 'Legs and core');
  assert.ok(body.data.workout.revision >= NOW + 60000, 'the server clock at the write');
  assert.equal(body.createdAt, new Date(NOW + 60000).toISOString());
  // A backup restored over the data directory brings back a lower `_rev`; the revision a
  // receiver compares still only grows, even within the same millisecond.
  assert.equal(r.hub.onStateWrite('u1', doc(1), { unit: 'kg', _rev: 1, workouts: [], deleted: { workouts: { w1: NOW } } }), 1);
  await r.hub._outbox().run();
  assert.equal(r.calls[1].headers['X-OpenGym-Event'], 'workout.deleted');
  const del = JSON.parse(r.calls[1].body).data.workout;
  assert.deepEqual({ ...del, revision: 0 }, { id: 'w1', date: '2026-10-20', revision: 0 });
  assert.ok(del.revision > body.data.workout.revision);
  for (const type of ['workout.updated', 'workout.deleted']) {
    const tst = await r.hub.test('u1', asked.connection.id, type);
    assert.equal(tst.ok, true);
    const sent = JSON.parse(r.calls.at(-1).body);
    assert.equal(sent.type, type);
    assert.equal(sent.data.workout.id, 'test');
    assert.equal(typeof sent.data.workout.revision, 'number');
  }
  r.hub.stop();
});

test('a workout moved to before the connection was made: its correction and its deletion still go out', async () => {
  const r = hubRig();
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/all', events: ['workout.finished', 'workout.updated', 'workout.deleted'] });
  r.tick(60000);
  const at = (endAgo, extra = {}) => ({ unit: 'kg', workouts: [W('w1', endAgo, { d: endAgo > 0 ? '2026-10-19' : '2026-10-20', ...extra })] });
  const logged = at(-120000);
  assert.equal(r.hub.onStateWrite('u1', { workouts: [] }, logged), 1);
  // The date corrected to the day before: now before the connection, still within seven days.
  const moved = at(86400_000);
  assert.equal(r.hub.onStateWrite('u1', logged, moved), 1, 'the correction');
  await r.hub._outbox().run();   // delivered before the deletion, which would otherwise replace it
  assert.equal(r.hub.onStateWrite('u1', moved, { workouts: [], deleted: { workouts: { w1: NOW + 60000 } } }), 1, 'the deletion');
  await r.hub._outbox().run();
  assert.deepEqual(r.calls.map(c => c.headers['X-OpenGym-Event']), ['workout.finished', 'workout.updated', 'workout.deleted']);
  r.hub.stop();
});

test('a finished workout reopened and finished again is sent as an update, with no deletion and no second record', async () => {
  // Reopen (lib/forgotten-workout.js applyReopen) takes the saved workout out of the log, and
  // finishing it again brings back the same id. The app records the removal like any other
  // (sync-merge.js stampDeletions) and pushes the running workout with it; a writer that does
  // not stamp removals sends neither. Either way the receiver gets the longer version as an
  // update, never a deletion while it runs again, and the records it set only once.
  for (const app of [true, false]) {
    const r = hubRig();
    const all = ['workout.finished', 'workout.pr', 'workout.updated', 'workout.deleted'];
    r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/all', events: all });
    r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/finished-only', events: ['workout.finished'] });
    r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/updates-only', events: ['workout.updated', 'workout.deleted'] });
    r.tick(60000);
    const set = (weight, reps) => ({ weight, reps, done: true });
    const finished = (sets, extra = {}) => ({ unit: 'kg', workouts: [W('w1', -120000, { entries: [{ exId: '0025', sets }], ...extra })] });
    const first = finished([set(60, 8)]);
    assert.equal(r.hub.onStateWrite('u1', { workouts: [] }, first), 2);
    await r.hub._outbox().run();
    const running = { id: 'w1', start: NOW - 3600_000, reopenedAt: NOW + 60000 };
    const reopened = { unit: 'kg', workouts: [], ...(app ? { deleted: { workouts: { w1: NOW + 60000 } } } : {}) };
    assert.equal(r.hub.onStateWrite('u1', first, reopened, app ? { active: running } : {}), 0, 'reopening is no deletion');
    r.tick(1000);
    // Finished again with a record it did not have the first time.
    const again = finished([set(60, 8), set(62.5, 8)], { prs: ['0025'] });
    if (app) again.deleted = { workouts: { w1: -(NOW + 61000) } };
    assert.equal(r.hub.onStateWrite('u1', reopened, again), app ? 2 : 1, app ? 'both webhooks that take updates' : 'the webhook that was sent the finish');
    await r.hub._outbox().run();
    assert.deepEqual(r.calls.map(c => `${c.url} ${c.headers['X-OpenGym-Event']}`).sort(), [
      'https://hooks.example.com/all workout.finished',
      'https://hooks.example.com/all workout.updated',
      'https://hooks.example.com/finished-only workout.finished',
      // Only the deletion stamp tells a webhook that never got the finish that this is not new.
      ...(app ? ['https://hooks.example.com/updates-only workout.updated'] : []),
    ], app ? 'the app' : 'a writer that does not stamp');
    const sent = type => JSON.parse(r.calls.find(c => c.url.endsWith('/all') && c.headers['X-OpenGym-Event'] === type).body);
    const update = sent('workout.updated');
    assert.equal(update.data.workout.totals.sets, 2);
    assert.deepEqual(update.data.workout.records.map(x => x.id), ['0025'], 'the update carries the record');
    assert.ok(update.data.workout.revision > sent('workout.finished').data.workout.revision, 'a higher revision than the first finish');
    r.hub.stop();
  }
});

test('revisions never go back, not even across a restart with the clock set back', () => {
  const r = hubRig();
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/all', events: ['workout.finished', 'workout.updated'] });
  r.tick(3600_000);
  const doc = sets => ({ unit: 'kg', workouts: [W('w1', -120000, { entries: [{ id: '0025', sets: Array.from({ length: sets }, () => ({ w: 60, r: 8, done: true })) }] })] });
  r.hub.onStateWrite('u1', { workouts: [] }, doc(1));
  r.hub.onStateWrite('u1', doc(1), doc(2));
  const last = r.hub._outbox().lastRevision();
  assert.ok(last >= NOW + 3600_000, 'the server clock');
  r.hub.stop();
  // The same data directory, the clock half an hour behind (still after the webhook was added).
  const later = createIntegrations({ dataDir: r.dataDir, secret: SECRET, env: { INTEGRATIONS: 'webhook' }, transport: async () => ({ status: 200, headers: {} }), now: () => NOW + 1800_000 });
  later.onStateWrite('u1', doc(2), doc(3));
  assert.ok(later._outbox().lastRevision() > last, 'above the last one queued before the restart');
  later.stop();
});

test('each webhook\'s events are capped after picking what it asked for', async () => {
  const r = hubRig();
  r.hub.connect('u1', 'webhook', { url: 'https://hooks.example.com/finished-only', events: ['workout.finished'] });
  r.tick(60000);
  // Twelve newer weigh-ins and one workout in the same write: the workout is what this webhook
  // asked for, so ten weigh-ins it never wanted cannot push it out.
  const bodyweight = Array.from({ length: 12 }, (_, i) => ({ d: '2026-10-20', w: 80 + i / 10, t: NOW + 300000 + i * 1000 }));
  assert.equal(r.hub.onStateWrite('u1', {}, { workouts: [W('w1', -120000)], bodyweight }), 1);
  await r.hub._outbox().run();
  assert.equal(r.calls[0].headers['X-OpenGym-Event'], 'workout.finished');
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
