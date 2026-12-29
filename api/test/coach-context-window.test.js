/* The conversation budget is sized from the model's context window: provider-reported where a
 * model listing carries it (Gemini, OpenRouter, Anthropic when present), else a static table,
 * else a conservative default. Tokens are estimated, never tokenised (CJK costs more per char). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers.mjs';

tempData();
const {
  estimateTokens, staticContextTokens, resolveContextTokens, conversationBudgetTokens,
  availableInputTokens, toolOutputTokenBudget, resolveMaxOutputTokens, jobMaxOutputTokens, catalogModelOutput,
  DEFAULT_CONTEXT_TOKENS, MAX_CONVERSATION_TOKENS, SAFETY_RATIO, setModelCatalog, catalogModelLimit, OUTPUT_TOKEN_MAX
} = await import('../coach/core/context-window.js');
const { MAX_OUTPUT_TOKENS } = await import('../coach/core/adapters/http.js');
const gemini = (await import('../coach/core/adapters/gemini.js')).default;
const openrouter = (await import('../coach/core/adapters/openrouter.js')).default;
const anthropic = (await import('../coach/core/adapters/anthropic.js')).default;

test('estimateTokens: ASCII at ~0.3/char, everything else at 1.2/char, empty is zero', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens(null), 0);
  assert.equal(estimateTokens('a'.repeat(100)), 30);
  assert.equal(estimateTokens('膝'.repeat(10)), 12);
  assert.ok(estimateTokens('膝'.repeat(10)) > estimateTokens('a'.repeat(10)));
});

test('staticContextTokens: known families, and null for the unknown', () => {
  assert.equal(staticContextTokens('claude-opus-5'), 200000);
  assert.equal(staticContextTokens('anthropic/claude-sonnet-4.5'), 200000);
  assert.equal(staticContextTokens('gpt-5.6'), 400000);
  assert.equal(staticContextTokens('gpt-4o'), 128000);
  assert.equal(staticContextTokens('openai/o3'), 200000);
  assert.equal(staticContextTokens('google/gemini-3.8-flash'), 1000000);
  assert.equal(staticContextTokens('qwen2.5:3b'), 32768);
  assert.equal(staticContextTokens('deepseek-v4.1-flash-1017'), 128000);
  assert.equal(staticContextTokens('mystery-model'), null);
  assert.equal(staticContextTokens(''), null);
});

test('conversationBudgetTokens: window minus output, safety and the fixed parts; capped; zero when it cannot fit', () => {
  const ctx = 8000;
  const got = conversationBudgetTokens({ contextTokens: ctx, maxOutputTokens: 2000, fixedTokens: 3500 });
  assert.equal(got, ctx - 2000 - Math.ceil(ctx * SAFETY_RATIO) - 3500);
  // A window too small for the fixed parts leaves no conversation at all.
  assert.equal(conversationBudgetTokens({ contextTokens: 4000, maxOutputTokens: 4000, fixedTokens: 100 }), 0);
  // A huge window still spends at most MAX_CONVERSATION_TOKENS.
  assert.equal(conversationBudgetTokens({ contextTokens: 200000, maxOutputTokens: 16000, fixedTokens: 1000 }), MAX_CONVERSATION_TOKENS);
  // Unknown window falls back to the default.
  assert.equal(conversationBudgetTokens({ maxOutputTokens: 1000, fixedTokens: 1000 }), MAX_CONVERSATION_TOKENS);
  // An unset output ceiling reserves the adapter default (16k), not zero.
  assert.equal(conversationBudgetTokens({ contextTokens: 8000, fixedTokens: 100 }), 0);
});

test('resolveContextTokens: static table, then what a model listing reported, then the default', async () => {
  assert.equal(resolveContextTokens({ id: 'openai', cfg: {}, model: 'gpt-5' }), 400000);
  assert.equal(resolveContextTokens({ id: 'openai', cfg: {}, model: 'unknown-model' }), DEFAULT_CONTEXT_TOKENS);
  assert.equal(resolveContextTokens({ id: 'openai', cfg: {}, model: null }), DEFAULT_CONTEXT_TOKENS);

  const fake = body => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });

  // Gemini: inputTokenLimit on the model list.
  await gemini.models({}, { GEMINI_API_KEY: 'k' }, { fetch: async () => fake({ models: [{ name: 'models/gemini-z', inputTokenLimit: 65536, outputTokenLimit: 8192, supportedGenerationMethods: ['generateContent'] }] }) });
  assert.equal(resolveContextTokens({ id: 'gemini', cfg: {}, model: 'gemini-z' }), 65536);

  // OpenRouter: context_length on the model list.
  await openrouter.models({}, { OPENROUTER_API_KEY: 'k' }, { fetch: async () => fake({ data: [{ id: 'acme/fast', context_length: 131072 }] }) });
  assert.equal(resolveContextTokens({ id: 'openrouter', cfg: {}, model: 'acme/fast' }), 131072);

  // Anthropic: read when the Models API carries a window.
  await anthropic.models({}, { ANTHROPIC_API_KEY: 'k' }, { fetch: async () => fake({ data: [{ id: 'claude-windowed', max_input_tokens: 150000 }, { id: 'claude-plain' }] }) });
  assert.equal(resolveContextTokens({ id: 'anthropic', cfg: {}, model: 'claude-windowed' }), 150000);
  // …and the static table answers for the one it did not.
  assert.equal(resolveContextTokens({ id: 'anthropic', cfg: {}, model: 'claude-plain' }), 200000);
});

test('availableInputTokens / toolOutputTokenBudget: the free room and zero when nothing fits', () => {
  assert.equal(availableInputTokens({ contextTokens: 32000, maxOutputTokens: 4000 }), 32000 - 4000 - Math.ceil(32000 * SAFETY_RATIO));
  // An unset output ceiling reserves the adapter default.
  assert.equal(availableInputTokens({ contextTokens: 100000 }), 100000 - MAX_OUTPUT_TOKENS - 5000);
  // A window smaller than the output reservation leaves nothing.
  assert.equal(availableInputTokens({ contextTokens: 2000, maxOutputTokens: 3000 }), 0);

  // The tool allowance is what remains after the fixed parts and the tool-wrapper reserve.
  assert.equal(toolOutputTokenBudget({ contextTokens: 200000, maxOutputTokens: 4000, usedTokens: 1000 }),
    availableInputTokens({ contextTokens: 200000, maxOutputTokens: 4000 }) - 1000 - 600);
  assert.equal(toolOutputTokenBudget({ contextTokens: 8000, maxOutputTokens: 1000, usedTokens: 3000 }),
    availableInputTokens({ contextTokens: 8000, maxOutputTokens: 1000 }) - 3000 - 600);
  assert.equal(toolOutputTokenBudget({ contextTokens: 2000, maxOutputTokens: 2000, usedTokens: 100 }), 0);
});

test('the models.dev catalog answers before the static table, and a provider model list answers before the catalog', () => {
  setModelCatalog({
    google: { 'gemini-cat': { context: 777777, output: 1000 }, 'gemini-z': { context: 555555 } },
    openrouter: { 'acme/known': { context: 123456 } }
  });
  assert.equal(resolveContextTokens({ id: 'gemini', cfg: {}, model: 'gemini-cat' }), 777777);
  assert.equal(resolveContextTokens({ id: 'openrouter', cfg: {}, model: 'acme/known' }), 123456);
  // The provider's own model listing (recorded above: 65536) still wins over the catalog.
  assert.equal(resolveContextTokens({ id: 'gemini', cfg: {}, model: 'gemini-z' }), 65536);
  // Not in the catalog: the static family entry still answers.
  assert.equal(resolveContextTokens({ id: 'openai', cfg: {}, model: 'gpt-5' }), 400000);
  setModelCatalog(null);
  assert.equal(catalogModelLimit('google', 'gemini-cat'), null);
});


test('resolveMaxOutputTokens: 0 = auto from the model (models.dev / model list), explicit capped by model + half window', () => {
  setModelCatalog({
    openrouter: { 'acme/small': { context: 8000, output: 4000 } },
    openai: { 'gpt-big': { context: 1000000, output: 384000 }, 'gpt-mid': { context: 128000, output: 128000 } }
  });
  // Auto: the model's own output limit, capped at 32k and half the context window.
  assert.equal(resolveMaxOutputTokens({ id: 'openrouter', cfg: {}, model: 'acme/small', configured: 0 }), 4000);
  assert.equal(resolveMaxOutputTokens({ id: 'openai', cfg: {}, model: 'gpt-big', configured: 0 }), OUTPUT_TOKEN_MAX);
  // limit.output == limit.context: the 32k cap still keeps room for the prompt.
  assert.equal(jobMaxOutputTokens({ id: 'openai', cfg: {}, model: 'gpt-mid', configured: 0 }), OUTPUT_TOKEN_MAX);
  // An explicit admin ceiling wins, but never above the model's own limit; unknown models keep it as is.
  assert.equal(resolveMaxOutputTokens({ id: 'openrouter', cfg: {}, model: 'acme/small', configured: 48000 }), 4000);
  assert.equal(resolveMaxOutputTokens({ id: 'openai', cfg: {}, model: 'gpt-big', configured: 48000 }), 48000);
  assert.equal(resolveMaxOutputTokens({ id: 'openai', cfg: {}, model: 'mystery', configured: 48000 }), 48000);
  // 0 with no catalog entry and no static output limit: the adapter default 16000.
  setModelCatalog(null);
  assert.equal(resolveMaxOutputTokens({ id: 'openai', cfg: {}, model: 'mystery', configured: 0 }), MAX_OUTPUT_TOKENS);
  assert.equal(catalogModelOutput('openai', 'gpt-big'), null);
});
