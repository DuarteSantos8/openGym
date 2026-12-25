/* The watch relay end to end (docs/ZEPP_OS.md): a signed-in page asks for a code, the Zepp app's
   Side Service redeems it for a watch token, and page and watch trade a snapshot and events through
   the profile's mailbox. The watch token opens the mailbox and nothing else, and ends with
   "sign out everywhere" and with the account. Real server.js in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const USERS = [
  { id: 'u_w_1', name: 'One', created: new Date().toISOString() },
  { id: 'u_w_2', name: 'Two', created: new Date().toISOString() }
];

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-watch-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS, creds: [], subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  return h;
}

test('page and watch meet in the mailbox, and only there', async t => {
  const h = await startServer(t);
  const call = async (method, p, { headers = {}, body } = {}) => {
    const r = await fetch(h.api + p, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  // The page, as a browser tab signed in (same-origin, as the app sends it).
  const page = { Cookie: `gymsid=${mintSession('u_w_1')}`, 'Sec-Fetch-Site': 'same-origin' };
  const file = { json: '{"h":"v1","others":[]}', hash: 'v1' };
  const putFile = (body, headers = page) => call('PUT', '/api/watch/routines', { headers, body });

  assert.equal((await call('POST', '/api/watch/pair')).status, 401);
  assert.equal((await putFile(file, {})).status, 401);
  assert.deepEqual(await putFile(file), { status: 409, body: { error: 'no watch paired', code: 'no-watch' } });
  assert.equal((await call('PUT', '/api/watch/snapshot', { headers: page, body: { json: '{"v":1}' } })).status, 409, 'nothing paired yet');
  assert.equal((await call('POST', '/api/watch/pair', { headers: { ...page, 'Sec-Fetch-Site': 'cross-site' } })).status, 403, 'another site cannot mint one');

  const { body: { code } } = await call('POST', '/api/watch/pair', { headers: page });
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // The Side Service: no cookie, no browser headers.
  assert.equal((await call('POST', '/api/watch/redeem', { body: { code: 'AAAA-BBBB-CCCC' } })).status, 400);
  const redeemed = await call('POST', '/api/watch/redeem', { body: { code, name: 'Amazfit Balance' } });
  assert.equal(redeemed.status, 200);
  const { token } = redeemed.body;
  assert.match(token, /^ogw_/);
  assert.equal((await call('POST', '/api/watch/redeem', { body: { code } })).status, 400, 'one-shot');
  assert.ok(!fs.readFileSync(path.join(h.dataDir, 'db.json'), 'utf8').includes(token), 'only a hash is on disk');

  const watch = { Authorization: 'Bearer ' + token };
  // The watch token is no session.
  assert.equal((await call('GET', '/api/data', { headers: watch })).status, 401);
  assert.equal((await call('GET', '/api/watch/events', { headers: watch })).status, 401);
  assert.equal((await call('GET', '/api/watch/box', { headers: { Authorization: 'Bearer ogw_nope' } })).status, 401);

  assert.deepEqual((await call('GET', '/api/watch/box', { headers: watch })).body, { json: null, at: 0 });
  const snap = JSON.stringify({ v: 1, unit: 'kg', active: { id: 'w-1', name: 'Push', entries: [] }, ready: null, routinesHash: 'v1' });
  const putSnapshot = json => call('PUT', '/api/watch/snapshot', { headers: page, body: { json } });
  const postBox = async body => (await call('POST', '/api/watch/box', { headers: watch, body })).body;
  assert.deepEqual(await putFile(file), { status: 200, body: { ok: true } });
  assert.ok(!Object.hasOwn(await postBox({ routinesHash: '' }), 'routines'), 'waits for the matching snapshot');
  assert.deepEqual(await putSnapshot(snap), { status: 200, body: { ok: true, routinesHash: 'v1' } });
  assert.equal((await call('PUT', '/api/watch/snapshot', { headers: page, body: { json: 'nope' } })).status, 400);
  assert.equal((await call('GET', '/api/watch/box', { headers: watch })).body.json, snap);
  assert.equal((await putFile(file, watch)).status, 401);
  assert.equal((await putFile(file, { ...page, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.deepEqual(await putFile({ ...file, hash: 'mismatch' }), { status: 400, body: { error: 'not a routines file' } });
  const { at } = await postBox({ routinesHash: 'v1' });
  const oldShape = { accepted: [], json: snap, at };
  assert.deepEqual(await postBox({}), oldShape);
  assert.deepEqual(await postBox({ routinesHash: 123 }), oldShape);
  assert.deepEqual(await postBox({ routinesHash: 'v1' }), oldShape);
  assert.deepEqual(await postBox({ routinesHash: '' }), { ...oldShape, routines: file.json });
  assert.deepEqual(await postBox({ routinesHash: 'old' }), { ...oldShape, routines: file.json });
  assert.deepEqual((await call('GET', '/api/watch/box', { headers: watch })).body, { json: snap, at });
  const updated = '{"h":"v2","others":[{"name":"Pull"}]}';
  const next = JSON.stringify({ ...JSON.parse(snap), routinesHash: 'v2' });
  assert.deepEqual((await putSnapshot(next)).body, { ok: true, routinesHash: 'v1' });
  assert.ok(!Object.hasOwn(await postBox({ routinesHash: '' }), 'routines'), 'old file hidden during snapshot change');
  assert.equal((await putFile({ json: updated })).status, 200);
  assert.deepEqual(await putFile(file), { status: 409, body: { error: 'stale routines file', code: 'stale-routines', routinesHash: 'v2' } });
  assert.equal((await postBox({ routinesHash: 'v1' })).routines, updated);
  assert.ok(!Object.hasOwn(await postBox({ routinesHash: 'v2' }), 'routines'));
  assert.equal((await call('GET', '/api/watch/events', { headers: page })).body.routinesHash, 'v2');
  const paused = '{"v":1,"active":null,"ready":null}';
  assert.deepEqual((await putSnapshot(paused)).body, { ok: true, routinesHash: null });
  assert.equal((await call('GET', '/api/watch/events', { headers: page })).body.routinesHash, null);
  assert.ok(!Object.hasOwn(await postBox({ routinesHash: '' }), 'routines'));
  assert.deepEqual(await putFile({ json: updated }), { status: 409, body: { error: 'stale routines file', code: 'stale-routines', routinesHash: null } });

  const events = [
    { id: 'z-1', type: 'setDone', wid: 'w-1', exId: '0025', entryIdx: 0, setIdx: 0, w: 60, r: 8, at: 1, hr: { avg: 120, max: 130 } },
    { id: 'z-2', type: 'finish', wid: 'w-1', at: 2 },
  ];
  const sent = await call('POST', '/api/watch/box', { headers: watch, body: { events } });
  assert.deepEqual(sent.body.accepted, ['z-1', 'z-2']);
  assert.equal(sent.body.json, paused, 'the snapshot rides along');
  const got = await call('GET', '/api/watch/events', { headers: page });
  assert.deepEqual(got.body.events, events);
  assert.equal(got.body.paired, 1);
  // another profile sees none of it
  const other = { Cookie: `gymsid=${mintSession('u_w_2')}`, 'Sec-Fetch-Site': 'same-origin' };
  assert.deepEqual((await call('GET', '/api/watch/events', { headers: other })).body.events, []);

  await call('POST', '/api/watch/ack', { headers: page, body: { ids: ['z-1'] } });
  assert.deepEqual((await call('GET', '/api/watch/events', { headers: page })).body.events.map(e => e.id), ['z-2']);

  const links = (await call('GET', '/api/watch/links', { headers: page })).body.links;
  assert.equal(links.length, 1);
  assert.equal(links[0].name, 'Amazfit Balance');
  async function pairAgain(headers) {
    const { body: { code } } = await call('POST', '/api/watch/pair', { headers });
    const result = await call('POST', '/api/watch/redeem', { body: { code } });
    assert.equal(result.status, 200);
    return result.body;
  }
  const sameProfile = await pairAgain(page);
  const differentProfile = await pairAgain(other);
  assert.notEqual(sameProfile.id, redeemed.body.id);
  assert.match(redeemed.body.profile, /^[0-9a-f]{32}$/);
  assert.equal(sameProfile.profile, redeemed.body.profile);
  assert.notEqual(differentProfile.profile, redeemed.body.profile);
  assert.ok(!JSON.stringify(sameProfile).includes('u_w_1'));
  assert.ok(!JSON.stringify(differentProfile).includes('u_w_2'));

  // HTTP 100 Continue lets the PUT enter its handler with the body still pending.
  await putSnapshot(snap);
  await putFile(file);
  const mailbox = path.join(h.dataDir, 'watch-u_w_1.json');
  const before = fs.readFileSync(mailbox, 'utf8');
  const uploads = [
    ['/api/watch/snapshot', { json: JSON.stringify({ ...JSON.parse(snap), unit: 'lb' }) }],
    ['/api/watch/routines', { json: '{"h":"v1","others":[{"name":"Late"}]}' }],
  ].map(([route, body]) => {
    const req = http.request(h.api + route, {
      method: 'PUT', headers: { ...page, 'Content-Type': 'application/json', Expect: '100-continue', 'Transfer-Encoding': 'chunked' },
    });
    t.after(() => req.destroy());
    const waiting = once(req, 'continue');
    const response = once(req, 'response');
    req.flushHeaders();
    return { req, waiting, response, body };
  });
  await Promise.all(uploads.map(upload => upload.waiting));
  assert.equal((await call('POST', '/api/logout/all', { headers: page })).status, 200);
  for (const upload of uploads) upload.req.end(JSON.stringify(upload.body));
  for (const upload of uploads) {
    const [response] = await upload.response;
    assert.equal(response.statusCode, 401);
    response.resume();
  }
  assert.equal(fs.readFileSync(mailbox, 'utf8'), before);
  assert.equal((await call('GET', '/api/watch/box', { headers: watch })).status, 401);
});

test('unpairing the last watch empties the mailbox', async t => {
  const h = await startServer(t);
  const call = async (method, p, { headers = {}, body } = {}) => {
    const r = await fetch(h.api + p, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const page = { Cookie: `gymsid=${mintSession('u_w_2')}`, 'Sec-Fetch-Site': 'same-origin' };
  const { body: { code } } = await call('POST', '/api/watch/pair', { headers: page });
  const { body: { token, id } } = await call('POST', '/api/watch/redeem', { body: { code } });
  await call('PUT', '/api/watch/snapshot', { headers: page, body: { json: '{"v":1}' } });
  assert.ok(fs.existsSync(path.join(h.dataDir, 'watch-u_w_2.json')));
  const r = await call('POST', '/api/watch/unlink', { headers: page, body: { id } });
  assert.deepEqual(r.body, { ok: true, links: [] });
  assert.ok(!fs.existsSync(path.join(h.dataDir, 'watch-u_w_2.json')));
  assert.equal((await call('GET', '/api/watch/box', { headers: { Authorization: 'Bearer ' + token } })).status, 401);
});
