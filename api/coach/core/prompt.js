/* Prompt assembly. The editable source is api/coach/prompts/*.md; `prompts.js` next to this
 * file is generated from it (scripts/build-coach-assets.mjs) so the same text is importable by
 * the server under bare node and by the phone under Vite, with neither reading a file. */
import { PROMPTS } from './prompts.js';
import { estimateTokens } from './context-window.js';
import {
  chatHistory, currentTexts, digestConversation, renderConversation, splitConversation, conversationSummaryBudget,
  CONVERSATION_BUDGET_TOKENS, CONVERSATION_SUMMARY_HEADING, CONVERSATION_SUMMARY_HEADING_TOKENS
} from './conversation.js';

export const taskOf = (kind, payload) =>
  kind === 'review' ? 'review' : kind === 'debrief' ? 'debrief' : kind === 'ask' ? 'ask' : kind === 'adapt' ? 'adapt' : payload && payload.refine ? 'refine' : 'create';

/**
 * The prompt in two parts: `system` is the rules — byte-identical for every job of the same
 * task, deliberately free of anything user- or day-specific — and `user` is the payload (and,
 * on the one repair round, the previous answer with its errors). The split is what lets a
 * local llama.cpp/Ollama server reuse its KV prefix cache across jobs: only the payload is
 * re-processed, which on a CPU box is most of the wall time. Cloud providers get the same
 * split as system/user messages (and Anthropic caches the system block explicitly).
 */
export function buildPromptParts(kind, payload, repair, opts = {}) {
  const task = taskOf(kind, payload);
  // A revision answers in the plan's own format, and refine.md only says "the same schema as
  // before". Without create.md's Output section in front of it a model that does not enforce
  // the JSON schema (OpenAI's json_schema without `strict`, or a server that dropped it) had no
  // plan format to follow at all, and a request like "swap the leverage machine" came back as
  // a review-style change list the plan validator can only reject (#471).
  const rules = task === 'refine' ? PROMPTS.create + '\n\n---\n\n' + PROMPTS.refine : PROMPTS[task];
  const system = PROMPTS.common + '\n\n---\n\n' + rules;
  // Ask/adapt (the single-shot fallback for providers without tool calling) still get the chat
  // as text ahead of the payload: append-only, compressed only when over budget (conversation.js).
  let user = '';
  // The summary of everything compacted out of the history (a session's `compacted` record) is
  // carried the same way the loop carries it, and shares the same conversation budget.
  const prior = typeof opts.priorSummary === 'string' && opts.priorSummary ? opts.priorSummary : '';
  if (opts.history || prior) {
    const reserve = prior ? estimateTokens(prior) + CONVERSATION_SUMMARY_HEADING_TOKENS + 24 : 0;
    const convo = renderConversation(opts.history || [], currentTexts(payload), Math.max(0, CONVERSATION_BUDGET_TOKENS - reserve));
    if (prior || convo) user += '## Conversation so far\n\n' + (prior ? CONVERSATION_SUMMARY_HEADING + prior + '\n\n' : '') + convo + '---\n\n';
  }
  // Compact JSON, not pretty-printed: the indentation was ~30% of the payload's tokens and
  // a model reads either just as well.
  user += '## Payload\n\n```json\n' + JSON.stringify(payload) + '\n```\n';
  if (repair) {
    user += '\n\n---\n\n' + PROMPTS.repair
      .replace('{{PREVIOUS}}', String(repair.previous || '').slice(0, 4000))
      .replace('{{ERRORS}}', repair.errors.map(e => '- ' + e).join('\n'));
  }
  return { system, user, task };
}

/** The two parts as one string — what the runtime-backed adapters (CLI) still consume. */
export function buildPrompt(kind, payload, repair) {
  const p = buildPromptParts(kind, payload, repair);
  return p.system + '\n\n---\n\n' + p.user;
}

/** The repair instructions on their own, for the agent loop's one repair round. */
export function repairText(repair) {
  return PROMPTS.repair
    .replace('{{PREVIOUS}}', String(repair.previous || '').slice(0, 4000))
    .replace('{{ERRORS}}', repair.errors.map(e => '- ' + e).join('\n'));
}

/**
 * The ask/adapt system prompt: the same static rules every job of the task gets, plus the
 * read-only tools section. Byte-identical across jobs so a provider can cache the prefix.
 */
export function agentSystemPrompt(task) {
  return PROMPTS.common + '\n\n---\n\n' + PROMPTS[task] + '\n\n---\n\n' + PROMPTS.tools;
}

/**
 * Split the chat for an ask/adapt turn at a token budget. The caller computes the budget from
 * the model's window (core/context-window.js) and passes the same plan to buildAgentPrompt, so
 * the summary of `older` and the turns kept here can never come from two different budgets.
 */
export function planAgentPrompt({ kind, payload, history, budgetTokens = CONVERSATION_BUDGET_TOKENS }) {
  const task = taskOf(kind, payload);
  const system = agentSystemPrompt(task);
  const split = splitConversation(chatHistory(history, currentTexts(payload)), budgetTokens);
  return {
    task, system, ...split,
    summaryBudget: conversationSummaryBudget(split.kept, budgetTokens, { headingTokens: CONVERSATION_SUMMARY_HEADING_TOKENS })
  };
}

export const agentPayloadText = payload => '## Payload\n\n```json\n' + JSON.stringify(payload) + '\n```\n';

/**
 * The ask/adapt agent turn: static rules as the system prompt (with the tools section), the
 * conversation as real messages ahead of the payload, and the payload itself as the last user
 * message. The tool definitions ride beside the messages (core/agent.js → adapter.invoke).
 *
 * `repair` appends the one repair request as the next user message, the same text the
 * single-shot pipeline appends to its prompt.
 */
export function buildAgentPrompt({ kind, payload, history, repair, summary = null, priorSummary = null, plan = null }) {
  const { task, system, older, kept, summaryBudget } = plan || planAgentPrompt({ kind, payload, history });
  // The model-written summary (core/agent.js) when there is one; otherwise the previous
  // compacted summary (session file) plus, if this turn still overflowed, the plain digest.
  const digest = older.length ? digestConversation(older, summaryBudget) : '';
  const compressed = summary || [priorSummary, digest].filter(Boolean).join('\n\n');
  const out = [];
  if (compressed) out.push({ role: 'user', content: CONVERSATION_SUMMARY_HEADING + compressed });
  for (const m of kept) out.push({ role: m.role, content: m.content });
  out.push({ role: 'user', content: agentPayloadText(payload) });
  if (repair) out.push({ role: 'user', content: repairText(repair) });
  return { system, messages: out, task };
}
