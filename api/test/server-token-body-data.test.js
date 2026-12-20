/* The other keys a measurements:apply token writes (your own fields, which built-in fields show,
   the health readings, the body facts), end to end against the real server.js in a child
   (docs/API_TOKENS.md, "Measurements"): a write in the shape the app stores goes in; a malformed
   one is a 400 `bad-data` naming the key, nothing is saved, and the refusal is in the token's
   activity log. The checks across keys hold over one write: a field is deleted with its readings
   in the same write, or not at all. */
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
const UID = 'u_body_1';
const mint = uid => { const p = `${uid}:${Date.now() + 86400000}:0:c`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); };
const STATE = () => ({
  _rev: 3, unit: 'kg', workouts: [], routines: [], customEx: [],
  customMeasurements: [
    { id: 'muscle', name: 'Muscle mass', enabled: true, unit: 'kg' },
    { id: 'knee', name: 'Knee', enabled: true, unit: 'cm' },
  ],
  measurementEnabled: ['neck', 'waist'],
  measurements: [{ d: '2026-10-01', t: 2, waist: 82, other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' }] }],
  vitals: { '2026-12-07': { rhr: 52, src: 'fit', _ts: 1 } },
  heightCm: 180, birthYear: 1990, sex: 'male', activityLevel: 'moderate',
});

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tbody-'));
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
  h.raw = () => fs.readFileSync(path.join(dataDir, `state-${UID}.json`), 'utf8');
  h.stored = () => JSON.parse(h.raw());
  return h;
}
const page = () => ({ Cookie: `gymsid=${mint(UID)}`, 'Sec-Fetch-Site': 'same-origin' });
const bearer = tok => ({ Authorization: 'Bearer ' + tok });
const make = async (h, scopes) => (await h.call('POST', '/api/tokens', { headers: page(), body: { name: 'Script', scopes } })).body;
// One write over the revision just read, `change` applied to the state the token was given.
const write = async (h, token, change) => {
  const got = (await h.call('GET', '/api/token/data', { headers: bearer(token) })).body;
  return h.call('PUT', '/api/token/data', { headers: bearer(token), body: { state: change(structuredClone(got.state)), baseRev: got.rev } });
};

test('each key in the shape the app stores goes in, and a field leaves together with its readings', async t => {
  const h = await start(t);
  const { token, id } = await make(h, { measurements: 'apply' });
  const writes = [
    ['customMeasurements', s => { s.customMeasurements.push({ id: 'mtr2abc9xyz', name: 'Grip strength', enabled: true, unit: 'none' }); return s; }],
    ['customMeasurements', s => { s.customMeasurements[0].unit = 'lb'; return s; }],
    ['measurementEnabled', s => { s.measurementEnabled.push('hips', 'bpSys', 'bpDia', 'pulse'); return s; }],
    ['vitals', s => { s.vitals['2026-12-08'] = { rhr: 50, hrv: 61, hrvKind: 'rmssd', sleepMin: 430, steps: 9000, src: 'import' }; return s; }],
    ['heightCm', s => { s.heightCm = 181.5; return s; }],
    ['birthYear', s => { s.birthYear = 1991; return s; }],
    ['sex', s => { s.sex = 'female'; return s; }],
    ['activityLevel', s => { s.activityLevel = 'light'; return s; }],
  ];
  for (const [key, change] of writes) {
    const r = await write(h, token, change);
    assert.equal(r.status, 200, `${key}: ${JSON.stringify(r.body)}`);
  }
  // The app's delete (views/Measurements.jsx removeCustom): the field and every reading in it, one write.
  const del = await write(h, token, s => {
    s.customMeasurements = s.customMeasurements.filter(c => c.id !== 'muscle');
    for (const e of s.measurements) e.other = (e.other || []).filter(o => o.id !== 'muscle');
    return s;
  });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  const S = h.stored();
  assert.deepEqual(S.customMeasurements.map(c => c.id), ['knee', 'mtr2abc9xyz']);
  assert.deepEqual(S.measurements[0].other, []);
  assert.deepEqual(S.measurementEnabled, ['neck', 'waist', 'hips', 'bpSys', 'bpDia', 'pulse']);
  assert.equal(S.vitals['2026-12-08'].rhr, 50);
  assert.deepEqual([S.heightCm, S.birthYear, S.sex, S.activityLevel], [181.5, 1991, 'female', 'light']);
  const log = (await h.call('GET', '/api/tokens/activity?id=' + id, { headers: page() })).body.entries;
  const keys = new Set(log.filter(e => e.ev === 'write').flatMap(e => e.keys || []));
  for (const k of ['customMeasurements', 'measurementEnabled', 'vitals', 'heightCm', 'birthYear', 'sex', 'activityLevel', 'measurements']) assert.ok(keys.has(k), k);
  assert.equal(log.some(e => e.ev === 'refused'), false);
});

test('a malformed write of each key is a 400 bad-data naming it, nothing is saved, and every refusal is logged', async t => {
  const h = await start(t);
  const { token, id } = await make(h, { measurements: 'apply' });
  const before = h.raw();
  const cases = [
    ['customMeasurements', s => { s.customMeasurements.push({ id: 'x1', name: 'Grip', enabled: true, unit: 'stone' }); return s; }],
    ['customMeasurements', s => { s.customMeasurements.push({ id: 'x1', name: '', enabled: true, unit: 'cm' }); return s; }],
    ['customMeasurements', s => { s.customMeasurements.push({ id: 'muscle', name: 'Again', enabled: true, unit: 'kg' }); return s; }],
    ['customMeasurements', s => { s.customMeasurements.push(JSON.parse('{"id":"x2","name":"P","enabled":true,"unit":"cm","__proto__":{"polluted":true}}')); return s; }],
    // Readings in kg cannot turn into percentages; a different type needs a new field.
    ['customMeasurements', s => { s.customMeasurements[0].unit = '%'; return s; }],
    // Deleting a field and leaving its readings behind.
    ['customMeasurements', s => { s.customMeasurements = s.customMeasurements.filter(c => c.id !== 'muscle'); return s; }],
    ['customMeasurements', s => { s.customMeasurements = { muscle: true }; return s; }],
    ['measurementEnabled', s => { s.measurementEnabled.push('other:muscle'); return s; }],
    ['measurementEnabled', s => { s.measurementEnabled = { neck: true }; return s; }],
    ['measurementEnabled', s => { s.measurementEnabled.push('neck'); return s; }],
    ['vitals', s => { s.vitals.yesterday = { rhr: 50 }; return s; }],
    ['vitals', s => { s.vitals['2026-12-08'] = { rhr: 500 }; return s; }],
    ['vitals', s => { s.vitals['2026-12-08'] = { rhr: 50, mood: 'good' }; return s; }],
    ['vitals', s => { s.vitals = [{ d: '2026-12-08', rhr: 50 }]; return s; }],
    ['heightCm', s => { s.heightCm = -5; return s; }],
    ['heightCm', s => { s.heightCm = '180'; return s; }],
    ['birthYear', s => { s.birthYear = 1850; return s; }],
    ['sex', s => { s.sex = 'x'; return s; }],
    ['activityLevel', s => { s.activityLevel = 'lazy'; return s; }],
  ];
  for (const [key, change] of cases) {
    const r = await write(h, token, change);
    assert.equal(r.status, 400, `${key}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'bad-data', key);
    assert.equal(r.body.key, key);
    assert.equal(typeof r.body.reason, 'string');
    assert.equal(h.raw(), before, `${key}: nothing was written`);
  }
  assert.equal({}.polluted, undefined);
  const refused = (await h.call('GET', '/api/tokens/activity?id=' + id, { headers: page() })).body.entries.find(e => e.ev === 'refused');
  assert.equal(refused.n, cases.length);
  assert.deepEqual(refused.codes, { 'bad-data': cases.length });
  assert.equal(refused.key, 'activityLevel');
});

test('vitals kept on this device only: a token cannot put readings on the server, a removal it can', async t => {
  const h = await start(t);
  const S = STATE(); S.vitalsLocal = true; S.vitals = { '2026-12-07': { _ts: 1, local: 1 } };
  fs.writeFileSync(path.join(h.dataDir, `state-${UID}.json`), JSON.stringify(S));
  const { token } = await make(h, { measurements: 'apply' });
  const r = await write(h, token, s => { s.vitals['2026-12-08'] = { rhr: 50 }; return s; });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.key, 'vitals');
  assert.match(r.body.reason, /this device only/);
  const ok = await write(h, token, s => { s.vitals['2026-12-08'] = { _ts: 2 }; return s; });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(h.stored().vitals['2026-12-08'].rhr, undefined);
});

test('a paired session\'s write of these keys is not checked this way, as before', async t => {
  const h = await start(t);
  const S = STATE();
  S.customMeasurements.push({ id: 'x1', name: '', unit: 'stone' });
  S.vitals.yesterday = { rhr: 'fine' };
  S.heightCm = 'tall';
  const r = await h.call('PUT', '/api/data', { headers: page(), body: { state: S, baseRev: 3 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const stored = h.stored();
  assert.equal(stored.customMeasurements.at(-1).unit, 'stone');
  assert.equal(stored.heightCm, 'tall');
});
