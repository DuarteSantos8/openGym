/* The age policy on the server (server.js youngProfile, frontend/src/lib/age-policy.js): a profile
   whose own devices synced the age range 13 to 15 (`ageBand: 'young'` in its state) gets no new way
   into or out of it, whatever calls the api: no API token, assistant connector, calendar or upload
   address, device link, passkey, integration or trainer connection. What it already has can still
   be listed, paused and ended, and a profile of 16 or older is not touched. */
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
function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}:c`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const USERS = [
  { id: 'u_young', name: 'Young', created: new Date().toISOString() },
  { id: 'u_adult', name: 'Adult', created: new Date().toISOString() }
];
const AGE = 'this needs someone aged 16 or older';

async function startServer(t, env = {}, { coach } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-age-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS, creds: [], subs: [], invites: [] }));
  if (coach) fs.writeFileSync(path.join(dataDir, 'coach.json'), JSON.stringify(coach));
  const h = { log: '', dataDir };
  // The band as the profile's devices last synced it: changed between calls, like a sync would.
  // `extra`: more of the state, such as the Coach consent.
  h.band = (uid, band, extra = {}) => {
    const file = path.join(dataDir, `state-${uid}.json`);
    const S = { _rev: 1, unit: 'kg', workouts: [], ...extra, ...(band ? { ageBand: band } : {}) };
    fs.writeFileSync(file, JSON.stringify(S));
    const later = new Date(Date.now() + (h.tick = (h.tick || 0) + 2000));
    fs.utimesSync(file, later, later);   // a new mtime, so the state cache reads it again
  };
  h.band('u_young', null);
  h.band('u_adult', 'adult');
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ...env }
  });
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.call = async (uid, method, p, body) => {
    const headers = { Cookie: `gymsid=${mintSession(uid)}`, 'Sec-Fetch-Site': 'same-origin', ...(body ? { 'Content-Type': 'application/json' } : {}) };
    const r = await fetch(h.api + p, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  return h;
}
const refused = (r, what) => {
  assert.equal(r.status, 403, what);
  assert.deepEqual(r.body, { error: AGE, code: 'age' }, what);
};

test('API tokens: none made at 13 to 15, the ones from before still listed and revoked', async t => {
  const h = await startServer(t);
  const before = await h.call('u_young', 'POST', '/api/tokens', { name: 'Old', scopes: { workouts: 'view' } });
  assert.equal(before.status, 200, 'with no band synced yet the server cannot tell');
  h.band('u_young', 'young');
  refused(await h.call('u_young', 'POST', '/api/tokens', { name: 'New', scopes: { workouts: 'view' } }), 'a new token');
  const list = await h.call('u_young', 'GET', '/api/tokens');
  assert.equal(list.status, 200);
  assert.equal(list.body.tokens.length, 1);
  const gone = await h.call('u_young', 'POST', '/api/tokens/revoke', { id: before.body.id });
  assert.equal(gone.status, 200);
  assert.equal(gone.body.revoked, 1);
  assert.equal((await h.call('u_adult', 'POST', '/api/tokens', { name: 'Mine', scopes: { workouts: 'view' } })).status, 200, '16 or older is not touched');
  h.band('u_young', 'teen');
  assert.equal((await h.call('u_young', 'POST', '/api/tokens', { name: 'Now', scopes: { workouts: 'view' } })).status, 200, '16 or 17 may');
});

test('calendar feed and upload address: none made or widened at 13 to 15, both still ended', async t => {
  const h = await startServer(t, { ACTIVITY_UPLOADS: 'on' });
  const cal0 = await h.call('u_young', 'POST', '/api/calendar', { done: false }); assert.equal(cal0.status, 200, h.log);
  assert.equal((await h.call('u_young', 'POST', '/api/inbox/address', {})).status, 200);
  h.band('u_young', 'young');
  refused(await h.call('u_young', 'POST', '/api/calendar', { done: true }), 'finished workouts added to the feed');
  refused(await h.call('u_young', 'POST', '/api/calendar', { done: false, renew: true }), 'a new calendar address');
  assert.equal((await h.call('u_young', 'POST', '/api/calendar', { done: false })).status, 200, 'the feed may show less');
  refused(await h.call('u_young', 'POST', '/api/inbox/address', { renew: true }), 'a new upload address');
  assert.equal((await h.call('u_young', 'GET', '/api/calendar')).status, 200);
  assert.equal((await h.call('u_young', 'GET', '/api/inbox')).status, 200);
  assert.equal((await h.call('u_young', 'POST', '/api/calendar/revoke', {})).status, 200);
  assert.equal((await h.call('u_young', 'POST', '/api/inbox/address/revoke', {})).status, 200);
  refused(await h.call('u_young', 'POST', '/api/calendar', { done: false }), 'no feed left, so this would be a new one');
  refused(await h.call('u_young', 'POST', '/api/inbox/address', {}), 'no address left, so this would be a new one');
  assert.equal((await h.call('u_adult', 'POST', '/api/inbox/address', {})).status, 200, '16 or older is not touched');
});

test('integrations: nothing connected or widened at 13 to 15; pausing, testing and disconnecting stay', async t => {
  const h = await startServer(t, { INTEGRATIONS: 'webhook' });
  h.band('u_young', 'young');
  refused(await h.call('u_young', 'POST', '/api/integrations/connect', { provider: 'webhook', url: 'https://hooks.example.com/x' }), 'a new webhook');
  refused(await h.call('u_young', 'POST', '/api/integrations/update', { id: 'c1', paused: false }), 'switched back on');
  refused(await h.call('u_young', 'POST', '/api/integrations/update', { id: 'c1', events: ['workout.finished', 'workout.pr'] }), 'more events');
  // Narrowing reaches the hub, which knows no such connection here.
  assert.equal((await h.call('u_young', 'POST', '/api/integrations/update', { id: 'c1', paused: true })).status, 404);
  assert.equal((await h.call('u_young', 'POST', '/api/integrations/disconnect', { id: 'c1' })).status, 404);
  assert.equal((await h.call('u_young', 'GET', '/api/integrations')).status, 200);
  const start = await h.call('u_young', 'GET', '/api/integrations/oauth/start?provider=strava');
  assert.equal(start.status, 302);
  assert.match(start.headers.get('location'), /error=age/, 'the way to Strava is not opened');
  assert.notEqual((await h.call('u_adult', 'POST', '/api/integrations/connect', { provider: 'webhook', url: 'https://hooks.example.com/x' })).status, 403, '16 or older is not touched');
});

test('trainer and gym connections, assistant connectors, device links and passkeys: none new at 13 to 15', async t => {
  const h = await startServer(t, { TRAINERS: 'on', MCP: 'on' });
  h.band('u_young', 'young');
  refused(await h.call('u_young', 'POST', '/api/sharing/connect', { code: 'ABCD-EFGH', scopes: {}, consent: { v: 1, hash: 'x' } }), 'a trainer connection');
  refused(await h.call('u_young', 'POST', '/api/sharing/update', { id: 'g1', scopes: {}, consent: { v: 1, hash: 'x' } }), 'more shared');
  assert.equal((await h.call('u_young', 'POST', '/api/sharing/disconnect', { id: 'g1' })).status, 404, 'ending one is never refused for age');
  refused(await h.call('u_young', 'POST', '/api/oauth/approve', { id: 'req-1', scopes: { workouts: 'view' } }), 'an assistant connector');
  refused(await h.call('u_young', 'POST', '/api/account/device-link', {}), 'a code for another device');
  refused(await h.call('u_young', 'POST', '/api/account/passkeys/options', {}), 'another passkey');
  const adult = await h.call('u_adult', 'POST', '/api/account/device-link', {});
  assert.notEqual(adult.body?.code, 'age', '16 or older is asked for its proof, not its age');
});

test('the Coach: no job of any kind at 13 to 15, the running workout\'s adapt included', async t => {
  const h = await startServer(t, {}, { coach: { enabled: true, provider: 'fixture' } });
  const consent = { coach: { consent: { agreedAt: new Date().toISOString(), version: 1 } } };
  const today = { name: 'Push', entries: [{ id: '0001', sets: [{ w: 60, r: 8, done: false }] }] };
  const JOBS = [
    ['/api/coach/adapt', { entry: 0, reason: 'pain', today }, 'the exercise menu\'s Ask the Coach during a workout'],
    ['/api/coach/ask', { text: 'What next?' }, 'a question in the chat'],
    ['/api/coach/review', {}, 'a review'],
    ['/api/coach/plan', { intake: {} }, 'a plan'],
    ['/api/coach/debrief', {}, 'a debrief'],
    ['/api/coach/help', { question: 'Where is the timer?', entries: [{ title: 'Timer', steps: ['Open a workout'] }] }, 'app help']
  ];
  h.band('u_young', 'young', consent);
  for (const [p, body, what] of JOBS) refused(await h.call('u_young', 'POST', p, body), what);
  // Before consent too: the age is the answer, not a consent screen that would lead back in.
  h.band('u_young', 'young');
  refused(await h.call('u_young', 'POST', '/api/coach/adapt', { entry: 0, today }), 'adapt without consent');
  // Withdrawing stays open: forgetting what the Coach holds is never refused for age.
  assert.equal((await h.call('u_young', 'POST', '/api/coach/forget', {})).status, 200, 'forget');
  // 16 or older is not touched: no consent here, so the next door (consent) answers instead.
  for (const uid of ['u_adult', 'u_young']) {
    if (uid === 'u_young') h.band('u_young', 'teen');
    const r = await h.call(uid, 'POST', '/api/coach/adapt', { entry: 0, today });
    assert.equal(r.status, 403, h.log);
    assert.equal(r.body?.code, 'consent', `${uid}: 16 or older reaches the consent check, not the age one`);
  }
});

test('compare with others: a 13 to 15 profile may stop sharing but never start', async t => {
  const h = await startServer(t, {}, { coach: { enabled: true, provider: 'fixture', community: true } });
  const share = (uid, on) => h.call(uid, 'POST', '/api/coach/cohort/share', { share: on });
  const sharing = async uid => (await h.call(uid, 'GET', '/api/coach/cohort')).body?.sharing;
  const before = await share('u_young', true);
  assert.deepEqual(before.body, { ok: true, sharing: true }, 'with no band synced yet the server cannot tell');
  h.band('u_young', 'young');
  assert.equal(await sharing('u_young'), true, 'what it already shares is not cut off by the band arriving');
  const off = await share('u_young', false);
  assert.equal(off.status, 200, h.log);
  assert.deepEqual(off.body, { ok: true, sharing: false }, 'stopping is never refused for age');
  assert.equal(await sharing('u_young'), false);
  refused(await share('u_young', true), 'sharing started');
  assert.equal(await sharing('u_young'), false, 'the refusal changed nothing');
  const adult = await share('u_adult', true);
  assert.equal(adult.status, 200, h.log);
  assert.deepEqual(adult.body, { ok: true, sharing: true }, '16 or older is not touched');
  h.band('u_young', 'teen');
  assert.equal((await share('u_young', true)).status, 200, '16 or 17 may');
});
