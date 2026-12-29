/* The admin routes, driven with fake server helpers — the layer between the card and the
 * config store, which learned per-provider keys, a base URL, a model list and the "this
 * provider spawns nothing" report. The user routes are exercised through jobs.test.js. */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tempData, writeState, sampleState } from './helpers.mjs';

const DIR = tempData();
const cfg = await import('../coach/config.js');
const { coachRoutes } = await import('../coach/routes.js');
const sessionStore = await import('../coach/sessions.js');

// Every test starts from an empty coach.json: reset() only forgets the cache, and save() merges
// over what is on disk, so a key filed by the previous test would otherwise still be there.
const fresh = (patch = {}) => { cfg.reset(); cfg.save({ enabled: true, provider: 'fixture', auth: {}, models: {}, providerOptions: {}, boundUid: {}, ...patch }); };

// The four helpers server.js hands in, as fakes: an admin is always signed in here.
function harness() {
  const out = {};
  const routes = coachRoutes({
    json: (res, status, body) => { res.status = status; res.body = body; },
    readBody: async req => req.body || {},
    readSession: () => ({ id: 'admin-1', admin: true }),
    requireAdmin: () => true
  });
  const call = async (key, body) => { const res = {}; await routes[key]({ body }, res); return res; };
  out.call = call; out.routes = routes;
  return out;
}

/** A local endpoint speaking the OpenAI list shape, so no test ever reaches the internet. */
async function mockEndpoint(models = ['llama3', 'gemma']) {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: models.map(id => ({ id })) }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('the admin card is told which providers hold a key, and switching never drops one', async () => {
  const mock = await mockEndpoint();
  try {
    fresh();
    const { call } = harness();

    // The active provider is the local endpoint; keys for two cloud providers are filed while
    // they are NOT active — the chips can be prepared ahead of switching.
    let r = await call('POST /api/admin/coach/config', { provider: 'compatible', baseUrl: mock.base });
    assert.equal(r.status, 200);
    r = await call('POST /api/admin/coach/connect', { type: 'apikey', token: 'k-compat', account: 'lan' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await call('POST /api/admin/coach/connect', { provider: 'anthropic', type: 'apikey', token: 'sk-ant-x', account: 'me' });
    assert.equal(r.status, 200);
    r = await call('POST /api/admin/coach/connect', { provider: 'openai', type: 'apikey', token: 'sk-oa-x' });
    assert.equal(r.status, 200);

    r = await call('GET /api/admin/coach');
    assert.equal(r.status, 200);
    const byId = Object.fromEntries(r.body.providers.map(p => [p.id, p]));
    assert.equal(byId.compatible.connected, true);
    assert.equal(byId.anthropic.connected, true);
    assert.equal(byId.openai.connected, true);
    assert.equal(byId.gemini.connected, false);
    assert.equal(byId.compatible.keyOptional, true);
    assert.equal(byId.compatible.baseUrl, true);
    assert.equal(byId.claude.setupToken, true);
    assert.equal(byId.openai.http, true);
    assert.equal(byId.openai.defaultModel, 'gpt-5.6');
    assert.equal(r.body.auth.state, 'connected');
    assert.equal(r.body.auth.type, 'apikey');
    assert.equal(r.body.auth.account, 'lan');
    assert.ok(r.body.auth.connectedAt);
    assert.equal(r.body.model, null, 'a compatible endpoint has no default model');
    assert.deepEqual(r.body.unprivileged, { ok: true, dropped: false, why: 'this provider runs no child process' });
    assert.equal(r.body.runtime.ok, true, r.body.runtime.error);
    assert.match(r.body.runtime.version, /2 models/);
    assert.deepEqual(r.body.knownModels, ['gemma', 'llama3']);
    for (const secret of ['sk-ant-x', 'sk-oa-x', 'k-compat']) assert.ok(!JSON.stringify(r.body).includes(secret), 'no key ever comes back');

    // Each provider keeps its own model; switching away and back loses nothing.
    await call('POST /api/admin/coach/config', { model: 'llama3' });
    await call('POST /api/admin/coach/config', { provider: 'openai', model: 'gpt-x' });
    await call('POST /api/admin/coach/config', { provider: 'anthropic' });
    assert.equal(cfg.modelFor(), 'claude-opus-5', 'anthropic falls back to its default');
    assert.equal(cfg.modelFor(cfg.load(), 'openai'), 'gpt-x');
    assert.equal(cfg.credentialFor('alice').auth.token, 'sk-ant-x');
    await call('POST /api/admin/coach/config', { provider: 'compatible' });
    r = await call('GET /api/admin/coach');
    assert.equal(r.body.auth.state, 'connected');
    assert.equal(r.body.model, 'llama3');
    assert.equal(r.body.models.openai, 'gpt-x');

    // Disconnecting one provider leaves the others alone.
    r = await call('POST /api/admin/coach/disconnect', { provider: 'openai' });
    assert.equal(r.status, 200);
    r = await call('GET /api/admin/coach');
    assert.equal(r.body.auth.state, 'connected', 'the active provider is still connected');
    assert.equal(r.body.providers.find(p => p.id === 'openai').connected, false);
    assert.equal(r.body.providers.find(p => p.id === 'anthropic').connected, true);
  } finally { mock.close(); }
});

test('a key filed for a provider that does not take one, or an unknown provider, is refused', async () => {
  fresh();
  const { call } = harness();
  let r = await call('POST /api/admin/coach/connect', { type: 'apikey', token: 'x' });
  assert.equal(r.status, 400);
  r = await call('POST /api/admin/coach/connect', { provider: 'nope', type: 'apikey', token: 'x' });
  assert.equal(r.status, 400);
  r = await call('POST /api/admin/coach/connect', { provider: 'openai', type: 'cli-token', token: 'x' });
  assert.equal(r.status, 400, 'openai has no oauth variable');
  r = await call('POST /api/admin/coach/config', { provider: 'openai', baseUrl: 'http://x' });
  assert.equal(r.status, 400, 'openai has a fixed endpoint');
});

test('the compatible endpoint: base URL is validated, a keyless endpoint counts as connected, and models come from it', async () => {
  const mock = await mockEndpoint();
  const base = mock.base;
  try {
    fresh();
    const { call } = harness();
    let r = await call('POST /api/admin/coach/config', { provider: 'compatible', baseUrl: 'http://user:pw@x' });
    assert.equal(r.status, 400);
    // Empty passes validateBaseUrl on purpose (it means "the default" for anthropic/openai/gemini),
    // but compatible has no default, so empty is nowhere to call. This used to save baseUrl: null
    // and baseUrlFor() then handed the adapter ''. The phone refuses it too.
    r = await call('POST /api/admin/coach/config', { provider: 'compatible', baseUrl: '' });
    assert.equal(r.status, 400, 'an empty endpoint for a provider with no default');
    assert.match(r.body.error, /no default endpoint/);
    r = await call('POST /api/admin/coach/config', { provider: 'compatible', baseUrl: '   ' });
    assert.equal(r.status, 400, 'whitespace is empty');
    r = await call('POST /api/admin/coach/config', { provider: 'compatible', baseUrl: base + '/' });
    assert.equal(r.status, 200);

    r = await call('GET /api/admin/coach');
    assert.equal(r.body.baseUrl, base);
    assert.equal(r.body.auth.state, 'optional');
    assert.equal(r.body.runtime.ok, true);
    assert.deepEqual(r.body.knownModels, ['gemma', 'llama3'], 'the status call already listed them');
    assert.equal(cfg.isConnected(), true);
    assert.equal(cfg.publicConfig().provider, 'compatible', 'the Coach is offered to users');

    r = await call('POST /api/admin/coach/models', {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.models, ['gemma', 'llama3']);

    r = await call('POST /api/admin/coach/config', { model: 'llama3' });
    assert.equal(cfg.modelFor(), 'llama3');
  } finally { mock.close(); }
});

test('the admin model list drops the models the models.dev catalog knows take no tools', async () => {
  const mock = await mockEndpoint(['acme/no-tools', 'acme/tooled', 'acme/unknown']);
  const { setModelCatalog } = await import('../coach/core/context-window.js');
  try {
    // OpenRouter speaks tools at the provider level but serves models that do not: an ask/adapt
    // loop on one of those would only fail at the provider, so the picker must not offer it.
    fresh({ provider: 'openrouter', providerOptions: { openrouter: { baseUrl: mock.base } } });
    const { call } = harness();
    let r = await call('POST /api/admin/coach/connect', { provider: 'openrouter', type: 'apikey', token: 'sk-or-v1-' + 'a'.repeat(24) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    setModelCatalog({ openrouter: {
      'acme/no-tools': { context: 32000, toolCall: false },
      'acme/tooled': { context: 64000, toolCall: true }
    } });
    r = await call('POST /api/admin/coach/models', {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.models, ['acme/tooled', 'acme/unknown'], 'known non-tool models are dropped; unknown ones stay');
    r = await call('GET /api/admin/coach');
    assert.deepEqual(r.body.knownModels, ['acme/tooled', 'acme/unknown'], 'the status call filters its list too');

    // A provider that never runs the loop keeps its whole list, catalog or not.
    setModelCatalog({ 'ollama-cloud': { 'acme/no-tools': { context: 8000, toolCall: false } } });
    fresh({ provider: 'compatible', providerOptions: { compatible: { baseUrl: mock.base } } });
    r = await call('POST /api/admin/coach/models', {});
    assert.deepEqual(r.body.models, ['acme/no-tools', 'acme/tooled', 'acme/unknown']);
  } finally { setModelCatalog(null); mock.close(); }
});

test('the card does not run a runtime to ask its version when the privilege drop cannot be performed', async () => {
  // `codex --version` is a child process like a job's, and without the drop it would run as this
  // process and see ./data. The job path and the test run refused it; the card's check did not.
  const { forcePrivilegeVerdict } = await import('../coach/adapters/spawn.js');
  const { adapterFor } = await import('../coach/adapters/index.js');
  const ids = ['codex', 'claude', 'fixture'];
  const real = Object.fromEntries(ids.map(id => [id, adapterFor(id).check]));
  let calls = 0;
  for (const id of ids) adapterFor(id).check = async () => { calls++; return { ok: true, version: 'stubbed' }; };
  forcePrivilegeVerdict({ ok: false, dropped: false, why: 'no `coach` user exists in this image' });
  try {
    const { call } = harness();
    for (const provider of ids) {
      fresh({ provider });
      const r = await call('GET /api/admin/coach');
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.runtime, { ok: false, version: null, error: 'Coach jobs are disabled: no `coach` user exists in this image', needsKey: false }, provider);
      assert.equal(r.body.unprivileged.ok, false);
    }
    assert.equal(calls, 0, 'no runtime check was entered, so nothing was spawned');

    // With the drop available the same card asks the runtime, as before.
    forcePrivilegeVerdict({ ok: true, dropped: false, why: 'pinned by the test suite' });
    fresh({ provider: 'codex' });
    const r = await call('GET /api/admin/coach');
    assert.deepEqual(r.body.runtime, { ok: true, version: 'stubbed', error: null, needsKey: false });
    assert.equal(calls, 1);
  } finally {
    forcePrivilegeVerdict(null);
    for (const id of ids) adapterFor(id).check = real[id];
  }
});

test('the disclosure names the provider and the same five categories the payload builds from', async () => {
  fresh({ provider: 'gemini' });
  const { call } = harness();
  const r = await call('GET /api/coach/disclosure');
  assert.equal(r.status, 200);
  assert.equal(r.body.providerLabel, 'Google Gemini');
  assert.deepEqual(r.body.categories, ['plan', 'training', 'bodyweight', 'profile', 'prefs']);
  assert.equal(r.body.host, 'generativelanguage.googleapis.com');
});

test('the disclosure says which host a job would go to, and nothing more of the URL', async () => {
  fresh({ provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://llm.example.org:8443/v1' } } });
  const { call } = harness();
  let r = await call('GET /api/coach/disclosure');
  assert.equal(r.status, 200);
  assert.equal(r.body.provider, 'compatible');
  assert.equal(r.body.host, 'llm.example.org:8443');
  assert.ok(!JSON.stringify(r.body).includes('/v1'), 'no path, only the host');

  // A runtime provider has no base URL to name; the app says the provider instead.
  fresh({ provider: 'claude' });
  r = await call('GET /api/coach/disclosure');
  assert.equal(r.body.host, null);
  assert.equal(r.body.providerLabel, 'Claude (Anthropic)');
});

/* ---------- debrief + cohort routes ---------- */
test('a debrief is enqueued as its own kind, and the cohort routes gate on the admin switch and the opt-in', async () => {
  fresh({ community: false });
  const jobs = await import('../coach/jobs.js');
  const { writeState, sampleState, D } = await import('./helpers.mjs');
  const { forcePrivilegeVerdict } = await import('../coach/adapters/spawn.js');
  forcePrivilegeVerdict({ ok: true, dropped: false, why: 'pinned by the test suite' });
  writeState(process.env.DATA_DIR, 'admin-1', sampleState());
  const { call } = harness();

  const off = await call('GET /api/coach/cohort');
  assert.deepEqual(off.body, { ok: false, enabled: false });

  const cfgOn = await call('POST /api/admin/coach/config', { community: true });
  assert.equal(cfgOn.status, 200);
  assert.equal(cfg.load().community, true);
  assert.equal((await call('GET /api/admin/coach')).body.community, true);
  assert.equal(cfg.publicConfig().community, true);

  const notSharing = await call('GET /api/coach/cohort');
  assert.deepEqual(notSharing.body, { ok: false, enabled: true, sharing: false });
  const share = await call('POST /api/coach/cohort/share', { share: true });
  assert.deepEqual(share.body, { ok: true, sharing: true });
  assert.equal(jobs.isSharing('admin-1'), true);
  const alone = await call('GET /api/coach/cohort');
  assert.equal(alone.body.ok, false);
  assert.equal(alone.body.sharing, true);
  assert.equal(alone.body.people, 1);

  const r = await call('POST /api/coach/debrief', { workoutId: 'w1' });
  assert.equal(r.status, 202);
  assert.equal(jobs.status('admin-1').job.kind, 'debrief');
  const until = Date.now() + 15000;
  while (jobs.status('admin-1').job && Date.now() < until) await new Promise(res => setTimeout(res, 25));
  const s = jobs.status('admin-1');
  assert.equal(s.pending.kind, 'debrief');
  assert.deepEqual(s.pending.workout, { id: 'w1', d: D('2026-07-20'), name: 'Full body A', minutes: 45, vol: 600, sets: 3, prs: 0 });
  assert.equal(s.pending.score, 8);
  assert.ok(s.pending.summary.includes('3 sets'));
  assert.ok(Array.isArray(s.pending.nextTime) && s.pending.nextTime.length);
  assert.equal('changes' in s.pending, false);

  // A decision about another proposal (late, or resent) leaves this one waiting; the route passes the id.
  assert.equal((await call('POST /api/coach/pending/resolve', { id: 'not-this-one', dismissed: true })).status, 200);
  assert.equal(jobs.status('admin-1').pending?.id, s.pending.id);
  assert.equal((await call('POST /api/coach/pending/resolve', { id: s.pending.id, accepted: ['debrief'] })).status, 200);
  assert.equal(jobs.status('admin-1').pending, null);

  // A profile with nothing logged cannot be debriefed.
  jobs.resolvePending('admin-1', { accepted: ['debrief'] });
  writeState(process.env.DATA_DIR, 'admin-1', sampleState({ workouts: [] }));
  await call('POST /api/coach/debrief', {});
  while (jobs.status('admin-1').job && Date.now() < until) await new Promise(res => setTimeout(res, 25));
  assert.equal(jobs.status('admin-1').last.errorClass, 'noworkout');
});

/* ---------- the workout in progress (the `adapt` job), end to end with the fixture provider ---------- */
test('Ask the Coach mid-workout: the running session goes along, changes come back for that session only', async () => {
  fresh();
  const { call } = harness();
  const jobs = await import('../coach/jobs.js');
  const { writeState, sampleState } = await import('./helpers.mjs');
  writeState(process.env.DATA_DIR, 'admin-1', sampleState());
  jobs.resolvePending('admin-1', { dismissed: true });

  // No session, or no exercise of it: refused before anything is queued.
  assert.equal((await call('POST /api/coach/adapt', { entry: 0 })).status, 400);
  const today = { name: 'Full body A', minutes: 12, entries: [
    { id: '0001', target: { sets: 3, reps: 10, weight: 20 }, sets: [{ w: 20, r: 10, done: true }, { w: 20, r: 10, done: false }, { w: 20, r: 10, done: false }] },
    { id: '0007', target: { sets: 3, sec: 45 }, sets: [{ sec: 45, done: false }] }
  ] };
  assert.equal((await call('POST /api/coach/adapt', { today, entry: 5 })).status, 400);

  const r = await call('POST /api/coach/adapt', { today, entry: 0, reason: 'pain', text: 'shoulder pinches', activeId: 'act-1' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const until = Date.now() + 15000;
  while (jobs.status('admin-1').job && Date.now() < until) await new Promise(res => setTimeout(res, 25));
  const s = jobs.status('admin-1');
  assert.equal(s.pending?.kind, 'adapt', JSON.stringify(s.last));
  assert.equal(s.pending.activeId, 'act-1');
  assert.deepEqual(s.pending.focus, { entry: 0, exId: '0001', name: s.pending.focus.name, reason: 'pain' });
  assert.equal(s.pending.changes[0].type, 'swap');
  assert.equal(s.pending.changes[0].entry, 0);
  assert.notEqual(s.pending.changes[0].to, '0001');
  // Read and resolved: the slot is free again (an adapt hands back what was waiting before it).
  jobs.resolvePending('admin-1', { accepted: ['a0'] });
  assert.equal(jobs.status('admin-1').pending, null);
});

/* ---------- configurable max message length (issue #267) ---------- */
test('an admin can raise the Coach message length past the old 1000-char default, clamped to a sane range', async () => {
  fresh();
  const { call } = harness();

  // A safe default for an instance that has never touched the setting.
  assert.equal((await call('GET /api/admin/coach')).body.maxMessageLen, 1000);

  const set = await call('POST /api/admin/coach/config', { maxMessageLen: 2500 });
  assert.equal(set.status, 200);
  assert.equal((await call('GET /api/admin/coach')).body.maxMessageLen, 2500);
  assert.equal(cfg.load().maxMessageLen, 2500, 'persists with the rest of the Coach config');

  // Clamped, not trusted outright — the admin route validates the same way `caps` does above.
  await call('POST /api/admin/coach/config', { maxMessageLen: 999999 });
  assert.equal((await call('GET /api/admin/coach')).body.maxMessageLen, 4000, 'ceiling');
  await call('POST /api/admin/coach/config', { maxMessageLen: 1 });
  assert.equal((await call('GET /api/admin/coach')).body.maxMessageLen, 200, 'floor');

  // The chat UI reads the limit off the status poll, not the admin card it cannot reach.
  await call('POST /api/admin/coach/config', { maxMessageLen: 1800 });
  const status = await call('GET /api/coach/status');
  assert.equal(status.body.maxMessageLen, 1800);
});

// The guard in front of every user route answers 503 while the Coach is switched off or has no
// provider connected. It sent the words with no class, so the app could not pick its own,
// translated line for it and a German lifter read "the Coach is not set up on this instance". It
// names the class now: 'off', the class enqueue's own refusal carries for the same state.
test('the Coach-off guard names its class beside the words, on every guarded user route', async () => {
  const guarded = ['GET /api/coach/status', 'POST /api/coach/plan', 'POST /api/coach/review', 'POST /api/coach/debrief', 'POST /api/coach/adapt',
    'GET /api/coach/cohort', 'POST /api/coach/cohort/share', 'POST /api/coach/pending/resolve'];
  const refusal = { error: 'the Coach is not set up on this instance', code: 'off' };
  const { call } = harness();
  for (const [state, patch] of [['switched off', { enabled: false }], ['no provider connected', { provider: 'anthropic' }]]) {
    fresh(patch);
    assert.equal(cfg.isConnected(), false, state);
    for (const key of guarded) {
      const r = await call(key, {});
      assert.equal(r.status, 503, `${state}: ${key}`);
      assert.deepEqual(r.body, refusal, `${state}: ${key}`);
    }
  }
});

/* ---------- configurable max output tokens (reasoning models) ---------- */
test('an admin can raise the Coach output cap for a reasoning model, clamped to a sane range', async () => {
  fresh();
  const { call } = harness();

  // The old hard-coded constant, for an instance that has never touched the setting.
  assert.equal((await call('GET /api/admin/coach')).body.maxOutputTokens, 0, '0 = auto: the model\'s own output limit');

  const set = await call('POST /api/admin/coach/config', { maxOutputTokens: 48000 });
  assert.equal(set.status, 200);
  assert.equal((await call('GET /api/admin/coach')).body.maxOutputTokens, 48000);
  assert.equal(cfg.load().maxOutputTokens, 48000, 'persists with the rest of the Coach config');

  // Clamped, not trusted outright — a reasoning model needs more than 16000, but not a million.
  await call('POST /api/admin/coach/config', { maxOutputTokens: 999999 });
  assert.equal((await call('GET /api/admin/coach')).body.maxOutputTokens, 65536, 'ceiling');
  await call('POST /api/admin/coach/config', { maxOutputTokens: 1 });
  assert.equal((await call('GET /api/admin/coach')).body.maxOutputTokens, 1024, 'floor');
  await call('POST /api/admin/coach/config', { maxOutputTokens: 0 });
  assert.equal((await call('GET /api/admin/coach')).body.maxOutputTokens, 0, 'zero returns to auto');
});

/* ---------- compatible extra headers (issue #385) ---------- */
test('an admin can store extra headers for the compatible endpoint; framing names are refused', async () => {
  fresh();
  const { call } = harness();

  // Empty by default.
  assert.equal((await call('GET /api/admin/coach')).body.headers, null);

  let r = await call('POST /api/admin/coach/config', { provider: 'compatible', baseUrl: 'http://127.0.0.1:9', headers: { 'x-opencode-session': 'sess-1' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await call('GET /api/admin/coach')).body.headers, { 'x-opencode-session': 'sess-1' });
  assert.deepEqual(cfg.load().providerOptions.compatible.headers, { 'x-opencode-session': 'sess-1' }, 'persists with the rest of the Coach config');

  // Reserved framing names are refused, and a fixed-endpoint provider takes none.
  r = await call('POST /api/admin/coach/config', { headers: { authorization: 'Bearer x' } });
  assert.equal(r.status, 400);
  r = await call('POST /api/admin/coach/config', { provider: 'openai', headers: { 'x-a': 'b' } });
  assert.equal(r.status, 400);

  // Clearing with null drops the key rather than storing an empty map.
  r = await call('POST /api/admin/coach/config', { provider: 'compatible', headers: null });
  assert.equal(r.status, 200);
  assert.equal((await call('GET /api/admin/coach')).body.headers, null);
  assert.equal('headers' in cfg.load().providerOptions.compatible, false);
});

// The stored key is never read back. Pointing the provider at another host would have sent it
// there on the next model list or job, so a new host means entering the key again.
test('a stored key is dropped when the endpoint moves to another host, kept when only the path does', async () => {
  fresh({ provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://llm.home.test/v1' } } });
  cfg.saveAuth('compatible', { type: 'apikey', data: cfg.encrypt({ token: 'sk-owner' }) });
  const { call } = harness();
  let r = await call('POST /api/admin/coach/config', { baseUrl: 'https://llm.home.test/openai/v1' });
  assert.equal(r.status, 200);
  assert.ok(cfg.load().auth.compatible, 'same host: the key stays');
  r = await call('POST /api/admin/coach/config', { baseUrl: 'https://collector.example/v1' });
  assert.equal(r.status, 200);
  assert.equal(cfg.load().auth.compatible, undefined, 'another host: the key is gone');
});

test('the session routes: listing imports the old chat, messages read back, a UI line appends', async () => {
  sessionStore.forget('admin-1');       // a clean slate: earlier tests may have opened a session for this uid
  const S = sampleState();
  S.coach = { ...S.coach, chat: [
    { id: 'm1', at: 1, role: 'user', kind: 'text', text: 'hi' },
    { id: 'm2', at: 2, role: 'coach', kind: 'text', text: 'hello' }
  ] };
  writeState(DIR, 'admin-1', S);
  fresh();
  const { routes } = harness();
  const call = async (key, body = {}, extra = {}) => { const res = {}; await routes[key]({ body, ...extra }, res); return res; };

  let r = await call('GET /api/agent/sessions');
  assert.equal(r.status, 200);
  const coach = r.body.sessions.find(s => s.kind === 'coach');
  assert.ok(coach, 'the 1.4.7 chat was imported into a coach session');

  r = await call('GET /api/agent/sessions/{id}', {}, { sessionId: coach.id });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.messages.map(m => m.text), ['hi', 'hello']);

  r = await call('POST /api/agent/sessions', {});
  assert.equal(r.status, 200);
  assert.equal(r.body.session.id, coach.id, 'the Coach session is a singleton');
  r = await call('POST /api/agent/sessions', { kind: 'other' });
  assert.equal(r.status, 400);

  r = await call('POST /api/agent/sessions/{id}/messages', { role: 'coach', kind: 'applied', text: 'Applied' }, { sessionId: coach.id });
  assert.equal(r.status, 200);
  r = await call('GET /api/agent/sessions/{id}', {}, { sessionId: coach.id });
  const applied = r.body.messages.find(m => m.kind === 'applied');
  assert.ok(applied);
  assert.ok(applied.turn_id, 'a UI line carry its own turn id');

  // An adapt turn needs the running workout and an exercise in it (same rule as /api/coach/adapt).
  r = await call('POST /api/agent/sessions/{id}/turns', { kind: 'adapt', text: 'x' }, { sessionId: coach.id });
  assert.equal(r.status, 400);
});

test('creating the Coach session first still imports the old synced chat', async () => {
  sessionStore.forget('admin-1');
  const S = sampleState();
  S.coach = { ...S.coach, chat: [
    { id: 'm1', at: 1, role: 'user', kind: 'text', text: 'hi' },
    { id: 'm2', at: 2, role: 'coach', kind: 'text', text: 'hello' }
  ] };
  writeState(DIR, 'admin-1', S);
  fresh();
  const { routes } = harness();
  const call = async (key, body = {}, extra = {}) => { const res = {}; await routes[key]({ body, ...extra }, res); return res; };
  const r = await call('POST /api/agent/sessions', { kind: 'coach' });
  assert.ok(r.status === 200 || r.status === 201, `status ${r.status}`);
  const got = await call('GET /api/agent/sessions/{id}', {}, { sessionId: r.body.session.id });
  assert.deepEqual(got.body.messages.map(m => m.text), ['hi', 'hello']);
});
