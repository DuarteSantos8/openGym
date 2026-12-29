/* OpenAI — and, through compatible.js, everything that speaks its Chat Completions shape.
 *
 * Chat Completions rather than the newer Responses API on purpose: it is the one request shape
 * Ollama, LM Studio, vLLM, OpenRouter and OpenAI itself all serve, so one implementation covers
 * two providers. `compatible` reuses this spec with a different base URL and an optional key.
 */
import { httpAdapter } from './http.js';
import { SYSTEM_PROMPT } from '../system-prompt.js';

// `maxTokensField` and `temperature` may be functions of { model, base }: a compatible endpoint
// learns from the model and host which request shape it is likely to want (#869).
export function chatCompletionsSpec(id, { maxTokensField = 'max_completion_tokens', temperature = null, versionlessFallback = false, compatLadder = false, toolLoop = false } = {}) {
  // Tool loop: the same Chat Completions envelope plus function tools. The model either
  // returns `tool_calls` (finish_reason "tool_calls") or the JSON answer as content.
  // Only providers known to serve function calling get it (openai, openrouter); minimax and
  // the generic compatible endpoint stay single-shot.
  const chat = toolLoop ? {
    body: ({ model, system, messages, tools, schema, maxTokens, base }) => {
      const offered = Array.isArray(tools) && tools.length > 0;
      return {
        model,
        messages: [
          { role: 'system', content: system ? SYSTEM_PROMPT + '\n\n' + system : SYSTEM_PROMPT },
          ...toOpenAIMessages(messages)
        ],
        ...withTemperature(typeof temperature === 'function' ? temperature({ model, base }) : temperature),
        // JSON mode is not sent alongside tools: several gateways (OpenCode Go's DeepSeek,
        // some OpenRouter upstreams) stop emitting tool_calls when response_format is set,
        // and the system prompt already asks for the JSON answer; the validator is the gate
        // either way. The final answer turn (tools spent or none offered) still gets the schema.
        ...(offered ? {} : {
          response_format: schema
            ? { type: 'json_schema', json_schema: { name: 'coach_answer', schema } }
            : { type: 'json_object' }
        }),
        [typeof maxTokensField === 'function' ? maxTokensField({ model, base }) : maxTokensField]: maxTokens,
        ...(offered
          ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }
          : {})
      };
    },
    read: readChatMessage
  } : null;
  const spec = {
    id,
    versionlessFallback,
    compatLadder,
    path: () => '/v1/chat/completions',
    modelsPath: '/v1/models',
    headers: key => (key ? { authorization: 'Bearer ' + key } : {}),
    // The rules ride in the system message, byte-identical for every job of a task, so a
    // llama.cpp/Ollama endpoint can reuse its KV prefix cache and only ever re-processes the
    // payload. A schema, when given, turns JSON mode into grammar-constrained decoding —
    // the answer cannot leave the shape, which is most of what the repair round used to fix.
    body: ({ model, prompt, system, schema, maxTokens, base }) => ({
      model,
      messages: [
        { role: 'system', content: system ? SYSTEM_PROMPT + '\n\n' + system : SYSTEM_PROMPT },
        { role: 'user', content: prompt }
      ],
      ...withTemperature(typeof temperature === 'function' ? temperature({ model, base }) : temperature),
      response_format: schema
        ? { type: 'json_schema', json_schema: { name: 'coach_answer', schema } }
        : { type: 'json_object' },
      [typeof maxTokensField === 'function' ? maxTokensField({ model, base }) : maxTokensField]: maxTokens
    }),
    // The 400 that says the schema is not strict enough gets a strict-schema copy of the same
    // request once (see strictSchema below); a server that rejects even that, or rejects
    // schema/JSON mode outright, still gets the plain-JSON fallbacks below.
    withStrictSchema: body => (body.response_format && body.response_format.type === 'json_schema'
      ? { ...body, response_format: { ...body.response_format, json_schema: { ...body.response_format.json_schema, schema: strictSchema(body.response_format.json_schema.schema) } } }
      : body),
    // A server that rejects schema/JSON mode gets the same request once more with plain JSON
    // mode, then without any; the parser copes with a fenced answer and the validator is the
    // gate either way.
    withoutJsonMode: body => (body.response_format && body.response_format.type === 'json_schema'
      ? { ...body, response_format: { type: 'json_object' } }
      : (() => { const { response_format: _rf, ...rest } = body; return rest; })()),
    // The rungs of the compatibility ladder in http.js (#804), each one change to the request.
    // Every one is a no-op on a request that does not carry what it changes; http.js skips those.
    compat: {
      strict: body => spec.withStrictSchema(body),
      non_reasoning: body => ({ ...body, enable_thinking: false }),
      json_object: body => (body.response_format && body.response_format.type === 'json_schema' ? { ...body, response_format: { type: 'json_object' } } : body),
      tokens: body => {
        const from = 'max_tokens' in body ? 'max_tokens' : 'max_completion_tokens' in body ? 'max_completion_tokens' : null;
        if (!from) return body;
        const { [from]: n, ...rest } = body;
        return { ...rest, [from === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens']: n };
      },
      temperature: body => { const { temperature: _t, ...rest } = body; return rest; },
      plain: body => { const { response_format: _rf, ...rest } = body; return rest; }
    },
    errorMessage: data => {
      const e = data && data.error;
      if (!e || typeof e === 'string') return e || null;
      // OpenRouter wraps the upstream provider's own error: its message is a generic "Provider
      // returned error" and the provider's words are in metadata.raw, usually as JSON. Those words
      // are what an owner needs to see, and what the JSON-mode fallback in http.js matches on.
      const raw = e.metadata && e.metadata.raw;
      let inner = null;
      if (typeof raw === 'string' && raw) {
        try {
          const j = JSON.parse(raw);
          inner = (j && j.error && (typeof j.error === 'string' ? j.error : j.error.message)) || null;
        } catch { inner = raw; }
      }
      return inner && inner !== e.message ? `${e.message}: ${inner}` : e.message;
    },
    readText: data => {
      const out = readChatMessage(data);
      if (out.error) return out;
      const { toolCalls: _tc, ...rest } = out;
      return rest;
    },
    ...(chat ? { chat } : {}),
    // Streamed (#1035): the deltas folded back into one Chat Completions answer. Citations a
    // search-enabled model attaches (url_citation annotations) come along for the sources line.
    stream: {
      body: b => ({ ...b, stream: true }),
      fold: events => foldChatStream(events)
    },
    readModels: data => {
      const ids = (data.data || data.models || []).map(m => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean);
      // OpenAI's own list is everything the account can call — speech, embeddings, image
      // models, realtime and Responses-only variants — and a person picking "the first one that
      // looks right" out of eighty names lands on one Chat Completions refuses with a 400 or
      // 404 the app can only show as "couldn't run". Keep what this request shape can use.
      // A compatible endpoint (Ollama, LM Studio, OpenRouter) serves what it serves, unfiltered.
      if (id !== 'openai') return ids;
      // A proxy or stand-in that answers under OpenAI's own base URL may serve names the
      // filter does not know; an empty picker would be worse than a long one.
      const chat = ids.filter(isChatModel);
      return chat.length ? chat : ids;
    }
  };
  return spec;
}

/** Chat Completions stream events (`data: {choices:[{delta}]}`) as one non-streamed answer. */
export function foldChatStream(events) {
  let content = '', finish = null, any = false;
  const annotations = [];
  // Tool calls stream as per-index fragments: an id once, then the name and the JSON arguments
  // in pieces. Joining them back makes the same `message.tool_calls` a one-shot call carries.
  const toolCalls = [];
  for (const { data: ev } of events) {
    const choice = ev && Array.isArray(ev.choices) ? ev.choices[0] : null;
    if (!choice) continue;
    any = true;
    const d = choice.delta || choice.message || {};
    if (typeof d.content === 'string') content += d.content;
    if (Array.isArray(d.annotations)) annotations.push(...d.annotations);
    if (Array.isArray(d.tool_calls)) {
      for (const tc of d.tool_calls) {
        if (!tc || typeof tc !== 'object') continue;
        // A new call usually carries an index; when a provider omits it, a fragment with an id
        // opens the next call and a fragment without one continues the last.
        const i = Number.isInteger(tc.index) ? tc.index : (tc.id ? toolCalls.length : Math.max(0, toolCalls.length - 1));
        const cur = toolCalls[i] || (toolCalls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (tc.id) cur.id = tc.id;
        if (tc.function && typeof tc.function.name === 'string') cur.function.name += tc.function.name;
        if (tc.function && typeof tc.function.arguments === 'string') cur.function.arguments += tc.function.arguments;
      }
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  const calls = toolCalls.filter(Boolean);
  return any ? { choices: [{ message: { content, ...(annotations.length ? { annotations } : {}), ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finish }] } : null;
}

/** One Chat Completions message (streamed or not) as { text, toolCalls?, truncated, sources?, error? }. */
export function readChatMessage(data) {
  const choice = (data.choices || [])[0];
  if (!choice) return { error: 'the answer had no choices' };
  const msg = choice.message || {};
  const content = msg.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(p => p.text || '').join('') : '';
  const toolCalls = (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((tc, i) => {
    const fn = (tc && tc.function) || {};
    const raw = fn.arguments;
    let args = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) args = raw;
    else if (typeof raw === 'string' && raw.trim()) {
      try { const p = JSON.parse(raw); if (p && typeof p === 'object' && !Array.isArray(p)) args = p; } catch { /* leave {} */ }
    }
    return { id: String((tc && tc.id) || 'call_' + i), name: String(fn.name || (tc && tc.name) || ''), args };
  }).filter(tc => tc.name);
  const sources = citationsOf(msg.annotations);
  return { text, ...(toolCalls.length ? { toolCalls } : {}), truncated: choice.finish_reason === 'length', ...(sources.length ? { sources } : {}) };
}

/** Neutral messages → Chat Completions messages: system stays where the spec put it. */
export function toOpenAIMessages(messages) {
  const out = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: String(m.callId || ''), content: contentText(m.content) });
    } else if (m.role === 'assistant') {
      const calls = Array.isArray(m.toolCalls) ? m.toolCalls : [];
      out.push({
        role: 'assistant',
        // An empty string, not null: OpenAI takes either with tool_calls, some gateways only this.
        content: typeof m.content === 'string' && m.content ? m.content : '',
        ...(calls.length ? {
          tool_calls: calls.map(tc => ({
            id: String(tc.id || ''), type: 'function',
            function: { name: String(tc.name || ''), arguments: JSON.stringify(tc.args && typeof tc.args === 'object' ? tc.args : {}) }
          }))
        } : {})
      });
    } else {
      out.push({ role: 'user', content: contentText(m.content) });
    }
  }
  return out;
}

/** A neutral message's content as text, whatever shape a caller handed in. */
export const contentText = v => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v));

/** The web pages an answer cites, from url_citation annotations (OpenAI, OpenRouter): at most 8,
 *  http(s) only, deduplicated. */
export function citationsOf(list) {
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    const c = a && (a.url_citation || (a.type === 'url_citation' ? a : null));
    addSource(out, c && c.url, c && c.title);
  }
  return out;
}
export function addSource(out, url, title) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || out.length >= 8 || out.some(s => s.url === url)) return;
  out.push({ url: url.slice(0, 500), title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : '' });
}

const withTemperature = t => (t != null ? { temperature: t } : {});
const NOT_CHAT = /realtime|audio|tts|transcri|whisper|embedding|image|dall-e|moderation|search|instruct|codex|computer-use|deep-research|-pro(?:-|$)|davinci|babbage|curie|ada/i;
/* A strict-schema copy of the flat schemas: every node that can be an object gains
 * `additionalProperties: false`. That is exactly what a hosted validator that enforces strict
 * JSON Schema asks for — OpenRouter maps chat-completions response_format to its internal
 * output_config.format.schema and answers the flat shape with
 *   400 "output_config.format.schema: For 'object' type, 'additionalProperties' must be
 *   explicitly set to false"
 * — and exactly what schemas.js leaves out on purpose, because llama.cpp's grammar converter
 * has a history of choking on additionalProperties (ollama#8444, #8063). So the strict copy is
 * made only for the wire, only when an endpoint has already proven it wants one; nothing else
 * moves. `required` stays per-schema and the shape stays flat: a validator that demands more
 * (every property required, single types) still says no, and the request falls through to
 * plain JSON mode, where validate.js judges the answer either way.
 */
export function strictSchema(node) {
  if (Array.isArray(node)) return node.map(strictSchema);
  if (node == null || typeof node !== 'object') return node;
  const out = {};
  for (const key of Object.keys(node)) out[key] = strictSchema(node[key]);
  const type = out.type;
  // Only added when the node has none: a schema that already says `additionalProperties` (schemas.js
  // states it on `week`, where the keys are the data) keeps exactly what it says, and a second
  // pass over an already-strict copy is the same object again — strictSchema(strictSchema(x)) is
  // strictSchema(x), so the retry cannot nest two different answers.
  if ((type === 'object' || (Array.isArray(type) && type.includes('object'))) && !('additionalProperties' in out)) {
    out.additionalProperties = false;
  }
  return out;
}

/* OpenAI's reasoning models (o1, o3, o4-mini, the gpt-5 family) refuse `max_tokens` with
 *   400 "Unsupported parameter: 'max_tokens' is not supported with this model. Use
 *   'max_completion_tokens' instead." (#869)
 * and take no temperature but their default. OpenAI's own API and Azure OpenAI serve them under
 * any name (an Azure deployment is named by its owner), so those hosts get the newer field for
 * every model; anywhere else a bare OpenAI reasoning model name does. A name with a vendor prefix
 * (OpenRouter's openai/gpt-5) is a gateway's, which takes max_tokens and translates it. A guess
 * that is wrong either way is a 400 naming the field, which the compatibility ladder in http.js
 * answers with the other one, once, and remembers. */
const OPENAI_HOST = /(^|\.)(api\.openai\.com|openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/i;
export const isReasoningModel = model => /^(o\d|gpt-5)/i.test(String(model || ''));
const hostname = base => { try { return new URL(base).hostname; } catch { return ''; } };
export const wantsCompletionTokens = ({ model, base } = {}) => OPENAI_HOST.test(hostname(base)) || isReasoningModel(model);

export const isChatModel = id => /^(gpt-|o\d|chatgpt-)/.test(id) && !NOT_CHAT.test(id);

export const openaiSpec = chatCompletionsSpec('openai', { toolLoop: true });

/* Web research on OpenAI goes through the Responses API: Chat Completions only searches with the
 * dedicated search models, the Responses API gives any model its web_search tool. Asked for JSON in
 * the prompt rather than through text.format, so no model refuses the combination; the parser and
 * validator judge the answer as always. */
export const openaiWebSpec = {
  ...openaiSpec,
  compat: null,
  // The Responses API has its own tool shape and no `chat` section; the loop never uses it
  // (web research stays single-shot), and this keeps that true even if the adapter is called
  // with `messages` by mistake.
  chat: null,
  path: () => '/v1/responses',
  body: ({ model, prompt, system, maxTokens }) => ({
    model,
    instructions: system ? SYSTEM_PROMPT + '\n\n' + system : SYSTEM_PROMPT,
    input: prompt,
    tools: [{ type: 'web_search' }],
    max_output_tokens: maxTokens
  }),
  readText: data => {
    if (data.status === 'failed') return { error: (data.error && data.error.message) || 'the answer failed' };
    const parts = (data.output || []).filter(o => o && o.type === 'message').flatMap(o => o.content || []).filter(c => c && c.type === 'output_text');
    const sources = citationsOf(parts.flatMap(p => p.annotations || []));
    const truncated = data.status === 'incomplete' && data.incomplete_details && data.incomplete_details.reason === 'max_output_tokens';
    return { text: parts.map(p => p.text || '').join(''), truncated, ...(sources.length ? { sources } : {}) };
  },
  stream: {
    body: b => ({ ...b, stream: true }),
    fold: events => foldResponsesStream(events)
  }
};

/** Responses API stream events as the final response object: the response.completed (or
 *  .incomplete / .failed) event carries it whole; text deltas are the fallback. */
export function foldResponsesStream(events) {
  let text = '', last = null;
  for (const { data: ev } of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') text += ev.delta;
    else if (/^response\.(completed|incomplete|failed)$/.test(ev.type || '') && ev.response) last = ev.response;
    else if (ev.type === 'error') return { error: { message: ev.message || 'stream error', code: ev.code } };
  }
  if (last) return last;
  return text ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] } : null;
}

const chatAdapter = httpAdapter(openaiSpec);
const webAdapter = httpAdapter(openaiWebSpec);
export default { ...chatAdapter, invoke: opts => (opts && opts.web ? webAdapter.invoke(opts) : chatAdapter.invoke(opts)) };
