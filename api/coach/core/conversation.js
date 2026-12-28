/* The chat history the ask / adapt loop reads: append-only messages, compressed only when the
 * whole conversation outgrows its budget.
 *
 * Until v1.4.7 the model got the last six chat lines inside the payload (`conversation`, capped
 * at 1200 characters a line), which made any exchange longer than a few turns forget itself.
 * Here the chat turns travel as real messages ahead of the payload block, in order, and only
 * the oldest stretch is compressed when the total would not fit. In the ask/adapt agent loop
 * the model itself writes that compression (core/agent.js, prompts/summary.md, one extra call
 * inside the same job); the plain per-line digest below is what a single-shot provider gets
 * and the fallback when that call fails.
 *
 * The budget is in estimated tokens, not characters (core/context-window.js), so the same rule
 * fits a Chinese conversation and an English one, and a model's real context window sets it
 * when one is known.
 *
 * The entries are the ones the app already keeps in the synced state (`coach.chat`, appended by
 * views/CoachChat.jsx): the lifter's own text and the Coach's answers (`text` / `nochange`).
 * Proposals, errors, applied/dismissed notices and the intake card are still left out — they
 * are audited in `coach.log` or the screens, not conversation.
 */
import { estimateTokens, MESSAGE_OVERHEAD_TOKENS } from './context-window.js';

// Fallback token budget when the model's context window is unknown (roughly the 20k characters
// this used to be, for English). agent.js computes the real one from the window.
export const CONVERSATION_BUDGET_TOKENS = 6000;
// The compressed digest's ceiling (the model-written summary is capped at the same size).
export const CONVERSATION_SUMMARY_TOKENS = 800;
// How much of the oldest stretch goes into one summary call.
export const SUMMARY_INPUT_TOKENS = 8000;
export const CONVERSATION_SUMMARY_HEADING = '## Earlier in this conversation (compressed)\n\n';
const DIGEST_HEADING = 'Earlier in this conversation (compressed):\n';
export const CONVERSATION_SUMMARY_HEADING_TOKENS = estimateTokens(CONVERSATION_SUMMARY_HEADING);
const DIGEST_HEADING_TOKENS = estimateTokens(DIGEST_HEADING);

const textOf = v => (typeof v === 'string' ? v.trim() : '');

/** Cut a string to at most `maxTokens` estimated tokens (binary search over the character length). */
export function clipToTokens(text, maxTokens) {
  const s = String(text == null ? '' : text);
  if (!(maxTokens > 0)) return '';
  if (estimateTokens(s) <= maxTokens) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(s.slice(0, mid)) <= maxTokens) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo);
}

/** The current message rides in the payload; never echo it back as a history turn too. */
export const currentTexts = payload => [payload && payload.question, payload && payload.userNote, payload && payload.refine && payload.refine.text]
  .filter(x => typeof x === 'string' && x.trim())
  .map(x => x.trim());

/**
 * The chat entries that are part of the conversation, oldest first, append-only.
 * `current` is what the request itself is asking, excluded so it is not sent twice.
 */
export function chatHistory(chat, current = []) {
  const now = new Set((current || []).filter(Boolean).map(x => String(x).trim()));
  const entries = Array.isArray(chat) ? chat : [];
  // The message being sent may already be the chat's newest line (the client appends it right
  // after asking, and the server may sync it before the job reads state): skip that one, and
  // only that one — an earlier identical question ("how many sets?") stays in the conversation.
  const last = entries[entries.length - 1];
  const skipAt = last && last.role === 'user' && last.kind === 'text' && now.has(textOf(last.text)) ? entries.length - 1 : -1;
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    if (i === skipAt) continue;
    const m = entries[i];
    if (!m || typeof m !== 'object') continue;
    const text = textOf(m.text);
    if (!text) continue;
    if (m.role === 'user' && m.kind === 'text') {
      out.push({ role: 'user', content: text, ...(Number.isFinite(m.ordinal) ? { ordinal: m.ordinal } : {}) });
    } else if (m.role === 'coach' && (m.kind === 'text' || m.kind === 'nochange')) {
      out.push({ role: 'assistant', content: text, ...(Number.isFinite(m.ordinal) ? { ordinal: m.ordinal } : {}) });
    }
  }
  return out;
}

const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Split a conversation at the token budget. Under budget nothing is touched: every turn goes
 * verbatim (`older` is empty). Over it, the newest turns that fit (leaving room for the
 * summary) stay whole and the rest is `older`.
 *
 * @returns {{ older: {role:'user'|'assistant', content:string}[], kept: {role:'user'|'assistant', content:string}[] }}
 */
export function splitConversation(messages, budgetTokens = CONVERSATION_BUDGET_TOKENS, messageOverhead = MESSAGE_OVERHEAD_TOKENS) {
  const list = Array.isArray(messages) ? messages : [];
  // No budget at all means no conversation: not a digest and not the newest turn either, or
  // a window already holding system + tools + payload would be pushed further over.
  if (!(budgetTokens > 0)) return { older: [], kept: [] };
  const costOf = m => estimateTokens(m.content || '') + messageOverhead;
  const total = list.reduce((n, m) => n + costOf(m), 0);
  if (total <= budgetTokens) return { older: [], kept: list.slice() };

  // The summary shares the budget with what stays verbatim. Reserve at most half the budget for
  // it (and never more than its own ceiling), so a small window still leaves room for the newest
  // turn rather than letting that turn push the whole message list past the window.
  const summaryAllowance = list.length > 1 ? Math.min(CONVERSATION_SUMMARY_TOKENS, Math.floor(budgetTokens / 2)) : 0;
  const keepBudget = Math.max(0, budgetTokens - summaryAllowance);
  let used = 0;
  let keepFrom = list.length;
  const kept = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const c = costOf(list[i]);
    // Messages are append-only and never content-clipped: a turn that does not fit goes to the
    // older side (summarized or dropped as a whole) instead of being cut mid-sentence.
    if (used + c > keepBudget) break;
    used += c;
    keepFrom = i;
    kept.unshift(list[i]);
    if (used >= keepBudget) break;
  }
  return { older: list.slice(0, keepFrom), kept };
}

/** Tokens left for the summary after the retained turns, capped at the summary's own ceiling. */
export function conversationSummaryBudget(kept, budgetTokens = CONVERSATION_BUDGET_TOKENS, {
  messageOverhead = MESSAGE_OVERHEAD_TOKENS, headingTokens = 0
} = {}) {
  const budget = Number.isFinite(budgetTokens) && budgetTokens > 0 ? budgetTokens : 0;
  const used = (Array.isArray(kept) ? kept : []).reduce((n, m) => n + estimateTokens(m.content || '') + messageOverhead, 0)
    + Math.max(0, headingTokens);
  return Math.max(0, Math.min(CONVERSATION_SUMMARY_TOKENS, budget - used));
}

/**
 * The plain fallback for an `older` stretch: one clipped line per turn, newest of the old
 * first, whole lines only so the digest ends where a turn ends rather than mid-sentence.
 */
export function digestConversation(older, maxTokens = CONVERSATION_SUMMARY_TOKENS) {
  const list = Array.isArray(older) ? older : [];
  const cap = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : 0;
  if (!(cap > 0)) return '';
  const lines = list.map(m => `${m.role === 'user' ? 'Lifter' : 'Coach'}: ${oneLine(m.content).slice(0, 160)}`);
  let digest = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    const next = digest ? lines[i] + '\n' + digest : lines[i];
    if (estimateTokens(next) > cap) break;
    digest = next;
  }
  return digest || (lines.length ? clipToTokens(lines[lines.length - 1], cap) : '');
}

/** The older turns grouped into summary calls, oldest first, every group within
 *  SUMMARY_INPUT_TOKENS. One summary call can only read so much; an older stretch longer than
 *  that is folded in several calls (each carries the summary so far) rather than having its
 *  earliest turns marked compacted without ever being read. */
export function summaryChunks(older) {
  const parts = (Array.isArray(older) ? older : [])
    .map(m => `${m.role === 'user' ? 'Lifter' : 'Coach'}: ${m.content}`);
  const SEP = estimateTokens('\n\n');
  const chunks = [];
  let cur = [];
  let curTokens = 0;
  for (const part of parts) {
    const c = estimateTokens(part);
    if (c > SUMMARY_INPUT_TOKENS) {
      if (cur.length) { chunks.push(cur.join('\n\n')); cur = []; curTokens = 0; }
      chunks.push(clipToTokens(part, SUMMARY_INPUT_TOKENS));
      continue;
    }
    // The separator join() inserts is charged too: a group must stay within the declared limit.
    const cost = c + (cur.length ? SEP : 0);
    if (cur.length && curTokens + cost > SUMMARY_INPUT_TOKENS) { chunks.push(cur.join('\n\n')); cur = []; curTokens = 0; }
    cur.push(part);
    curTokens += cur.length > 1 ? cost : c;
  }
  if (cur.length) chunks.push(cur.join('\n\n'));
  return chunks;
}

/** The text one summary call gets: the older turns, the most recent SUMMARY_INPUT_TOKENS of them. */
export function summaryInput(older) {
  const chunks = summaryChunks(older);
  return chunks.length ? chunks[chunks.length - 1] : '';
}

/**
 * Fit a conversation into the budget with the deterministic digest (the single-shot providers'
 * path, and the fallback for the agent loop's model-written summary).
 *
 * @returns {{ summary: string|null, messages: {role:'user'|'assistant', content:string}[] }}
 */
export function fitConversation(messages, budgetTokens = CONVERSATION_BUDGET_TOKENS) {
  const { older, kept } = splitConversation(messages, budgetTokens);
  const summary = older.length
    ? digestConversation(older, conversationSummaryBudget(kept, budgetTokens, { headingTokens: DIGEST_HEADING_TOKENS }))
    : '';
  return { summary: summary || null, messages: kept };
}

/** The whole conversation as text: what the single-shot providers (CLI, compatible) read. */
export function renderConversation(chat, current = [], budgetTokens = CONVERSATION_BUDGET_TOKENS) {
  const { summary, messages } = fitConversation(chatHistory(chat, current), budgetTokens);
  if (!summary && !messages.length) return '';
  let out = '';
  if (summary) out += DIGEST_HEADING + summary + '\n\n';
  for (const m of messages) out += `${m.role === 'user' ? 'Lifter' : 'Coach'}: ${m.content}\n\n`;
  return out;
}
