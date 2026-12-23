/* The ask/adapt tool loop (core/agent.js): read-only tools, five rounds at most, the same
 * validator and single repair round, and the one-shot pipeline still in place everywhere else. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState, D } from './helpers.mjs';

tempData();
const payloadLib = await import('../coach/core/payload.js');
const { runPipeline, usesAgentLoop } = await import('../coach/core/pipeline.js');
const { MAX_TOOL_STEPS, MAX_CALLS_PER_STEP, TOOL_BUDGET_TEXT } = await import('../coach/core/agent.js');
const { TOOL_DEFS } = await import('../coach/core/tools.js');

const NOW = Date.now();
const H = 'h'.repeat(16);
const ANSWER = JSON.stringify({ coach_contract: 1, answer: 'Three sets, all hit the target.' });

const state = () => {
  const S = sampleState();
  S.coach = { ...S.coach, chat: [
    { role: 'user', kind: 'text', text: 'earlier question' },
    { role: 'coach', kind: 'text', text: 'earlier answer' }
  ] };
  return S;
};

function fakeAdapter(script) {
  const calls = [];
  return {
    spawns: false, supportsTools: true, calls,
    async invoke(opts) {
      calls.push(opts);
      return script(calls.length, opts);
    }
  };
}
const askPayload = (S, extra = {}) => payloadLib.build(S, { handle: H, kind: 'ask', note: 'how did my last workout go?', now: NOW, ...extra });
const run = (adapter, S, extra = {}) => runPipeline({
  adapter, cfg: {}, kind: 'ask', payload: askPayload(S), model: 'm', timeoutMs: 60000,
  state: S, history: S.coach.chat, invokeOpts: { env: {} }, ...extra
});

test('ask: the model calls a read-only tool, sees its result, then answers in the ask schema', async () => {
  const S = state();
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'list_workouts', args: { limit: 1 } }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.result.answer, 'Three sets, all hit the target.');
  assert.equal(adapter.calls.length, 2);

  const first = adapter.calls[0];
  assert.equal(first.tools.length, TOOL_DEFS.length);
  assert.ok(first.tools.some(t => t.name === 'list_workouts' && t.parameters && t.parameters.type === 'object'));
  assert.match(first.system, /Read-only tools/);
  // Conversation turns travel as messages, not as a 6-line payload field.
  assert.deepEqual(first.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(first.messages[0].content, 'earlier question');
  assert.equal(first.messages[1].content, 'earlier answer');
  assert.match(first.messages[2].content, /## Payload/);
  assert.equal(first.schema.required.includes('answer'), true);

  const second = adapter.calls[1];
  const assistant = second.messages.find(m => m.role === 'assistant' && m.toolCalls);
  assert.deepEqual(assistant.toolCalls.map(c => c.name), ['list_workouts']);
  const tool = second.messages.find(m => m.role === 'tool');
  assert.equal(tool.callId, 'tu_1');
  assert.equal(tool.name, 'list_workouts');
  const result = JSON.parse(tool.content);
  assert.equal(result.workouts[0].date, D('2026-07-20'));
});

test('ask: at most five tool rounds, then the model is asked for the JSON with no tools', async () => {
  const S = state();
  const adapter = fakeAdapter(n => (n <= MAX_TOOL_STEPS
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_' + n, name: 'get_week_plan', args: {} }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, MAX_TOOL_STEPS + 1);
  assert.ok(adapter.calls.slice(0, MAX_TOOL_STEPS).every(c => Array.isArray(c.tools) && c.tools.length));
  const last = adapter.calls[MAX_TOOL_STEPS];
  assert.equal(last.tools, null, 'no tools are offered once the budget is spent');
  assert.ok(last.messages.some(m => m.role === 'user' && m.content === TOOL_BUDGET_TEXT));
});

test('ask: an invalid final answer gets the one repair round, without tools', async () => {
  const S = state();
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: JSON.stringify({ coach_contract: 1, answer: '' }), stderr: '' }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 2);
  const repair = adapter.calls[1];
  assert.equal(repair.tools, null);
  const lastMsg = repair.messages[repair.messages.length - 1];
  assert.equal(lastMsg.role, 'user');
  assert.match(lastMsg.content, /REPAIR REQUEST/);
  assert.match(lastMsg.content, /answer is required/);
});

test('ask: two unusable answers fail the job as unusable, with no second retry', async () => {
  const S = state();
  const adapter = fakeAdapter(() => ({ code: 0, text: 'not json at all', stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'unusable');
  assert.equal(out.repairable, false);
  assert.equal(adapter.calls.length, 2);
});

test('ask: an over-budget conversation gets a model-written summary before the loop', async () => {
  const S = state();
  // 60 turns of 900 ASCII characters (~16k estimated tokens): over the 10k conversation cap.
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: JSON.stringify({ summary: 'They talked about squats and a sore knee.' }), stderr: '' }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 2);
  const sum = adapter.calls[0];
  assert.equal(sum.tools, null, 'the summary call offers no tools');
  assert.equal(sum.schema.required.includes('summary'), true);
  assert.match(sum.messages[0].content, /## Conversation to compress/);
  assert.match(sum.messages[0].content, /Lifter: \d+:/);
  // The main call carries the model's summary in place of the old turns.
  const main = adapter.calls[1];
  assert.ok(main.messages.some(m => m.role === 'user' && m.content.includes('They talked about squats and a sore knee.')));
  assert.ok(!main.messages.some(m => m.role === 'user' && /Lifter: \d+:/.test(m.content)));
});

test('ask: when the summary call fails, the plain digest stands in and the answer still runs', async () => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 1, text: '', stderr: '503 overloaded' }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 2);
  const main = adapter.calls[1];
  const compressed = main.messages.find(m => m.role === 'user' && m.content.includes('Earlier in this conversation (compressed)'));
  assert.ok(compressed, 'the digest fallback is in the prompt');
  assert.match(compressed.content, /Lifter: \d+:/);
});

test('ask: the total tool output is capped — once spent, the model is asked to answer', async () => {
  const S = state();
  // 40 sessions so each 30-row list_workouts result is about 5 KB.
  S.workouts = Array.from({ length: 40 }, (_, i) => ({ id: 'w' + i, d: D('2026-07-20'), name: 'Session ' + i, entries: [] }));
  const callsPerRound = Array.from({ length: 6 }, (_, i) => ({ id: 'tu_' + i, name: 'list_workouts', args: { limit: 30 } }));
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: callsPerRound }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 2);
  const second = adapter.calls[1];
  assert.equal(second.tools, null);
  assert.ok(second.messages.some(m => m.role === 'user' && m.content === TOOL_BUDGET_TEXT));
  assert.ok(second.messages.some(m => m.role === 'tool' && m.content.includes('tool-output budget')));
});

test('ask: a provider failure mid-loop stops the loop and is classified as usual', async () => {
  const S = state();
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'list_workouts', args: {} }] }
    : { code: 1, text: '', stderr: '429 rate limit reached' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'quota');
  assert.equal(adapter.calls.length, 2);
});

test('ask: a turn with more tool calls than MAX_CALLS_PER_STEP runs and records only the first', async () => {
  const S = state();
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 'tu_' + i, name: 'get_week_plan', args: {} }));
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: many }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  const second = adapter.calls[1];
  const assistant = second.messages.find(m => m.role === 'assistant' && m.toolCalls);
  assert.equal(assistant.toolCalls.length, MAX_CALLS_PER_STEP);
  const want = many.slice(0, MAX_CALLS_PER_STEP).map(c => c.id);
  assert.deepEqual(assistant.toolCalls.map(c => c.id), want);
  const answered = second.messages.filter(m => m.role === 'tool').map(m => m.callId);
  assert.deepEqual(answered, want, 'every recorded call has one result, and no dropped call is answered');
});

test('ask: a zero conversation budget sends no history, no digest and no summary call', async () => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  const adapter = fakeAdapter(() => ({ code: 0, text: ANSWER, stderr: '' }));
  // The default 32k window cannot hold the fixed parts once output asks for 32k.
  const out = await run(adapter, S, { invokeOpts: { env: {}, maxTokens: 32000 } });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 1, 'no summary call when there is no budget');
  const msgs = adapter.calls[0].messages;
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].content, /## Payload/);
  assert.doesNotMatch(msgs[0].content, /compressed|Lifter:/);
});

test('ask: an explicit empty history stays empty and does not fall back to state.coach.chat', async () => {
  const S = state();
  const adapter = fakeAdapter(() => ({ code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { history: [] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 1);
  const msgs = adapter.calls[0].messages;
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].content, /## Payload/);
  assert.doesNotMatch(msgs[0].content, /earlier question|earlier answer/);
});

test('the tool loop is for ask/adapt on tool-capable providers only, not web research', () => {
  const S = state();
  const tooled = { supportsTools: true, spawns: false };
  const plain = { supportsTools: false, spawns: false };
  assert.equal(usesAgentLoop({ kind: 'ask', adapter: tooled, state: S, history: S.coach.chat }), true);
  assert.equal(usesAgentLoop({ kind: 'adapt', adapter: tooled, state: S }), true);
  assert.equal(usesAgentLoop({ kind: 'review', adapter: tooled, state: S }), false);
  assert.equal(usesAgentLoop({ kind: 'ask', adapter: plain, state: S }), false);
  assert.equal(usesAgentLoop({ kind: 'ask', adapter: tooled, state: S, invokeOpts: { web: true } }), false);
});

test('ask without tool calling (or with web research) stays one-shot, with the chat in the prompt', async () => {
  const S = state();
  const promptless = fakeAdapter(() => ({ code: 0, text: ANSWER, stderr: '' }));
  promptless.supportsTools = false;
  const one = await run(promptless, S);
  assert.equal(one.ok, true, JSON.stringify(one));
  assert.equal(promptless.calls.length, 1);
  assert.equal(promptless.calls[0].messages, undefined);
  assert.match(promptless.calls[0].prompt, /## Conversation so far/);
  assert.match(promptless.calls[0].prompt, /earlier question/);
  assert.match(promptless.calls[0].prompt, /## Payload/);
  assert.doesNotMatch(promptless.calls[0].system, /Read-only tools/);

  // Web research is still the one-shot path even on a provider that could hold a loop.
  const web = fakeAdapter(() => ({ code: 0, text: ANSWER, stderr: '' }));
  await run(web, S, { invokeOpts: { env: {}, web: true } });
  assert.equal(web.calls.length, 1);
  assert.equal(web.calls[0].messages, undefined);
});

test('adapt: the mid-workout ask runs the same loop and is judged by validateAdapt', async () => {
  const S = state();
  const today = {
    name: 'Full body A', minutes: 10,
    entries: [{ id: '0001', target: { sets: 3, reps: 10, weight: 20 }, sets: [{ w: 20, r: 10, done: true }, { w: 20, r: 10, done: false }] }]
  };
  const payload = payloadLib.build(S, { handle: H, kind: 'adapt', now: NOW, today, focus: { entry: 0, reason: 'busy' } });
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'get_routine', args: { routine_id: 'r1' } }] }
    : { code: 0, text: JSON.stringify({ coach_contract: 1, nochange: true, reading: 'Keep the same exercise.' }), stderr: '' }));
  const out = await runPipeline({
    adapter, cfg: {}, kind: 'adapt', payload, model: 'm', timeoutMs: 60000,
    state: S, history: S.coach.chat, invokeOpts: { env: {} }
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.nochange, true);
  const tool = adapter.calls[1].messages.find(m => m.role === 'tool');
  assert.equal(JSON.parse(tool.content).id, 'r1');
});
