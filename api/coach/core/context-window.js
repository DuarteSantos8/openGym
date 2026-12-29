/* How much the model can hold, and how many tokens the conversation may spend.
 *
 * Until now the conversation budget was one fixed number of characters for every provider and
 * model. That fits neither end: a 200k-window model was compressed (and paid for a summary
 * call) far too early, and a small local model (8k-16k) could be handed more than its window
 * once the payload, rules, tool definitions and output reservation were added.
 *
 * The window comes from the provider where it tells us: Gemini's model list carries
 * `inputTokenLimit`, OpenRouter's `context_length`, Anthropic's `max_input_tokens` when its
 * list includes it (adapters/http.js caches what a model listing returned, like it does for
 * prices). Otherwise a small static table by model family, in the spirit of opencode's
 * models.dev catalog (limit.context), and finally a conservative default.
 *
 * The models.dev catalog itself is loaded at runtime by api/coach/models-catalog.js (cached
 * on disk, refreshed only when the admin switches the Coach's provider, with no TTL or timer)
 * and set here with setModelCatalog(); a model that appears there after an app update needs
 * no code change to get its window.
 *
 * Tokens are estimated, never counted by a tokenizer: ASCII is taken at about a third of a
 * character per token and everything else (CJK, accents, emoji) at 1.2 tokens per character,
 * both on the generous side. Same idea as opencode's Token.estimate (chars / 4), with a
 * multilingual margin because this app speaks 29 languages.
 */
import { modelLimits, MAX_OUTPUT_TOKENS } from './adapters/http.js';
import { baseUrlFor } from './providers.js';

// Used when neither the provider nor the static table knows the model (a local endpoint whose
// /v1/models carries no window). Most cloud models are 128k or more; this leaves room for the
// conversation without assuming a large one.
export const DEFAULT_CONTEXT_TOKENS = 32000;
// The most the conversation may spend, however large the window is: context is billed by the
// token, and a fitness chat has no use for a 200k-character transcript.
export const MAX_CONVERSATION_TOKENS = 10000;
// Kept free for the provider's own tokenisation differences and for the reply's scaffolding.
export const SAFETY_RATIO = 0.05;

/**
 * A generous token estimate for a string. `chars / 4` is the usual English rule (opencode's
 * Token.estimate); non-ASCII text tokenises far less densely, so those characters cost 1.2.
 * Never throws: anything that is not a string counts as empty.
 */
export function estimateTokens(text) {
  if (typeof text !== 'string' || !text) return 0;
  // Tenths of a token, in integers, so a 100-character string is 30 tokens and not
  // ceil(30.000000000000004) = 31.
  let tenths = 0;
  for (const ch of text) tenths += ch.codePointAt(0) > 0x7f ? 12 : 3;
  return Math.ceil(tenths / 10);
}

// Model families whose window is not returned by any model list. First match wins. Values are
// the documented input windows (or the conservative one of a family); a model not here falls
// through to DEFAULT_CONTEXT_TOKENS.
const STATIC = [
  [/claude/i, 200_000],
  [/gpt-4\.1/i, 1_000_000],
  [/gpt-5/i, 400_000],
  [/gpt-4o|gpt-4-turbo|gpt-4(?!\.1)/i, 128_000],
  [/(?:^|\/)o[134](?:[-.]|$)/i, 200_000],
  [/gemini/i, 1_000_000],
  [/deepseek/i, 128_000],
  [/qwen/i, 32_768],
  [/llama-?(3\.[123]|4)/i, 128_000],
  [/llama|mistral|mixtral|gemma|phi/i, 32_768],
  [/minimax/i, 200_000]
];

/** The static window for a model id, or null when the family is unknown. */
export function staticContextTokens(model) {
  const id = String(model || '');
  if (!id) return null;
  for (const [re, n] of STATIC) if (re.test(id)) return n;
  return null;
}

/* The models.dev catalog, as compacted by api/coach/models-catalog.js:
 *   { [provider]: { [modelId]: { context, input?, output?, toolCall? } } }
 * Kept in memory here (setModelCatalog) so a lookup at job time is synchronous.
 * `apis` maps a provider's declared API base (OpenCode Go's, say) to its models.dev id: an
 * OpenAI-compatible provider pointed at that base is matched by URL, not by our own name. */
let catalog = {};
let catalogApis = {};
export function setModelCatalog(providers, apis = null) {
  catalog = providers && typeof providers === 'object' ? providers : {};
  catalogApis = apis && typeof apis === 'object' ? apis : {};
}
/** The models.dev provider id whose declared API base is this base URL, or null. */
export function catalogProviderForBase(base) {
  const key = String(base || '').trim().toLowerCase().replace(/\/+$/, '');
  return key && catalogApis[key] ? catalogApis[key] : null;
}
// Our provider ids against models.dev's: Gemini is "google" there, the CLI runtimes are their
// API parents, and a compatible endpoint is usually a local server (Ollama / LM Studio).
const PROVIDER_ALIASES = Object.freeze({
  gemini: ['google', 'google-vertex'],
  claude: ['anthropic'],
  codex: ['openai'],
  chatgpt: ['openai'],
  compatible: ['ollama-cloud', 'lmstudio']
});
/**
 * The catalog's entry for this provider/model, trying the provider's models.dev aliases, the
 * vendor prefix (an OpenRouter-style `vendor/model` also names the vendor's own models.dev
 * provider) and a `:tag` suffix. `usable` lets each caller keep walking past entries it cannot
 * use (no window, no tool-calling verdict) instead of stopping at the first name match.
 */
function catalogEntry(provider, model, usable, base = null) {
  const key = String(model || '').trim();
  if (!key) return null;
  const vendor = key.includes('/') ? key.split('/')[0].toLowerCase() : '';
  const providers = [...new Set([
    String(provider || ''),
    ...(PROVIDER_ALIASES[provider] || []),
    // A custom endpoint (openai / compatible pointed at OpenCode Go, …) is known by its URL.
    ...(base ? [catalogProviderForBase(base)] : []),
    ...(vendor ? [vendor, ...(PROVIDER_ALIASES[vendor] || [])] : [])
  ].filter(Boolean))];
  const ids = [key];
  if (key.includes(':')) ids.push(key.replace(/:.*$/, ''));
  if (key.includes('/')) ids.push(key.split('/').pop());
  for (const p of providers) {
    const models = catalog[p];
    if (!models) continue;
    for (const id of ids) if (models[id] && usable(models[id])) return models[id];
  }
  return null;
}

export function catalogModelLimit(provider, model, base = null) {
  return catalogEntry(provider, model, m => m.context > 0, base);
}

/** The model's own output ceiling from models.dev (`limit.output`), or null when unknown. */
export function catalogModelOutput(provider, model, base = null) {
  const entry = catalogEntry(provider, model, m => m.output > 0, base);
  return entry ? entry.output : null;
}

/**
 * Whether models.dev says this model speaks native tool calling: true, false, or null when the
 * catalog does not know the model. Only `false` is acted on (the model picker drops it); an
 * unknown model stays selectable, because the catalog is fetched only when the provider changes.
 */
export function catalogToolCall(provider, model, base = null) {
  const entry = catalogEntry(provider, model, m => typeof m.toolCall === 'boolean', base);
  return entry ? entry.toolCall : null;
}

/** Drop the models the catalog knows cannot call tools; keep everything not known to be unable. */
export function filterToolCallModels(provider, models, base = null) {
  return Array.isArray(models) ? models.filter(m => catalogToolCall(provider, m, base) !== false) : models;
}

/**
 * The context window for the model this job runs on: what the last model listing reported,
 * else the models.dev catalog, else the static table, else DEFAULT_CONTEXT_TOKENS.
 */
export function resolveContextTokens({ id, cfg, model, base = null } = {}) {
  const told = id ? modelLimits(id, cfg, model) : null;
  if (told && told.context > 0) return told.context;
  const known = catalogModelLimit(id, model, base ?? baseOf(id, cfg));
  if (known && known.context > 0) return known.context;
  return staticContextTokens(model) || DEFAULT_CONTEXT_TOKENS;
}

/** The endpoint a provider talks to (for matching a custom base URL to a models.dev provider). */
const baseOf = (id, cfg) => {
  try { return id ? (baseUrlFor(id, cfg) || null) : null; } catch { return null; }
};

/**
 * Input tokens the window holds once the reply's output reservation and the safety margin are
 * taken out. An unset ceiling is the adapter's own default reservation, not zero.
 */
export function availableInputTokens({ contextTokens, maxOutputTokens = 0 } = {}) {
  const ctx = contextTokens > 0 ? contextTokens : DEFAULT_CONTEXT_TOKENS;
  const out = maxOutputTokens > 0 ? maxOutputTokens : MAX_OUTPUT_TOKENS;
  return Math.max(0, ctx - out - Math.ceil(ctx * SAFETY_RATIO));
}

/**
 * The token budget for the conversation given the window, the output reservation, and how many
 * tokens the rules, tool definitions and payload already take. Zero (no history at all) when
 * the window cannot hold those fixed parts. The result is capped at MAX_CONVERSATION_TOKENS.
 */
export function conversationBudgetTokens({ contextTokens, maxOutputTokens = 0, fixedTokens = 0 } = {}) {
  const fixed = Number.isFinite(fixedTokens) && fixedTokens > 0 ? fixedTokens : 0;
  const available = availableInputTokens({ contextTokens, maxOutputTokens }) - fixed;
  return Math.max(0, Math.min(MAX_CONVERSATION_TOKENS, available));
}

// The most output a model may be asked to write in one call when no ceiling is configured:
// opencode's OUTPUT_TOKEN_MAX. A model's own limit.output can be larger (384k on some), and
// reserving all of it would leave no room for the conversation; 32k is enough for a plan or an
// answer, even one whose hidden reasoning is counted against it.
export const OUTPUT_TOKEN_MAX = 32000;

/**
 * How many output tokens the one request may spend. An explicit admin ceiling wins, capped by
 * the model's own output limit when the provider or models.dev knows it (asking for more than a
 * model allows is a 400). With no ceiling configured (0) the model's own limit is used, capped
 * at OUTPUT_TOKEN_MAX and at half the context window so a small model still keeps room for the
 * conversation; an unknown model falls back to the adapter's 16000.
 */
export function resolveMaxOutputTokens({ id, cfg, model, configured = 0, contextTokens = 0, base = null } = {}) {
  const told = id ? modelLimits(id, cfg, model) : null;
  const modelOut = (told && told.output > 0 ? told.output : 0) || (id ? catalogModelOutput(id, model, base ?? baseOf(id, cfg)) : 0) || 0;
  if (configured > 0) return modelOut > 0 ? Math.min(configured, modelOut) : configured;
  if (modelOut > 0) {
    const ctx = contextTokens > 0 ? contextTokens : resolveContextTokens({ id, cfg, model, base: base ?? baseOf(id, cfg) });
    return Math.max(1024, Math.min(modelOut, OUTPUT_TOKEN_MAX, Math.floor(ctx / 2)));
  }
  return MAX_OUTPUT_TOKENS;
}

/**
 * The output reservation the adapter actually gets for this job: the resolved ceiling above,
 * never more than half the window (a model whose `limit.output` equals its `limit.context`
 * would otherwise reserve the whole window and leave no room for the prompt).
 */
export function jobMaxOutputTokens({ id, cfg, model, configured = 0, contextTokens = 0, base = null } = {}) {
  // A known window (provider listing, models.dev, static family) bounds the output to half of
  // it; the conservative 32k default does not — an admin who set 48000 on a local endpoint must
  // not be silently clamped to 16000 just because no window was reported.
  const told = id ? modelLimits(id, cfg, model) : null;
  const known = contextTokens > 0 ? contextTokens
    : ((told && told.context > 0 ? told.context : 0) || catalogModelLimit(id, model, base ?? baseOf(id, cfg))?.context || staticContextTokens(model) || 0);
  const picked = resolveMaxOutputTokens({ id, cfg, model, configured, contextTokens: known || 0, base: base ?? baseOf(id, cfg) });
  return known > 0 ? Math.max(1024, Math.min(picked, Math.floor(known / 2))) : picked;
}

// Tool-call message wrapping (role, call id, name, JSON framing) for five rounds of six calls.
export const TOOL_WRAPPER_TOKENS = 600;
// Conservative per-message framing (role, delimiters) charged wherever a message is admitted.
export const MESSAGE_OVERHEAD_TOKENS = 8;

/**
 * How many tokens of tool output still fit the window after the fixed parts, the conversation
 * and the messages already appended (the agent loop calls this before every result). Measured
 * in estimated tokens, never converted to a character count: a CJK result costs 1.2 tokens per
 * character, so a character-only allowance would admit far more than the window holds. Zero
 * when nothing is left: the result is then returned truncated.
 */
export function toolOutputTokenBudget({ contextTokens, maxOutputTokens = 0, usedTokens = 0 } = {}) {
  const room = availableInputTokens({ contextTokens, maxOutputTokens }) - Math.max(0, usedTokens) - TOOL_WRAPPER_TOKENS;
  return Math.max(0, room);
}
