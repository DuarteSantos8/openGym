/* The ask/adapt tool loop (core/agent.js): read-only tools, five rounds at most, the same
 * validator and single repair round, and the one-shot pipeline still in place everywhere else. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState, D } from './helpers.mjs';

tempData();
const payloadLib = await import('../coach/core/payload.js');
const { runPipeline, usesAgentLoop } = await import('../coach/core/pipeline.js');
const { MAX_TOOL_STEPS, MAX_CALLS_PER_STEP, MAX_TOOL_CHARS_TOTAL, TOOL_BUDGET_TEXT, assistantItemOf } = await import('../coach/core/agent.js');
const { TOOL_DEFS } = await import('../coach/core/tools.js');
const { estimateTokens, availableInputTokens, MESSAGE_OVERHEAD_TOKENS } = await import('../coach/core/context-window.js');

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
  // 60 turns of 900 ASCII characters (~16k estimated tokens): over the 10k conversation cap,
  // and more than one summary call can read — every group of turns is read in its own call.
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  const adapter = fakeAdapter((n, o) => (o.tools === null
    ? { code: 0, text: JSON.stringify({ summary: 'They talked about squats and a sore knee.' }), stderr: '' }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  const summaryCalls = adapter.calls.filter(c => c.tools === null);
  assert.ok(summaryCalls.length >= 2, `the older stretch is summarised in groups, got ${summaryCalls.length}`);
  assert.equal(summaryCalls[0].schema.required.includes('summary'), true);
  assert.match(summaryCalls[0].messages[0].content, /## Conversation to compress/);
  assert.match(summaryCalls[0].messages[0].content, /Lifter: \d+:/);
  const main = adapter.calls.at(-1);
  // Every turn was read by some summary group or kept verbatim in the main prompt — no older
  // turn is compacted without having been read by the summariser.
  const read = summaryCalls.map(c => c.messages[0].content).join('\n');
  for (let i = 0; i < 60; i++) {
    const inSummary = new RegExp(`(?:Lifter|Coach): ${i}:`).test(read);
    const kept = main.messages.some(m => m.role !== 'system' && typeof m.content === 'string' && m.content.startsWith(`${i}:`));
    assert.ok(inSummary || kept, `turn ${i} was summarised or kept`);
  }
  // The second group folds in what the first one wrote.
  assert.match(summaryCalls[1].messages[0].content, /## Previous summary/);
  assert.notEqual(summaryCalls[0].signal, main.signal, 'the summary call has its own bounded abort signal');
  // The main call carries the model's summary in place of the old turns.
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

test('ask: a hung summary is aborted at its own timeout, not only when the job deadline hits', async (t) => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  // A fake adapter that ignores timeoutMs and only settles when its signal aborts — the summary
  // timer (budgetMs / 4 = 15 s for this run) has to be what ends the call, not the job deadline.
  let summarySignal = null;
  let started;
  const summaryStarted = new Promise(r => { started = r; });
  const adapter = {
    spawns: false, supportsTools: true, calls: [],
    async invoke(opts) {
      adapter.calls.push(opts);
      if (adapter.calls.length === 1) {
        summarySignal = opts.signal;
        return new Promise(resolve => {
          opts.signal.addEventListener('abort', () => resolve({ code: 1, text: '', stderr: 'aborted', timedOut: true }), { once: true });
          started();
        });
      }
      return { code: 0, text: ANSWER, stderr: '' };
    }
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const pending = run(adapter, S);
  await summaryStarted;
  t.mock.timers.tick(14999);
  assert.equal(summarySignal.aborted, false, 'the summary is still running just before its timeout');
  t.mock.timers.tick(1);
  assert.equal(summarySignal.aborted, true, 'the summary call is aborted at its own timeout');
  const out = await pending;
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 2, 'an aborted summary does not fail the answer');
  const main = adapter.calls[1];
  assert.notEqual(summarySignal, main.signal, 'the answer runs on the shared job signal, not the summary one');
  assert.ok(main.messages.some(m => m.role === 'user' && m.content.includes('Earlier in this conversation (compressed)')),
    'the digest fallback carries the context into the answer');
});

test('ask: the loop reports its tool round trips and final text to the transcript', async () => {
  const S = state();
  const seen = [];
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'list_workouts', args: { limit: 1 } }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { onTranscript: it => seen.push(it) });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(seen.map(x => x.type), ['function_call', 'function_call_output', 'message']);
  assert.equal(seen[0].name, 'list_workouts');
  assert.equal(seen[0].call_id, 'tu_1');
  assert.ok(JSON.parse(seen[1].output).workouts.length >= 1);
  assert.equal(seen[2].role, 'assistant');
  assert.equal(seen[2].text, 'Three sets, all hit the target.');
});

test('ask: an over-budget session history reports one compacted boundary at the last compressed ordinal', async () => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900), ordinal: 100 + i
  })) };
  const compacted = [];
  const adapter = fakeAdapter((n, o) => (o.tools === null
    ? { code: 0, text: JSON.stringify({ summary: 'They talked about squats.' }), stderr: '' }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { onCompacted: x => compacted.push(x), priorSummary: 'PRIOR-SUMMARY' });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(compacted.length, 1);
  assert.equal(compacted[0].summary, 'They talked about squats.');
  // Every compressed turn was read across the summary calls; upTo is the last one.
  const sumText = adapter.calls.filter(c => c.tools === null).map(c => c.messages[0].content).join('\n');
  assert.match(sumText, /## Previous summary/);
  assert.match(sumText, /PRIOR-SUMMARY/);
  const idxs = [...sumText.matchAll(/(?:Lifter|Coach): (\d+):/g)].map(m => Number(m[1]));
  assert.equal(compacted[0].upTo, 100 + Math.max(...idxs));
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
  const toolChars = second.messages.filter(m => m.role === 'tool').reduce((n, m) => n + m.content.length, 0);
  assert.ok(toolChars <= MAX_TOOL_CHARS_TOTAL, `the serialized tool contents sum to ${toolChars}`);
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

test('ask: a verbose assistant turn is capped and the next tool result is still admitted', async () => {
  const S = state();
  S.workouts = Array.from({ length: 40 }, (_, i) => ({ id: 'w' + i, d: D('2026-07-20'), name: 'Session ' + i, entries: [] }));
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: 'x'.repeat(30000), stderr: '', toolCalls: [{ id: 'tu_1', name: 'list_workouts', args: { limit: 30 } }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { invokeOpts: { env: {}, maxTokens: 20000 } });
  assert.equal(out.ok, true, JSON.stringify(out));
  const second = adapter.calls[1];
  const assistant = second.messages.find(m => m.role === 'assistant' && m.toolCalls);
  assert.ok(assistant.content.length < 30000, 'the assistant text was clipped to the remaining window');
  const tool = second.messages.find(m => m.role === 'tool');
  assert.ok(tool.content.length < 5000, 'the tool result is bounded by the room left');
  assert.match(tool.content, /tool-output budget/);
  const available = availableInputTokens({ contextTokens: 32000, maxOutputTokens: 20000 });
  const used = estimateTokens(second.system) + estimateTokens(JSON.stringify(second.tools || []))
    + second.messages.reduce((n, m) => n + estimateTokens(m.content || '')
      + (m.toolCalls ? estimateTokens(JSON.stringify(m.toolCalls)) : 0) + MESSAGE_OVERHEAD_TOKENS, 0);
  assert.ok(used <= available - 600, `later round ${used} fits ${available - 600}`);
});

test('ask: a switch turned off mid-job stops before the next provider request', async () => {
  const S = state();
  const revoked = { ...S, coach: { ...S.coach, share: { records: false, measurements: false } } };
  let live = S;
  const adapter = fakeAdapter(n => {
    if (n === 1) {
      live = revoked;
      return { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'estimate_1rm', args: { exercise_id: '0001' } }] };
    }
    return { code: 0, text: ANSWER, stderr: '' };
  });
  const out = await run(adapter, S, { stateAt: () => live });
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'consent');
  assert.equal(adapter.calls.length, 1, 'the revoked result is never sent back to the provider');
});

test('ask: an unreadable profile stops the loop instead of using the stale snapshot', async () => {
  const S = state();
  const adapter = fakeAdapter(() => ({ code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { stateAt: () => null });
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'nostate');
  assert.equal(adapter.calls.length, 0);
});

test('ask: an unchanged sharing setting that is already off does not fail the live check', async () => {
  const S = state();
  S.coach = { ...S.coach, share: { records: false, measurements: false, health: false } };
  const adapter = fakeAdapter(() => ({ code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { stateAt: () => S });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(adapter.calls.length, 1);
});

test('ask: health enabled then switched off mid-job also stops the loop', async () => {
  const S = state();
  S.coach = { ...S.coach, share: { records: true, measurements: true, health: true } };
  const revoked = { ...S, coach: { ...S.coach, share: { records: true, measurements: true, health: false } } };
  let live = S;
  const adapter = fakeAdapter(n => {
    if (n === 1) {
      live = revoked;
      return { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'get_week_plan', args: {} }] };
    }
    return { code: 0, text: ANSWER, stderr: '' };
  });
  const out = await run(adapter, S, { stateAt: () => live });
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'consent');
  assert.equal(adapter.calls.length, 1);
});

test('ask: a category enabled during the job and then switched off still stops the loop', async () => {
  const S = state();
  S.coach = { ...S.coach, share: { records: false, measurements: false, health: false } };
  const enabled = { ...S, coach: { ...S.coach, share: { records: true, measurements: false, health: false } } };
  let reads = 0;
  const stateAt = () => (++reads <= 3 ? enabled : S);
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'estimate_1rm', args: { exercise_id: '0001' } }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  const out = await run(adapter, S, { stateAt });
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'consent');
  assert.equal(adapter.calls.length, 1, 'the retained strength result is not sent after the switch goes off');
});

test('ask: a tool-call turn that cannot fit is not appended to the transcript', async () => {
  const S = state();
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'get_week_plan', args: { huge: 'x'.repeat(100000) } }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  adapter.id = 'openai';
  const out = await run(adapter, S, { model: 'qwen3:8b', invokeOpts: { env: {}, maxTokens: 20000 } });
  assert.equal(out.ok, true, JSON.stringify(out));
  const second = adapter.calls[1];
  assert.equal(second.tools, null);
  assert.ok(!second.messages.some(m => m.role === 'assistant' && m.toolCalls), 'the oversized calls never entered the transcript');
  assert.ok(second.messages.some(m => m.role === 'user' && m.content === TOOL_BUDGET_TEXT));
});

test('ask: every provider call shares one deadline signal, and caller cancellation reaches it', async () => {
  const S = state();
  const ctl = new AbortController();
  const signals = [];
  const adapter = {
    spawns: false, supportsTools: true,
    async invoke(opts) {
      signals.push(opts.signal);
      if (signals.length === 1) {
        ctl.abort();
        return { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'get_week_plan', args: {} }] };
      }
      return { code: -1, text: '', stderr: 'timed out', timedOut: true };
    }
  };
  const out = await run(adapter, S, { invokeOpts: { env: {}, signal: ctl.signal } });
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'timeout');
  assert.equal(signals.length, 2);
  assert.equal(signals[0], signals[1], 'summary, answer and repair share the deadline signal');
  assert.equal(signals[1].aborted, true, 'the external abort reached the shared signal');
});

test('ask: CJK tool output is trimmed by the token budget, not only a character cap', async () => {
  const S = state();
  S.workouts = Array.from({ length: 30 }, (_, i) => ({
    id: 'w' + i, d: D('2026-07-20'), name: '训练'.repeat(40), entries: []
  }));
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'list_workouts', args: { limit: 30 } }] }
    : { code: 0, text: ANSWER, stderr: '' }));
  adapter.id = 'openai';
  const out = await run(adapter, S, { model: 'qwen3:8b', invokeOpts: { env: {}, maxTokens: 20000 } });
  assert.equal(out.ok, true, JSON.stringify(out));
  const second = adapter.calls[1];
  const tool = second.messages.find(m => m.role === 'tool');
  assert.match(tool.content, /tool-output budget/);
  const available = availableInputTokens({ contextTokens: 32768, maxOutputTokens: 20000 });
  const used = estimateTokens(second.system) + estimateTokens(JSON.stringify(second.tools || []))
    + second.messages.reduce((n, m) => n + estimateTokens(m.content || '')
      + (m.toolCalls ? estimateTokens(JSON.stringify(m.toolCalls)) : 0) + 8, 0);
  assert.ok(used <= available, `input ${used} tokens fits ${available}`);
});

test('adapt: a tool-discovered custom exercise beyond swapSlice’s ten can still be proposed', async () => {
  const S = state();
  S.customEx = Array.from({ length: 11 }, (_, i) => ({ id: 'cx' + (i + 1), n: 'Custom ' + (i + 1), bp: 'chest', tg: 'pectorals' }));
  const today = {
    name: 'Full body A', minutes: 10,
    entries: [{ id: '0001', target: { sets: 2, reps: 10, weight: 20 }, sets: [{ w: 20, r: 10, done: false }] }]
  };
  const payload = payloadLib.build(S, { handle: H, kind: 'adapt', now: NOW, today, focus: { entry: 0, reason: 'busy' } });
  assert.ok(!payload.library.some(e => e.id === 'cx11'), 'the adapt slice carries only ten custom exercises');
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: '', stderr: '', toolCalls: [{ id: 'tu_1', name: 'search_exercises', args: { query: 'Custom 11' } }] }
    : { code: 0, text: JSON.stringify({
      coach_contract: 1, summary: 'Swap it.',
      changes: [{ type: 'swap', entry: 0, to: 'cx11', why: 'Fits the chest.' }]
    }), stderr: '' }));
  const out = await runPipeline({
    adapter, cfg: {}, kind: 'adapt', payload, model: 'm', timeoutMs: 60000,
    state: S, history: S.coach.chat, invokeOpts: { env: {} }
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.result.changes[0].to, 'cx11');
});

test('ask: the first provider request accounts for message framing and headings', async () => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 1000 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: 'x'
  })) };
  const adapter = fakeAdapter(n => (n === 1
    ? { code: 0, text: JSON.stringify({ summary: 'short' }), stderr: '' }
    : { code: 0, text: ANSWER, stderr: '' }));
  adapter.id = 'openai';
  const out = await run(adapter, S, { history: S.coach.chat, model: 'qwen3:8b', invokeOpts: { env: {}, maxTokens: 20000 } });
  assert.equal(out.ok, true, JSON.stringify(out));
  const main = adapter.calls[1];
  const used = estimateTokens(main.system) + estimateTokens(JSON.stringify(main.tools || []))
    + main.messages.reduce((n, m) => n + estimateTokens(m.content || '')
      + (m.toolCalls ? estimateTokens(JSON.stringify(m.toolCalls)) : 0) + MESSAGE_OVERHEAD_TOKENS, 0);
  const available = availableInputTokens({ contextTokens: 32768, maxOutputTokens: 20000 });
  assert.ok(used <= available - 600, `assembled ${used} tokens fits ${available - 600}`);
});


test('ask: a one-shot provider (no tool calling) reports its answer to the transcript too', async () => {
  const S = state();
  const seen = [];
  const adapter = { spawns: false, supportsTools: false, calls: [], async invoke(o) { this.calls.push(o); return { code: 0, text: ANSWER, stderr: '' }; } };
  const out = await runPipeline({
    adapter, cfg: {}, kind: 'ask', payload: askPayload(S), model: 'm', timeoutMs: 60000,
    state: S, history: S.coach.chat, invokeOpts: { env: {} }, onTranscript: it => seen.push(it)
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(seen.length, 1, 'the one-shot answer is a response_item like the loop\'s last message');
  assert.deepEqual(seen[0], { type: 'message', role: 'assistant', text: 'Three sets, all hit the target.' });
});

test('a plan-shaped ask answer keeps its summary as the assistant line', () => {
  // validateAsk turns an answer with plan-shaped actions into that kind; its result has a
  // summary instead of an answer, and an empty transcript line would lose the reply.
  assert.equal(assistantItemOf('ask', { kind: 'create', result: { summary: 'Made you a plan.' } }).text, 'Made you a plan.');
  assert.equal(assistantItemOf('ask', { kind: 'review', result: { summary: 'Swapped two exercises.' } }).text, 'Swapped two exercises.');
  assert.equal(assistantItemOf('ask', { result: { answer: 'Plain answer.' } }).text, 'Plain answer.');
  assert.equal(assistantItemOf('ask', { nochange: true, reading: 'Nothing to change.' }).text, 'Nothing to change.');
});


test('ask: a revocation while a summary group is in flight stops the next group, and the summary output is capped', async () => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  const revoked = { ...S, coach: { ...S.coach, share: { records: false, measurements: false } } };
  let live = S;
  const adapter = fakeAdapter((n, o) => {
    if (o.tools === null) {
      live = revoked;   // the first group revokes the category while it is pending
      return { code: 0, text: JSON.stringify({ summary: 's'.repeat(40000) }), stderr: '' };
    }
    return { code: 0, text: ANSWER, stderr: '' };
  });
  const out = await run(adapter, S, { stateAt: () => live });
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, 'consent', 'the revoked category stops before the next summary group');
  assert.equal(adapter.calls.filter(c => c.tools === null).length, 1, 'no further summary group is sent');
});

test('ask: a verbose summary reply is clipped before it is carried into the next group', async () => {
  const S = state();
  S.coach = { ...S.coach, chat: Array.from({ length: 60 }, (_, i) => ({
    role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'x'.repeat(900)
  })) };
  const summaries = [];
  const adapter = fakeAdapter((n, o) => {
    if (o.tools === null) {
      summaries.push(o);
      return { code: 0, text: JSON.stringify({ summary: 'y'.repeat(40000) }), stderr: '' };
    }
    return { code: 0, text: ANSWER, stderr: '' };
  });
  const out = await run(adapter, S);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.ok(summaries.length >= 2);
  assert.ok(summaries.every(c => c.maxTokens > 0 && c.maxTokens <= 1200), 'the summary call has its own output ceiling');
  for (const c of summaries.slice(1)) {
    const content = c.messages[0].content;
    assert.ok(estimateTokens(content) <= 8000 + 1000, `the carried summary is bounded, got ${estimateTokens(content)} tokens`);
  }
});
