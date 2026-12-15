/* The settings category, the token activity log and revoke, end to end against the real server.js
   in a child (docs/API_TOKENS.md): settings read with settings:view and written with
   settings:apply only after the schema check (400 bad-setting naming the key), every write and
   refusal and every create and revoke in the profile's activity log, which only a session reads,
   and a revoked token (scoped or a connector's) refused on its very next request. */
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
const mint = (uid, kind = 'c') => { const p = `${uid}:${Date.now() + 86400000}:0${kind ? ':' + kind : ''}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); };
const USERS = [
  { id: 'u_s_1', name: 'One', created: new Date().toISOString() },
  { id: 'u_s_2', name: 'Two', created: new Date().toISOString() },
];
const STATE = () => ({
  _rev: 3, unit: 'kg', weekStart: 1, theme: 'dark', restSec: 90, lang: 'en', gymCards: [{ id: 'g1', code: '123' }], lastGymCardId: 'g1',
  vitals: { rhr: [{ d: '2026-11-01', v: 55 }] }, foodLog: [{ d: '2026-11-01', kcal: 500 }], providerLinks: { strava: 1 },
  workouts: [{ id: 'w1', d: '2026-11-01', start: 1, end: 2, entries: [] }], routines: [], customEx: [],
});

async function start(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-tset-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: USERS, creds: [], subs: [], invites: [] }));
  for (const u of USERS) fs.writeFileSync(path.join(dataDir, `state-${u.id}.json`), JSON.stringify(STATE()));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'https://gym.example', RP_ID: 'gym.example', ...env },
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
  return h;
}
const page = uid => ({ Cookie: `gymsid=${mint(uid)}`, 'Sec-Fetch-Site': 'same-origin' });
const bearer = (tok, tool) => ({ Authorization: 'Bearer ' + tok, ...(tool ? { 'X-OpenGym-Tool': tool } : {}) });
const make = async (h, uid, scopes, name = 'Script') => (await h.call('POST', '/api/tokens', { headers: page(uid), body: { name, scopes } })).body;

test('settings: read with settings:view, the display few with any view, never nutrition or linked services', async t => {
  const h = await start(t);
  const w = (await make(h, 'u_s_1', { workouts: 'view' })).token;
  const s = (await make(h, 'u_s_1', { settings: 'view' })).token;
  const m = (await make(h, 'u_s_1', { measurements: 'view' })).token;
  const ws = (await h.call('GET', '/api/token/data', { headers: bearer(w) })).body.state;
  assert.equal(ws.unit, 'kg'); assert.equal(ws.weekStart, 1); assert.equal(ws._rev, 3);
  for (const k of ['theme', 'restSec', 'lang', 'gymCards', 'vitals', 'foodLog', 'providerLinks']) assert.equal(k in ws, false, k);
  const ss = (await h.call('GET', '/api/token/data', { headers: bearer(s) })).body.state;
  assert.equal(ss.theme, 'dark'); assert.equal(ss.restSec, 90); assert.equal(ss.unit, 'kg');
  // Security review L1: membership codes are personal data, not a setting: no token reads them.
  for (const k of ['gymCards', 'lastGymCardId']) assert.equal(k in ss, false, k);
  for (const k of ['workouts', 'vitals', 'foodLog', 'providerLinks']) assert.equal(k in ss, false, k);
  assert.ok((await h.call('GET', '/api/token/data', { headers: bearer(m) })).body.state.vitals, 'vitals are measurements');
  const me = await h.call('GET', '/api/token/me', { headers: bearer(s) });
  assert.equal(me.body.token.scopes.settings, 'view');
});

test('settings: written with settings:apply after the schema check; a bad value is a 400 naming the key and nothing is saved', async t => {
  const h = await start(t);
  const a = (await make(h, 'u_s_1', { settings: 'apply' })).token;
  const v = (await make(h, 'u_s_1', { settings: 'view', workouts: 'apply' })).token;
  const put = (tok, state, baseRev = 3, tool) => h.call('PUT', '/api/token/data', { headers: bearer(tok, tool), body: { state, baseRev } });
  for (const [k, val] of [['restSec', 5000], ['theme', 'pink'], ['unit', 'lb'], ['made_up', true]]) {
    const r = await put(a, { [k]: val });
    assert.equal(r.status, 400, k);
    assert.equal(r.body.error, 'bad-setting', k);
    assert.equal(r.body.key, k);
    assert.ok(r.body.reason, k);
  }
  // Membership codes are never a token's (L1): changing them is a 403, like any key it cannot see.
  assert.equal((await put(a, { gymCards: [] })).status, 403);
  assert.equal((await put(v, { theme: 'light' })).body.code, 'scope', 'settings:view may not write');
  const ok = await put(a, { theme: 'light', restSec: 120, reminder: { on: true, time: '07:15', tz: 'Europe/Zurich' } });
  assert.equal(ok.status, 200);
  const stored = JSON.parse(fs.readFileSync(path.join(h.dataDir, 'state-u_s_1.json'), 'utf8'));
  assert.equal(stored.theme, 'light'); assert.equal(stored.restSec, 120); assert.equal(stored.reminder.time, '07:15');
  assert.equal(stored.unit, 'kg'); assert.equal(stored.workouts.length, 1, 'nothing else moved');
  assert.ok(stored.edited?.theme, 'stamped like any writer, so every device takes it');
});

test('activity: create, write (tool, keys, counts), refused and revoke are logged per profile; only a session reads it', async t => {
  const h = await start(t);
  const made = await make(h, 'u_s_1', { settings: 'apply', workouts: 'apply' }, 'Claude');
  const other = await make(h, 'u_s_1', { workouts: 'view' }, 'Reader');
  const tok = made.token;
  const r1 = await h.call('PUT', '/api/token/data', { headers: bearer(tok, 'update_settings'), body: { state: { theme: 'light' }, baseRev: 3 } });
  assert.equal(r1.status, 200);
  // The stored revision, read again the way the MCP server does before each write.
  const rev = async () => (await h.call('GET', '/api/token/data/rev', { headers: bearer(tok) })).body.rev;
  const r2 = await h.call('PUT', '/api/token/data', { headers: bearer(tok, 'log_workout'), body: { state: { workouts: [...STATE().workouts, { id: 'w2', d: '2026-11-02', start: 1, end: 2, entries: [] }] }, baseRev: await rev() } });
  assert.equal(r2.status, 200);
  assert.equal((await h.call('PUT', '/api/token/data', { headers: bearer(tok, 'Not A Tool!'), body: { state: { unit: 'lb' }, baseRev: await rev() } })).status, 400);
  assert.equal((await h.call('PUT', '/api/token/data', { headers: bearer(other.token, 'update_settings'), body: { state: { theme: 'dark' }, baseRev: await rev() } })).status, 403);

  // A token never reads the log, nor lists, makes or revokes tokens.
  for (const [m, p, body] of [['GET', '/api/tokens/activity'], ['GET', '/api/tokens/activity?id=' + made.id], ['GET', '/api/tokens'], ['POST', '/api/tokens', { scopes: { workouts: 'view' } }], ['POST', '/api/tokens/revoke', { id: made.id }]]) {
    assert.equal((await h.call(m, p, { headers: bearer(tok), body })).status, 401, m + ' ' + p);
  }
  assert.equal((await h.call('GET', '/api/tokens/activity')).status, 401, 'nor anyone without a session');

  const log = (await h.call('GET', '/api/tokens/activity', { headers: page('u_s_1') })).body;
  const evs = log.entries.map(e => `${e.ev}:${e.tokenName}`);
  assert.deepEqual(evs, ['refused:Reader', 'refused:Claude', 'write:Claude', 'write:Claude', 'create:Reader', 'create:Claude']);
  const [scope, bad, wk, st, , created] = log.entries;
  assert.deepEqual({ tool: st.tool, categories: st.categories, keys: st.keys }, { tool: 'update_settings', categories: ['settings'], keys: ['theme'] });
  assert.equal(wk.tool, 'log_workout');
  assert.deepEqual(wk.keys, ['workouts']);
  assert.deepEqual(wk.counts, { workouts: { before: 1, after: 2 } });
  assert.equal(bad.code, 'bad-setting'); assert.equal(bad.key, 'unit'); assert.equal('tool' in bad, false, 'a label that is not a tool name is left out');
  assert.equal(scope.code, 'scope'); assert.equal(scope.tool, 'update_settings');
  assert.deepEqual(created.scopes, { workouts: 'apply', settings: 'apply' });
  assert.equal(created.tokenId, made.id);
  for (const e of log.entries) assert.ok(Number.isInteger(e.ts) && e.id, 'every line has an id and a time');
  // Filtered by token, limited, paged.
  const mine = (await h.call('GET', '/api/tokens/activity?id=' + made.id, { headers: page('u_s_1') })).body.entries;
  assert.ok(mine.every(e => e.tokenId === made.id) && mine.length === 4);
  const one = (await h.call('GET', '/api/tokens/activity?limit=1', { headers: page('u_s_1') })).body;
  assert.equal(one.entries.length, 1); assert.ok(one.nextBefore);
  assert.equal((await h.call('GET', '/api/tokens/activity?limit=abc', { headers: page('u_s_1') })).status, 200);
  // Another profile's log is its own.
  assert.deepEqual((await h.call('GET', '/api/tokens/activity', { headers: page('u_s_2') })).body.entries, []);
  // Revoke is logged, with every token of "revoke all".
  await h.call('POST', '/api/tokens/revoke', { headers: page('u_s_1'), body: {} });
  const after = (await h.call('GET', '/api/tokens/activity', { headers: page('u_s_1') })).body.entries;
  assert.deepEqual(after.slice(0, 2).map(e => e.ev).sort(), ['revoke', 'revoke']);
  // Outside the synced document: the state file never carries it.
  const stored = fs.readFileSync(path.join(h.dataDir, 'state-u_s_1.json'), 'utf8');
  assert.ok(!stored.includes('update_settings'));
  assert.ok(fs.existsSync(path.join(h.dataDir, 'token-activity', 'u_s_1.json')));
});

test('activity: the log goes with the account', async t => {
  const h = await start(t);
  await make(h, 'u_s_2', { workouts: 'view' });
  const file = path.join(h.dataDir, 'token-activity', 'u_s_2.json');
  assert.ok(fs.existsSync(file));
  // A paired device's bearer session is the proof for a profile without a password.
  const del = await h.call('POST', '/api/account/delete', { headers: { Authorization: 'Bearer ' + mint('u_s_2', '') }, body: { name: 'Two' } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(fs.existsSync(file), false);
});

test('revoke ends a scoped token on its next request: read, write and me', async t => {
  const h = await start(t);
  const made = await make(h, 'u_s_1', { workouts: 'apply', settings: 'apply' });
  assert.equal((await h.call('GET', '/api/token/me', { headers: bearer(made.token) })).status, 200);
  const rv = await h.call('POST', '/api/tokens/revoke', { headers: page('u_s_1'), body: { id: made.id } });
  assert.equal(rv.body.revoked, 1);
  for (const [m, p, body] of [['GET', '/api/token/me'], ['GET', '/api/token/data'], ['GET', '/api/token/data/rev'], ['PUT', '/api/token/data', { state: { theme: 'light' }, baseRev: 3 }]]) {
    const r = await h.call(m, p, { headers: bearer(made.token), body });
    assert.equal(r.status, 401, m + ' ' + p);
    assert.equal(r.body.code, 'token-invalid');
  }
});

// The connector sign-in (oauth.js) hands out an ordinary token row with a refresh token; revoking
// it in Settings must end the access token and the refresh token at once.
test('revoke in Settings ends a connector: its access token and its refresh token', async t => {
  const h = await start(t, { MCP: 'on' });
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const reg = await (await fetch(h.api + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const az = await fetch(h.api + '/api/oauth/authorize?' + new URLSearchParams({ client_id: reg.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'settings:view settings:apply offline_access' }), { redirect: 'manual' });
  const id = az.headers.get('location').split('/#/connect/')[1];
  const shown = await h.call('GET', '/api/oauth/request?id=' + id, { headers: page('u_s_1') });
  assert.equal(shown.body.scopes.settings, 'apply', 'settings:apply is a scope a connector may ask for');
  const ok = await h.call('POST', '/api/oauth/approve', { headers: page('u_s_1'), body: { id, scopes: { settings: 'apply' }, days: 0 } });
  const back = new URL(ok.body.redirect);
  const tok = await (await fetch(h.api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect }) })).json();
  assert.equal(tok.scope, 'settings:apply');
  assert.equal((await h.call('GET', '/api/token/me', { headers: bearer(tok.access_token) })).status, 200);
  const list = (await h.call('GET', '/api/tokens', { headers: page('u_s_1') })).body.tokens;
  const row = list.find(x => x.connector);
  // The activity log names the assistant.
  const created = (await h.call('GET', '/api/tokens/activity', { headers: page('u_s_1') })).body.entries.find(e => e.ev === 'create');
  assert.equal(created.assistant, 'claude');
  await h.call('POST', '/api/tokens/revoke', { headers: page('u_s_1'), body: { id: row.id } });
  assert.equal((await h.call('GET', '/api/token/me', { headers: bearer(tok.access_token) })).status, 401);
  const ref = await fetch(h.api + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }) });
  assert.equal(ref.status, 400);
  assert.equal((await ref.json()).error, 'invalid_grant');
});

// Security review M3: a token must not switch a module that decides what leaves the server or who
// sees the data. Integrations off paused every outbound connection (and hid the API tokens page);
// on resumed what the person had paused.
test('modules: a token switches the presentational ones, never integrations, nutrition or community', async t => {
  const h = await start(t);
  const a = (await make(h, 'u_s_1', { settings: 'apply' })).token;
  const rev = async () => (await h.call('GET', '/api/token/data/rev', { headers: bearer(a) })).body.rev;
  for (const id of ['integrations', 'nutrition', 'community']) {
    for (const on of [true, false]) {
      const r = await h.call('PUT', '/api/token/data', { headers: bearer(a, 'set_module'), body: { state: { modules: { [id]: on } }, baseRev: await rev() } });
      assert.equal(r.status, 400, `${id} ${on}`);
      assert.equal(r.body.error, 'bad-setting');
      assert.equal(r.body.key, 'modules');
      assert.match(r.body.reason, new RegExp(`${id} .*in the app`));
    }
  }
  const ok = await h.call('PUT', '/api/token/data', { headers: bearer(a, 'set_module'), body: { state: { modules: { seasonal: false } }, baseRev: await rev() } });
  assert.equal(ok.status, 200);
  const stored = JSON.parse(fs.readFileSync(path.join(h.dataDir, 'state-u_s_1.json'), 'utf8'));
  assert.deepEqual(stored.modules, { seasonal: false });
});

// Security review M1: a token refused over and over, with a new key or tool label each time, used
// to fill the log with lines of its own until its writes were gone.
test('activity: refusals with changing keys and tools fold into one line and leave the write in place', async t => {
  const h = await start(t);
  const made = await make(h, 'u_s_1', { settings: 'apply' }, 'Claude');
  const rev = async () => (await h.call('GET', '/api/token/data/rev', { headers: bearer(made.token) })).body.rev;
  assert.equal((await h.call('PUT', '/api/token/data', { headers: bearer(made.token, 'update_settings'), body: { state: { theme: 'light' }, baseRev: 3 } })).status, 200);
  const base = await rev();
  const tools = ['a', 'b', 'aa', 'set_module', 'update_settings'];
  for (let i = 0; i < 30; i++) {
    const r = await h.call('PUT', '/api/token/data', { headers: bearer(made.token, tools[i % tools.length]), body: { state: { ['x' + i]: 1 }, baseRev: base } });
    assert.equal(r.status, 400);
  }
  const entries = (await h.call('GET', '/api/tokens/activity?limit=200', { headers: page('u_s_1') })).body.entries;
  assert.deepEqual(entries.map(e => e.ev), ['refused', 'write', 'create']);
  assert.equal(entries[0].n, 30);
  assert.equal(entries[0].key, 'x29');
});

// Security review L4: paged by time, lines sharing the last line's millisecond were skipped.
test('activity: paged by the `next` cursor, every line comes back once', async t => {
  const h = await start(t);
  for (let i = 0; i < 5; i++) await make(h, 'u_s_1', { workouts: 'view' }, 'T' + i);
  const all = (await h.call('GET', '/api/tokens/activity?limit=200', { headers: page('u_s_1') })).body.entries.map(e => e.id);
  assert.equal(all.length, 5);
  const seen = [];
  let q = '/api/tokens/activity?limit=2';
  for (let guard = 0; guard < 10; guard++) {
    const r = (await h.call('GET', q, { headers: page('u_s_1') })).body;
    seen.push(...r.entries.map(e => e.id));
    if (!r.next) break;
    q = '/api/tokens/activity?limit=2&before=' + encodeURIComponent(r.next);
  }
  assert.deepEqual(seen, all);
  // The old form, a time in ms, is still taken.
  const old = (await h.call('GET', '/api/tokens/activity?limit=2', { headers: page('u_s_1') })).body;
  if (old.nextBefore != null) assert.equal((await h.call('GET', '/api/tokens/activity?limit=2&before=' + old.nextBefore, { headers: page('u_s_1') })).status, 200);
});
