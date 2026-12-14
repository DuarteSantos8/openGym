/* The gate between a proposed training plan and someone's plan: validatePlan.
 *
 * A plan bundle arrives from outside the app's own editor: a routine library entry, the MCP
 * server's draft_plan, a generated plan, or (while it exists) the Coach's create answer. Nothing
 * of it is applied that has not resolved against the real exercise library, the person's
 * equipment and the closed lists below. Errors are collected rather than thrown one at a time,
 * so a caller can show (or feed back) every problem at once.
 *
 * The Coach's own answer checks (a review's change list, a chat answer, a meal, a debrief, a
 * mid-workout adapt) are in api/coach/core/validate-output.js, which builds on the helpers this
 * file exports.
 */
import { libraryHas, needsNoEquipment, equipmentAllows, isDumbbellLift, machineAllows } from './library.js';

// A catalogue exercise the person's equipment does not reach, and that was not in the library
// slice they were offered (which already pins what they train). The prompt says "their
// equipment"; a model that names a leverage machine anyway is told so on the repair round
// instead of the plan arriving with a machine they do not own.
// Someone who owns no dumbbells (ctx.noDumbbells) is held to it even with no equipment stated, and
// so is a gym that lists its machines (ctx.machines, library.js gymMachines), and a profile's
// accessories (ctx.accessories, library.js gymAccessories): no chin-up without the bar.
const offEquipment = (ctx, id) => (ctx.bodyweightOnly && !needsNoEquipment(id)) || libraryHas(id) && !(ctx.offered && ctx.offered.has(id))
  && (!equipmentAllows(ctx.equipment, id, ctx.accessories) || (ctx.noDumbbells === true && isDumbbellLift(id))
    || !machineAllows(ctx.machines, id));
const OFF_EQUIPMENT = (where, id) => `${where} "${id}" needs equipment the user does not have — use an exercise from the library provided in the payload`;
import { glyphStr } from './glyphs.js';

const POLICIES = ['off', 'linear', 'greyskull', 'double', 'steady', 'triple', 'undulating', 'wave', 'density', 'ladder', 'sum', 'stages', 'time', 'distance'];
const MODES = ['reps', 'time', 'cardio'];
const MAX_INC = 50;
// A prescription, not a world record. Anything past this is a model slip or a hostile answer,
// and either way it reaches the plan, the progression engine and a printed line reading "∞ kg".
const MAX_WEIGHT = 1000;
const MAX_SPEED = 60;
// Ids that are object keys downstream (exIdMap/ridMap in plan-share.js). Assigning to them is
// silently ignored and reading them back yields Object.prototype, which persists into state as
// {} — a scheduled day that is forever rest, or an exercise that is forever "Unknown".
const RESERVED_IDS = ['__proto__', 'constructor', 'prototype'];
const safeId = v => isStr(v) && !RESERVED_IDS.includes(v);
const MAX_ROUTINES = 7;
const MAX_EX_PER_ROUTINE = 20;

const isStr = v => typeof v === 'string' && v.trim().length > 0;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const clampStr = (v, n) => String(v == null ? '' : v).slice(0, n);
// GZCLP stages (N14): under the stages rule the schemes, not sets and reps, build each session.
// Hand-copied from the app's STAGE_SCHEMES and okStage (frontend/src/lib/progression.js; parity
// test api/test/validate.test.js), since the API cannot import the frontend.
export const STAGE_SCHEMES = {
  t1: [{ sets: 5, reps: 3 }, { sets: 6, reps: 2 }, { sets: 10, reps: 1 }],
  t2: [{ sets: 3, reps: 10 }, { sets: 3, reps: 8 }, { sets: 3, reps: 6 }],
};
const STAGE_MAX = 5;
const okStage = s => !!s && isInt(s.sets, 1, 10) && isInt(s.reps, 1, 30);
const startsAt = (list, sets, reps) => list[0].sets === sets && list[0].reps === reps;
const copyStages = list => list.map(s => ({ sets: s.sets, reps: s.reps }));
const isRepSlot = e => (e?.mode ? e.mode === 'reps' : e?.sec == null && e?.min == null);
// The schemes a rep slot keeps under `prog`: { stages }, {} (none needed: not the stages rule, or
// T1's 5 × 3, the app's default) or { error }. Without a list of its own a slot runs T1, so a
// prescription neither default starts at is refused, never quietly rebuilt as 5 × 3 once started.
function stageFields(e, prog, sets, reps) {
  if (prog !== 'stages') return {};
  if (e.stages != null) {
    const own = e.stages;
    if (!Array.isArray(own) || own.length < 2 || own.length > STAGE_MAX || !own.every(okStage)) {
      return { error: `stages must list 2 to ${STAGE_MAX} schemes, each { sets 1-10, reps 1-30 }` };
    }
    return { stages: copyStages(own) };
  }
  if (startsAt(STAGE_SCHEMES.t1, sets, reps)) return {};
  if (startsAt(STAGE_SCHEMES.t2, sets, reps)) return { stages: copyStages(STAGE_SCHEMES.t2) };
  return { error: `prog "stages" without its own stages starts at 5 × 3 (T1) or 3 × 10 (T2), not ${sets} × ${reps}: give stages [{ sets, reps }, ...] (2 to ${STAGE_MAX}) starting there, or another policy` };
}
// A switch to the stages rule keeps the slot's sets and reps only when its schemes start there.
const stageSwitchError = (slot, where) => {
  if (!isRepSlot(slot) || slot.stages != null && stageFields(slot, 'stages', slot.sets, slot.reps).stages) return null;
  if (startsAt(STAGE_SCHEMES.t1, isInt(slot.sets, 1, 10) ? slot.sets : 3, slot.reps)) return null;
  return `${where}: "${slot.id}" is ${slot.sets ?? 3} × ${slot.reps}; the stages rule would restart it at 5 × 3 (T1). Leave its policy, or add it again with prog "stages" and its own stages`;
};
// Prose over the limit (a why, a summary, a note): cut at the last sentence (failing that, word) boundary and mark the cut with
// an ellipsis, so the lifter never reads a coach's text that stops mid-word.
const clampText = (v, n) => {
  const s = String(v == null ? '' : v);
  if (s.length <= n) return s;
  const head = s.slice(0, n - 1);
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('\n'));
  if (sentence > n * 0.6) return head.slice(0, sentence + 1).trimEnd();
  const space = head.lastIndexOf(' ');
  return (space > n * 0.6 ? head.slice(0, space) : head).trimEnd() + '…';
};
// Ids and names keep the plain cut: an id must never grow an ellipsis.

/* Catalogue ids are zero-padded strings ("0024"), and a model that met an id as "0024" in the
 * payload routinely re-serializes it as a JSON number (24) or an unpadded string ("24") — to a
 * language model the quotes and the zeros carry no meaning. Both forms used to fail the
 * exact-match checks below, and the single repair round was spent re-sending the same number
 * (temperature 0), so the job failed whatever the model. The numeric forms are read as the
 * padded id they mean; anything else is judged exactly as it arrived. */
const asLibraryId = v => {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) v = String(v);
  return typeof v === 'string' && /^\d{1,5}$/.test(v) ? v.padStart(4, '0') : v;
};
// Routine icons: an icon key the app knows or a legacy emoji, never free text (#311).
export { ROUTINE_GLYPHS } from './glyphs.js';

/* ---------- the two v1.2.4 flags, enforced rather than merely accepted ----------
   `prompts/common.md` tells the model that unilateral work is prescribed as the total across
   both sides and therefore steps in twos, and that a rep ceiling is what turns "+1 rep
   forever" into "add a set". A prompt that asks is not a guarantee; these are the two rules
   from it that have a single right answer, so they are checked here and the repair round gets
   a chance to fix them. Everything else in that file is coaching judgement and stays advisory. */
const ODD_PER_SIDE = where =>
  `${where} is a per-side exercise, so reps are the total across both sides and must be an even number`;
// The longest plan note the Coach may write on an exercise: a cue or two, not an essay.
export const NOTE_TIP_MAX = 300;
export const MAX_COACH_BACKUPS = 3;
function backupsOf(list, selfId, ctx) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!isStr(raw) && !(typeof raw === 'number' && Number.isInteger(raw))) continue;
    const id = libraryHas(raw) ? raw : asLibraryId(raw);
    if (!libraryHas(id) || id === selfId || out.includes(id) || offEquipment(ctx, id)) continue;
    out.push(id);
    if (out.length >= MAX_COACH_BACKUPS) break;
  }
  return out;
}

const INVERTED_RANGE = where =>
  `${where} sets a rep ceiling below its own floor — repsMax must be at least repsMin`;

/* =============================== created plans =============================== */

/**
 * Validate a creation bundle into something `mergePlan` can consume unchanged.
 * Returns { ok, bundle } or { ok:false, errors }.
 */
export function validatePlan(data, ctx = {}) {
  const errors = [];
  if (!data || typeof data !== 'object') return fail(['the answer was not an object']);
  if (data.nochange) return fail(['a plan was requested but the answer said "no change"']);
  if (!Array.isArray(data.routines) || !data.routines.length) {
    // A review-style change list where a plan was asked for (#471): say what the task wants,
    // so the repair round sends the plan rather than the same list again.
    errors.push(Array.isArray(data.changes)
      ? 'this task needs the complete plan (week and every routine with its ex), not a list of changes — start from refine.previous when revising, apply what was asked, and send the whole plan'
      : 'routines must be a non-empty array');
  }

  // A custom id that shadows a library id is the one case where the screen and the plan
  // disagree: the approval card resolves the id against the catalogue and shows that exercise,
  // while mergePlan remaps it to the model's invention. Whatever was approved is not applied.
  (Array.isArray(data.customEx) ? data.customEx : []).forEach((c, i) => {
    if (c && isStr(c.id) && libraryHas(c.id)) errors.push(`customEx[${i}].id "${c.id}" is already a library exercise id — give your own exercises their own ids`);
  });
  const customEx = (Array.isArray(data.customEx) ? data.customEx : [])
    .filter(c => c && safeId(c.id) && !libraryHas(c.id) && isStr(c.n))
    .slice(0, 20)
    .map(c => ({ id: clampStr(c.id, 40), n: clampStr(c.n, 60), bp: clampStr(c.bp || 'waist', 30), ...(c.desc ? { desc: clampText(c.desc, 1000) } : {}) }));
  // Ids the plan may name: invented in this same answer, or already the user's own.
  const proposedIds = new Set([...customEx.map(c => c.id), ...(ctx.customIds || [])]);

  const routines = [];
  (Array.isArray(data.routines) ? data.routines : []).slice(0, MAX_ROUTINES).forEach((r, ri) => {
    if (!r || typeof r !== 'object') { errors.push(`routines[${ri}] is not an object`); return; }
    if (!isStr(r.name)) errors.push(`routines[${ri}].name is required`);
    if (r.prog != null && !POLICIES.includes(r.prog)) errors.push(`routines[${ri}].prog "${r.prog}" is not one of ${POLICIES.join(', ')}`);
    const ex = [];
    (Array.isArray(r.ex) ? r.ex : []).slice(0, MAX_EX_PER_ROUTINE).forEach((e, ei) => {
      const where = `routines[${ri}].ex[${ei}]`;
      if (!e || (!isStr(e.id) && !(typeof e.id === 'number' && Number.isInteger(e.id)))) { errors.push(`${where}.id is required`); return; }
      // The padded reading (asLibraryId) is only the fallback: an id that resolves as sent —
      // a customEx entry defined in this same answer — keeps its identity.
      const eid = libraryHas(e.id) || proposedIds.has(e.id) ? e.id : asLibraryId(e.id);
      // FR-16: an id that resolves to nothing invalidates the proposal rather than being
      // dropped into a plan that renders blank the first time it is trained.
      if (!libraryHas(eid) && !proposedIds.has(eid)) {
        errors.push(`${where}.id ${JSON.stringify(e.id)} is not in the exercise library and is not one of your own customEx entries — use an id from the library provided in the payload`);
        return;
      }
      if (offEquipment(ctx, eid)) { errors.push(OFF_EQUIPMENT(`${where}.id`, eid)); return; }
      if (ctx.noAddedWeight && isNum(e.weight) && e.weight > 0) { errors.push(`${where} must omit added weight for this request`); return; }
      const clean = { id: eid, sets: isInt(e.sets, 1, 10) ? e.sets : 3 };
      const mode = MODES.includes(e.mode) ? e.mode : 'reps';
      const perSide = !!e.side;
      if (mode === 'cardio') {
        // Written out like 'time' below: without it every reader falls back to the catalogue,
        // and a cardio finisher on a non-cardio exercise (kettlebell swings) comes out as reps
        // with no target at all (#640).
        clean.mode = 'cardio';
        clean.min = isInt(e.min, 1, 180) ? e.min : 20;
        clean.speed = isNum(e.speed) && e.speed > 0 && e.speed <= MAX_SPEED ? e.speed : 8;
      } else if (mode === 'time') {
        clean.mode = 'time';
        clean.sec = isInt(e.sec, 5, 3600) ? e.sec : 45;
        if (isNum(e.weight) && e.weight > 0 && e.weight <= MAX_WEIGHT) clean.weight = e.weight;
      } else {
        clean.mode = 'reps';
        clean.reps = isInt(e.reps, 1, 100) ? e.reps : 10;
        if (perSide && clean.reps % 2) { errors.push(ODD_PER_SIDE(`${where}.reps`)); return; }
        if (isNum(e.weight) && e.weight > 0 && e.weight <= MAX_WEIGHT) clean.weight = e.weight;
      }
      if (e.prog != null) {
        if (!POLICIES.includes(e.prog)) errors.push(`${where}.prog "${e.prog}" is not one of ${POLICIES.join(', ')}`);
        else clean.prog = e.prog;
      }
      if (clean.mode === 'reps') {
        const sf = stageFields(e, clean.prog ?? (POLICIES.includes(r.prog) ? r.prog : null), clean.sets, clean.reps);
        if (sf.error) { errors.push(`${where}: ${sf.error}`); return; }
        if (sf.stages) clean.stages = sf.stages;
      }
      if (isNum(e.inc) && e.inc > 0 && e.inc <= MAX_INC) clean.inc = e.inc;
      if (isInt(e.repsMin, 1, 100)) clean.repsMin = e.repsMin;
      // The ceiling that makes bodyweight progression terminate (upstream #33): reaching it
      // adds a set and restarts the reps. Without it the Coach can neither see nor prescribe
      // how a push-up is meant to get harder.
      if (isInt(e.repsMax, 1, 100)) clean.repsMax = e.repsMax;
      // Triple progression's set ceiling (frontend/src/lib/progression.js tripleSetsOf).
      if (isInt(e.setsMax, 1, 10)) clean.setsMax = e.setsMax;
      // The total a sum-of-reps rule aims at (frontend/src/lib/progression.js sumTargetOf).
      if (isInt(e.sumReps, 1, 500)) clean.sumReps = e.sumReps;
      // The wave's training max (frontend/src/lib/progression.js wavePrescription).
      if (isNum(e.tm) && e.tm > 0 && e.tm <= MAX_WEIGHT) clean.tm = e.tm;
      if (clean.repsMax != null && clean.repsMin != null && clean.repsMax < clean.repsMin) {
        errors.push(INVERTED_RANGE(where)); return;
      }
      // Written out only when the plan disagrees with the catalogue, matching plan-share.js —
      // an absent flag means "whatever the exercise says", which is what every plan written
      // before these existed relies on.
      if (e.bodyweight != null) clean.bodyweight = !!e.bodyweight;
      if (perSide) clean.side = true;
      if (isStr(e.sg)) clean.sg = clampStr(e.sg, 20);
      // Its part of the session (N19, frontend lib/routine-blocks.js): a mobility block before the
      // main work or a cool-down after it. Any other value is left out, never an error.
      if (e.block === 'mobility' || e.block === 'cooldown') clean.block = e.block;
      if (isStr(e.why)) clean.why = clampText(e.why, 1500);
      // What to keep in mind while doing it ("brace before you unrack"), kept on the routine as
      // the exercise's plan note, which the workout shows under its name (#1003).
      if (isStr(e.note)) clean.note = clampText(e.note, NOTE_TIP_MAX);
      // Backups for a taken machine (#1003): library exercises only (a routine's backups are the
      // catalogue's, plan-share.js), never the exercise itself, never off the gym's equipment.
      // Optional extras, so one that does not resolve is left out rather than failing the plan.
      const subs = backupsOf(e.subs, eid, ctx);
      if (subs.length) clean.subs = subs;
      // The same exercise twice in one routine has no honest reading: `reorder` can never be
      // satisfied again (it demands each id once), and every targeted change resolves to
      // whichever copy comes first.
      if (ex.some(x => x.id === clean.id)) {
        errors.push(`${where}.id "${e.id}" appears twice in "${r.name || ri}" — list each exercise once`);
        return;
      }
      ex.push(clean);
    });
    if (!ex.length) errors.push(`routines[${ri}] has no valid exercises`);
    // Two routines answering to one id make the week ambiguous: `known` is a Set, so the day
    // validates while pointing at either of them.
    const rid = safeId(r.id) ? clampStr(r.id, 40) : 'r' + ri;
    if (routines.some(x => x.id === rid)) {
      errors.push(`routines[${ri}].id "${rid}" is already used by another routine in this plan`);
      return;
    }
    routines.push({
      id: rid,
      name: clampStr(r.name || 'Routine', 40),
      emoji: glyphStr(r.emoji),
      ...(POLICIES.includes(r.prog) ? { prog: r.prog } : {}),
      ...(isStr(r.why) ? { why: clampText(r.why, 1500) } : {}),
      ex
    });
  });

  // The week may only point at routines this bundle actually defines.
  const known = new Set(routines.map(r => r.id));
  const week = {};
  Object.entries(data.week || {}).forEach(([d, val]) => {
    const day = +d;
    if (!isInt(day, 0, 6)) { errors.push(`week key "${d}" is not a weekday number 0-6`); return; }
    // A day holds one routine id or, for a combined day, a list of them in training order (as the
    // app's own week does, frontend lib/plan-share.js mergePlan). The same routine twice on one
    // day is one session.
    const ids = [];
    for (const rid of [].concat(val)) {
      // The create schema asks for all seven weekdays, because a schema cannot say "exactly
      // daysPerWeek of these keys" — the model marks the rest with "rest" (or leaves it empty).
      // That is not a routine id and not a scheduled day: skip it before the lookup, so a plan with
      // three training days is still three days here.
      if (rid === 'rest' || rid === '') continue;
      if (!known.has(rid)) { errors.push(`week[${d}] points at "${rid}", which is not one of the routines in this plan`); return; }
      if (!ids.includes(rid)) ids.push(rid);
    }
    // One routine stays a plain id, the shape every plan before combined days was written in.
    if (ids.length) week[day] = ids.length === 1 ? ids[0] : ids;
  });

  // FR-20: never start someone above what they have actually lifted.
  const caps = new Map((ctx.workingWeights || []).map(w => [w.id, w.best]));
  routines.forEach(r => r.ex.forEach(e => {
    if (e.weight == null) return;
    const cap = caps.get(e.id);
    // No cap for THIS exercise means they have never lifted it, whether or not they have
    // lifted anything else. Either way the number is invented, and create.md already tells the
    // model to omit it: drop it and let the first session set the baseline, like the app does.
    if (cap == null) delete e.weight;
    else if (e.weight > cap) e.weight = cap;
  }));

  // FR-17: honour the number of training days the user asked for.
  const want = ctx.daysPerWeek;
  // An absent week used to slip through: the plan then schedules nothing at all, which is not
  // the number of days anyone asked for either.
  if (isInt(want, 1, 7) && Object.keys(week).length !== want) {
    errors.push(`the week schedules ${Object.keys(week).length} days but ${want} were asked for`);
  }

  if (errors.length) return fail(errors);
  return {
    ok: true,
    bundle: {
      opengym_plan: 1,
      name: clampStr(data.name || 'Coach plan', 40),
      summary: clampText(data.summary || '', 4000),
      basedOn: clampText(data.basedOn || '', 1500),
      week, routines, customEx
    }
  };
}

function fail(errors) { return { ok: false, errors }; }

// The helpers the Coach's answer checks share (api/coach/core/validate-output.js).
export {
  fail, offEquipment, OFF_EQUIPMENT, POLICIES, MODES, MAX_INC, MAX_WEIGHT, MAX_SPEED, MAX_ROUTINES,
  MAX_EX_PER_ROUTINE, isStr, isNum, isInt, clampStr, clampText, stageFields, stageSwitchError,
  asLibraryId, ODD_PER_SIDE, INVERTED_RANGE
};
