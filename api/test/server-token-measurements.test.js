/* Body measurements written with a scoped token, end to end against the real server.js in a child
   (docs/API_TOKENS.md, "Measurements"): a check-in in the shape the app stores is saved and listed
   in the token's activity log with the tool that made it; a malformed one is a 400 `bad-data`
   naming the key, nothing is saved, and the refusal is in the log. A paired session's PUT /api/data
   is not checked this way and stays as it was. */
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
const UID = 'u_meas_1';
const mint = uid => { const p = `${uid}:${Date.now() + 86400000}:0:c`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); };
const STATE = () => ({
  _rev: 3, unit: 'kg', workouts: [], routines: [], customEx: [],
  customMeasurements: [{ id: 'muscle', name: 'Muscle mass', enabled: true, unit: 'kg' }],
  // An older client's oddity, stored already: a string reading. A token's write that leaves it as it
  // is must still go through.
  measurements: [{ d: '2026-09-01', t: 1, waist: '83' }, { d: '2026-10-01', t: 2, waist: 82, other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' }] }],
});

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tmeas-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: UID, name: 'One', created: new Date().toISOString() }], creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dataDir, `state-${UID}.json`), JSON.stringify(STATE()));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'https://gym.example', RP_ID: 'gym.example' },
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  h.call = async (method, p, { headers = {}, body } = {}) => {
    const r = await fetch(h.api + p, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  h.stored = () => JSON.parse(fs.readFileSync(path.join(dataDir, `state-${UID}.json`), 'utf8'));
  return h;
}
const page = () => ({ Cookie: `gymsid=${mint(UID)}`, 'Sec-Fetch-Site': 'same-origin' });
const bearer = (tok, tool) => ({ Authorization: 'Bearer ' + tok, ...(tool ? { 'X-OpenGym-Tool': tool } : {}) });
const make = async (h, scopes) => (await h.call('POST', '/api/tokens', { headers: page(), body: { name: 'Script', scopes } })).body;

test('a check-in the app could have saved goes in, labelled in the activity log, the stored oddity untouched', async t => {
  const h = await start(t);
  const { token, id } = await make(h, { measurements: 'apply' });
  const got = (await h.call('GET', '/api/token/data', { headers: bearer(token) })).body;
  const measurements = [...got.state.measurements, { d: '2026-10-02', t: 3, waist: 81.5, note: 'evening', other: [{ id: 'muscle', name: 'Muscle mass', value: 40.5, unit: 'kg' }] }];
  const r = await h.call('PUT', '/api/token/data', { headers: bearer(token, 'log_measurement'), body: { state: { ...got.state, measurements }, baseRev: got.rev } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const S = h.stored();
  assert.deepEqual(S.measurements.map(e => e.d), ['2026-09-01', '2026-10-01', '2026-10-02']);
  assert.equal(S.measurements[0].waist, '83');
  const log = (await h.call('GET', '/api/tokens/activity?id=' + id, { headers: page() })).body.entries;
  const line = log.find(e => e.ev === 'write');
  assert.equal(line.tool, 'log_measurement');
  assert.deepEqual(line.categories, ['measurements']);
  assert.deepEqual(line.keys, ['measurements']);
  assert.deepEqual(line.counts, { measurements: { before: 2, after: 3 } });
});

test('a malformed check-in is a 400 bad-data naming the key, nothing is saved, and the refusal is logged', async t => {
  const h = await start(t);
  const { token, id } = await make(h, { measurements: 'apply' });
  const got = (await h.call('GET', '/api/token/data', { headers: bearer(token) })).body;
  const before = fs.readFileSync(path.join(h.dataDir, `state-${UID}.json`), 'utf8');
  const cases = [
    { d: '2026-10-02', waist: 'eighty' },
    { d: 'yesterday', waist: 80 },
    { d: '2026-10-02', waist: 1e9 },
    { d: '2026-10-01', waist: 80 },                     // a second row for a day that has one
    JSON.parse('{"d":"2026-10-02","__proto__":{"polluted":true}}'),
    { d: '2026-10-02', other: [{ id: 'muscle', value: 40, unit: 'stone' }] },
  ];
  for (const bad of cases) {
    const r = await h.call('PUT', '/api/token/data', { headers: bearer(token, 'log_measurement'), body: { state: { ...got.state, measurements: [...got.state.measurements, bad] }, baseRev: got.rev } });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.body.error, 'bad-data');
    assert.equal(r.body.key, 'measurements');
    assert.equal(typeof r.body.reason, 'string');
  }
  // Not a list at all.
  const r = await h.call('PUT', '/api/token/data', { headers: bearer(token), body: { state: { ...got.state, measurements: { '2026-10-02': 80 } }, baseRev: got.rev } });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'bad-data');
  assert.equal(fs.readFileSync(path.join(h.dataDir, `state-${UID}.json`), 'utf8'), before, 'nothing was written');
  const refused = (await h.call('GET', '/api/tokens/activity?id=' + id, { headers: page() })).body.entries.find(e => e.ev === 'refused');
  assert.equal(refused.code, 'bad-data');
  assert.equal(refused.key, 'measurements');
  assert.equal(refused.n, cases.length + 1);
});

test('a custom reading of another type than its field, or in no field, is a 400 bad-data naming the field, nothing saved, logged', async t => {
  const h = await start(t);
  const { token, id } = await make(h, { measurements: 'apply' });
  const got = (await h.call('GET', '/api/token/data', { headers: bearer(token) })).body;
  const before = fs.readFileSync(path.join(h.dataDir, `state-${UID}.json`), 'utf8');
  const cases = [
    [{ d: '2026-10-02', other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: '%' }] }, /Muscle mass.*weights/],
    [{ d: '2026-10-02', other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'cm' }] }, /Muscle mass/],
    [{ d: '2026-10-02', other: [{ id: 'ghost', name: 'Ghost', value: 4, unit: 'cm' }] }, /ghost/],
  ];
  for (const [bad, re] of cases) {
    const r = await h.call('PUT', '/api/token/data', { headers: bearer(token, 'log_measurement'), body: { state: { ...got.state, measurements: [...got.state.measurements, bad] }, baseRev: got.rev } });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.body.error, 'bad-data');
    assert.equal(r.body.key, 'measurements');
    assert.match(r.body.reason, re);
  }
  assert.equal(fs.readFileSync(path.join(h.dataDir, `state-${UID}.json`), 'utf8'), before, 'nothing was written');
  const refused = (await h.call('GET', '/api/tokens/activity?id=' + id, { headers: page() })).body.entries.find(e => e.ev === 'refused');
  assert.equal(refused.code, 'bad-data');
  assert.equal(refused.key, 'measurements');
  assert.equal(refused.n, cases.length);
  // A new field and its first reading in one write go in together.
  const customMeasurements = [...got.state.customMeasurements, { id: 'grip', name: 'Grip strength', enabled: true, unit: 'kg' }];
  const measurements = [...got.state.measurements, { d: '2026-10-02', other: [{ id: 'grip', name: 'Grip strength', value: 52, unit: 'kg' }] }];
  const r = await h.call('PUT', '/api/token/data', { headers: bearer(token), body: { state: { ...got.state, measurements, customMeasurements }, baseRev: got.rev } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.stored().measurements.at(-1).other[0].id, 'grip');
});

test('a paired session\'s write of the same document is not checked this way, as before', async t => {
  const h = await start(t);
  const S = STATE();
  S.measurements.push({ d: '2026-10-02', waist: 'eighty' });
  const r = await h.call('PUT', '/api/data', { headers: page(), body: { state: S, baseRev: 3 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.stored().measurements.at(-1).waist, 'eighty');
});
