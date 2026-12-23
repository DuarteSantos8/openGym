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
import { agentSystemPrompt, buildAgentPrompt, planAgentPrompt, repairText, taskOf } from './prompt.js';
import { SCHEMAS, SUMMARY_SCHEMA } from './schemas.js';
import { PROMPTS } from './prompts.js';
import { extractJSON } from './parse.js';
import { classifyFailure, redact } from './failure.js';
import { runTool, toolDefinitions } from './tools.js';
import { judgeAnswer } from './judge.js';
import { summaryInput, CONVERSATION_SUMMARY_TOKENS, clipToTokens } from './conversation.js';
import { estimateTokens, resolveContextTokens, conversationBudgetTokens, toolOutputCharBudget } from './context-window.js';

export const MAX_TOOL_STEPS = 5;
// A single turn may fan out to this many tools; the rest of that turn's calls are dropped
// (and neither recorded nor answered, so the transcript stays consistent for every provider).
export const MAX_CALLS_PER_STEP = 6;
// The whole answer's tool output is capped too: five rounds of six full-sized results would
// otherwise add hundreds of KB to the context. Once it is spent the model is asked to answer.
export const MAX_TOOL_CHARS_TOTAL = 20000;
export const TOOL_BUDGET_TEXT = 'The tool budget for this answer is used up. Answer now with the JSON object the task asks for, from what you already have, and nothing else.';
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The oldest stretch of a long conversation, compressed by the model itself (prompts/summary.md):
 * one call on the same adapter, model and job budget as the loop. Returns the summary text, or
 * null when the call failed — the caller then falls back to the plain digest, so an auxiliary
 * compression step never fails the answer the lifter asked for.
 */
export async function summarizeOlder({ adapter, cfg, model, older, timeoutMs, invokeOpts = {} }) {
  let r;
  try {
    r = await adapter.invoke({
      cfg, system: PROMPTS.summary,
      messages: [{ role: 'user', content: '## Conversation to compress\n\n' + summaryInput(older) }],
      tools: null, schema: SUMMARY_SCHEMA, model: model || null, timeoutMs, ...invokeOpts
    });
  } catch { return null; }
  if (!r || r.timedOut || r.spawnError || r.code !== 0) return null;
  const parsed = extractJSON(r.text);
  const summary = parsed.value && typeof parsed.value.summary === 'string' ? parsed.value.summary.trim() : '';
  return summary ? clipToTokens(summary, CONVERSATION_SUMMARY_TOKENS) : null;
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
  const history = Array.isArray(opts.history)
    ? opts.history
    : (state && state.coach && Array.isArray(state.coach.chat) ? state.coach.chat : []);
  const budgetMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + budgetMs;
  const remaining = () => Math.max(1000, deadline - Date.now());

  // How much conversation fits: the model's context window (provider-reported when a model
  // listing carried it, else a static table, else a conservative default) minus the output
  // reservation and the rules, tool definitions and payload that ride with every turn.
  const tools = toolDefinitions();
  const task = taskOf(kind, payload);
  const system = agentSystemPrompt(task);
  const fixedTokens = estimateTokens(system) + estimateTokens(JSON.stringify(tools)) + estimateTokens(JSON.stringify(payload));
  const contextTokens = resolveContextTokens({ id: adapter.id || (cfg && cfg.provider), cfg, model });
  const budgetTokens = conversationBudgetTokens({ contextTokens, maxOutputTokens: invokeOpts.maxTokens, fixedTokens });

  // Over the conversation budget, the oldest stretch is summarized by the model first (one
  // extra call, same adapter/timeout). Under budget, or when that call fails, nothing extra runs.
  const plan = planAgentPrompt({ kind, payload, history, budgetTokens });
  // The summary call may use at most a quarter of the job budget, so a hung compression never
  // leaves the answer loop with nothing to run in.
  const summaryTimeout = Math.min(remaining(), Math.max(5000, Math.floor(budgetMs / 4)));
  const summary = plan.older.length
    ? await summarizeOlder({ adapter, cfg, model, older: plan.older, timeoutMs: summaryTimeout, invokeOpts })
    : null;
  const turn = buildAgentPrompt({ kind, payload, history, summary, plan });
  let messages = turn.messages;

  // Tool results are appended to the messages as the loop runs. Cap their total at whatever is
  // still free in the window after the system prompt, tools, payload and conversation, so five
  // rounds cannot push a small-window model past its context. MAX_TOOL_CHARS_TOTAL stays the
  // ceiling for large windows.
  const usedTokens = estimateTokens(system) + estimateTokens(JSON.stringify(tools))
    + messages.reduce((n, m) => n + estimateTokens(m.content || ''), 0);
  const toolCharBudget = toolOutputCharBudget({ contextTokens, maxOutputTokens: invokeOpts.maxTokens, usedTokens, maxChars: MAX_TOOL_CHARS_TOTAL });

  const call = (msgs, offeredTools, left) => adapter.invoke({
    cfg, system, messages: msgs, tools: offeredTools, schema: SCHEMAS[turn.task] || null,
    model: model || null, timeoutMs: left, ...invokeOpts
  });

  let steps = 0;
  let toolChars = 0;
  let exhausted = false;
  let nudged = false;
  let sources = null;
  for (;;) {
    const canTool = steps < MAX_TOOL_STEPS && !exhausted;
    const left = remaining();
    const r = await call(messages, canTool ? tools : null, left);
    const fail = transportFailure(r, left);
    if (fail) return fail;
    sources = Array.isArray(r.sources) && r.sources.length ? r.sources : null;

    const calls = (Array.isArray(r.toolCalls) ? r.toolCalls : []).filter(c => c && c.name).slice(0, MAX_CALLS_PER_STEP);
    if (calls.length && canTool) {
      steps++;
      messages = [...messages, { role: 'assistant', content: r.text || '', toolCalls: calls }];
      for (const c of calls) {
        if (exhausted) {
          // The budget ran out earlier in this same turn: the remaining calls are not run.
          messages = [...messages, { role: 'tool', callId: c.id, name: c.name, content: JSON.stringify({ note: 'The tool-output budget for this answer is used up.' }) }];
          continue;
        }
        const out = runTool(c.name, c.args, state);
        const json = JSON.stringify(out);
        const room = toolCharBudget - toolChars;
        let content;
        if (json.length > room) {
          exhausted = true;
          content = JSON.stringify(room > 0
            ? { truncated: true, note: 'The tool-output budget for this answer is used up; answer from what you already have.', preview: json.slice(0, room) }
            : { truncated: true, note: 'The tool-output budget for this answer is used up; answer from what you already have.' });
        } else {
          toolChars += json.length;
          content = json;
        }
        messages = [...messages, { role: 'tool', callId: c.id, name: c.name, content }];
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
    const judged = judgeAnswer(kind, payload, r.text, sources);
    if (judged.ok) return judged;
    const leftForRepair = remaining();
    const repaired = await call([...messages, { role: 'user', content: repairText({ previous: r.text, errors: judged.errors }) }], null, leftForRepair);
    const rf = transportFailure(repaired, leftForRepair);
    if (rf) return rf;
    const final = judgeAnswer(kind, payload, repaired.text, sources);
    if (!final.ok) return { ...final, repairable: false };
    return final;
  }
}
