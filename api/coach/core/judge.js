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
export function answerContext(payload, state = null) {
  const customIds = [];
  // The names the slice already resolved for those ids, so a proposal that names one of them
  // does not show the person `null` where their own exercise should be. The ask/adapt tools can
  // search every custom exercise, while adapt's swapSlice carries only ten: the profile's own
  // bounded custom list fills the gap so a tool-discovered id can still be proposed.
  const customNames = new Map();
  const addCustom = (id, n) => {
    if (typeof id !== 'string' || !id) return;
    const cid = id.slice(0, 64);
    if (!customIds.includes(cid)) customIds.push(cid);
    if (typeof n === 'string' && n && !customNames.has(cid)) customNames.set(cid, n.slice(0, 80));
  };
  for (const e of payload.library || []) if (e && e.custom) addCustom(e.id, e.n);
  for (const c of Array.isArray(state?.customEx) ? state.customEx : []) if (c && typeof c === 'object') addCustom(c.id, c.n);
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
export function judgeAnswer(kind, payload, text, sources = null, state = null) {
  const parsed = extractJSON(text);
  if (parsed.error) return { ok: false, errors: [parsed.error], errorClass: 'unusable' };
  if (!contractOK(parsed.value)) return { ok: false, errors: [`coach_contract must be ${CONTRACT}`], errorClass: 'unusable' };

  // Everything above is transport: did the provider answer, is there a JSON object in what it
  // said, does it claim the contract this build speaks. None of it has judged whether the
  // contents are safe to act on. That judgement is validate.js's, and the validator — not the
  // prompt — is the security boundary.
  const ctx = answerContext(payload, state);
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
