/* Native tool calling on the providers that have it: the request each adapter puts on the
 * wire for a message list + tool definitions, the tool calls read back, and the streams. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers.mjs';

tempData();
const anthropic = (await import('../coach/core/adapters/anthropic.js')).default;
const openai = (await import('../coach/core/adapters/openai.js')).default;
const gemini = (await import('../coach/core/adapters/gemini.js')).default;
const openrouter = (await import('../coach/core/adapters/openrouter.js')).default;
const minimax = (await import('../coach/core/adapters/minimax.js')).default;
const compatible = (await import('../coach/core/adapters/compatible.js')).default;
const { adapterFor } = await import('../coach/adapters/index.js');
const { foldMessageStream } = await import('../coach/core/adapters/anthropic.js');
const { foldChatStream, openaiWebSpec } = await import('../coach/core/adapters/openai.js');
const { foldGenerateStream, geminiSchema, toGeminiContents } = await import('../coach/core/adapters/gemini.js');
const { TOOL_DEFS } = await import('../coach/core/tools.js');
const { runPipeline } = await import('../coach/core/pipeline.js');

function fakeFetch(answers) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
    const a = typeof answers === 'function' ? answers(calls.length, url, init) : answers[Math.min(calls.length, answers.length) - 1];
    return { ok: a.status >= 200 && a.status < 300, status: a.status, text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body)) };
  };
  f.calls = calls;
  return f;
}
const ok = body => ({ status: 200, body });
const env = { ANTHROPIC_API_KEY: 'sk-ant-1', OPENAI_API_KEY: 'sk-oa-1', GEMINI_API_KEY: 'AIza-1', OPENROUTER_API_KEY: 'sk-or-1' };
const TOOLS = [
  { name: 'list_workouts', description: 'List logged workouts.', parameters: { type: 'object', properties: { limit: { type: 'integer' } } } },
  { name: 'get_workout', description: 'One workout.', parameters: { type: 'object', properties: { workout_id: { type: 'string' } } } }
];
const MESSAGES = [
  { role: 'user', content: 'first question' },
  { role: 'assistant', content: 'first answer' },
  { role: 'user', content: '## Payload\n\n```json\n{}\n```\n' }
];

test('only anthropic, openai, gemini and openrouter say they support the tool loop', () => {
  for (const a of [anthropic, openai, gemini, openrouter]) assert.equal(a.supportsTools, true, a.id);
  for (const a of [minimax, compatible]) assert.equal(a.supportsTools, false, a.id);
  assert.equal(adapterFor('claude').supportsTools, undefined);
  assert.equal(adapterFor('codex').supportsTools, undefined);
  assert.equal(adapterFor('fixture').supportsTools, undefined);
});

test('Anthropic: messages + input_schema tools, tool_use read back, and the streamed form too', async () => {
  const f = fakeFetch([ok({
    content: [
      { type: 'text', text: 'Let me look.' },
      { type: 'tool_use', id: 'tu_1', name: 'list_workouts', input: { limit: 3 } }
    ],
    stop_reason: 'tool_use'
  })]);
  const r = await anthropic.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: TOOLS, env, model: 'claude-x', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.text, 'Let me look.');
  assert.deepEqual(r.toolCalls, [{ id: 'tu_1', name: 'list_workouts', args: { limit: 3 } }]);
  const body = f.calls[0].body;
  assert.equal(body.system[0].text.includes('RULES'), true);
  assert.deepEqual(body.messages, [
    { role: 'user', content: [{ type: 'text', text: 'first question' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
    { role: 'user', content: [{ type: 'text', text: '## Payload\n\n```json\n{}\n```\n' }] }
  ]);
  assert.deepEqual(body.tools, [
    { name: 'list_workouts', description: 'List logged workouts.', input_schema: TOOLS[0].parameters },
    { name: 'get_workout', description: 'One workout.', input_schema: TOOLS[1].parameters }
  ]);
});

test('Anthropic: an assistant tool_use turn and its tool results convert back into alternating blocks', async () => {
  const f = fakeFetch([ok({ content: [{ type: 'text', text: '{"coach_contract":1,"answer":"ok"}' }], stop_reason: 'end_turn' })]);
  const messages = [
    ...MESSAGES,
    { role: 'assistant', content: '', toolCalls: [{ id: 'tu_1', name: 'list_workouts', args: { limit: 1 } }] },
    { role: 'tool', callId: 'tu_1', name: 'list_workouts', content: '{"workouts":[]}' },
    { role: 'user', content: 'and now?' }
  ];
  const r = await anthropic.invoke({ cfg: {}, system: 'RULES', messages, tools: TOOLS, env, model: 'claude-x', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.toolCalls, undefined);
  const sent = f.calls[0].body.messages;
  const assistant = sent.find(m => m.role === 'assistant' && m.content.some(b => b.type === 'tool_use'));
  assert.deepEqual(assistant.content, [{ type: 'tool_use', id: 'tu_1', name: 'list_workouts', input: { limit: 1 } }]);
  const after = sent[sent.indexOf(assistant) + 1];
  assert.equal(after.role, 'user');
  assert.deepEqual(after.content[0], { type: 'tool_result', tool_use_id: 'tu_1', content: '{"workouts":[]}' });
  // The trailing user turns were merged into one message (Anthropic wants alternation).
  assert.equal(after.content.length, 2);
  assert.equal(after.content[1].text, 'and now?');
});

test('Anthropic: streamed tool_use input_json_delta folds into the same tool call', async () => {
  const events = [
    { type: 'message_start', message: { id: 'm' } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_9', name: 'get_workout', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"workout_id":' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"w1"}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } }
  ].map(data => ({ data }));
  const folded = foldMessageStream(events);
  assert.deepEqual(folded.content, [{ type: 'tool_use', id: 'tu_9', name: 'get_workout', input: { workout_id: 'w1' } }]);
  assert.equal(folded.stop_reason, 'tool_use');
});

test('OpenAI: function tools, tool_calls read back, and a tool result turn on the wire', async () => {
  const f = fakeFetch([ok({
    choices: [{ message: { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_workouts', arguments: '{"limit":2}' } }] }, finish_reason: 'tool_calls' }]
  })]);
  const r = await openai.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: TOOLS, env, model: 'gpt-x', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.text, '');
  assert.deepEqual(r.toolCalls, [{ id: 'call_1', name: 'list_workouts', args: { limit: 2 } }]);
  const body = f.calls[0].body;
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /RULES/);
  assert.deepEqual(body.messages.slice(1), [
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
    { role: 'user', content: '## Payload\n\n```json\n{}\n```\n' }
  ]);
  assert.deepEqual(body.tools, [
    { type: 'function', function: { name: 'list_workouts', description: 'List logged workouts.', parameters: TOOLS[0].parameters } },
    { type: 'function', function: { name: 'get_workout', description: 'One workout.', parameters: TOOLS[1].parameters } }
  ]);

  // Sending the tool call and its result back (a second turn).
  const f2 = fakeFetch([ok({ choices: [{ message: { content: '{"coach_contract":1,"answer":"ok"}' }, finish_reason: 'stop' }] })]);
  const messages = [
    ...MESSAGES,
    { role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'list_workouts', args: { limit: 2 } }] },
    { role: 'tool', callId: 'call_1', name: 'list_workouts', content: '{"workouts":[]}' }
  ];
  const r2 = await openai.invoke({ cfg: {}, system: 'RULES', messages, tools: TOOLS, env, model: 'gpt-x', fetch: f2 });
  assert.equal(r2.code, 0, r2.stderr);
  const sent = f2.calls[0].body.messages;
  const assistant = sent.find(m => m.role === 'assistant' && m.tool_calls);
  assert.equal(assistant.content, '');
  assert.deepEqual(assistant.tool_calls, [{ id: 'call_1', type: 'function', function: { name: 'list_workouts', arguments: '{"limit":2}' } }]);
  assert.deepEqual(sent[sent.indexOf(assistant) + 1], { role: 'tool', tool_call_id: 'call_1', content: '{"workouts":[]}' });
});

test('OpenAI: streamed tool_calls fragments fold into one call', () => {
  const sse = [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_7', function: { name: 'get_workout', arguments: '{"workout' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '_id":"w1"}' } }] }, finish_reason: 'tool_calls' }] }
  ].map(data => ({ data }));
  const folded = foldChatStream(sse);
  assert.deepEqual(folded.choices[0].message.tool_calls, [{ id: 'call_7', type: 'function', function: { name: 'get_workout', arguments: '{"workout_id":"w1"}' } }]);
  assert.equal(folded.choices[0].finish_reason, 'tool_calls');
  // And read back as the same tool call a one-shot response gives.
  const r = { choices: folded.choices };
  assert.deepEqual(r.choices[0].message.tool_calls[0].id, 'call_7');

  // A provider that omits `index`: a fragment with an id opens a call, one without continues it.
  const noIndex = [
    { choices: [{ delta: { tool_calls: [{ id: 'call_8', function: { name: 'get_workout', arguments: '{"workout' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ function: { arguments: '_id":"w1"}' } }] }, finish_reason: 'tool_calls' }] }
  ].map(data => ({ data }));
  const foldedNoIndex = foldChatStream(noIndex);
  assert.equal(foldedNoIndex.choices[0].message.tool_calls.length, 1);
  assert.equal(foldedNoIndex.choices[0].message.tool_calls[0].function.arguments, '{"workout_id":"w1"}');
});

test('Gemini: functionDeclarations + contents, functionCall read back, and the streamed form', async () => {
  const f = fakeFetch([ok({ candidates: [{ content: { parts: [{ functionCall: { name: 'list_workouts', args: { limit: 2 } } }] }, finishReason: 'STOP' }] })]);
  const r = await gemini.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: TOOLS, env, model: 'gemini-z', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.text, '');
  assert.equal(r.toolCalls.length, 1);
  assert.equal(r.toolCalls[0].name, 'list_workouts');
  assert.deepEqual(r.toolCalls[0].args, { limit: 2 });
  const body = f.calls[0].body;
  assert.equal(body.tools[0].functionDeclarations.length, 2);
  assert.equal(body.tools[0].functionDeclarations[0].name, 'list_workouts');
  assert.deepEqual(body.contents.map(c => c.role), ['user', 'model', 'user']);
  // No JSON mime type next to function declarations (older models refuse the pair).
  assert.equal(body.generationConfig.responseMimeType, undefined);

  const f2 = fakeFetch([ok({ candidates: [{ content: { parts: [{ text: '{"coach_contract":1,"answer":"ok"}' }] }, finishReason: 'STOP' }] })]);
  const messages = [
    ...MESSAGES,
    { role: 'assistant', content: '', toolCalls: [{ id: 'call_0', name: 'list_workouts', args: { limit: 2 } }] },
    { role: 'tool', callId: 'call_0', name: 'list_workouts', content: '{"workouts":[]}' }
  ];
  const r2 = await gemini.invoke({ cfg: {}, system: 'RULES', messages, tools: TOOLS, env, model: 'gemini-z', fetch: f2 });
  assert.equal(r2.code, 0, r2.stderr);
  const sent = f2.calls[0].body.contents;
  const model = sent.find(c => c.role === 'model' && c.parts.some(p => p.functionCall));
  assert.deepEqual(model.parts, [{ functionCall: { name: 'list_workouts', args: { limit: 2 } } }]);
  const after = sent[sent.indexOf(model) + 1];
  assert.equal(after.role, 'user');
  assert.deepEqual(after.parts[0], { functionResponse: { name: 'list_workouts', response: { workouts: [] } } });
});

test('Gemini: a streamed functionCall part survives the fold', () => {
  const events = [{ candidates: [{ content: { parts: [{ functionCall: { name: 'list_workouts', args: { limit: 1 } } }] }, finishReason: 'STOP' }] }].map(data => ({ data }));
  const folded = foldGenerateStream(events);
  assert.deepEqual(folded.candidates[0].content.parts, [{ functionCall: { name: 'list_workouts', args: { limit: 1 } } }]);
});

test('Gemini: a thoughtSignature on a functionCall is carried back to the next turn', async () => {
  const sig = 'c2lnbmF0dXJlLTE=';
  const f = fakeFetch([ok({ candidates: [{ content: { parts: [{ functionCall: { name: 'get_workout', args: { workout_id: 'w1' } }, thoughtSignature: sig }] }, finishReason: 'STOP' }] })]);
  const r = await gemini.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: TOOLS, env, model: 'gemini-z', fetch: f });
  assert.equal(r.toolCalls[0].thoughtSignature, sig);
  const contents = toGeminiContents([
    ...MESSAGES,
    { role: 'assistant', content: '', toolCalls: r.toolCalls },
    { role: 'tool', callId: r.toolCalls[0].id, name: 'get_workout', content: '{"id":"w1"}' }
  ]);
  const model = contents.find(c => c.role === 'model' && c.parts.some(p => p.functionCall));
  assert.equal(model.parts[0].thoughtSignature, sig);
});

test('every tool\'s parameters survive Gemini\'s responseSchema subset (no degraded declaration)', () => {
  for (const d of TOOL_DEFS) {
    const g = geminiSchema(d.parameters);
    assert.ok(g, `${d.name} has no Gemini schema`);
    assert.equal(g.type, 'object', d.name);
    assert.deepEqual(Object.keys(g.properties || {}).sort(), Object.keys(d.parameters.properties || {}).sort(), d.name);
  }
  // The Responses (web) variant has no chat section to inherit from the Chat Completions spec.
  assert.equal(openaiWebSpec.chat, null);
});

test('OpenAI/OpenRouter: tools turns carry no response_format; the final answer turn still gets the schema', async () => {
  const f = fakeFetch([
    ok({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_workouts', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }),
    ok({ choices: [{ message: { content: '{"coach_contract":1,"answer":"ok"}' }, finish_reason: 'stop' }] })
  ]);
  const schema = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] };
  await openai.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: TOOLS, schema, env, model: 'gpt-x', fetch: f });
  const withTools = f.calls[0].body;
  assert.equal(withTools.tools.length, 2);
  assert.equal('response_format' in withTools, false, 'a gateway that drops tool_calls when JSON mode is set still calls tools');
  await openai.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: null, schema, env, model: 'gpt-x', fetch: f });
  const final = f.calls[1].body;
  assert.equal('tools' in final, false);
  assert.equal(final.response_format.type, 'json_schema', 'the answer turn keeps schema-constrained decoding');
});

test('OpenRouter uses the same Chat Completions tool shape', async () => {
  const f = fakeFetch([ok({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_workout', arguments: '{"workout_id":"w1"}' } }] }, finish_reason: 'tool_calls' }] })]);
  const r = await openrouter.invoke({ cfg: {}, system: 'RULES', messages: MESSAGES, tools: TOOLS, env, model: 'openrouter/auto', fetch: f });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.calls[0].body.tools.length, 2);
  assert.deepEqual(r.toolCalls[0].args, { workout_id: 'w1' });
});

test('the tool loop runs end to end through a real adapter (OpenAI, fake fetch)', async () => {
  const f = fakeFetch([
    ok({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_workouts', arguments: '{"limit":1}' } }] }, finish_reason: 'tool_calls' }] }),
    ok({ choices: [{ message: { content: '{"coach_contract":1,"answer":"You trained yesterday."}' }, finish_reason: 'stop' }] })
  ]);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const S = {
    unit: 'kg', lang: 'en',
    routines: [{ id: 'r1', name: 'A', ex: [{ id: '0001', sets: 3, reps: 10 }] }],
    week: { 1: ['r1'] },
    workouts: [{ id: 'w1', d: yesterday, name: 'A', entries: [{ id: '0001', sets: [{ w: 20, r: 10, done: true }] }] }],
    coach: { consent: { agreedAt: 1 }, profile: { goal: 'muscle', equipment: [] }, chat: [] }
  };
  const payload = (await import('../coach/core/payload.js')).build(S, { handle: 'h'.repeat(16), kind: 'ask', note: 'did I train yesterday?', now: Date.now() });
  const out = await runPipeline({ adapter: openai, cfg: {}, kind: 'ask', payload, model: 'gpt-x', timeoutMs: 30000, state: S, history: [], invokeOpts: { env: { OPENAI_API_KEY: 'sk-oa-1' }, fetch: f } });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.result.answer, 'You trained yesterday.');
  assert.equal(f.calls.length, 2);
  const second = f.calls[1].body.messages;
  const toolMsg = second.find(m => m.role === 'tool');
  assert.equal(JSON.parse(toolMsg.content).workouts[0].date, yesterday);
});
