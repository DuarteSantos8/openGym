/* Anthropic Messages API. */
import { httpAdapter } from './http.js';
import { SYSTEM_PROMPT } from '../system-prompt.js';
import { addSource } from './openai.js';

export const ANTHROPIC_VERSION = '2023-06-01';

/* The web search tool version a model takes: the dynamic-filtering one on the 4.6 generation and
 * newer, the basic one before it. */
export function webSearchToolFor(model) {
  const m = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?/.exec(String(model || ''));
  const v = m ? Number(m[1]) + (m[2] && m[2].length <= 2 ? Number(m[2]) / 10 : 0) : 0;
  return v >= 4.6 && !/haiku-4/.test(String(model)) ? 'web_search_20260209' : 'web_search_20250305';
}

export const anthropicSpec = {
  id: 'anthropic',
  path: () => '/v1/messages',
  modelsPath: '/v1/models',
  headers: key => ({
    'x-api-key': key,
    'anthropic-version': ANTHROPIC_VERSION,
    // Required for a call made from a browser context. Harmless from a server, and the phone's
    // native HTTP path does not need it either — it is here so a plain-browser dev run works.
    'anthropic-dangerous-direct-browser-access': 'true'
  }),
  // The rules block is marked cacheable: identical for every job of a task, so subsequent
  // jobs read it from Anthropic's prompt cache at a tenth of the input price.
  body: ({ model, prompt, system, maxTokens, web }) => ({
    model,
    max_tokens: maxTokens,
    system: system
      ? [{ type: 'text', text: SYSTEM_PROMPT + '\n\n' + system, cache_control: { type: 'ephemeral' } }]
      : SYSTEM_PROMPT,
    messages: [{ role: 'user', content: prompt }],
    // Web research: Anthropic's web search server tool, a few searches at most per answer.
    ...(web ? { tools: [{ type: webSearchToolFor(model), name: 'web_search', max_uses: 3 }] } : {})
  }),
  errorMessage: data => data && data.error && data.error.message,
  readText: data => {
    const out = readAnthropicMessage(data);
    if (out.error) return out;
    const { toolCalls: _tc, ...rest } = out;
    return rest;
  },
  // Tool loop: the same message shape as the one-shot call, plus tool definitions. The model
  // answers with `tool_use` blocks until it has what it needs, then with the JSON text.
  chat: {
    body: ({ model, system, messages, tools, maxTokens }) => ({
      model,
      max_tokens: maxTokens,
      system: system
        ? [{ type: 'text', text: SYSTEM_PROMPT + '\n\n' + system, cache_control: { type: 'ephemeral' } }]
        : SYSTEM_PROMPT,
      messages: toAnthropicMessages(messages),
      ...(Array.isArray(tools) && tools.length
        ? { tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters || { type: 'object', properties: {} } })) }
        : {})
    }),
    read: readAnthropicMessage
  },
  // Streamed (#1035): Messages API events folded back into one message.
  stream: {
    body: b => ({ ...b, stream: true }),
    fold: events => foldMessageStream(events)
  },
  readModels: data => (data.data || []).map(m => m.id),
  // The Models API does not always include a window; read it when it does (any of the shapes
  // seen), so newest models need no static entry.
  readLimits: data => {
    const out = {};
    for (const m of data.data || []) {
      const context = Number(m && (m.max_input_tokens ?? m.context_window));
      if (!m || typeof m.id !== 'string' || !Number.isFinite(context) || context <= 0) continue;
      const output = Number(m.max_tokens ?? m.max_output_tokens);
      out[m.id] = { context, ...(Number.isFinite(output) && output > 0 ? { output } : {}) };
    }
    return out;
  }
};

export default httpAdapter(anthropicSpec);

/** One Anthropic message (streamed or not) as { text, toolCalls?, truncated, sources?, error? }. */
export function readAnthropicMessage(data) {
  if (data.stop_reason === 'pause_turn') return { error: 'the web search took too long to finish; ask again' };
  if (data.stop_reason === 'refusal') return { error: 'the model declined this request' + (data.stop_details && data.stop_details.explanation ? ': ' + data.stop_details.explanation : '') };
  const blocks = data.content || [];
  const text = blocks.filter(b => b && b.type === 'text').map(b => b.text).join('');
  const toolCalls = blocks.filter(b => b && b.type === 'tool_use' && b.name).map(b => ({
    id: String(b.id || ''), name: String(b.name), args: b.input && typeof b.input === 'object' ? b.input : {}
  }));
  // Web research (the web_search server tool): the pages the text cites, then the results it read.
  const sources = [];
  blocks.forEach(b => (b && Array.isArray(b.citations) ? b.citations : []).forEach(c => addSource(sources, c && c.url, c && c.title)));
  blocks.filter(b => b && b.type === 'web_search_tool_result' && Array.isArray(b.content))
    .forEach(b => b.content.forEach(r => addSource(sources, r && r.url, r && r.title)));
  return { text, ...(toolCalls.length ? { toolCalls } : {}), truncated: data.stop_reason === 'max_tokens', ...(sources.length ? { sources } : {}) };
}

/**
 * Neutral messages → Anthropic's alternating user/assistant content blocks.
 *   - a `tool` message becomes a user message carrying a `tool_result` block;
 *   - an assistant turn with tool calls becomes text + `tool_use` blocks;
 *   - consecutive turns of the same role are merged (Anthropic wants alternation), and a
 *     conversation that opens on an assistant turn gets a short user lead-in.
 */
export function toAnthropicMessages(messages) {
  const out = [];
  const push = (role, blocks) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = [...last.content, ...blocks];
    else out.push({ role, content: blocks });
  };
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: String(m.callId || ''), content: contentText(m.content) }]);
    } else if (m.role === 'assistant') {
      const blocks = [];
      if (typeof m.content === 'string' && m.content.trim()) blocks.push({ type: 'text', text: m.content });
      for (const tc of Array.isArray(m.toolCalls) ? m.toolCalls : []) {
        blocks.push({ type: 'tool_use', id: String(tc.id || ''), name: String(tc.name || ''), input: tc.args && typeof tc.args === 'object' ? tc.args : {} });
      }
      if (blocks.length) push('assistant', blocks);
    } else {
      push('user', [{ type: 'text', text: contentText(m.content) }]);
    }
  }
  if (out.length && out[0].role === 'assistant') out.unshift({ role: 'user', content: [{ type: 'text', text: '(Earlier conversation, for context.)' }] });
  return out;
}

/** A neutral message's content as text, whatever shape a caller handed in. */
export const contentText = v => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v));

/** Messages API stream events (message_start, content_block_start/delta, message_delta) as the
 *  message a non-streamed call returns: text blocks with their citations, tool result blocks whole. */
export function foldMessageStream(events) {
  let msg = null;
  const blocks = [];
  for (const { data: ev } of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.type === 'message_start') msg = { ...(ev.message || {}), content: [] };
    else if (ev.type === 'content_block_start' && Number.isInteger(ev.index)) blocks[ev.index] = { ...(ev.content_block || {}) };
    else if (ev.type === 'content_block_delta' && Number.isInteger(ev.index)) {
      const b = blocks[ev.index] || (blocks[ev.index] = { type: 'text', text: '' });
      const d = ev.delta || {};
      if (d.type === 'text_delta' && typeof d.text === 'string') b.text = (b.text || '') + d.text;
      else if (d.type === 'citations_delta' && d.citation) (b.citations = b.citations || []).push(d.citation);
      // A tool_use block's input arrives as partial JSON deltas; parsed once the block closes.
      else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') b._json = (b._json || '') + d.partial_json;
    } else if (ev.type === 'message_delta') {
      msg = msg || { content: [] };
      if (ev.delta && ev.delta.stop_reason) msg.stop_reason = ev.delta.stop_reason;
      if (ev.delta && ev.delta.stop_details) msg.stop_details = ev.delta.stop_details;
    }
  }
  for (const b of blocks) {
    if (!b || b.type !== 'tool_use' || b._json == null) continue;
    try { b.input = JSON.parse(b._json); } catch { b.input = b.input && typeof b.input === 'object' ? b.input : {}; }
    delete b._json;
  }
  if (!msg && !blocks.length) return null;
  return { ...(msg || {}), content: blocks.filter(Boolean) };
}
