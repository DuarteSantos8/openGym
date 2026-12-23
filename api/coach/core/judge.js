/* The validation half of a Coach attempt: raw model text → a judged answer, or the errors it
 * failed on. Shared by the one-shot pipeline (pipeline.js) and the ask/adapt tool loop
 * (agent.js), so the security boundary cannot differ between the two paths: validate.js
 * decides what a plan, a change-set, an answer or an adapt proposal may say; this file only
 * sorts kinds and shapes into the result the job runner expects.
 */
import { CONTRACT } from './payload.js';
import { extractJSON, contractOK } from './parse.js';
import { validatePlan, validateReview, validateDebrief, validateAsk, validateAdapt } from './validate.js';
import { isChangeList, changesOntoPlan } from './refine-changes.js';

/** The library/equipment context every validator takes, read once from the payload. */
export function answerContext(payload) {
  const customIds = (payload.library || []).filter(e => e && e.custom).map(e => e.id);
  // The names the slice already resolved for those ids, so a proposal that names one of them
  // does not show the person `null` where their own exercise should be.
  const customNames = new Map((payload.library || [])
    .filter(e => e && e.custom && typeof e.n === 'string' && e.n)
    .map(e => [e.id, e.n]));
  const equipment = payload.coachProfile?.equipment || [];
  const offered = new Set((payload.library || []).map(e => e && e.id));
  const noDumbbells = payload.noDumbbells === true;
  const machines = Array.isArray(payload.machines) ? payload.machines.filter(k => typeof k === 'string') : null;
  return { customIds, customNames, equipment, offered, noDumbbells, machines };
}

/**
 * Judge one raw answer.
 * @returns {{ ok:true, result?:object, kind?:string, nochange?:boolean, reading?:string }
 *         | { ok:false, errors:string[], errorClass:'unusable' }}
 */
export function judgeAnswer(kind, payload, text, sources = null) {
  const parsed = extractJSON(text);
  if (parsed.error) return { ok: false, errors: [parsed.error], errorClass: 'unusable' };
  if (!contractOK(parsed.value)) return { ok: false, errors: [`coach_contract must be ${CONTRACT}`], errorClass: 'unusable' };

  // Everything above is transport: did the provider answer, is there a JSON object in what it
  // said, does it claim the contract this build speaks. None of it has judged whether the
  // contents are safe to act on. That judgement is validate.js's, and the validator — not the
  // prompt — is the security boundary.
  const ctx = answerContext(payload);
  // A revision answered as a review-style change list (#471) is laid onto the plan it revises
  // when every change can be placed exactly, and then judged as the plan it now is.
  const answer = kind === 'create' && isChangeList(parsed.value)
    ? changesOntoPlan(payload.refine?.previous, parsed.value) || parsed.value
    : parsed.value;
  const checked = kind === 'review'
    ? validateReview(parsed.value, payload.plan, ctx)
    : kind === 'debrief'
      ? validateDebrief(parsed.value)
      : kind === 'ask'
      ? validateAsk(parsed.value, payload, ctx)
      : kind === 'adapt'
      ? validateAdapt(parsed.value, payload.today, ctx)
      : validatePlan(answer, {
      ...ctx,
      workingWeights: payload.history?.workingWeights,
      daysPerWeek: payload.coachProfile?.daysPerWeek
    });

  if (!checked.ok) return { ok: false, errors: checked.errors, errorClass: 'unusable' };
  if (checked.nochange) return { ok: true, nochange: true, reading: checked.reading };
  const result = checked.proposal || { bundle: checked.bundle, summary: checked.bundle.summary };
  // The pages a web-researched answer read, shown under it as links (coach-146).
  const src = kind === 'ask' && (!checked.kind || checked.kind === kind) && Array.isArray(sources) && sources.length ? { sources: sources.slice(0, 8) } : {};
  // An answer that turned into a plan or a change-set is pending as that kind, with its own card.
  return { ok: true, result: { ...result, ...src }, ...(checked.kind && checked.kind !== kind ? { kind: checked.kind } : {}) };
}
