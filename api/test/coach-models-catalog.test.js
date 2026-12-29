/* The models.dev catalog: fetched when the admin switches provider, cached on disk, no TTL. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tempData } from './helpers.mjs';

const dir = tempData();
const {
  compactCatalog, compactApis, loadCachedCatalog, refreshModelsCatalog, cacheFile, modelsUrl,
  DEFAULT_URL
} = await import('../coach/models-catalog.js');
const {
  resolveContextTokens, catalogModelLimit, catalogModelOutput, catalogToolCall, filterToolCallModels,
  setModelCatalog, jobMaxOutputTokens
} = await import('../coach/core/context-window.js');

// helpers.mjs switches the catalog off for tests; this file is the one that exercises it.
process.env.COACH_MODELS_URL = DEFAULT_URL;

const RAW = {
  anthropic: { models: { 'claude-opus-5': { limit: { context: 1000000, output: 128000 } }, 'claude-bad': {} } },
  google: { models: { 'gemini-3.8-flash': { limit: { context: 1048576, output: 65536 } } } },
  openrouter: { models: {
    'anthropic/claude-opus-5': { limit: { context: 1000000, output: 128000 } },
    'x/model:free': { limit: { input: 32000, output: 8000 } },
    'acme/no-tools': { limit: { context: 32000, output: 4000 }, tool_call: false },
    'acme/tooled': { limit: { context: 64000, output: 4000 }, tool_call: true },
    // No usable window (an image model), but models.dev still says it cannot call tools.
    'acme/image-no-tools': { tool_call: false }
  } },
  'ollama-cloud': { models: { 'qwen3:8b': { limit: { context: 40960, output: 8192 } } } },
  junk: { models: { 'no-limit': { id: 'no-limit' } } }
};
const fakeFetch = (calls, body = RAW) => async (url, init) => {
  calls.push({ url, init });
  return { ok: true, status: 200, json: async () => body };
};
const readCache = () => JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));

test('compactCatalog narrows models.dev to windows, dropping entries with none', () => {
  const c = compactCatalog(RAW);
  assert.deepEqual(c.anthropic['claude-opus-5'], { context: 1000000, output: 128000 });
  assert.equal(c.anthropic['claude-bad'], undefined);
  assert.equal(c.junk, undefined);
  // A model with only input/output gets context as their sum.
  assert.deepEqual(c.openrouter['x/model:free'], { context: 40000, input: 32000, output: 8000 });
  assert.deepEqual(compactCatalog(null), {});
  // models.dev's tool_call boolean is kept when present, and not invented when absent.
  assert.equal(c.openrouter['acme/no-tools'].toolCall, false);
  assert.equal(c.openrouter['acme/tooled'].toolCall, true);
  assert.equal('toolCall' in c.anthropic['claude-opus-5'], false);
  // A window-less entry that carries a tool_call verdict stays (with a zero window) so the
  // picker can still hide it; the window lookup ignores it.
  assert.deepEqual(c.openrouter['acme/image-no-tools'], { context: 0, toolCall: false });
});

test('catalogToolCall and filterToolCallModels drop only the models the catalog knows take no tools', () => {
  setModelCatalog(compactCatalog(RAW));
  assert.equal(catalogToolCall('openrouter', 'acme/no-tools'), false);
  assert.equal(catalogToolCall('openrouter', 'acme/tooled'), true);
  assert.equal(catalogToolCall('openrouter', 'acme/image-no-tools'), false);
  assert.equal(catalogModelLimit('openrouter', 'acme/image-no-tools'), null, 'a zero window is still no window');
  assert.equal(catalogToolCall('openrouter', 'acme/not-listed'), null, 'unknown stays unknown');
  assert.equal(catalogToolCall('openrouter', 'anthropic/claude-opus-5'), null, 'known window, unknown tool support');
  // The vendor-prefixed OpenRouter id falls back to the vendor's own entry, as catalogModelLimit does.
  setModelCatalog({ anthropic: { 'claude-x': { context: 200000, toolCall: false } } });
  assert.equal(catalogToolCall('openrouter', 'anthropic/claude-x'), false);
  setModelCatalog(compactCatalog(RAW));
  assert.deepEqual(
    filterToolCallModels('openrouter', ['acme/no-tools', 'acme/image-no-tools', 'acme/tooled', 'acme/not-listed']),
    ['acme/tooled', 'acme/not-listed']
  );
  assert.deepEqual(filterToolCallModels('openrouter', null), null);
  setModelCatalog(null);
  assert.equal(catalogToolCall('openrouter', 'acme/no-tools'), null, 'no catalog: nothing is filtered');
});

test('refreshModelsCatalog fetches every time it is called and writes the cache', async () => {
  const calls = [];
  const now = 1_800_000_000_000;
  const first = await refreshModelsCatalog({ fetch: fakeFetch(calls), now });
  assert.equal(first.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DEFAULT_URL);
  assert.equal(readCache().fetchedAt, now);
  // It is in the in-memory catalog right away: gemini maps to models.dev's google.
  assert.equal(resolveContextTokens({ id: 'gemini', cfg: {}, model: 'gemini-3.8-flash' }), 1048576);
  assert.equal(resolveContextTokens({ id: 'openrouter', cfg: {}, model: 'anthropic/claude-opus-5' }), 1000000);
  assert.equal(resolveContextTokens({ id: 'compatible', cfg: {}, model: 'qwen3:8b' }), 40960);

  // There is no TTL: a second call fetches again (the admin switched provider again).
  const second = await refreshModelsCatalog({ fetch: fakeFetch(calls), now: now + 1 });
  assert.equal(second.ok, true);
  assert.equal(calls.length, 2);
});

test('a failed refresh keeps the old copy and never throws', async () => {
  const before = await refreshModelsCatalog({ fetch: async () => ({ ok: true, status: 200, json: async () => RAW }), now: 1000 });
  assert.equal(before.ok, true);
  const r = await refreshModelsCatalog({ fetch: async () => { throw new Error('no internet'); }, now: 2000 });
  assert.equal(r.ok, false);
  assert.match(r.error, /no internet/);
  // The earlier catalog is still in memory and on disk.
  assert.equal(resolveContextTokens({ id: 'gemini', cfg: {}, model: 'gemini-3.8-flash' }), 1048576);
  const disk = loadCachedCatalog();
  assert.ok(disk && disk.fetchedAt === 1000);
});

test('COACH_MODELS_URL=off switches the catalog off; a mirror url is used instead of the default', async () => {
  const prev = process.env.COACH_MODELS_URL;
  try {
    process.env.COACH_MODELS_URL = 'off';
    assert.equal(modelsUrl(), null);
    const r = await refreshModelsCatalog({ fetch: async () => { throw new Error('should not fetch'); } });
    assert.equal(r.skipped, true);
    process.env.COACH_MODELS_URL = 'https://mirror.lan/models.json';
    const calls = [];
    await refreshModelsCatalog({ fetch: fakeFetch(calls) });
    assert.equal(calls[0].url, 'https://mirror.lan/models.json');
  } finally {
    if (prev === undefined) delete process.env.COACH_MODELS_URL; else process.env.COACH_MODELS_URL = prev;
  }
});

test('catalogModelLimit: aliases, vendor prefixes and :tag suffixes', () => {
  setModelCatalog(compactCatalog(RAW));
  assert.equal(catalogModelLimit('gemini', 'gemini-3.8-flash').context, 1048576);
  assert.equal(catalogModelLimit('openrouter', 'x/model:free').context, 40000);
  assert.equal(catalogModelLimit('compatible', 'qwen3:8b').context, 40960);
  assert.equal(catalogModelLimit('anthropic', 'claude-opus-5'), catalogModelLimit('claude', 'claude-opus-5'));
  assert.equal(catalogModelLimit('nobody', 'whatever'), null);
  // A `vendor/model` key on a provider that does not list it falls back to the vendor's own entry.
  setModelCatalog({ anthropic: { 'claude-only': { context: 150000 } } });
  assert.equal(catalogModelLimit('openrouter', 'anthropic/claude-only').context, 150000);
  setModelCatalog(null);
});

test('loadCachedCatalog: reads the disk copy at boot and returns null on a missing or corrupt file', () => {
  fs.writeFileSync(cacheFile(), JSON.stringify({ fetchedAt: 4242, providers: compactCatalog(RAW) }));
  assert.deepEqual(loadCachedCatalog(), { fetchedAt: 4242, providers: 4 });
  assert.equal(catalogModelLimit('openrouter', 'anthropic/claude-opus-5').context, 1000000);

  fs.writeFileSync(cacheFile(), '{not json');
  assert.equal(loadCachedCatalog(), null);
  // A corrupt file does not wipe the catalog already in memory.
  assert.equal(catalogModelLimit('openrouter', 'anthropic/claude-opus-5').context, 1000000);

  fs.rmSync(cacheFile(), { force: true });
  assert.equal(loadCachedCatalog(), null);
  setModelCatalog(null);
});

test('loadCachedCatalog: COACH_MODELS_URL=off ignores a cached catalog instead of keeping it in service', () => {
  fs.writeFileSync(cacheFile(), JSON.stringify({ fetchedAt: 4242, providers: compactCatalog(RAW) }));
  const prev = process.env.COACH_MODELS_URL;
  try {
    process.env.COACH_MODELS_URL = 'off';
    assert.equal(loadCachedCatalog(), null);
    assert.equal(catalogModelLimit('openrouter', 'anthropic/claude-opus-5'), null);
  } finally {
    if (prev === undefined) delete process.env.COACH_MODELS_URL; else process.env.COACH_MODELS_URL = prev;
  }
  setModelCatalog(null);
});

test('the admin card fetches the catalog when the provider changes, and only then', async () => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ google: { models: { 'gemini-x': { limit: { context: 12345, output: 1000 } } } } }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/api.json`;
  const prev = process.env.COACH_MODELS_URL;
  process.env.COACH_MODELS_URL = url;
  try {
    const cfg = await import('../coach/config.js');
    cfg.reset();
    cfg.save({ enabled: true, provider: 'fixture', auth: {}, models: {}, providerOptions: {}, boundUid: {} });
    const { coachRoutes } = await import('../coach/routes.js');
    const routes = coachRoutes({
      json: (res, status, body) => { res.status = status; res.body = body; },
      readBody: async req => req.body || {},
      readSession: () => ({ id: 'admin-1', admin: true }),
      requireAdmin: () => true
    });
    const call = async (key, body) => { const res = {}; await routes[key]({ body }, res); return res; };

    fs.rmSync(cacheFile(), { force: true });
    // Any other patch (a model, the toggle) does not fetch.
    let r = await call('POST /api/admin/coach/config', { model: 'gemini-x' });
    assert.equal(r.status, 200);
    await new Promise(res => setTimeout(res, 100));
    assert.equal(fs.existsSync(cacheFile()), false, 'a model change does not refetch');

    // Switching the provider does, in the background.
    r = await call('POST /api/admin/coach/config', { provider: 'gemini' });
    assert.equal(r.status, 200);
    for (let i = 0; i < 100 && !fs.existsSync(cacheFile()); i++) await new Promise(res => setTimeout(res, 20));
    assert.equal(fs.existsSync(cacheFile()), true, 'the provider switch fetched the catalog');
    assert.equal(resolveContextTokens({ id: 'gemini', cfg: {}, model: 'gemini-x' }), 12345);
  } finally {
    server.close();
    if (prev === undefined) delete process.env.COACH_MODELS_URL; else process.env.COACH_MODELS_URL = prev;
  }
});


test('a custom endpoint is matched to its models.dev provider by base URL (OpenCode Go)', () => {
  // models.dev's own entry: provider id, api base, and a model with context + output + tool_call.
  const raw = { 'opencode-go': { api: 'https://opencode.ai/inference/go/openai/v1', models: {
    'deepseek-v4.1-flash': { limit: { context: 1000000, output: 384000 }, tool_call: true }
  } } };
  setModelCatalog(compactCatalog(raw), compactApis(raw));
  const cfg = { provider: 'openai', providerOptions: { openai: { baseUrl: 'https://opencode.ai/inference/go/openai/v1/' } } };
  // openai has no such model, but the base URL names opencode-go: its window and output apply.
  assert.equal(resolveContextTokens({ id: 'openai', cfg, model: 'deepseek-v4.1-flash' }), 1000000);
  assert.equal(catalogModelOutput('openai', 'deepseek-v4.1-flash', 'https://opencode.ai/inference/go/openai/v1'), 384000);
  assert.equal(jobMaxOutputTokens({ id: 'openai', cfg, model: 'deepseek-v4.1-flash', configured: 0 }), 32000);
  assert.equal(filterToolCallModels('openai', ['deepseek-v4.1-flash', 'nope'], 'https://opencode.ai/inference/go/openai/v1').length, 2);
  setModelCatalog(null);
});
