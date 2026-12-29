/* From a payload to a validated proposal, or a classified failure.
 *
 * This is the loop the server's job runner used to own inline. It lives here so the phone —
 * which has no server when it brings its own API key — runs literally the same code: the same
 * prompt, the same transport classification, the same parser, the same validator, and the
 * same single repair round. Two copies of this loop would be two places for "what the model
 * is allowed to say" to disagree, and the validator is the security boundary of the feature.
 *
 * Nothing here touches a file, a clock or an environment. The caller supplies the adapter, the
 * config it needs, and whatever the adapter's `invoke` wants passed through (`jobDir`, `env`,
 * a `fetch`), and gets back a plain object.
 */
import { buildPrompt, buildPromptParts } from './prompt.js';
import { SCHEMAS } from './schemas.js';
import { classifyFailure, redact } from './failure.js';
import { judgeAnswer } from './judge.js';
import { runAgent, assistantItemOf } from './agent.js';

export { judgeAnswer };

/**
 * One attempt: prompt → provider → parse → validate.
 *
 * @returns {{ ok:true, nochange?:boolean, reading?:string, result?:object }
 *        | { ok:false, errorClass:string, detail?:string, repairable?:boolean, errors?:string[], raw?:string }}
 */
export async function attemptOnce({ adapter, cfg, kind, payload, model, timeoutMs, invokeOpts = {}, history = null, state = null, priorSummary = null }, repair) {
  // HTTP providers get the rules/payload split (prefix caching, schema-constrained decoding);
  // the runtime-backed CLIs still get one flat prompt — they have no message roles to split over.
  // ask/adapt carry the conversation as text ahead of the payload when they take this one-shot
  // path (a provider without tool calling, or web research); the same history the loop gets,
  // with the session's compacted summary ahead of it.
  const parts = buildPromptParts(kind, payload, repair, { history, priorSummary });
  const split = adapter.spawns === false;
  const r = await adapter.invoke({
    cfg,
    prompt: split ? parts.user : parts.system + '\n\n---\n\n' + parts.user,
    ...(split ? { system: parts.system, schema: SCHEMAS[parts.task] || null } : {}),
    model: model || null, timeoutMs, ...invokeOpts
  });

  if (r.timedOut) {
    return {
      ok: false, errorClass: 'timeout',
      detail: timeoutMs ? `no answer within ${Math.round(timeoutMs / 1000)}s` : 'no answer within the job budget'
    };
  }
  if (r.spawnError) return { ok: false, errorClass: 'missing', detail: redact(r.stderr) };
  if (r.code !== 0) {
    // Why this is the provider's own words and not ours: the class is only as good as the status
    // it is read from, and core/failure.js sorts auth, quota, schema, outage, unreachable and
    // everything else out of the status and the message together. The detail rides along to the
    // job log and the admin card, redacted — a provider that echoes the key it refused must not
    // put it there.
    const text = r.stderr || r.text || '';
    return { ok: false, errorClass: classifyFailure({ text }), detail: redact(text) };
  }

  // Everything above is transport: did the provider answer, is there a JSON object in what it
  // said, does it claim the contract this build speaks. None of it has judged whether the
  // contents are safe to act on. That judgement is validate.js's, and the validator — not the
  // prompt — is the security boundary.
  //
  // Its errors join the parse failures above on the same one repair round: a model that named
  // an exercise that does not exist is told which one, and usually gets it right the second
  // time. A model that cannot be told is a failed job, not a retry loop.
  const judged = judgeAnswer(kind, payload, r.text, r.sources, state);
  if (!judged.ok) return { ...judged, repairable: !repair, raw: r.text };
  return judged;
}

/**
 * Whether this job runs the ask/adapt tool loop: a chat question or a mid-workout ask, on a
 * provider that speaks native tool calling, with no web research (which stays one-shot).
 * Everything else (create/review/debrief/refine) and every CLI/compatible provider takes the
 * one-shot pipeline below exactly as before.
 */
export function usesAgentLoop({ kind, adapter, invokeOpts, state } = {}) {
  if (kind !== 'ask' && kind !== 'adapt') return false;
  if (!adapter || !adapter.supportsTools) return false;
  if (invokeOpts && invokeOpts.web) return false;
  // The loop reads the profile's state for its tools; an empty history is fine (a first
  // question), so only the state decides.
  return !!state;
}

/** The whole loop: one attempt, then one repair round if the answer was fixable (FR-48). */
export async function runPipeline(opts) {
  // The ask/adapt tool loop (core/agent.js) when the provider can hold one; the one-shot
  // pipeline below otherwise, unchanged.
  if (usesAgentLoop(opts)) return runAgent(opts);
  let attempt = await attemptOnce(opts, null);
  if (!attempt.ok && attempt.repairable) {
    // One repair round, then done. Two failures is a provider problem, not a prompting
    // problem, and a retry loop against a paid API is a bad way to find out.
    attempt = await attemptOnce(opts, { previous: attempt.raw, errors: attempt.errors });
  }
  // A one-shot answer is a response_item of the session like the loop's last message: without
  // this, a provider without tool calling (or web research) records the question but not the
  // answer, and the chat would neither show nor remember it.
  if (attempt.ok && typeof opts.onTranscript === 'function') {
    try { opts.onTranscript(assistantItemOf(opts.kind, attempt)); } catch { /* the transcript is best effort */ }
  }
  return attempt;
}
