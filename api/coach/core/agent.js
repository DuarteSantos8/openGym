/* A small tool loop for the Coach's chat question (`ask`) and mid-workout ask (`adapt`).
 *
 * Until now every job was one prompt → one answer. That is still right for a plan, a review or
 * a debrief — they read one bounded payload and answer in one shape. A question in the chat is
 * different: the lifter may ask about a session older than the payload window, about a routine's
 * exact exercises, or for an id that is not in the library slice. With a provider that speaks
 * native tool calling, the model may now call the read-only tools in core/tools.js for itself,
 * up to MAX_TOOL_STEPS rounds, and then answer.
 *
 * The boundaries are unchanged and deliberate:
 *   - tools are read-only; no write tool exists here. A plan change still reaches the app only
 *     as a proposal validate.js judges (core/ask-actions.js), like an answer without tools;
 *   - the final answer goes through the same judge (core/judge.js → validateAsk / validateAdapt)
 *     and the same single repair round;
 *   - the whole loop shares the job's timeout, and at most five tool rounds run before the
 *     model is asked for its JSON answer with no tools;
 *   - when the conversation is over its budget, the model writes the summary of the oldest
 *     stretch first (one extra call, prompts/summary.md, same adapter and timeout), falling
 *     back to the plain digest if that call fails;
 *   - providers without native tool calling (CLI runtimes, compatible endpoints, minimax) and
 *     web research never enter here: they keep the one-shot pipeline.
 */
import { agentSystemPrompt, agentPayloadText, buildAgentPrompt, planAgentPrompt, repairText, taskOf } from './prompt.js';
import { SCHEMAS, SUMMARY_SCHEMA } from './schemas.js';
import { PROMPTS } from './prompts.js';
import { extractJSON } from './parse.js';
import { classifyFailure, redact } from './failure.js';
import { runTool, toolDefinitions } from './tools.js';
import { judgeAnswer } from './judge.js';
import { summaryChunks, CONVERSATION_SUMMARY_TOKENS, clipToTokens } from './conversation.js';
import { shareOf } from './categories.js';
import {
  estimateTokens, resolveContextTokens, conversationBudgetTokens, toolOutputTokenBudget,
  availableInputTokens, TOOL_WRAPPER_TOKENS, MESSAGE_OVERHEAD_TOKENS
} from './context-window.js';

export const MAX_TOOL_STEPS = 5;
// A single turn may fan out to this many tools; the rest of that turn's calls are dropped
// (and neither recorded nor answered, so the transcript stays consistent for every provider).
export const MAX_CALLS_PER_STEP = 6;
// The whole answer's tool output is capped too: five rounds of six full-sized results would
// otherwise add hundreds of KB to the context. Once it is spent the model is asked to answer.
export const MAX_TOOL_CHARS_TOTAL = 20000;
export const TOOL_BUDGET_TEXT = 'The tool budget for this answer is used up. Answer now with the JSON object the task asks for, from what you already have, and nothing else.';
const TOOL_NOTICE = 'The tool-output budget for this answer is used up; answer from what you already have.';
const TOOL_NOTICE_JSON = JSON.stringify({ truncated: true, note: TOOL_NOTICE });
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
// The summariser's own output ceiling: the summary (CONVERSATION_SUMMARY_TOKENS) plus the JSON
// envelope, well under the answer's output allowance.
const SUMMARY_OUTPUT_TOKENS = 1200;

const categoriesRevoked = (allowed, latest) => Object.keys(allowed).some(k => allowed[k] === true && latest[k] !== true);

/** The text that goes into the transcript as the assistant reply of this turn. */
function assistantTextOf(kind, judged) {
  if (judged?.nochange) return typeof judged.reading === 'string' ? judged.reading : '';
  // An ask whose actions turn it into a plan or a review is judged as that kind: its result
  // carries a summary, not an answer.
  const k = judged?.kind || kind;
  if (k === 'ask') return typeof judged?.result?.answer === 'string' ? judged.result.answer : '';
  return typeof judged?.result?.summary === 'string' ? judged.result.summary : '';
}

/** The transcript message for a judged answer: its text plus the actions / sources the chat
 *  screen shows beside it (ask-actions.js, web research). */
export function assistantItemOf(kind, judged) {
  const r = judged?.result || {};
  return {
    type: 'message', role: 'assistant', text: assistantTextOf(kind, judged),
    ...(Array.isArray(r.actions) && r.actions.length ? { actions: r.actions.slice(0, 6) } : {}),
    ...(Array.isArray(r.sources) && r.sources.length ? { sources: r.sources.slice(0, 8) } : {})
  };
}

/**
 * The oldest stretch of a long conversation, compressed by the model itself (prompts/summary.md):
 * one call on the same adapter, model and job budget as the loop. Returns the summary text, or
 * null when the call failed — the caller then falls back to the plain digest, so an auxiliary
 * compression step never fails the answer the lifter asked for.
 */
export async function summarizeOlder({ adapter, cfg, model, older, timeoutMs, invokeOpts = {}, maxTokens = CONVERSATION_SUMMARY_TOKENS, priorSummary = null, beforeRequest = null }) {
  // One call reads at most SUMMARY_INPUT_TOKENS worth of turns. A longer older stretch is
  // folded in groups, oldest first, each call carrying the summary written so far, so that no
  // turn is marked compacted without having been read by the summariser. `beforeRequest` — the
  // caller's live profile/consent check — runs before every call, so a switch turned off while
  // one group is in flight stops the next group from leaving.
  const chunks = summaryChunks(older);
  if (!chunks.length) return null;
  const intro = '## Previous summary (fold it into the new one)\n\n';
  const cap = maxTokens > 0 ? maxTokens : 0;
  let summary = typeof priorSummary === 'string' && priorSummary ? clipToTokens(priorSummary, cap || CONVERSATION_SUMMARY_TOKENS) : null;
  for (const chunk of chunks) {
    if (beforeRequest && !(await beforeRequest())) return null;
    let r;
    try {
      r = await adapter.invoke({
        cfg, system: PROMPTS.summary,
        messages: [{ role: 'user', content: '## Conversation to compress\n\n' + (summary ? intro + summary + '\n\n' : '') + chunk }],
        tools: null, schema: SUMMARY_SCHEMA, model: model || null, timeoutMs,
        ...invokeOpts,
        // The summary answer has its own small ceiling (the summary plus its JSON envelope),
        // not the answer's output allowance.
        maxTokens: SUMMARY_OUTPUT_TOKENS
      });
    } catch { return null; }
    if (!r || r.timedOut || r.spawnError || r.code !== 0) return null;
    const parsed = extractJSON(r.text);
    const next = parsed.value && typeof parsed.value.summary === 'string' ? parsed.value.summary.trim() : '';
    if (!next) return null;
    // Bound what is carried into the next request: a verbose reply must not become unbounded
    // input to the next fold.
    summary = cap > 0 ? clipToTokens(next, cap) : next;
  }
  return summary && maxTokens > 0 ? clipToTokens(summary, maxTokens) : null;
}

/** Fit one serialized tool result into the token/character room left, truncating a preview if
 *  the result is too large. Returns '' only when even a minimal result cannot fit. */
function fitToolResult(json, roomTokens, roomChars) {
  if (!(roomTokens > 0) || !(roomChars > 0)) return '';
  if (json.length <= roomChars && estimateTokens(json) <= roomTokens) return json;
  const build = n => JSON.stringify({ truncated: true, note: TOOL_NOTICE, preview: json.slice(0, n) });
  let lo = 0, hi = Math.min(json.length, roomChars), best = '';
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const cand = build(mid);
    if (cand.length <= roomChars && estimateTokens(cand) <= roomTokens) { best = cand; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (best) return best;
  for (const minimal of [TOOL_NOTICE_JSON, '{"truncated":true}', 'null']) {
    if (minimal.length <= roomChars && estimateTokens(minimal) <= roomTokens) return minimal;
  }
  return '';
}

function transportFailure(r, timeoutMs) {
  if (r.timedOut) {
    return {
      ok: false, errorClass: 'timeout',
      detail: timeoutMs ? `no answer within ${Math.round(timeoutMs / 1000)}s` : 'no answer within the job budget'
    };
  }
  if (r.spawnError) return { ok: false, errorClass: 'missing', detail: redact(r.stderr) };
  if (r.code !== 0) {
    const text = r.stderr || r.text || '';
    return { ok: false, errorClass: classifyFailure({ text }), detail: redact(text) };
  }
  return null;
}

/**
 * Run one ask/adapt job through the tool loop.
 *
 * @returns the same shape runPipeline's one-shot path returns:
 *   { ok:true, result?, kind?, nochange?, reading? } | { ok:false, errorClass, detail?, errors? }
 */
export async function runAgent(opts) {
  const { adapter, cfg, kind, payload, model, timeoutMs, invokeOpts = {}, state } = opts;
  const priorSummary = typeof opts.priorSummary === 'string' && opts.priorSummary ? opts.priorSummary : null;
  const onTranscript = typeof opts.onTranscript === 'function' ? opts.onTranscript : null;
  const onCompacted = typeof opts.onCompacted === 'function' ? opts.onCompacted : null;
  const history = Array.isArray(opts.history)
    ? opts.history
    : (state && state.coach && Array.isArray(state.coach.chat) ? state.coach.chat : []);
  const budgetMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + budgetMs;
  const remaining = () => Math.max(1000, deadline - Date.now());
  // The job timeout is a shared deadline, not a per-request timeout: the HTTP adapter restarts
  // its own timer on retries, so a signal that aborts at the deadline is what actually bounds
  // summary + tool rounds + repair together. Caller cancellation (forget) is combined into it.
  const deadlineCtl = new AbortController();
  const outerSignal = invokeOpts.signal;
  const onOuter = () => deadlineCtl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) deadlineCtl.abort();
    else outerSignal.addEventListener('abort', onOuter, { once: true });
  }
  const deadlineTimer = setTimeout(() => deadlineCtl.abort(), budgetMs);
  const loopInvokeOpts = { ...invokeOpts, signal: deadlineCtl.signal };
  const cleanup = () => {
    clearTimeout(deadlineTimer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuter);
  };

  try {
    // How much conversation fits: the model's context window (provider-reported when a model
    // listing carried it, else a static table, else a conservative default) minus the output
    // reservation and the rules, tool definitions and payload that ride with every turn.
    const tools = toolDefinitions();
    const task = taskOf(kind, payload);
    const system = agentSystemPrompt(task);
    const fixedTokens = estimateTokens(system) + estimateTokens(JSON.stringify(tools))
      + estimateTokens(agentPayloadText(payload)) + MESSAGE_OVERHEAD_TOKENS + TOOL_WRAPPER_TOKENS;
    const contextTokens = resolveContextTokens({ id: adapter.id || (cfg && cfg.provider), cfg, model });
    const budgetTokens = conversationBudgetTokens({ contextTokens, maxOutputTokens: invokeOpts.maxTokens, fixedTokens });

    let currentState = state;
    // A category that is turned on during the job and then off again is a revocation too: keep
    // everything that has been enabled while this answer was running, not only the first snapshot.
    const allowedShare = { ...shareOf(state) };
    const checkAllowed = async () => {
      if (typeof opts.stateAt !== 'function') return null;
      let latest = null;
      try { latest = await opts.stateAt(); } catch { latest = null; }
      if (!latest || typeof latest !== 'object') {
        return { ok: false, errorClass: 'nostate', detail: 'the profile could not be re-read before a provider call' };
      }
      if (!latest.coach?.consent?.agreedAt) {
        return { ok: false, errorClass: 'consent', detail: 'consent was withdrawn while the Coach was answering' };
      }
      const latestShare = shareOf(latest);
      for (const k of Object.keys(allowedShare)) if (latestShare[k] === true) allowedShare[k] = true;
      if (categoriesRevoked(allowedShare, latestShare)) {
        return { ok: false, errorClass: 'consent', detail: 'a data-sharing category was switched off while the Coach was answering' };
      }
      currentState = latest;
      return null;
    };

    // Over the conversation budget, the oldest stretch is summarized by the model first (one
    // extra call, same adapter/timeout). Under budget, or when that call fails, nothing extra runs.
    const plan = planAgentPrompt({ kind, payload, history, budgetTokens });
    // The summary call may use at most a quarter of the job budget, so a hung compression never
    // leaves the answer loop with nothing to run in. Its output is capped to what the retained
    // turns leave inside the same budget.
    const summaryTimeout = Math.min(remaining(), Math.max(5000, Math.floor(budgetMs / 4)));
    const summaryBudget = plan.summaryBudget ?? CONVERSATION_SUMMARY_TOKENS;
    const beforeSummary = await checkAllowed();
    if (beforeSummary) return beforeSummary;
    let summary = null;
    if (plan.older.length && summaryBudget > 0) {
      const summaryCtl = new AbortController();
      const onDeadline = () => summaryCtl.abort();
      if (deadlineCtl.signal.aborted) summaryCtl.abort();
      else deadlineCtl.signal.addEventListener('abort', onDeadline, { once: true });
      const summaryTimer = setTimeout(() => summaryCtl.abort(), summaryTimeout);
      let stopped = null;
      try {
        summary = await summarizeOlder({
          adapter, cfg, model, older: plan.older, timeoutMs: summaryTimeout, priorSummary,
          invokeOpts: { ...loopInvokeOpts, signal: summaryCtl.signal }, maxTokens: summaryBudget,
          // The live check before every provider request applies to each summary group too: a
          // category switched off while a group is in flight must stop the next one.
          beforeRequest: async () => { stopped = await checkAllowed(); return !stopped; }
        });
      } finally {
        clearTimeout(summaryTimer);
        deadlineCtl.signal.removeEventListener('abort', onDeadline);
      }
      if (stopped) return stopped;
      // The compacted record only lands when the model actually wrote the summary; the digest
      // fallback is a prompt-only courtesy and is not persisted (retry next turn).
      const upTo = plan.older.length ? plan.older[plan.older.length - 1].ordinal : null;
      if (summary && onCompacted && Number.isFinite(upTo)) onCompacted({ upTo, summary });
    }
    const turn = buildAgentPrompt({ kind, payload, history, summary, priorSummary, plan });
    let messages = turn.messages;

    const systemTokens = estimateTokens(system);
    const toolsTokens = estimateTokens(JSON.stringify(tools));
    const messageTokens = m => estimateTokens(m.content || '')
      + (Array.isArray(m.toolCalls) && m.toolCalls.length ? estimateTokens(JSON.stringify(m.toolCalls)) : 0)
      + MESSAGE_OVERHEAD_TOKENS;
    // Every provider call (first turn, each tool round and repair) has to fit the same assembled
    // request budget. Only the leading conversation history is droppable; the payload and any
    // tool turns already in progress stay. The loop records how many leading messages may go.
    const requestLimit = Math.max(0, availableInputTokens({ contextTokens, maxOutputTokens: invokeOpts.maxTokens }) - TOOL_WRAPPER_TOKENS);
    let historyPrefix = Math.max(0, messages.length - 1);
    const requestTokens = (msgs, offeredTools) => systemTokens + (offeredTools ? toolsTokens : 0)
      + msgs.reduce((n, m) => n + messageTokens(m), 0);
    const fitRequest = (msgs, offeredTools) => {
      let out = msgs;
      while (historyPrefix > 0 && requestTokens(out, offeredTools) > requestLimit) {
        out = out.slice(1);
        historyPrefix--;
      }
      return out;
    };
    const usedNow = () => systemTokens + toolsTokens + messages.reduce((n, m) => n + messageTokens(m), 0);
    const roomNow = () => toolOutputTokenBudget({
      contextTokens, maxOutputTokens: invokeOpts.maxTokens, usedTokens: usedNow()
    });

    const call = (msgs, offeredTools, left) => adapter.invoke({
      cfg, system, messages: msgs, tools: offeredTools, schema: SCHEMAS[turn.task] || null,
      model: model || null, timeoutMs: left, ...loopInvokeOpts
    });

    let steps = 0;
    let toolChars = 0;
    let exhausted = false;
    let nudged = false;
    let sources = null;
    for (;;) {
      const gate = await checkAllowed();
      if (gate) return gate;
      const canTool = steps < MAX_TOOL_STEPS && !exhausted;
      const offeredTools = canTool ? tools : null;
      messages = fitRequest(messages, offeredTools);
      const left = remaining();
      const r = await call(messages, offeredTools, left);
      const fail = transportFailure(r, left);
      if (fail) return fail;
      sources = Array.isArray(r.sources) && r.sources.length ? r.sources : null;

      const calls = (Array.isArray(r.toolCalls) ? r.toolCalls : []).filter(c => c && c.name).slice(0, MAX_CALLS_PER_STEP);
      if (calls.length && canTool) {
        const roomBefore = roomNow();
        const callsTokens = estimateTokens(JSON.stringify(calls));
        if (callsTokens + MESSAGE_OVERHEAD_TOKENS > roomBefore) {
          exhausted = true;
          messages = [...messages, { role: 'user', content: TOOL_BUDGET_TEXT }];
          continue;
        }
        steps++;
        // The assistant turn and its tool-call arguments ride in the next request too. Cap the
        // text so a verbose turn cannot consume the room tool results need (or overflow a small
        // window before the first result is even admitted); the calls themselves stay intact.
        const allowedText = Math.max(0, roomBefore - callsTokens - MESSAGE_OVERHEAD_TOKENS);
        const assistantText = r.text || '';
        const keptText = estimateTokens(assistantText) > allowedText ? clipToTokens(assistantText, allowedText) : assistantText;
        messages = [...messages, { role: 'assistant', content: keptText, toolCalls: calls }];
        if (onTranscript) for (const c of calls) {
          onTranscript({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args ?? {}) });
        }
        for (let i = 0; i < calls.length; i++) {
          const c = calls[i];
          const toolGate = await checkAllowed();
          if (toolGate) return toolGate;
          const remainingAfter = calls.length - i - 1;
          // Recompute after the assistant turn and after every prior result: the assistant's
          // text/tool-call JSON and the results already appended all consume the same window.
          const noticeCost = estimateTokens(TOOL_NOTICE_JSON) + MESSAGE_OVERHEAD_TOKENS;
          const noticeChars = TOOL_NOTICE_JSON.length;
          const roomTokens = roomNow() - remainingAfter * noticeCost - MESSAGE_OVERHEAD_TOKENS;
          const roomChars = MAX_TOOL_CHARS_TOTAL - toolChars - remainingAfter * noticeChars;
          let content;
          if (exhausted || roomTokens <= 0 || roomChars <= 0) {
            exhausted = true;
            content = fitToolResult(TOOL_NOTICE_JSON, roomTokens, roomChars);
            if (!content && roomChars >= TOOL_NOTICE_JSON.length) content = TOOL_NOTICE_JSON;
          } else {
            const out = runTool(c.name, c.args, currentState);
            const json = JSON.stringify(out);
            const fitted = fitToolResult(json, roomTokens, roomChars);
            if (fitted === json) content = json;
            else { exhausted = true; content = fitted; }
          }
          messages = [...messages, { role: 'tool', callId: c.id, name: c.name, content }];
          if (onTranscript) onTranscript({ type: 'function_call_output', call_id: c.id, output: content });
          toolChars += content.length;
        }
        if (steps >= MAX_TOOL_STEPS || exhausted) messages = [...messages, { role: 'user', content: TOOL_BUDGET_TEXT }];
        continue;
      }
      // A provider that still asks for a tool with none offered: say so once, then judge the
      // answer it gives rather than spending the repair round on a protocol mismatch.
      if (calls.length && !canTool && !nudged) {
        nudged = true;
        messages = [...messages, { role: 'user', content: TOOL_BUDGET_TEXT }];
        continue;
      }

      // The final answer: no tool calls, or the tool budget is spent. The same validator as the
      // one-shot path, then the same single repair round (with no tools, so it has to answer).
      const judged = judgeAnswer(kind, payload, r.text, sources, currentState);
      if (judged.ok) {
        if (onTranscript) onTranscript(assistantItemOf(kind, judged));
        return judged;
      }
      const repairGate = await checkAllowed();
      if (repairGate) return repairGate;
      const leftForRepair = remaining();
      const repairMessages = fitRequest(
        [...messages, { role: 'user', content: repairText({ previous: r.text, errors: judged.errors }) }],
        null
      );
      const repaired = await call(repairMessages, null, leftForRepair);
      const rf = transportFailure(repaired, leftForRepair);
      if (rf) return rf;
      const final = judgeAnswer(kind, payload, repaired.text, sources, currentState);
      if (!final.ok) return { ...final, repairable: false };
      if (onTranscript) onTranscript(assistantItemOf(kind, final));
      return final;
    }
  } finally {
    cleanup();
  }
}
