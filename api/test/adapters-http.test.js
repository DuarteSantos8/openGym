/* The four HTTPS providers, driven with a fake fetch.
 *
 * What is asserted is the request each one puts on the wire — URL, headers, body — and how
 * every way a call can go wrong lands in the { code, text, stderr } contract the pipeline
 * classifies. The classification itself is asserted through the real pipeline, so a change
 * to its regex and a change to an adapter's stderr cannot drift apart without a red build.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers.mjs';

tempData();
const anthropic = (await import('../coach/core/adapters/anthropic.js')).default;
const openai = (await import('../coach/core/adapters/openai.js')).default;
const gemini = (await import('../coach/core/adapters/gemini.js')).default;
const compatible = (await import('../coach/core/adapters/compatible.js')).default;
const { thinkingConfigFor } = await import('../coach/core/adapters/gemini.js');
const { attemptOnce } = await import('../coach/core/pipeline.js');
const { HTTP_PROVIDERS, validateBaseUrl, validateHeaders, isPrivateHost, phoneMayCall } = await import('../coach/core/providers.js');
const { modelSubstitute, _forgetThinkingRefusals } = await import('../coach/core/adapters/http.js');
const { SYSTEM_PROMPT } = await import('../coach/core/system-prompt.js');
const { REVIEW_SCHEMA, CREATE_SCHEMA } = await import('../coach/core/schemas.js');

/** A fetch that records what it was asked and answers from a script. Like the real one, it
 *  refuses an already-aborted signal without putting anything on the wire. */
function fakeFetch(answers) {
  const calls = [];
  const f = async (url, init) => {
    if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    calls.push({ url, method: init.method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    const a = typeof answers === 'function' ? answers(calls.length, url, init) : answers[Math.min(calls.length, answers.length) - 1];
    if (a instanceof Error) throw a;
    return { ok: a.status >= 200 && a.status < 300, status: a.status, text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body)) };
  };
  f.calls = calls;
  return f;
}
const ok = body => ({ status: 200, body });
const env = { ANTHROPIC_API_KEY: 'sk-ant-1', OPENAI_API_KEY: 'sk-oa-1', GEMINI_API_KEY: 'AIza-1', OPENAI_COMPAT_API_KEY: 'compat-1' };
const cfgCompat = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'http://ollama.lan:11434/' } } };
const ANSWER = '{"coach_contract":1,"nochange":true,"reading":"fine"}';

test('the four HTTP adapters spawn nothing and need no runtime', () => {
  for (const a of [anthropic, openai, gemini, compatible]) {
    assert.equal(a.spawns, false, a.id);
    assert.equal(a.needsRuntime, false, a.id);
    assert.ok(HTTP_PROVIDERS[a.id], `${a.id} is described in core/providers.js`);
  }
});

test('Anthropic: /v1/messages with the key in a header, the shared system prompt, and the text joined back', async () => {
  const f = fakeFetch([ok({ content: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }], stop_reason: 'end_turn' })]);
  const r = await anthropic.invoke({ cfg: {}, prompt: 'P', env, model: null, fetch: f });
  assert.equal(r.code, 0);
  assert.equal(r.text, '{"a":1}');
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(c.headers['x-api-key'], 'sk-ant-1');
  assert.equal(c.headers['anthropic-version'], '2023-06-01');
  assert.equal(c.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(c.body.model, HTTP_PROVIDERS.anthropic.defaultModel);
  assert.equal(c.body.system, SYSTEM_PROMPT);
  assert.deepEqual(c.body.messages, [{ role: 'user', content: 'P' }]);
  assert.ok(c.body.max_tokens >= 8000);
  assert.ok(!c.url.includes('sk-ant'), 'the key is never in the URL');
});

test('OpenAI: chat completions in JSON mode, bearer auth, max_completion_tokens', async () => {
  const f = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  const r = await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', fetch: f });
  assert.equal(r.code, 0);
  assert.equal(r.text, ANSWER);
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer sk-oa-1');
  assert.equal(c.body.model, 'gpt-x');
  assert.deepEqual(c.body.response_format, { type: 'json_object' });
  assert.equal(c.body.messages[0].role, 'system');
  assert.equal(c.body.messages[0].content, SYSTEM_PROMPT);
  assert.equal(c.body.messages[1].content, 'P');
  assert.ok('max_completion_tokens' in c.body && !('max_tokens' in c.body));
});

test('Gemini: streamGenerateContent with the key as a header — never ?key= — and JSON output requested', async () => {
  const f = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })]);
  const r = await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-z', fetch: f });
  assert.equal(r.code, 0);
  assert.equal(r.text, ANSWER);
  const c = f.calls[0];
  assert.equal(c.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-z:streamGenerateContent?alt=sse');
  assert.equal(c.headers['x-goog-api-key'], 'AIza-1');
  assert.ok(!c.url.includes('key='), 'the key is never a query parameter');
  assert.equal(c.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(c.body.systemInstruction.parts[0].text, SYSTEM_PROMPT);
  assert.equal(c.body.contents[0].parts[0].text, 'P');
});

test('Gemini: a schema its subset can express travels as responseSchema, minus the keywords it 400s on', async () => {
  const f = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })]);
  const r = await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-z', schema: CREATE_SCHEMA, fetch: f });
  assert.equal(r.code, 0);
  const gen = f.calls[0].body.generationConfig;
  assert.ok(gen.responseSchema, 'the create shape is expressible in Gemini\'s subset');
  assert.equal(gen.responseSchema.properties.week.required.length, 7);
  // The measured 400: `Unknown name "maxItems" at generation_config.response_schema…`.
  assert.equal(JSON.stringify(f.calls[0].body).includes('maxItems'), false);
  assert.equal(JSON.stringify(f.calls[0].body).includes('additionalProperties'), false);
});

test('Gemini: a schema it cannot express (review\'s union types) is not sent at all', async () => {
  const f = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })]);
  await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-z', schema: REVIEW_SCHEMA, fetch: f });
  const gen = f.calls[0].body.generationConfig;
  assert.equal('responseSchema' in gen, false);
  assert.equal(gen.responseMimeType, 'application/json');
});

test('OpenAI: the schema goes out exactly as schemas.js states it — the Gemini copy is Gemini\'s only', async () => {
  const f = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', schema: CREATE_SCHEMA, fetch: f });
  const sent = f.calls[0].body.response_format.json_schema.schema;
  assert.equal(sent.properties.routines.maxItems, 7);
  assert.equal(sent.properties.week.additionalProperties, false);
  assert.equal(sent.properties.week.required.length, 7);
});

test('compatible: the configured base URL, max_tokens, and no Authorization header when there is no key', async () => {
  const f = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'llama3', fetch: f });
  assert.equal(r.code, 0);
  const c = f.calls[0];
  assert.equal(c.url, 'http://ollama.lan:11434/v1/chat/completions');
  assert.equal(c.headers.authorization, undefined);
  assert.ok('max_tokens' in c.body && !('max_completion_tokens' in c.body));

  // …and with a key, it is sent.
  const g = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env, model: 'llama3', fetch: g });
  assert.equal(g.calls[0].headers.authorization, 'Bearer compat-1');
});

test('compatible: a base that already names its API version is used as the full prefix (#437)', async () => {
  const answer = ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] });
  const at = baseUrl => ({ provider: 'compatible', providerOptions: { compatible: { baseUrl } } });
  const cases = [
    // Zhipu GLM serves Chat Completions only under v4; there is no /v1 alias.
    ['https://open.bigmodel.cn/api/coding/paas/v4', 'https://open.bigmodel.cn/api/coding/paas/v4'],
    // OpenRouter, Groq and most gateways document their base with /v1 on it.
    ['https://openrouter.ai/api/v1', 'https://openrouter.ai/api/v1'],
    // Gemini's OpenAI-compatible endpoint has its version mid-path.
    ['https://generativelanguage.googleapis.com/v1beta/openai/', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    // A bare host keeps getting /v1, as before.
    ['http://ollama.lan:11434', 'http://ollama.lan:11434/v1'],
    // A version-looking word that is not a version segment is left alone.
    ['http://gw.lan/v2ray', 'http://gw.lan/v2ray/v1']
  ];
  for (const [base, prefix] of cases) {
    const f = fakeFetch([answer]);
    await compatible.invoke({ cfg: at(base), prompt: 'P', env: {}, model: 'm', fetch: f });
    assert.equal(f.calls[0].url, prefix + '/chat/completions', base);
    const m = fakeFetch([ok({ data: [] })]);
    await compatible.models(at(base), {}, { fetch: m });
    assert.equal(m.calls[0].url, prefix + '/models', base);
  }
});

test('compatible: a mount whose API has no version segment is reached on the 404 fallback and remembered (#508)', async () => {
  // The issue's repro: an OpenAI-shaped mount (Open WebUI's /openai) that 404s anything with /v1.
  const { createServer } = await import('node:http');
  const hits = [];
  const server = createServer((req, res) => {
    const url = req.url.split('?')[0];
    hits.push(req.method + ' ' + url);
    const send = (status, o) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url === '/openai/models') return send(200, { object: 'list', data: [{ id: 'a-local-model', object: 'model' }] });
    if (url === '/openai/chat/completions' && req.method === 'POST') {
      req.resume();
      return req.on('end', () => send(200, { object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: ANSWER }, finish_reason: 'stop' }] }));
    }
    req.resume();
    return send(404, { detail: 'Not Found' });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/openai`;
    const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: validateBaseUrl(base).value } } };
    const m = await compatible.models(cfg, env);
    assert.deepEqual(m, { ok: true, models: ['a-local-model'] });
    const r = await compatible.invoke({ cfg, env, model: 'a-local-model', prompt: 'ping', maxTokens: 64 });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.text, ANSWER);
    // The first call of all tried /v1, every later one went straight to the form that answered.
    assert.deepEqual(hits, ['GET /openai/v1/models', 'GET /openai/models', 'POST /openai/chat/completions']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

// #520 (Bortlesboat): a busy versionless endpoint (503) after the /v1 404 was turned back into the
// 404, so the call ended as "not found" instead of retrying.
test('compatible: a 503 from the versionless form is retried, not reported as the first 404 (#520)', async () => {
  const f = fakeFetch(n => (n % 2 === 1 ? { status: 404, body: '404 page not found' }
    : n === 2 ? { status: 503, body: { error: { message: 'busy' } } }
      : ok({ object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: ANSWER }, finish_reason: 'stop' }] })));
  // Its own base: the form that answered is remembered per base.
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'http://busy.lan:8080/' } } };
  const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.text, ANSWER);
});

test('compatible: the 404 fallback keeps the first error when neither form answers, and never touches other providers (#508)', async () => {
  // Ollama answers an unknown model with a 404 of its own; that message must survive the retry.
  const f = fakeFetch(n => (n === 1
    ? { status: 404, body: { error: { message: 'model "nope" not found, try pulling it first' } } }
    : { status: 404, body: '404 page not found' }));
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'nope', fetch: f });
  assert.deepEqual(f.calls.slice(0, 2).map(c => c.url), ['http://ollama.lan:11434/v1/chat/completions', 'http://ollama.lan:11434/chat/completions']);
  assert.equal(r.code, 1);
  // (then the model fallback asks for the list, which this endpoint cannot give: #758)
  assert.match(r.stderr, /^404 the model "nope" is not available to this key: model "nope" not found/);
  // …and a failed fallback teaches nothing: the next request still starts at /v1.
  const g = fakeFetch([ok({ data: [] })]);
  await compatible.models(cfgCompat, {}, { fetch: g });
  assert.equal(g.calls[0].url, 'http://ollama.lan:11434/v1/models');

  // A base that carries its version has only one form, so a 404 there is final.
  const v = fakeFetch([{ status: 404, body: { error: 'nope' } }]);
  await compatible.invoke({ cfg: { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://openrouter.ai/api/v1' } } }, prompt: 'P', env: {}, model: 'm', fetch: v });
  assert.equal(v.calls.length, 1);

  // OpenAI itself always lives at /v1; a 404 there is a real answer, not a missing prefix.
  const o = fakeFetch([{ status: 404, body: { error: { message: 'The model `x` does not exist' } } }]);
  const ro = await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'x', fetch: o });
  assert.ok(o.calls.every(c => c.url.startsWith('https://api.openai.com/v1/')), 'never the bare form');
  assert.match(ro.stderr, /^404 the model "x" is not available to this key \(and neither is "gpt-[^"]+"\): The model/);
});

test('compatible: no endpoint configured, or no model chosen, is a clean failure rather than a request', async () => {
  const f = fakeFetch([]);
  const none = await compatible.invoke({ cfg: {}, prompt: 'P', env: {}, model: 'x', fetch: f });
  assert.equal(none.spawnError, true);
  const noModel = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: null, fetch: f });
  assert.equal(noModel.code, 1);
  assert.match(noModel.stderr, /no model/);
  assert.equal(f.calls.length, 0);
});

test('compatible: a server that rejects JSON mode gets the same request once more without it', async () => {
  const f = fakeFetch(n => n === 1
    ? { status: 400, body: { error: { message: 'response_format is not supported' } } }
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'llama3', fetch: f });
  assert.equal(r.code, 0);
  assert.equal(f.calls.length, 2);
  assert.ok('response_format' in f.calls[0].body);
  assert.ok(!('response_format' in f.calls[1].body));
});

// OpenRouter in front of Gemini, as it really answers a schema Gemini cannot serve: the
// provider's words are only in metadata.raw (JSON in a string), the outer message is generic.
const openRouterWrapped = providerMessage => ({
  status: 400,
  body: { error: { message: 'Provider returned error', code: 400, metadata: {
    raw: JSON.stringify({ error: { code: 400, message: providerMessage, status: 'INVALID_ARGUMENT' } }),
    provider_name: 'Google AI Studio'
  } } }
});

test('compatible: a schema the provider cannot serve, wrapped by OpenRouter, is retried once in plain JSON mode', async () => {
  const f = fakeFetch(n => n === 1
    ? openRouterWrapped('The specified schema produces a constraint that has too many states for serving.')
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const schema = { type: 'object', properties: { coach_contract: { type: 'integer' } } };
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', schema, env: {}, model: 'google/gemini-2.5-flash-lite', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].body.response_format.type, 'json_schema');
  assert.deepEqual(f.calls[1].body.response_format, { type: 'json_object' });
});

// MiniMax's chat endpoint refuses a schema with a union type (["number","string"]) without ever
// saying "schema": the only words are "invalid params" and a type mismatch at some offset.
test('compatible: MiniMax refusing a union type in the schema is retried once in plain JSON mode', async () => {
  const f = fakeFetch(n => n === 1
    ? { status: 400, body: { error: { message: 'invalid params, Mismatch type string with value array "at index 19932: mismatched type with value"' } } }
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const schema = { type: 'object', properties: { after: { type: ['number', 'string'] } } };
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', schema, env: {}, model: 'MiniMax-M2', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].body.response_format.type, 'json_schema');
  assert.deepEqual(f.calls[1].body.response_format, { type: 'json_object' });
});

// openrouter/auto can land on a provider that caps a strict schema's optional fields (Discord,
// 12-2026): "too many optional parameters (26), limit 24". The Coach then answers in JSON mode.
test('compatible: a cap on optional schema parameters is retried in plain JSON mode', async () => {
  const f = fakeFetch(n => n === 1
    ? { status: 400, body: { error: { message: 'too many optional parameters (26), limit 24' } } }
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const schema = { type: 'object', properties: { a: { type: 'string' } } };
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', schema, env: {}, model: 'openrouter/auto-optional', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].body.response_format.type, 'json_schema');
  assert.deepEqual(f.calls[1].body.response_format, { type: 'json_object' });
});

test('compatible: an "invalid params" 400 that is not a type mismatch keeps the JSON mode', async () => {
  const f = fakeFetch(n => n === 1
    ? { status: 400, body: { error: { message: 'invalid params, temperature out of range' } } }
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const schema = { type: 'object', properties: { a: { type: 'string' } } };
  // Another model name: what the test above learnt for MiniMax-M2 is remembered per model.
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', schema, env: {}, model: 'MiniMax-M2-temp', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  // The temperature rung of the compatibility ladder, not the JSON-mode one.
  assert.equal(f.calls[1].body.response_format.type, 'json_schema');
  assert.ok(!('temperature' in f.calls[1].body));
});

test('a provider error wrapped by OpenRouter reaches stderr in the provider’s own words', async () => {
  const f = fakeFetch([openRouterWrapped('Request contains an invalid argument: temperature out of range.')]);
  const r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f });
  assert.equal(r.code, 1);
  assert.equal(f.calls.length, 1, 'not a JSON-mode problem, so no second request');
  assert.ok(r.stderr.includes('Provider returned error'), r.stderr);
  assert.ok(r.stderr.includes('temperature out of range'), r.stderr);
});

test('a wrapped provider error that mentions tokens is still "provider", not "auth"', async () => {
  const f = fakeFetch([openRouterWrapped('The input token count exceeds the maximum number of tokens allowed.')]);
  const payload = { plan: { routines: [], week: {} } };
  const cls = await attemptOnce({ adapter: openai, cfg: {}, kind: 'review', payload, invokeOpts: { env, fetch: f } }, null);
  assert.equal(cls.errorClass, 'provider', cls.detail);
  assert.ok(cls.detail.includes('token count'), cls.detail);
});

test('a wrapped provider error whose raw text is not JSON is passed through as it is', async () => {
  const f = fakeFetch([{ status: 400, body: { error: { message: 'Provider returned error', metadata: { raw: 'upstream said no' } } } }]);
  const r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f });
  assert.ok(r.stderr.includes('upstream said no'), r.stderr);
});

test('a validator that rejects the flat schema on additionalProperties gets one strict copy of the same request (#701)', async () => {
  const f = fakeFetch(n => n === 1
    ? { status: 400, body: { error: { type: 'invalid_request_error', message: "output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false" } } }
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'anthropic/claude-haiku', schema: REVIEW_SCHEMA, fetch: f });
  assert.equal(r.code, 0);
  assert.equal(f.calls.length, 2);
  const first = f.calls[0].body.response_format.json_schema.schema;
  const second = f.calls[1].body.response_format.json_schema.schema;
  // the strict copy says what the validator asked for, at every level it walks
  assert.equal(first.additionalProperties, undefined);
  assert.equal(second.additionalProperties, false);
  assert.equal(second.properties.evidence.additionalProperties, false);
  assert.equal(second.properties.changes.items.additionalProperties, false);
  assert.equal(second.properties.changes.items.properties.target.additionalProperties, false);
  // union types that can be an object say it too, so the walker has no gap to trip on
  assert.equal(second.properties.changes.items.properties.before.additionalProperties, false);
  // nothing else about the request moved — the added marker is the only difference at
  // the top level — and the flat schema the grammar converters need is still the one
  // stored in schemas.js
  assert.deepEqual(Object.keys(second), [...Object.keys(first), 'additionalProperties']);
  assert.equal(second.type, first.type);
  assert.deepEqual(second.required, first.required);
  assert.deepEqual(Object.keys(second.properties), Object.keys(first.properties));
  assert.equal(f.calls[1].body.model, f.calls[0].body.model);
  assert.deepEqual(f.calls[1].body.messages, f.calls[0].body.messages);
  assert.equal(REVIEW_SCHEMA.additionalProperties, undefined);
  assert.equal(REVIEW_SCHEMA.properties.evidence.additionalProperties, undefined);
});

test('a validator that rejects the strict copy as well still falls back to plain JSON mode', async () => {
  const f = fakeFetch(n => n === 1
    ? { status: 400, body: { error: { message: "output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false" } } }
    : n === 2
      ? { status: 400, body: { error: { message: 'response_format is not supported' } } }
      : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  // Its own endpoint: the test above taught cfgCompat that this model wants the strict copy,
  // and the adapter remembers that (#804).
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'http://strict-too.lan:11434' } } };
  const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'anthropic/claude-haiku', schema: REVIEW_SCHEMA, fetch: f });
  assert.equal(r.code, 0);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[0].body.response_format.type, 'json_schema');
  assert.equal(f.calls[1].body.response_format.type, 'json_schema');
  assert.equal(f.calls[1].body.response_format.json_schema.schema.additionalProperties, false);
  assert.deepEqual(f.calls[2].body.response_format, { type: 'json_object' });
});

test('an additionalProperties complaint about a request with no schema never invents a strict schema', async () => {
  const f = fakeFetch([{ status: 400, body: { error: { message: "output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false" } } }]);
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'anthropic/claude-haiku', fetch: f });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^400 /);
  // the plain-JSON fallback may still drop JSON mode once; a json_schema never goes out
  assert.ok(f.calls.every(c => !c.body.response_format || c.body.response_format.type !== 'json_schema'));
  assert.ok(f.calls.length <= 2);
});

// Gemini as it answers a key made after a model was retired for new users (#758).
const GEMINI_GONE = { status: 404, body: { error: { code: 404, status: 'NOT_FOUND', message: 'This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3.1-pro-preview for the latest features and improvements.' } } };
const geminiList = names => ok({ models: names.map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
const geminiAnswer = ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] });
const geminiAt = host => ({ provider: 'gemini', providerOptions: { gemini: { baseUrl: `https://${host}` } } });

test('Gemini: the default is a current model, not one Google refuses new keys (#758)', () => {
  assert.doesNotMatch(HTTP_PROVIDERS.gemini.defaultModel, /^gemini-(1|2)\./);
});

test('a model the key cannot use is swapped once for the provider default it lists, and remembered (#758)', async () => {
  const cfg = geminiAt('g1.test');
  const f = fakeFetch((n, url) => url.includes('/models?') ? geminiList(['gemini-2.5-pro', 'gemini-embedding-001', HTTP_PROVIDERS.gemini.defaultModel])
    : url.includes('gemini-2.5-pro') ? GEMINI_GONE : geminiAnswer);
  const r = await gemini.invoke({ cfg, prompt: 'P', env, model: 'gemini-2.5-pro', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.model, HTTP_PROVIDERS.gemini.defaultModel);
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls[2].url.includes(`/models/${HTTP_PROVIDERS.gemini.defaultModel}:streamGenerateContent`), f.calls[2].url);
  assert.equal(modelSubstitute('gemini', cfg, 'gemini-2.5-pro'), HTTP_PROVIDERS.gemini.defaultModel);
  // the repair round and the next job go straight to the model that answered
  const g = fakeFetch(() => geminiAnswer);
  const again = await gemini.invoke({ cfg, prompt: 'P', env, model: 'gemini-2.5-pro', fetch: g });
  assert.equal(again.code, 0);
  assert.equal(g.calls.length, 1);
  assert.ok(g.calls[0].url.includes(HTTP_PROVIDERS.gemini.defaultModel));
});

test('without the default in the list, the newest plain Flash the key lists is the one tried (#758)', async () => {
  const f = fakeFetch((n, url) => url.includes('/models?')
    ? geminiList(['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.1-pro-preview', 'gemini-3.6-flash', 'gemini-3.8-flash-tts', 'gemini-3.5-flash-lite'])
    : url.includes('gemini-2.5-pro') ? GEMINI_GONE : geminiAnswer);
  const r = await gemini.invoke({ cfg: geminiAt('g2.test'), prompt: 'P', env, model: 'gemini-2.5-pro', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.model, 'gemini-3.6-flash');
});

test('when no other model works either, the error names the model and says where to change it (#758)', async () => {
  const f = fakeFetch((n, url) => url.includes('/models?') ? geminiList(['gemini-2.5-pro', 'gemini-embedding-001']) : GEMINI_GONE);
  const r = await gemini.invoke({ cfg: geminiAt('g3.test'), prompt: 'P', env, model: 'gemini-2.5-pro', fetch: f });
  assert.equal(r.code, 1);
  assert.equal(f.calls.length, 2, 'the list had nothing else to try, so no second job request');
  assert.match(r.stderr, /^404 the model "gemini-2\.5-pro" is not available to this key: This model models\/gemini-2\.5-pro is no longer available/);
  assert.match(r.stderr, /Coach settings/);
  const payload = { plan: { routines: [], week: {} } };
  const cls = await attemptOnce({ adapter: gemini, cfg: geminiAt('g3.test'), kind: 'review', payload, model: 'gemini-2.5-pro', invokeOpts: { env, fetch: f } }, null);
  assert.equal(cls.errorClass, 'provider');
});

test('the swap is one try: a substitute that is refused as well ends the job, naming it (#758)', async () => {
  const f = fakeFetch((n, url) => url.endsWith('/v1/models') ? ok({ data: [{ id: 'claude-old' }, { id: 'claude-older' }] })
    : { status: 404, body: { type: 'error', error: { type: 'not_found_error', message: 'model: whatever' } } });
  const r = await anthropic.invoke({ cfg: { providerOptions: { anthropic: { baseUrl: 'https://a1.test' } } }, prompt: 'P', env, model: 'claude-old', fetch: f });
  assert.equal(r.code, 1);
  const posts = f.calls.filter(c => c.method === 'POST');
  assert.deepEqual(posts.map(c => c.body.model), ['claude-old', 'claude-older']);
  assert.match(r.stderr, /^404 the model "claude-old" is not available to this key \(and neither is "claude-older"\)/);
});

test('a 400 that names an unknown model (OpenRouter) is a model problem too; other 400s are not (#758)', async () => {
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://openrouter.test/api/v1' } } };
  const f = fakeFetch((n, url, init) => init.method === 'GET' ? ok({ data: [{ id: 'anthropic/claude-x' }, { id: 'google/gemini-3.8-flash' }, { id: 'openai/gpt-x' }] })
    : JSON.parse(init.body).model === 'google/gemini-2.5-pro' ? { status: 400, body: { error: { message: 'google/gemini-2.5-pro is not a valid model ID' } } }
      : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'google/gemini-2.5-pro', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.model, 'google/gemini-3.8-flash', 'the same vendor as the refused name');
  const h = fakeFetch([{ status: 400, body: { error: { message: 'temperature must be between 0 and 2' } } }]);
  const rh = await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', fetch: h });
  assert.equal(h.calls.length, 1);
  assert.match(rh.stderr, /^400 temperature/);
});

test('a missing key is "missing", like an absent CLI — no request is made', async () => {
  const f = fakeFetch([]);
  const r = await anthropic.invoke({ cfg: {}, prompt: 'P', env: {}, fetch: f });
  assert.equal(r.spawnError, true);
  assert.equal(f.calls.length, 0);
  const cls = await attemptOnce({ adapter: anthropic, cfg: {}, kind: 'review', payload: { plan: { routines: [], week: {} } }, invokeOpts: { env: {}, fetch: f } }, null);
  assert.equal(cls.errorClass, 'missing');
});

test('a failed status reaches the pipeline as its class: auth, quota or outage', async () => {
  const payload = { plan: { routines: [], week: {} } };
  for (const [status, expect] of [[401, 'auth'], [403, 'auth'], [429, 'quota'], [500, 'outage'], [503, 'outage']]) {
    const f = fakeFetch([{ status, body: { error: { message: 'nope' } } }]);
    const r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f, retryDelayMs: 0 });
    assert.equal(r.code, 1);
    assert.ok(r.stderr.startsWith(String(status)), `stderr starts with the status: ${r.stderr}`);
    const cls = await attemptOnce({ adapter: openai, cfg: {}, kind: 'review', payload, invokeOpts: { env, fetch: f, retryDelayMs: 0 } }, null);
    assert.equal(cls.errorClass, expect, `${status} → ${expect}`);
  }
});

test('a transient status (429, 5xx, 529) is retried twice with the same request, then given up on', async () => {
  const ok200 = ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] });
  // Overloaded once, then fine: the job succeeds and the caller never hears about it.
  let f = fakeFetch([{ status: 529, body: { error: { message: 'overloaded' } } }, ok200]);
  let r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f, retryDelayMs: 0 });
  assert.equal(r.code, 0);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[0].body, f.calls[1].body, 'the retry is the identical request');
  // Overloaded three times: two retries, then the status is the failure.
  f = fakeFetch([{ status: 503, body: { error: { message: 'busy' } } }]);
  r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f, retryDelayMs: 0 });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.startsWith('503'));
  assert.equal(f.calls.length, 3);
  // A 400 means the request is wrong; asking again would be asking the same wrong thing.
  f = fakeFetch([{ status: 400, body: { error: { message: 'bad model' } } }]);
  r = await anthropic.invoke({ cfg: {}, prompt: 'P', env, fetch: f, retryDelayMs: 0 });
  assert.equal(r.code, 1);
  assert.equal(f.calls.length, 1);
});

test('an abort that lands during a retry pause sends nothing more and ends as a timeout', async () => {
  // A forget mid-backoff: the payload must not go out a second time, and the job must drain
  // now rather than wait for the next attempt to time out.
  const ac = new AbortController();
  const f = fakeFetch([{ status: 429, body: { error: { message: 'slow down' } } }]);
  const p = openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f, signal: ac.signal, retryDelayMs: 10000 });
  await new Promise(r => setTimeout(r, 20));      // the first 429 is back and the pause has begun
  ac.abort();
  const r = await p;
  assert.equal(f.calls.length, 1, 'the payload is not sent again');
  assert.equal(r.timedOut, true);
});

test('a body that is not JSON on an error yields its status, never the body itself', async () => {
  const f = fakeFetch([{ status: 502, body: '<html>bad gateway</html>' }]);
  const r = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: f });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^502 \(the endpoint sent no error message\)$/);
  // The model list too: an admin pointing a compatible endpoint at a page inside the network
  // learns the status, not the page.
  const g = fakeFetch([{ status: 403, body: 'router admin: secret-ssid' }, { status: 403, body: 'router admin: secret-ssid' }]);
  const m = await compatible.models(cfgCompat, {}, { fetch: g });
  assert.equal(m.ok, false);
  assert.doesNotMatch(m.error, /secret/);
});

test('an answer cut off at the output limit fails as "provider", not as a half-parsed proposal', async () => {
  const cases = [
    [anthropic, ok({ content: [{ type: 'text', text: '{"coach_contract":1,"changes":[' }], stop_reason: 'max_tokens' })],
    [openai, ok({ choices: [{ message: { content: '{"coach_contract":1,"changes":[' }, finish_reason: 'length' }] })],
    [gemini, ok({ candidates: [{ content: { parts: [{ text: '{"coach_contract":1,' }] }, finishReason: 'MAX_TOKENS' }] })]
  ];
  for (const [adapter, answer] of cases) {
    const f = fakeFetch([answer]);
    const r = await adapter.invoke({ cfg: {}, prompt: 'P', env, model: 'm', fetch: f });
    assert.equal(r.code, 1, adapter.id);
    assert.match(r.stderr, /cut off/, adapter.id);
    const cls = await attemptOnce({ adapter, cfg: {}, kind: 'review', payload: { plan: { routines: [], week: {} } }, invokeOpts: { env, fetch: f } }, null);
    assert.equal(cls.errorClass, 'provider', adapter.id);
    assert.equal(cls.repairable, undefined, 'the repair round is not spent on a truncated answer');
  }
});

test('a refusal, and a Gemini safety stop, are provider errors with the reason in stderr', async () => {
  const a = fakeFetch([ok({ content: [], stop_reason: 'refusal', stop_details: { explanation: 'policy' } })]);
  const ra = await anthropic.invoke({ cfg: {}, prompt: 'P', env, fetch: a });
  assert.equal(ra.code, 1); assert.match(ra.stderr, /declined.*policy/);
  const g = fakeFetch([ok({ candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] })]);
  const rg = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: g });
  assert.equal(rg.code, 1); assert.match(rg.stderr, /SAFETY/);
  const b = fakeFetch([ok({ promptFeedback: { blockReason: 'OTHER' } })]);
  const rb = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: b });
  assert.equal(rb.code, 1); assert.match(rb.stderr, /blocked: OTHER/);
});

test('a fetch that throws names the host; an abort is a timeout', async () => {
  const boom = fakeFetch([Object.assign(new Error('ECONNREFUSED'), { name: 'TypeError' })]);
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'm', fetch: boom });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /could not reach ollama\.lan:11434/);

  // A fetch that only settles when the signal aborts — what a hung server looks like.
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const t = await openai.invoke({ cfg: {}, prompt: 'P', env, timeoutMs: 20, fetch: hang });
  assert.equal(t.timedOut, true);
  const cls = await attemptOnce({ adapter: openai, cfg: {}, kind: 'review', payload: { plan: { routines: [], week: {} } }, timeoutMs: 20, invokeOpts: { env, fetch: hang } }, null);
  assert.equal(cls.errorClass, 'timeout');
});

test('models(): each list shape is read, sorted, and Gemini is filtered to generateContent', async () => {
  const oa = fakeFetch([ok({ data: [{ id: 'gpt-b' }, { id: 'gpt-a' }] })]);
  assert.deepEqual((await openai.models({}, env, { fetch: oa })).models, ['gpt-a', 'gpt-b']);
  assert.equal(oa.calls[0].url, 'https://api.openai.com/v1/models');
  assert.equal(oa.calls[0].method, 'GET');

  const an = fakeFetch([ok({ data: [{ id: 'claude-z' }, { id: 'claude-a' }] })]);
  assert.deepEqual((await anthropic.models({}, env, { fetch: an })).models, ['claude-a', 'claude-z']);
  assert.equal(an.calls[0].headers['anthropic-version'], '2023-06-01');

  const ge = fakeFetch([ok({ models: [
    { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/embedding-1', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] }
  ] })]);
  assert.deepEqual((await gemini.models({}, env, { fetch: ge })).models, ['gemini-a', 'gemini-b']);
  assert.ok(ge.calls[0].url.startsWith('https://generativelanguage.googleapis.com/v1beta/models'));

  const bad = fakeFetch([{ status: 401, body: { error: { message: 'bad key' } } }]);
  const r = await openai.models({}, env, { fetch: bad });
  assert.equal(r.ok, false);
  assert.match(r.error, /^401 bad key/);
});

test('check(): without a key the runtime is ready and the key is what is missing; with one it lists models', async () => {
  const none = await anthropic.check({}, {}, { fetch: fakeFetch([]) });
  assert.equal(none.ok, true);
  assert.equal(none.needsKey, true);
  const f = fakeFetch([ok({ data: [{ id: 'claude-a' }] })]);
  const some = await anthropic.check({}, env, { fetch: f });
  assert.equal(some.ok, true);
  assert.match(some.version, /api\.anthropic\.com · 1 models/);
  const noBase = await compatible.check({}, {}, { fetch: fakeFetch([]) });
  assert.equal(noBase.ok, false);
});

test('check(): the Runtime line names the scheme the endpoint is really called with', async () => {
  const lan = await compatible.check(cfgCompat, env, { fetch: fakeFetch([ok({ data: [{ id: 'llama' }] })]) });
  assert.equal(lan.ok, true);
  assert.match(lan.version, /^HTTP · ollama\.lan:11434 · 1 models$/);
  const lanNoKey = await compatible.check(cfgCompat, {}, { fetch: fakeFetch([ok({ data: [] })]) });
  assert.match(lanNoKey.version, /^HTTP · /);
  const cloud = await anthropic.check({}, env, { fetch: fakeFetch([ok({ data: [{ id: 'claude-a' }] })]) });
  assert.match(cloud.version, /^HTTPS · api\.anthropic\.com/);
  const cloudNoKey = await openai.check({}, {}, { fetch: fakeFetch([]) });
  assert.match(cloudNoKey.version, /^HTTPS · api\.openai\.com$/);
});

test('validateBaseUrl: http(s) only, no credentials, no query, trailing slash dropped', () => {
  assert.deepEqual(validateBaseUrl('http://ollama.lan:11434/'), { ok: true, value: 'http://ollama.lan:11434' });
  assert.deepEqual(validateBaseUrl('  '), { ok: true, value: null });
  assert.equal(validateBaseUrl('ftp://x').ok, false);
  assert.equal(validateBaseUrl('http://user:pw@x').ok, false);
  assert.equal(validateBaseUrl('http://x/?key=1').ok, false);
  assert.equal(validateBaseUrl('not a url').ok, false);
});

test('validateBaseUrl: an Azure OpenAI Responses or deployment URL is answered with the v1 base to use (#869)', () => {
  const r = validateBaseUrl('https://res.openai.azure.com/openai/responses?api-version=2025-04-01-preview');
  assert.equal(r.ok, false);
  assert.match(r.error, /https:\/\/res\.openai\.azure\.com\/openai\/v1/);
  assert.equal(validateBaseUrl('https://res.openai.azure.com/openai/deployments/gpt/chat/completions?api-version=2024-10-21').ok, false);
  assert.equal(validateBaseUrl('https://res.openai.azure.com').ok, false);
  assert.deepEqual(validateBaseUrl('https://res.openai.azure.com/openai/v1/'), { ok: true, value: 'https://res.openai.azure.com/openai/v1' });
  // Anyone else's full endpoint path: the base only, please.
  assert.match(validateBaseUrl('https://gw.example/v1/chat/completions').error, /base URL only/);
});

test('isPrivateHost / phoneMayCall: http:// from the phone only to the home network (#913)', () => {
  for (const u of ['http://192.168.0.10:8080', 'http://10.1.2.3', 'http://172.20.0.1', 'http://100.88.1.2', 'http://nas.local', 'http://localhost:11434', 'http://[fd00::5]', 'http://[fe80::1]', 'http://ollama:11434']) assert.equal(phoneMayCall(u), true, u);
  for (const u of ['http://example.com', 'http://1.1.1.1', 'http://172.40.0.1', 'http://100.200.0.1', 'http://[2606:4700::1111]', 'http://ollama.example.com']) assert.equal(phoneMayCall(u), false, u);
  assert.equal(phoneMayCall('https://example.com'), true);
  assert.equal(isPrivateHost('[fd12:3456::1]'), true);
});

test('models(): OpenAI’s list is cut to what Chat Completions can use; a compatible endpoint is not filtered', async () => {
  const { isChatModel } = await import('../coach/core/adapters/openai.js');
  const all = ['gpt-5.6', 'gpt-5.6-mini', 'gpt-4o', 'o3', 'o4-mini', 'chatgpt-4o-latest',
    'gpt-4o-realtime-preview', 'gpt-4o-audio-preview', 'gpt-4o-mini-tts', 'gpt-4o-transcribe', 'whisper-1',
    'text-embedding-3-small', 'gpt-image-1', 'dall-e-3', 'omni-moderation-latest', 'gpt-4o-search-preview',
    'gpt-3.5-turbo-instruct', 'codex-mini-latest', 'computer-use-preview', 'o3-deep-research', 'o1-pro', 'gpt-5.6-pro', 'davinci-002'];
  assert.deepEqual(all.filter(isChatModel), ['gpt-5.6', 'gpt-5.6-mini', 'gpt-4o', 'o3', 'o4-mini', 'chatgpt-4o-latest']);
  const oa = fakeFetch([ok({ data: all.map(id => ({ id })) })]);
  assert.deepEqual((await openai.models({}, env, { fetch: oa })).models, ['chatgpt-4o-latest', 'gpt-4o', 'gpt-5.6', 'gpt-5.6-mini', 'o3', 'o4-mini']);
  const stub = fakeFetch([ok({ data: [{ id: 'model-b' }, { id: 'model-a' }] })]);
  assert.deepEqual((await openai.models({}, env, { fetch: stub })).models, ['model-a', 'model-b'], 'a list with no recognisable chat model is served whole');
  const { default: compatible } = await import('../coach/core/adapters/compatible.js');
  const co = fakeFetch([ok({ data: [{ id: 'qwen2.5:3b' }, { id: 'llama3.2' }] })]);
  assert.deepEqual((await compatible.models({ providerOptions: { compatible: { baseUrl: 'http://ollama:11434' } } }, {}, { fetch: co })).models, ['llama3.2', 'qwen2.5:3b']);
});

test('invoke sends the configured maxTokens override, and the adapter default when none is given', async () => {
  const { MAX_OUTPUT_TOKENS } = await import('../coach/core/adapters/http.js');

  // No override: every caller that configures nothing (the phone, warmup) still gets the default.
  const d = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'm', fetch: d });
  assert.equal(d.calls[0].body.max_tokens, MAX_OUTPUT_TOKENS);

  // An override, on each wire shape that carries the ceiling.
  const o = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', fetch: o, maxTokens: 48000 });
  assert.equal(o.calls[0].body.max_completion_tokens, 48000);

  const a = fakeFetch([ok({ content: [{ type: 'text', text: ANSWER }], stop_reason: 'end_turn' })]);
  await anthropic.invoke({ cfg: {}, prompt: 'P', env, fetch: a, maxTokens: 48000 });
  assert.equal(a.calls[0].body.max_tokens, 48000);

  const g = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })]);
  await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-z', fetch: g, maxTokens: 48000 });
  assert.equal(g.calls[0].body.generationConfig.maxOutputTokens, 48000);
});

test('compatible: configured extra headers ride on models, check and jobs — auth framing always wins', async () => {
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'http://ollama.lan:11434', headers: { 'x-opencode-session': 'sess-1' } } } };
  const m = fakeFetch([ok({ data: [] })]);
  await compatible.models(cfg, env, { fetch: m });
  assert.equal(m.calls[0].headers['x-opencode-session'], 'sess-1');
  assert.equal(m.calls[0].headers.authorization, 'Bearer compat-1');
  const j = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await compatible.invoke({ cfg, prompt: 'P', env, model: 'llama3', fetch: j });
  assert.equal(j.calls[0].headers['x-opencode-session'], 'sess-1');

  // A stored map from before a name was reserved must not override auth framing.
  const evil = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'http://x', headers: { authorization: 'Bearer evil', 'content-type': 'text/plain' } } } };
  const e = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await compatible.invoke({ cfg: evil, prompt: 'P', env, model: 'llama3', fetch: e });
  assert.equal(e.calls[0].headers.authorization, 'Bearer compat-1');
  assert.equal(e.calls[0].headers['content-type'], 'application/json');
});

test('validateHeaders: small maps pass, framing names and junk do not', () => {
  assert.deepEqual(validateHeaders(null).value, null);
  assert.deepEqual(validateHeaders({}).value, null);
  assert.deepEqual(validateHeaders({ 'X-Opencode-Session': ' abc ' }).value, { 'x-opencode-session': 'abc' });
  for (const bad of ['authorization', 'Content-Type', 'content-length', 'Host', 'cookie']) {
    assert.equal(validateHeaders({ [bad]: 'x' }).ok, false, bad);
  }
  assert.equal(validateHeaders({ 'not a name!': 'x' }).ok, false);
  assert.equal(validateHeaders({ a: '' }).ok, false);
  assert.equal(validateHeaders('x-opencode-session: abc').ok, false);
  assert.equal(validateHeaders([['a', 'b']]).ok, false);
  const many = {}; for (let i = 0; i < 9; i++) many['x-h-' + i] = 'v';
  assert.equal(validateHeaders(many).ok, false);
});

// #973: OpenRouter holds a slow non-streamed call open with whitespace, so a refusal from the
// model behind it arrives as "200 OK" with { error } and no choices. It is the 400 it names.
test('compatible: an error in a 200 body runs the fallbacks the status it names would', async () => {
  const f = fakeFetch(n => n === 1
    ? ok({ error: { message: 'Schema is too complex.', code: 400, metadata: { error_type: 'invalid_request' } } })
    : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const r = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', schema: CREATE_SCHEMA, env: {}, model: 'anthropic/claude-sonnet-973', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.calls[0].body.response_format.type, 'json_schema');
  assert.deepEqual(f.calls.at(-1).body.response_format, { type: 'json_object' });
});

test('an error in a 200 body with no code reads as a 502 in the provider’s own words', async () => {
  const f = fakeFetch([ok({ error: { message: 'upstream went away' } })]);
  const r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f, retryDelayMs: 0 });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^502 upstream went away/);
  assert.doesNotMatch(r.stderr, /no choices/);
});

test('a normal answer that happens to carry an error field next to its choices is still the answer', async () => {
  const f = fakeFetch([ok({ error: null, choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  const r = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: f });
  assert.equal(r.code, 0, r.stderr);
});

// #546 (jijichen) and #1035: a reasoning model can be silent for minutes, and a CDN's idle limit,
// a carrier NAT or a locked phone drops a connection that carries no bytes. Every request is a
// stream, so bytes keep flowing; the deltas are folded back into one answer.
const SSE_CHAT = ['data: {"choices":[{"delta":{"content":"{\\"coach_contract\\":1,"}}]}', 'data: {"choices":[{"delta":{"content":"\\"nochange\\":true,\\"reading\\":\\"fine\\"}"},"finish_reason":"stop"}]}', 'data: [DONE]', ''].join('\n\n');
test('compatible and OpenAI ask for a stream and fold the deltas back into one answer (#1035)', async () => {
  for (const [adapter, cfg] of [[compatible, { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://api.deepseek.test/' } } }], [openai, {}]]) {
    const bodies = [];
    const f = async (url, init) => {
      bodies.push({ body: JSON.parse(init.body), accept: init.headers.accept });
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }), text: async () => SSE_CHAT };
    };
    const r = await adapter.invoke({ cfg, prompt: 'P', env, model: 'deepseek-v4-pro', fetch: f });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.text, ANSWER);
    assert.equal(bodies[0].body.stream, true);
    assert.equal(bodies[0].accept, 'text/event-stream');
  }
});

test('a stream read chunk by chunk that breaks halfway says how much of the answer came (#1035)', async () => {
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://cut.test/' } } };
  const first = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"{\\"coach_contract\\":1,"}}]}\n\n');
  const f = async () => {
    let n = 0;
    return {
      ok: true, status: 200, headers: new Headers(),
      body: { getReader: () => ({ read: async () => { if (n++ === 0) return { done: false, value: first }; throw new TypeError('Software caused connection abort'); } }) },
      text: async () => { throw new Error('read through the reader'); }
    };
  };
  const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: f });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /dropped after 20 characters of the answer: Software caused connection abort/);
  const { classifyFailure } = await import('../coach/core/failure.js');
  assert.equal(classifyFailure({ text: r.stderr }), 'cutoff');
});

test('a connection that dies after a long wait is a dropped connection, not an unreachable host (#1035)', async () => {
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://slow.test/' } } };
  const real = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  try {
    const f = async () => { clock += 95_000; throw new TypeError('Software caused connection abort'); };
    const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: f });
    assert.match(r.stderr, /dropped while waiting for the answer \(after 95 s\)/);
    const { classifyFailure } = await import('../coach/core/failure.js');
    assert.equal(classifyFailure({ text: r.stderr }), 'cutoff');
    const quick = async () => { throw new TypeError('getaddrinfo ENOTFOUND slow.test'); };
    const q = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: quick });
    assert.match(q.stderr, /^could not reach slow\.test/);
    assert.equal(classifyFailure({ text: q.stderr }), 'unreachable');
  } finally { Date.now = real; }
});

test('compatible: an endpoint that refuses to stream goes back to one answer, remembered (#546)', async () => {
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://nostream.test/' } } };
  const bodies = [];
  const f = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.stream) return { ok: false, status: 400, headers: new Headers(), text: async () => JSON.stringify({ error: { message: 'stream is not supported' } }) };
    return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }) };
  };
  const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(bodies.map(b => !!b.stream), [true, false]);
  await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: f });
  assert.equal(bodies[2].stream, undefined);
});

test('Anthropic: the Messages stream is folded back into one message, citations and stop reason kept (#1035)', async () => {
  const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const sse = ev('message_start', { type: 'message_start', message: { id: 'm1', role: 'assistant', content: [] } })
    + ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"coach_contract":1,' } })
    + ev('ping', { type: 'ping' })
    + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url: 'https://example.org/a', title: 'A' } } })
    + ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '"nochange":true,"reading":"fine"}' } })
    + ev('content_block_stop', { type: 'content_block_stop', index: 0 })
    + ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } })
    + ev('message_stop', { type: 'message_stop' });
  const bodies = [];
  const f = async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, text: async () => sse }; };
  const r = await anthropic.invoke({ cfg: {}, prompt: 'P', env, fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.text, ANSWER);
  assert.equal(bodies[0].stream, true);
  assert.deepEqual(r.sources, [{ url: 'https://example.org/a', title: 'A' }]);
  // cut off at max_tokens is still a cut-off answer
  const cut = sse.replace('end_turn', 'max_tokens');
  const r2 = await anthropic.invoke({ cfg: {}, prompt: 'P', env, fetch: async () => ({ ok: true, status: 200, text: async () => cut }) });
  assert.equal(r2.code, 1);
  assert.match(r2.stderr, /cut off at the output limit/);
  // an error event after the 200 is the error it names
  const over = ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  const r3 = await anthropic.invoke({ cfg: {}, prompt: 'P', env, fetch: async () => ({ ok: true, status: 200, text: async () => over }), retryDelayMs: 0 });
  assert.equal(r3.code, 1);
  assert.match(r3.stderr, /Overloaded/);
});

test('Gemini: streamGenerateContent events are joined, thoughts left out, grounding kept (#1035)', async () => {
  const d = o => `data: ${JSON.stringify(o)}\r\n\r\n`;
  const sse = d({ candidates: [{ content: { parts: [{ text: 'thinking about it', thought: true }] } }] })
    + d({ candidates: [{ content: { parts: [{ text: '{"coach_contract":1,' }] } }] })
    + d({ candidates: [{ content: { parts: [{ text: '"nochange":true,"reading":"fine"}' }] }, finishReason: 'STOP', groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.org/g', title: 'G' } }] } }] });
  const r = await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-z', fetch: async () => ({ ok: true, status: 200, text: async () => sse }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.text, ANSWER);
  assert.deepEqual(r.sources, [{ url: 'https://example.org/g', title: 'G' }]);
});

test('sseEvents: blank-line events, several data lines, comments, [DONE] and servers that skip the blank line', async () => {
  const { sseEvents } = await import('../coach/core/adapters/http.js');
  assert.deepEqual(sseEvents(': keep-alive\n\nevent: a\ndata: {"x":\ndata: 1}\n\ndata: [DONE]\n\n').map(e => [e.event, e.data]), [['a', { x: 1 }]]);
  assert.deepEqual(sseEvents('data: {"a":1}\ndata: {"b":2}\n').map(e => e.data), [{ a: 1 }, { b: 2 }]);
});

test('Open WebUI: a 405 for the versioned path tries the bare one, and SPA HTML is named as a wrong base URL (#1035)', async () => {
  const cfg = { provider: 'compatible', providerOptions: { compatible: { baseUrl: 'https://webui.test/openai' } } };
  const f = fakeFetch((n, url) => (url.includes('/v1/') ? { status: 405, body: 'Method Not Allowed' } : ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })));
  const r = await compatible.invoke({ cfg, prompt: 'P', env: {}, model: 'm', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.calls.at(-1).url, 'https://webui.test/openai/chat/completions');
  const html = fakeFetch([{ status: 200, body: '<!doctype html><html><body>app</body></html>' }]);
  const m = await compatible.models({ providerOptions: { compatible: { baseUrl: 'https://webui2.test' } } }, {}, { fetch: html });
  assert.equal(m.ok, false);
  assert.match(m.error, /web page, not a model list/);
});

test('OpenRouter: its own base, attribution headers, the web plugin only when asked, prices from the listing', async () => {
  const openrouter = (await import('../coach/core/adapters/openrouter.js')).default;
  const f = fakeFetch([ok({ choices: [{ message: { content: ANSWER, annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.org/p', title: 'P' } }] }, finish_reason: 'stop' }] })]);
  const r = await openrouter.invoke({ cfg: {}, prompt: 'P', env: { OPENROUTER_API_KEY: 'sk-or-v1-x' }, fetch: f, web: true });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.sources, [{ url: 'https://example.org/p', title: 'P' }]);
  const c = f.calls[0];
  assert.equal(c.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer sk-or-v1-x');
  assert.equal(c.headers['x-title'], 'openGym');
  assert.equal(c.body.model, 'openrouter/auto');
  assert.deepEqual(c.body.plugins, [{ id: 'web', max_results: 5 }]);
  const g = fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]);
  await openrouter.invoke({ cfg: {}, prompt: 'P', env: { OPENROUTER_API_KEY: 'k' }, fetch: g });
  assert.equal(g.calls[0].body.plugins, undefined, 'no web plugin unless research is on');
  const l = fakeFetch([ok({ data: [{ id: 'a/b', pricing: { prompt: '0.000001', completion: '0.000002' } }] })]);
  const m = await openrouter.models({}, { OPENROUTER_API_KEY: 'k' }, { fetch: l });
  assert.deepEqual(m.prices, { 'a/b': { prompt: 0.000001, completion: 0.000002 } });
});

test('web research: Anthropic gets the web search tool, Gemini Google Search without a JSON mime type, OpenAI the Responses API', async () => {
  const fa = fakeFetch([ok({ content: [{ type: 'text', text: ANSWER, citations: [{ url: 'https://e.org/1', title: 'One' }] }], stop_reason: 'end_turn' })]);
  const ra = await anthropic.invoke({ cfg: {}, prompt: 'P', env, model: 'claude-sonnet-5-5', fetch: fa, web: true });
  assert.equal(ra.code, 0, ra.stderr);
  assert.deepEqual(fa.calls[0].body.tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }]);
  assert.deepEqual(ra.sources, [{ url: 'https://e.org/1', title: 'One' }]);
  const { webSearchToolFor } = await import('../coach/core/adapters/anthropic.js');
  assert.equal(webSearchToolFor('claude-haiku-4-5'), 'web_search_20250305');
  assert.equal(webSearchToolFor('claude-opus-4-6'), 'web_search_20260209');
  const fg = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })]);
  await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-z', schema: CREATE_SCHEMA, fetch: fg, web: true });
  assert.deepEqual(fg.calls[0].body.tools, [{ google_search: {} }]);
  assert.equal(fg.calls[0].body.generationConfig.responseMimeType, undefined);
  assert.equal(fg.calls[0].body.generationConfig.responseSchema, undefined);
  const fo = fakeFetch([ok({ status: 'completed', output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: ANSWER, annotations: [{ type: 'url_citation', url: 'https://e.org/2', title: 'Two' }] }] }] })]);
  const ro = await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-5.6', fetch: fo, web: true });
  assert.equal(ro.code, 0, ro.stderr);
  assert.equal(fo.calls[0].url, 'https://api.openai.com/v1/responses');
  assert.deepEqual(fo.calls[0].body.tools, [{ type: 'web_search' }]);
  assert.equal(fo.calls[0].body.stream, true);
  assert.deepEqual(ro.sources, [{ url: 'https://e.org/2', title: 'Two' }]);
});

test('key shapes point at their provider, and model names get a rough price tier', async () => {
  const { providerOfKey, priceTier } = await import('../coach/core/providers.js');
  assert.equal(providerOfKey('sk-ant-api03-' + 'a'.repeat(40)), 'anthropic');
  assert.equal(providerOfKey('sk-proj-' + 'b'.repeat(40)), 'openai');
  assert.equal(providerOfKey('sk-or-v1-' + 'c'.repeat(40)), 'openrouter');
  assert.equal(providerOfKey('AIza' + 'd'.repeat(35)), 'gemini');
  assert.equal(providerOfKey('hello'), null);
  assert.equal(priceTier('claude-haiku-5-5'), 'low');
  assert.equal(priceTier('claude-opus-5'), 'high');
  assert.equal(priceTier('claude-sonnet-5-5'), 'mid');
  assert.equal(priceTier('x', { prompt: 0, completion: 0 }), 'free');
  assert.equal(priceTier('x', { prompt: 0.00001, completion: 0.00003 }), 'high');
});

// Discord (Gemini on an iPhone): iOS drops a reused connection with "The network connection was
// lost" before any answer. That is asked again on a fresh one; a refused connection is not.
test('a connection dropped before any answer is asked again; a setup error is not', async () => {
  const lost = Object.assign(new Error('The network connection was lost.'), { name: 'TypeError' })
  const g = fakeFetch([lost, ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })]);
  const r = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: g, retryDelayMs: 0 });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(g.calls.length, 2);

  const reset = Object.assign(new Error('fetch failed'), { name: 'TypeError', cause: { code: 'ECONNRESET' } });
  const always = fakeFetch(() => reset);
  const ra = await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'm', fetch: always, retryDelayMs: 0 });
  assert.equal(ra.code, 1);
  assert.equal(always.calls.length, 3, 'two more tries, then it says so');
  assert.match(ra.stderr, /could not reach ollama\.lan:11434/);

  const refused = fakeFetch(() => Object.assign(new Error('ECONNREFUSED'), { name: 'TypeError' }));
  await compatible.invoke({ cfg: cfgCompat, prompt: 'P', env: {}, model: 'm', fetch: refused, retryDelayMs: 0 });
  assert.equal(refused.calls.length, 1);
});

test('a stream that stalls or dribbles keep-alives after 200 headers still hits timeoutMs and cancels cleanly', async () => {
  let cancelled = false;
  let iv;
  const dripping = async (_url, init) => {
    assert.ok(init.signal && !init.signal.aborted);
    const body = new ReadableStream({
      start(controller) {
        const ping = new TextEncoder().encode(': keep-alive\n\n');
        controller.enqueue(ping);
        iv = setInterval(() => {
          try { controller.enqueue(ping); } catch { clearInterval(iv); }
        }, 15);
      },
      cancel() {
        cancelled = true;
        clearInterval(iv);
      }
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const r = await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', timeoutMs: 45, fetch: dripping });
    assert.equal(r.code, -1);
    assert.equal(r.timedOut, true);
    assert.equal(r.stderr, 'timed out');
    assert.equal(cancelled, true);

    const cls = await attemptOnce({ adapter: openai, cfg: {}, kind: 'review', payload: { plan: { routines: [], week: {} } }, timeoutMs: 45, invokeOpts: { env, fetch: dripping } }, null);
    assert.equal(cls.errorClass, 'timeout');
  } finally {
    clearInterval(iv);
  }
});

test('an outer AbortSignal aborts an active stream read after response headers arrive and cleans up listeners', async () => {
  let cancelled = false;
  let firstChunkSent;
  const ready = new Promise(resolve => { firstChunkSent = resolve; });
  const ac = new AbortController();
  const streamFetch = async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"{\\"coach_contract\\":1"}}]}\n\n'));
        firstChunkSent();
      },
      cancel() { cancelled = true; }
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const p = openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', timeoutMs: 10000, signal: ac.signal, fetch: streamFetch });
  await ready;
  await new Promise(r => setTimeout(r, 15));
  ac.abort();
  const r = await p;
  assert.equal(r.code, -1);
  assert.equal(r.timedOut, true);
  assert.equal(cancelled, true);

  const okAc = new AbortController();
  let activeListeners = 0;
  const add = okAc.signal.addEventListener.bind(okAc.signal);
  const rem = okAc.signal.removeEventListener.bind(okAc.signal);
  okAc.signal.addEventListener = (...a) => { activeListeners++; return add(...a); };
  okAc.signal.removeEventListener = (...a) => { activeListeners--; return rem(...a); };
  const okRes = await openai.invoke({ cfg: {}, prompt: 'P', env, model: 'gpt-x', signal: okAc.signal, fetch: fakeFetch([ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })]) });
  assert.equal(okRes.code, 0);
  assert.equal(activeListeners, 0);

  const stalledModels = await openai.models({}, env, {
    timeoutMs: 30,
    fetch: async () => ({ ok: true, status: 200, text: () => new Promise(() => {}) })
  });
  assert.deepEqual(stalledModels, { ok: false, error: 'timed out', models: [] });
});

test('permanent 429 quota exhaustion fails without retrying, while transient 429 emits retrying progress', async () => {
  const spent = fakeFetch([{ status: 429, body: { error: { message: 'You exceeded your current quota, please check your plan and billing details.' } } }]);
  const rSpent = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: spent, retryDelayMs: 0 });
  assert.equal(rSpent.code, 1);
  assert.equal(spent.calls.length, 1, 'quota exhaustion does not retry');

  const insufficient = fakeFetch([{ status: 429, body: { error: { code: 'insufficient_quota', message: 'You exceeded your current quota. Please retry in 1s.' } } }]);
  const rInsuff = await openai.invoke({ cfg: {}, prompt: 'P', env, fetch: insufficient, retryDelayMs: 0 });
  assert.equal(rInsuff.code, 1);
  assert.equal(insufficient.calls.length, 1, 'insufficient_quota never retries');
  assert.match(rInsuff.stderr, /insufficient_quota/, 'the code survives into the message the failure class reads');

  const longDelay = fakeFetch([{ status: 429, body: { error: { message: 'You exceeded your current quota. Please retry in 6m.' } } }]);
  const rLong = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: longDelay, retryDelayMs: 0 });
  assert.equal(rLong.code, 1);
  assert.equal(longDelay.calls.length, 1, 'delay over five minutes is terminal');

  const shortText = fakeFetch([
    { status: 429, body: { error: { message: 'You exceeded your current quota, please check your plan and billing details. Please retry in 900.2ms.' } } },
    ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })
  ]);
  const rShortText = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: shortText, retryDelayMs: 0 });
  assert.equal(rShortText.code, 0, rShortText.stderr);
  assert.equal(shortText.calls.length, 2, 'Gemini 429 with quota wording and short text delay retries');

  const shortRetryInfo = fakeFetch([
    { status: 429, body: { error: { message: 'You exceeded your current quota, please check your plan and billing details.', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '1.5s' }] } } },
    ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })
  ]);
  const rShortInfo = await gemini.invoke({ cfg: {}, prompt: 'P', env, fetch: shortRetryInfo, retryDelayMs: 0 });
  assert.equal(rShortInfo.code, 0, rShortInfo.stderr);
  assert.equal(shortRetryInfo.calls.length, 2, 'Gemini 429 with quota wording and short RetryInfo delay retries');

  const events = [];
  const f = fakeFetch([
    { status: 503, body: { error: { message: 'overloaded' } } },
    ok({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] })
  ]);
  const r = await attemptOnce({
    adapter: openai, cfg: {}, kind: 'review', payload: { plan: { routines: [], week: {} } },
    onProgress: ev => events.push(ev),
    invokeOpts: { env, fetch: f, retryDelayMs: 0 }
  }, null);
  assert.equal(r.ok, true);
  assert.deepEqual(events.map(e => e.stage), ['sending', 'retrying', 'sending', 'checking']);
  assert.equal(events[1].status, 503);
});

test('Gemini: thinkingConfig lowers thinking for voice/ask, rebuilds on 404 swap, and strips on 400 refusal', async () => {
  assert.deepEqual(thinkingConfigFor('gemini-3.8-flash', 'minimal'), { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(thinkingConfigFor('gemini-3.8-flash', 'low'), { thinkingLevel: 'LOW' });
  assert.deepEqual(thinkingConfigFor('gemini-2.5-flash', 'minimal'), { thinkingBudget: 0 });
  assert.deepEqual(thinkingConfigFor('gemini-2.5-pro', 'minimal'), { thinkingBudget: 128 });
  assert.deepEqual(thinkingConfigFor('gemini-2.5-flash', 'low'), { thinkingBudget: 1024 });
  assert.equal(thinkingConfigFor('gemini-2.0-flash', 'low'), null);
  assert.equal(thinkingConfigFor('gemini-flash-latest', 'minimal'), null);

  // Ask task sends LOW thinking on Gemini 3.x; create task keeps default thinking.
  const askFetch = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: '{}' }] }, finishReason: 'STOP' }] })]);
  await attemptOnce({
    adapter: gemini, cfg: {}, kind: 'ask', model: 'gemini-3.8-flash',
    payload: { library: [] },
    invokeOpts: { env, fetch: askFetch }
  }, null);
  assert.deepEqual(askFetch.calls[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' });

  const createFetch = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: '{}' }] }, finishReason: 'STOP' }] })]);
  await attemptOnce({
    adapter: gemini, cfg: {}, kind: 'create', model: 'gemini-3.8-flash',
    payload: { coachProfile: {}, library: [] },
    invokeOpts: { env, fetch: createFetch }
  }, null);
  assert.equal(createFetch.calls[0].body.generationConfig.thinkingConfig, undefined);

  // 404 model swap from 2.5 -> 3.8 rebuilds thinkingConfig for the substitute model.
  const swapFetch = fakeFetch([
    { status: 404, body: { error: { message: 'models/gemini-2.5-flash is not found' } } },
    { status: 200, body: { models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] } },
    ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })
  ]);
  const rSwap = await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-2.5-flash', thinking: 'minimal', fetch: swapFetch });
  assert.equal(rSwap.code, 0, rSwap.stderr);
  assert.deepEqual(swapFetch.calls[0].body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.deepEqual(swapFetch.calls[2].body.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });

  // 400 rejecting thinkingConfig strips it and remembers for that model/endpoint.
  _forgetThinkingRefusals();
  const rejectFetch = fakeFetch([
    { status: 400, body: { error: { message: 'Unknown name "thinkingLevel" at generation_config.thinking_config' } } },
    ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] }),
    ok({ candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }] })
  ]);
  const rRej = await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-3.9-custom', thinking: 'low', fetch: rejectFetch });
  assert.equal(rRej.code, 0, rRej.stderr);
  assert.deepEqual(rejectFetch.calls[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.equal(rejectFetch.calls[1].body.generationConfig.thinkingConfig, undefined);
  await gemini.invoke({ cfg: {}, prompt: 'P', env, model: 'gemini-3.9-custom', thinking: 'low', fetch: rejectFetch });
  assert.equal(rejectFetch.calls[2].body.generationConfig.thinkingConfig, undefined);
  _forgetThinkingRefusals();
});
