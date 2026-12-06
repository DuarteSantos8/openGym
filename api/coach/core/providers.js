/* The providers that speak plain HTTPS, described once for both runtimes.
 *
 * The server's config.PROVIDERS spreads these rows in next to the runtime-backed providers
 * (Claude Agent SDK, Codex CLI); the phone reads them directly for its own picker. Keeping the
 * facts in one place is what stops the two ever offering different endpoints or defaults.
 *
 * `defaultModel` is a starting point, not a pin. Every one of these providers lists its models
 * over the same API, and the UI offers that list — a name typed here goes stale, a list does
 * not. `compatible` has no default at all: an OpenAI-compatible endpoint is whatever the owner
 * pointed it at, so the model has to come from what that endpoint actually serves.
 */
export const HTTP_PROVIDERS = Object.freeze({
  anthropic: Object.freeze({
    label: 'Anthropic API', runtime: 'HTTPS', http: true,
    apiKeyEnv: 'ANTHROPIC_API_KEY', oauthEnv: null,
    defaultBase: 'https://api.anthropic.com',
    defaultModel: 'claude-opus-5',
    keyPlaceholder: 'sk-ant-…',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keyPattern: /^sk-ant-[A-Za-z0-9_-]{20,}$/,
    web: true
  }),
  openai: Object.freeze({
    label: 'OpenAI API', runtime: 'HTTPS', http: true,
    apiKeyEnv: 'OPENAI_API_KEY', oauthEnv: null,
    defaultBase: 'https://api.openai.com',
    defaultModel: 'gpt-5.6',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPattern: /^sk-(?!ant-|or-)[A-Za-z0-9_-]{20,}$/,
    web: true
  }),
  gemini: Object.freeze({
    label: 'Google Gemini', runtime: 'HTTPS', http: true,
    apiKeyEnv: 'GEMINI_API_KEY', oauthEnv: null,
    defaultBase: 'https://generativelanguage.googleapis.com',
    // Stable and on the free tier, which is where the Discord setup guide sends people. The
    // 2.5 names are refused for keys made after Google retired them (#758).
    defaultModel: 'gemini-3.8-flash',
    keyPlaceholder: 'AIza… or AQ.…',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPattern: /^(?:AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_.-]{20,})$/,
    web: true
  }),
  minimax: Object.freeze({
    label: 'MiniMax API', runtime: 'HTTPS', http: true,
    apiKeyEnv: 'MINIMAX_API_KEY', oauthEnv: null,
    defaultBase: 'https://api.minimax.io/v1',
    defaultModel: 'MiniMax-M3.1-Flash',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.minimax.io/user-center/basic-information/interface-key'
  }),
  // One sign-in for Claude, GPT, Gemini and the rest, through OpenRouter's own OAuth PKCE flow:
  // the person approves openGym on openrouter.ai and gets back an API key of their own, billed to
  // their OpenRouter credits (core/openrouter-oauth.js). A pasted key works the same.
  openrouter: Object.freeze({
    label: 'OpenRouter', runtime: 'HTTPS', http: true,
    apiKeyEnv: 'OPENROUTER_API_KEY', oauthEnv: null,
    defaultBase: 'https://openrouter.ai/api/v1',
    // OpenRouter's own router: picks a capable model per request, so a fresh sign-in just works.
    defaultModel: 'openrouter/auto',
    keyPlaceholder: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/settings/keys',
    keyPattern: /^sk-or-(?:v\d+-)?[A-Za-z0-9]{20,}$/,
    signIn: 'pkce',
    web: true
  }),
  // Ollama, LM Studio, vLLM, OpenRouter, a corporate gateway: anything that serves the
  // Chat Completions shape. The base URL is the whole configuration; a key is optional
  // because a model on your own LAN usually has none.
  compatible: Object.freeze({
    label: 'OpenAI-compatible endpoint', runtime: 'HTTPS', http: true,
    apiKeyEnv: 'OPENAI_COMPAT_API_KEY', oauthEnv: null,
    defaultBase: null, baseUrl: true, keyOptional: true,
    defaultModel: null,
    keyPlaceholder: '(optional)'
  })
});

export const HTTP_PROVIDER_IDS = Object.freeze(Object.keys(HTTP_PROVIDERS));

/** The provider a pasted key belongs to, by its shape, or null. Only a hint for the setup screen:
 *  the Test button is what proves a key. */
export function providerOfKey(raw) {
  const key = String(raw || '').trim();
  if (!key) return null;
  for (const id of HTTP_PROVIDER_IDS) if (HTTP_PROVIDERS[id].keyPattern && HTTP_PROVIDERS[id].keyPattern.test(key)) return id;
  return null;
}

/* What a model roughly costs, as a hint next to its name in the picker: 'low', 'mid' or 'high'.
 * An exact price where the listing carries one (OpenRouter: USD per token), else read off the
 * name, since the other providers' model lists carry no prices. Null when there is no telling. */
export function priceTier(model, price) {
  if (price && Number.isFinite(price.prompt) && Number.isFinite(price.completion)) {
    const perM = (price.prompt * 3 + price.completion) / 4 * 1e6;
    if (perM === 0) return 'free';
    return perM < 1 ? 'low' : perM < 6 ? 'mid' : 'high';
  }
  const m = String(model || '').toLowerCase();
  if (!m) return null;
  if (/:free\b/.test(m)) return 'free';
  if (/haiku|mini|nano|flash|lite|small|8b|7b|3b|\bm\d.*flash/.test(m)) return 'low';
  if (/opus|fable|mythos|-pro\b|ultra|\bo\d-pro|gpt-\d+(?:\.\d+)?-pro/.test(m)) return 'high';
  if (/sonnet|gpt-|gemini|claude|deepseek|qwen|llama|mistral|minimax/.test(m)) return 'mid';
  return null;
}

/** The base URL a provider will actually be called at: the configured override, else the default. */
export function baseUrlFor(id, cfg) {
  const meta = HTTP_PROVIDERS[id];
  const set = cfg && cfg.providerOptions && cfg.providerOptions[id] && cfg.providerOptions[id].baseUrl;
  const raw = (typeof set === 'string' && set.trim()) || (meta && meta.defaultBase) || '';
  return raw.replace(/\/+$/, '');
}

/* Extra static headers a provider is called with (compatible endpoints only in practice):
 * gateways that demand routing/session headers (opencode Go's `x-opencode-session`,
 * `X-Title` style attribution headers elsewhere). Stored plaintext next to baseUrl —
 * routing aids, not credentials. Caps keep a mis-paste from becoming a smuggling vector:
 * at most 8 entries, token-shaped names, short values, and the names that would
 * override auth framing or transport are refused outright (re-checked at send time). */
export const MAX_HEADERS = 8;
export const MAX_HEADER_VALUE = 500;
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/i;
const RESERVED_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'content-type', 'content-length',
  'host', 'connection', 'transfer-encoding', 'upgrade', 'cookie', 'set-cookie'
]);
export const isReservedHeader = name => RESERVED_HEADERS.has(String(name || '').toLowerCase());

export function validateHeaders(raw) {
  if (raw == null || raw === '') return { ok: true, value: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'headers must be an object of name to value' };
  const names = Object.keys(raw);
  if (names.length > MAX_HEADERS) return { ok: false, error: `at most ${MAX_HEADERS} headers` };
  const out = {};
  for (const name of names) {
    const n = String(name).toLowerCase();
    if (!HEADER_NAME.test(name) || name.length > 64) return { ok: false, error: `bad header name: ${name}` };
    if (isReservedHeader(n)) return { ok: false, error: `header is reserved: ${name}` };
    const v = raw[name];
    if (typeof v !== 'string' || !v.trim()) return { ok: false, error: `header ${name} needs a value` };
    if (v.length > MAX_HEADER_VALUE) return { ok: false, error: `header ${name} is too long` };
    out[n] = v.trim();
  }
  return { ok: true, value: Object.keys(out).length ? out : null };
}

/** The extra headers a provider call carries: the configured map minus anything reserved
 *  (validated at write; this is the belt to that suspenders — a stored map from before a
 *  name was reserved must not override auth framing). */
export function extraHeadersFor(id, cfg) {
  const set = cfg && cfg.providerOptions && cfg.providerOptions[id] && cfg.providerOptions[id].headers;
  if (!set || typeof set !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(set)) {
    if (!isReservedHeader(k) && typeof v === 'string' && v) out[String(k).toLowerCase()] = v;
  }
  return out;
}

/**
 * Only http(s), only a parseable URL, and never credentials in it — a base URL is admin
 * configuration, but "admin-configured" and "safe to log" are different properties, and the
 * host is written into the job log so an operator can see where jobs went.
 */
export function validateBaseUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: true, value: null };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: 'not a valid URL' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'only http:// and https:// endpoints are supported' };
  if (u.username || u.password) return { ok: false, error: 'put the key in the credential field, not in the URL' };
  // Azure OpenAI's portal hands out a full Responses or deployment URL with ?api-version=…;
  // the Coach speaks Chat Completions under Azure's versionless v1 path instead (#869).
  const azure = /(^|\.)(openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/i.test(u.hostname);
  const fullPath = /\/(chat\/completions|responses|completions)\/?$/i.test(u.pathname);
  if (azure && (u.search || fullPath || !/\/openai\/v1\/?$/i.test(u.pathname))) return { ok: false, error: `for Azure OpenAI use https://${u.hostname}/openai/v1 as the base URL and the deployment name as the model` };
  if (u.search || u.hash) return { ok: false, error: 'a base URL has no query string' };
  if (fullPath) return { ok: false, error: 'enter the base URL only, without /chat/completions or /responses at the end' };
  return { ok: true, value: u.toString().replace(/\/+$/, '') };
}
