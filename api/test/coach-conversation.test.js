/* Conversation memory for the chat: append-only messages, compressed only when over budget. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState } from './helpers.mjs';

tempData();
const {
  chatHistory, fitConversation, splitConversation, digestConversation, summaryInput, summaryChunks, renderConversation, currentTexts,
  conversationSummaryBudget, CONVERSATION_BUDGET_TOKENS, CONVERSATION_SUMMARY_TOKENS,
  CONVERSATION_SUMMARY_HEADING_TOKENS, SUMMARY_INPUT_TOKENS, clipToTokens
} = await import('../coach/core/conversation.js');
const { estimateTokens, MESSAGE_OVERHEAD_TOKENS } = await import('../coach/core/context-window.js');
const { buildPromptParts, buildAgentPrompt } = await import('../coach/core/prompt.js');
const payloadLib = await import('../coach/core/payload.js');

const turn = (i, role) => ({ role, kind: 'text', text: `${i}:` + 'x'.repeat(10) });

test('chatHistory: append-only — every turn is kept, no 6-line cap, only the conversation kinds', () => {
  const chat = Array.from({ length: 20 }, (_, i) => turn(i, i % 2 ? 'coach' : 'user')).concat([
    { role: 'user', kind: 'intake' },
    { role: 'coach', kind: 'error', text: 'the provider failed' },
    { role: 'coach', kind: 'applied', text: 'Applied 2 changes' },
    { role: 'coach', kind: 'proposal', text: 'proposal details' },
    { role: 'coach', kind: 'nochange', text: 'nothing to change' },
    { role: 'user', kind: 'text', text: 'and now?' }
  ]);
  const msgs = chatHistory(chat, ['and now?']);
  assert.equal(msgs.length, 21, '20 turns plus the verdict, none cut at 6');
  assert.equal(msgs[0].content, '0:' + 'x'.repeat(10));
  assert.deepEqual(msgs.slice(-1).map(m => [m.role, m.content]), [['assistant', 'nothing to change']]);
});

test('chatHistory: the message being sent is not echoed, long turns stay whole, and fields are dropped', () => {
  const chat = [
    { role: 'user', kind: 'text', text: 'q', privateField: 'not context' },
    { role: 'coach', kind: 'text', text: 'y'.repeat(20000), privateField: 'nope' },
    { role: 'user', kind: 'text', text: 'current question' }
  ];
  const msgs = chatHistory(chat, ['current question']);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].content, 'q');
  assert.equal(msgs[1].content, 'y'.repeat(20000), 'conversation messages are not content-clipped');
  assert.ok(!JSON.stringify(msgs).includes('privateField'));
  assert.ok(!JSON.stringify(msgs).includes('current question'));
});

test('fitConversation: under budget nothing changes; over budget the oldest stretch becomes a digest', () => {
  const small = chatHistory(Array.from({ length: 4 }, (_, i) => turn(i, i % 2 ? 'coach' : 'user')));
  const keptAll = fitConversation(small, 10000);
  assert.equal(keptAll.summary, null);
  assert.deepEqual(keptAll.messages, small);

  const big = chatHistory(Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'coach' : 'user', kind: 'text', text: `${i}:` + 'z'.repeat(900) })));
  const fitted = fitConversation(big, CONVERSATION_BUDGET_TOKENS);
  assert.ok(fitted.summary, 'the oldest stretch is compressed, not dropped');
  assert.ok(estimateTokens(fitted.summary) <= CONVERSATION_SUMMARY_TOKENS);
  assert.ok(fitted.summary.includes('Lifter:') && fitted.summary.includes('Coach:'));
  assert.ok(fitted.messages.length > 0 && fitted.messages.length < big.length);
  // The newest turn is kept verbatim and in order.
  assert.equal(fitted.messages[fitted.messages.length - 1].content, big[big.length - 1].content);
  assert.ok(fitted.messages.every((m, i) => i === 0 || big.indexOf(m) > big.indexOf(fitted.messages[i - 1])));
  // Digest plus kept turns together fit the budget.
  assert.ok(estimateTokens(fitted.summary) + fitted.messages.reduce((n, m) => n + estimateTokens(m.content), 0) <= CONVERSATION_BUDGET_TOKENS);
});

test('chatHistory: an earlier identical question stays; only the message being sent is skipped', () => {
  const chat = [
    { role: 'user', kind: 'text', text: 'how many sets?' },
    { role: 'coach', kind: 'text', text: 'Three.' },
    { role: 'user', kind: 'text', text: 'how many sets?' }
  ];
  const msgs = chatHistory(chat, ['how many sets?']);
  assert.deepEqual(msgs.map(m => [m.role, m.content]), [['user', 'how many sets?'], ['assistant', 'Three.']]);
});

test('splitConversation / digestConversation: the fallback digest and the summary input are bounded', () => {
  const big = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:` + 'q'.repeat(900) }));
  const { older, kept } = splitConversation(big, CONVERSATION_BUDGET_TOKENS);
  assert.ok(older.length > 0 && kept.length > 0);
  assert.equal(older.length + kept.length, big.length);
  const digest = digestConversation(older);
  assert.ok(digest.length > 0 && estimateTokens(digest) <= CONVERSATION_SUMMARY_TOKENS);
  assert.ok(digest.split('\n').every(line => line.startsWith('Lifter: ') || line.startsWith('Coach: ')), 'whole lines only');
  // A conversation under budget has nothing to summarize.
  assert.deepEqual(splitConversation(big.slice(0, 3), CONVERSATION_BUDGET_TOKENS), { older: [], kept: big.slice(0, 3) });
  // The summary call gets the most recent SUMMARY_INPUT_TOKENS of the older stretch.
  const huge = [{ role: 'user', content: 'a'.repeat(40000) }, { role: 'assistant', content: 'tail' }];
  assert.ok(estimateTokens(summaryInput(huge)) <= SUMMARY_INPUT_TOKENS);
  assert.ok(summaryInput(huge).endsWith('Coach: tail'));
  // clipToTokens cuts CJK by token estimate, not by character count.
  assert.ok(estimateTokens(clipToTokens('膝'.repeat(500), 100)) <= 100);
});

test('splitConversation / fitConversation with a zero budget: no digest and no newest turn', () => {
  const big = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:` + 'q'.repeat(900) }));
  assert.deepEqual(splitConversation(big, 0), { older: [], kept: [] });
  assert.deepEqual(fitConversation(big, 0), { summary: null, messages: [] });
  assert.deepEqual(splitConversation(big, -5), { older: [], kept: [] });
});

test('splitConversation never clips a turn; an oversized newest turn moves to the summary side', () => {
  const big = [
    { role: 'user', content: 'old: ' + 'a'.repeat(2000) },
    { role: 'assistant', content: 'new: ' + 'b'.repeat(4000) }
  ];
  const budget = 100;
  const { older, kept } = splitConversation(big, budget);
  assert.ok(older.length > 0, 'the oversized turn is summarized rather than cut');
  assert.ok(kept.every(m => big.some(x => x.content === m.content)), 'every kept turn is verbatim');
  const summaryLeft = conversationSummaryBudget(kept, budget, { headingTokens: CONVERSATION_SUMMARY_HEADING_TOKENS });
  const fitted = fitConversation(big, budget);
  assert.ok(estimateTokens(fitted.summary || '') <= summaryLeft);
  assert.ok(estimateTokens(fitted.summary || '') + CONVERSATION_SUMMARY_HEADING_TOKENS
    + fitted.messages.reduce((n, m) => n + estimateTokens(m.content) + MESSAGE_OVERHEAD_TOKENS, 0) <= budget);
});

test('splitConversation charges message framing and the summary heading to the budget', () => {
  const turns = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' }));
  const budget = 100;
  const { older, kept } = splitConversation(turns, budget);
  assert.ok(older.length > 0 && kept.length > 0);
  const keptCost = kept.reduce((n, m) => n + estimateTokens(m.content) + MESSAGE_OVERHEAD_TOKENS, 0);
  const summaryBudget = conversationSummaryBudget(kept, budget, { headingTokens: CONVERSATION_SUMMARY_HEADING_TOKENS });
  assert.ok(keptCost + CONVERSATION_SUMMARY_HEADING_TOKENS + summaryBudget <= budget);
});

test('renderConversation: the one-shot prompt gets the whole conversation, with the digest when needed', () => {
  const chat = [{ role: 'user', kind: 'text', text: 'first' }, { role: 'coach', kind: 'text', text: 'second' }];
  const text = renderConversation(chat, []);
  assert.equal(text, 'Lifter: first\n\nCoach: second\n\n');
  assert.equal(renderConversation([], []), '');
});

test('buildAgentPrompt: rules and tools as system, conversation as messages, payload last', () => {
  const S = sampleState();
  const chat = [{ role: 'user', kind: 'text', text: 'what is my waist?' }, { role: 'coach', kind: 'text', text: 'Last was 80 cm.' }];
  S.coach = { ...S.coach, chat };
  const payload = payloadLib.build(S, { handle: 'h'.repeat(16), kind: 'ask', note: 'and my weight?' });
  const turnOut = buildAgentPrompt({ kind: 'ask', payload, history: chat });
  assert.match(turnOut.system, /Read-only tools/);
  assert.match(turnOut.system, /Output is JSON and nothing else/);
  assert.deepEqual(turnOut.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(turnOut.messages[0].content, 'what is my waist?');
  assert.match(turnOut.messages[2].content, /## Payload/);
  assert.equal(currentTexts(payload)[0], 'and my weight?');
});

test('buildPromptParts: a single-shot ask/adapt prompt carries the conversation ahead of the payload', () => {
  const S = sampleState();
  const chat = [{ role: 'user', kind: 'text', text: 'first question' }, { role: 'coach', kind: 'text', text: 'first answer' }];
  const payload = payloadLib.build(S, { handle: 'h'.repeat(16), kind: 'ask', note: 'second question' });
  const parts = buildPromptParts('ask', payload, null, { history: chat });
  assert.match(parts.system, /Output is JSON and nothing else/);
  assert.doesNotMatch(parts.system, /Read-only tools/);
  assert.match(parts.user, /## Conversation so far/);
  assert.match(parts.user, /first question/);
  assert.ok(parts.user.indexOf('first answer') < parts.user.indexOf('## Payload'));
  // Without history (review/create and the existing tests) nothing changed.
  const plain = buildPromptParts('review', payloadLib.build(S, { handle: 'h'.repeat(16), kind: 'review' }));
  assert.doesNotMatch(plain.user, /Conversation so far/);
});


test('summaryChunks: every older turn is read, in groups within SUMMARY_INPUT_TOKENS', () => {
  const big = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:` + 'q'.repeat(900) }));
  const chunks = summaryChunks(big);
  assert.ok(chunks.length >= 2, 'a long older stretch takes several calls');
  assert.ok(chunks.every(c => estimateTokens(c) <= SUMMARY_INPUT_TOKENS));
  const all = chunks.join('\n');
  for (let i = 0; i < big.length; i++) assert.ok(all.includes(`${i}:`), `turn ${i} was read`);
  // A single turn larger than one call is clipped, never dropped, and never spills into another group.
  const huge = summaryChunks([{ role: 'user', content: 'a'.repeat(40000) }, { role: 'assistant', content: 'tail' }]);
  assert.equal(huge.length, 2);
  assert.ok(estimateTokens(huge[0]) <= SUMMARY_INPUT_TOKENS);
  assert.equal(huge[1], 'Coach: tail');
});


test('summaryChunks charges the join separator, so no group exceeds SUMMARY_INPUT_TOKENS', () => {
  const turns = Array.from({ length: 200 }, (_, i) => ({ role: 'user', content: 'a'.repeat(125) }));
  for (const c of summaryChunks(turns)) {
    assert.ok(estimateTokens(c) <= SUMMARY_INPUT_TOKENS, `chunk of ${estimateTokens(c)} tokens`);
  }
});
