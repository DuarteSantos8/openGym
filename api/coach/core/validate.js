/* The gate between a language model's output and someone's training plan.
 *
 * Everything upstream of here is advisory — the prompt asks for a shape, the model usually
 * obliges. This file is where "usually" stops mattering. Nothing reaches a user that has not
 * resolved against the real exercise library, matched the closed list of change types, and
 * stayed inside the two things the Coach is allowed to touch (routines and the week).
 *
 * That closed list is the actual security boundary of the feature. A hostile note in a user's
 * free text can talk the model into saying anything at all; it cannot invent a change type,
 * and a change type that does not exist here does nothing. `parse.js` answers "is there JSON
 * in what the provider said"; this file is the only thing that answers "is it safe to act on".
 *
 * Errors are collected rather than thrown one at a time, because they are fed back to the
 * model verbatim for the one repair round (FR-48) — and a list of six problems produces a
 * better second attempt than the first of them does.
 */
import { libraryHas, libraryName, equipmentAllows, isDumbbellLift, machineAllows, LIBRARY } from './library.js';

// A catalogue exercise the person's equipment does not reach, and that was not in the library
// slice they were offered (which already pins what they train). The prompt says "their
// equipment"; a model that names a leverage machine anyway is told so on the repair round
// instead of the plan arriving with a machine they do not own.
// Someone who owns no dumbbells (ctx.noDumbbells) is held to it even with no equipment stated, and
// so is a gym that lists its machines (ctx.machines, library.js gymMachines).
const offEquipment = (ctx, id) => libraryHas(id) && !(ctx.offered && ctx.offered.has(id))
  && ((!!ctx.equipment?.length && !equipmentAllows(ctx.equipment, id)) || (ctx.noDumbbells === true && isDumbbellLift(id))
    || !machineAllows(ctx.machines, id));
const OFF_EQUIPMENT = (where, id) => `${where} "${id}" needs equipment the user does not have — use an exercise from the library provided in the payload`;
import { glyphStr } from './glyphs.js';
import { sortActions } from './ask-actions.js';

// The closed list (FR-23 / C3). Adding a member here is a deliberate act with an apply
// implementation on the client to match; there is no default case anywhere.
export const CHANGE_TYPES = [
  'add-exercise', 'remove-exercise', 'swap-exercise',
  'sets', 'reps', 'repsMin', 'repsMax', 'sec', 'cardio',
  'reorder', 'superset',
  'routine-prog', 'exercise-prog', 'inc',
  'add-routine', 'remove-routine', 'rename-routine',
  'week',
  // v1.4.5: how an exercise warms up, and a multi-week programme (frontend lib/programmes.js).
  'warmup', 'programme'
];
export const WARMUP_MODES = ['auto', 'own', 'none'];
const MAX_PROGRAMME_WEEKS = 16;
const MAX_WEEK_TARGETS = 24;
const halfStep = v => Math.round(v * 2) / 2;
const POLICIES = ['off', 'linear', 'greyskull', 'double', 'steady', 'triple', 'undulating', 'density', 'ladder', 'time', 'wendler', 'accumulation'];
// The training-max rules (frontend lib/training-max.ts) are an exercise's own: a routine cannot default to them.
const ROUTINE_POLICIES = POLICIES.filter(p => p !== 'wendler' && p !== 'accumulation');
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
const MAX_CHANGES = 25;
const MAX_ROUTINES = 7;
const MAX_EX_PER_ROUTINE = 20;

const isStr = v => typeof v === 'string' && v.trim().length > 0;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
// A `week` change names one day (target.weekday) or, with target.weekday omitted, several days
// at once as a map keyed by weekday ("0"–"6"). A day's value is a routine id, a list of routine
// ids in training order (a combined day), "rest", or null; the list is what lets one change swap
// two days or build a combined day (docs/dev/COMBINE_ROUTINES.md §7).
const WEEK_DAY_KEYS = ['0', '1', '2', '3', '4', '5', '6'];
const isDayMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const weekIds = v => (v == null || v === 'rest' ? [] : [].concat(v)).filter(x => typeof x === 'string' && x && x !== 'rest');
// Routine ids are arbitrary strings (ids restored from a backup may contain '+'), so a day's
// list is compared as a JSON array rather than joined into a delimiter string: ['a+b'] and
// ['a', 'b'] must never look equal.
const weekKey = v => JSON.stringify(weekIds(v));
const clampStr = (v, n) => String(v == null ? '' : v).slice(0, n);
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
// An id that already resolves as sent keeps its identity — the padded reading is only the
// fallback, so a custom exercise someone really did call "24" is never rewritten to "0024".
const resolveExId = (id, has) => (typeof id === 'string' && has(id) ? id : asLibraryId(id));
/* The old "must be an exercise id from the library" said nothing about what arrived, and the
   repair round cannot fix what it cannot see — a model that sent 24 for "0024" sent 24 again.
   Name the received value and the exact-copy rule. */
const BAD_EX_ID = (where, id) =>
  `${where} ${JSON.stringify(id) ?? 'was missing'} is not an exercise id from the library — `
  + `copy an id exactly as it appears in the library array, leading zeros included ("0024", not 24)`;
// A custom exercise exists only in this profile's state, so the catalogue cannot resolve it.
// The plan resolves it through the profile's customEx; a proposal names it through the names
// the library slice already carried (ctx.customNames, set by the pipeline).
const nameOf = (id, ctx) => libraryName(id) || (ctx?.customNames instanceof Map ? ctx.customNames.get(id) : null) || null;
// The minutes and pace of a cardio exercise a review adds, in the bounds the 'cardio' change
// holds them to. Without them the app fell back to 20 min at 8 km/h whatever was shown (#640).
const cardioTarget = e => (e.mode !== 'cardio' ? {} : {
  ...(isInt(e.min, 1, 180) ? { min: e.min } : {}),
  ...(isNum(e.speed) && e.speed > 0 && e.speed <= MAX_SPEED ? { speed: e.speed } : {})
});
// Routine icons: an icon key the app knows or a legacy emoji, never free text (#311).
export { ROUTINE_GLYPHS } from './glyphs.js';

/* ---------- the two v1.2.4 flags, enforced rather than merely accepted ----------
   `prompts/common.md` tells the model that unilateral work is prescribed as the total across
   both sides and therefore steps in twos, and that a rep ceiling is what turns "+1 rep
   forever" into "add a set". A prompt that asks is not a guarantee; these are the two rules
   from it that have a single right answer, so they are checked here and the repair round gets
   a chance to fix them. Everything else in that file is coaching judgement and stays advisory. */
// #313: the review prompt now states this rule, and the message names it, the offending id and
// what to do instead — a bare "is already in routine" left a temperature-0 model nothing to
// act on, and it replayed the same answer in its one repair round.
const ALREADY_IN = (where, c, routine) =>
  `${where} (${c.type}) brings in after.id "${(c.after || {}).id}", which is already in routine "${routine.name}" `
  + `(routineId "${routine.id}") — a swap-exercise or add-exercise must bring in an exercise that routine does not have yet. `
  + `Its exercises now are: ${exIdsOf(routine)}. Pick a different library id, or leave this change out`;
const exIdsOf = routine => (routine.ex || []).map(e => `"${e.id}"`).join(', ') || '(none)';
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

/* What else a custom exercise of the Coach's carries (#1250): its equipment, its main and
 * supporting muscles and other names for it. It used to arrive with a name only, though the
 * person's own table said what it needs and what it trains. The same gate as a plan file's
 * custom exercise (frontend lib/plan-share.js cleanCustom), hand-copied because the core cannot
 * import the frontend (the parity test is frontend/src/lib/coach-custom-meta.test.js): only muscles
 * the map can draw, a supporting muscle never repeating a main one, equipment the app knows.
 * An empty field stays absent, and mergePlan runs cleanCustom over it once more. */
export const CUSTOM_MUSCLES = new Set([
  'trapezius', 'front-delts', 'side-delts', 'rear-delts', 'chest', 'lats', 'upper-back', 'serratus',
  'biceps', 'triceps', 'forearm',
  'abs', 'obliques', 'lower-back',
  'gluteal', 'quadriceps', 'hamstring', 'adductors', 'hip-flexors',
  'calves', 'tibialis',
  'deltoids', 'cardiovascular system'
]);
let equipment = null;
export const customEquipment = () => equipment || (equipment = new Set([
  ...LIBRARY.map(e => e.eq).filter(Boolean), 'clubbell', 'macebell', 'bench', 'adjustable bench', 'pull-up bar'
]));
const muscles = v => [...new Set((Array.isArray(v) ? v : []).map(m => String(m).toLowerCase().trim()).filter(m => CUSTOM_MUSCLES.has(m)))].slice(0, 6);
function customMeta(c) {
  const o = {};
  const eq = isStr(c.eq) ? c.eq.toLowerCase().trim() : '';
  if (customEquipment().has(eq)) o.eq = eq;
  const prim = muscles(c.primaries);
  const sec = muscles(c.secondaries).filter(m => !prim.includes(m));
  if (prim.length) o.primaries = prim;
  if (sec.length) o.secondaries = sec;
  // Named in the current muscle model, so the 1.4.5 split is not applied to it a second time.
  if (prim.length || sec.length) o.mv = 2;
  const aliases = (Array.isArray(c.aliases) ? c.aliases : []).filter(isStr).map(a => clampStr(a.trim(), 60)).slice(0, 5);
  if (aliases.length) o.aliases = aliases;
  return o;
}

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
    .map(c => ({ id: clampStr(c.id, 40), n: clampStr(c.n, 60), bp: clampStr(c.bp || 'waist', 30), ...(c.desc ? { desc: clampText(c.desc, 1000) } : {}), ...customMeta(c) }));
  // Ids the plan may name: invented in this same answer, or already the user's own.
  const proposedIds = new Set([...customEx.map(c => c.id), ...(ctx.customIds || [])]);

  const routines = [];
  (Array.isArray(data.routines) ? data.routines : []).slice(0, MAX_ROUTINES).forEach((r, ri) => {
    if (!r || typeof r !== 'object') { errors.push(`routines[${ri}] is not an object`); return; }
    if (!isStr(r.name)) errors.push(`routines[${ri}].name is required`);
    if (r.prog != null && !ROUTINE_POLICIES.includes(r.prog)) errors.push(`routines[${ri}].prog "${r.prog}" is not one of ${ROUTINE_POLICIES.join(', ')}`);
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
      if (isNum(e.inc) && e.inc > 0 && e.inc <= MAX_INC) clean.inc = e.inc;
      if (isInt(e.repsMin, 1, 100)) clean.repsMin = e.repsMin;
      // The ceiling that makes bodyweight progression terminate (upstream #33): reaching it
      // adds a set and restarts the reps. Without it the Coach can neither see nor prescribe
      // how a push-up is meant to get harder.
      if (isInt(e.repsMax, 1, 100)) clean.repsMax = e.repsMax;
      // Triple progression's set ceiling (frontend/src/lib/progression.js tripleSetsOf).
      if (isInt(e.setsMax, 1, 10)) clean.setsMax = e.setsMax;
      if (clean.repsMax != null && clean.repsMin != null && clean.repsMax < clean.repsMin) {
        errors.push(INVERTED_RANGE(where)); return;
      }
      // Written out only when the plan disagrees with the catalogue, matching plan-share.js —
      // an absent flag means "whatever the exercise says", which is what every plan written
      // before these existed relies on.
      if (e.bodyweight != null) clean.bodyweight = !!e.bodyweight;
      if (perSide) clean.side = true;
      if (isStr(e.sg)) clean.sg = clampStr(e.sg, 20);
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
      ...(ROUTINE_POLICIES.includes(r.prog) ? { prog: r.prog } : {}),
      ...(isStr(r.why) ? { why: clampText(r.why, 1500) } : {}),
      ex
    });
  });

  // The week may only point at routines this bundle actually defines.
  const known = new Set(routines.map(r => r.id));
  const week = {};
  Object.entries(data.week || {}).forEach(([d, rid]) => {
    const day = +d;
    if (!isInt(day, 0, 6)) { errors.push(`week key "${d}" is not a weekday number 0-6`); return; }
    // The create schema asks for all seven weekdays, because a schema cannot say "exactly
    // daysPerWeek of these keys" — the model marks the rest with "rest" (or leaves it empty).
    // That is not a routine id and not a scheduled day: skip it before the lookup, so a plan with
    // three training days is still three days here.
    if (rid === 'rest' || rid === '') return;
    if (!known.has(rid)) { errors.push(`week[${d}] points at "${rid}", which is not one of the routines in this plan`); return; }
    week[day] = rid;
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

/* =============================== review change-sets =============================== */

/**
 * Validate a review answer. Returns { ok, nochange } | { ok, proposal } | { ok:false, errors }.
 * `plan` is the payload's cleaned plan — every target must resolve against it, so a change
 * aimed at a routine that no longer exists never reaches the review screen.
 */
export function validateReview(data, plan, ctx = {}) {
  if (!data || typeof data !== 'object') return fail(['the answer was not an object']);
  if (data.nochange) {
    return { ok: true, nochange: true, reading: clampText(data.reading || data.summary || '', 4000) };
  }
  const errors = [];
  const routines = new Map((plan?.routines || []).map(r => [r.id, r]));
  // payload.librarySlice offers the model the user's own exercises alongside the catalogue, so
  // rejecting them here made every proposal naming one fail — and burn the single repair round.
  const known = new Set(ctx.customIds || []);
  const knownEx = id => libraryHas(id) || known.has(id);
  const changes = [];
  const seenIds = new Set();
  const list = Array.isArray(data.changes) ? data.changes : null;
  if (!list) return fail(['changes must be an array (or set "nochange": true with a "reading")']);

  // A swap-exercise or add-exercise that brings in an exercise the routine already has (#313)
  // is the one refusal that is dropped rather than fatal when the rest of the answer is sound:
  // like a change that restates the plan, it is self-contained — nothing else in the set can
  // depend on an exercise that never arrives — and costing a whole review over it, when the
  // lifter can simply not be shown it, helps nobody. When it is the only thing proposed, or
  // something else is also wrong, it is reported with the rest so the repair round fixes both.
  // Self-contained is checked, not assumed: another change in the same routine that names the
  // exercise it swapped out or brought in was written with it in mind — "swap 0001 for 0007"
  // next to "remove 0007" means something else once the swap is gone — so then it is fatal.
  const dropped = [];
  const droppedRefs = [];
  const dropDuplicate = (msg, where, c) => {
    errors.push(msg); dropped.push(msg);
    const t = c.target || {};
    droppedRefs.push({ where, rid: t.routineId, ids: [t.exId, (c.after || {}).id].filter(isStr) });
  };

  list.slice(0, MAX_CHANGES).forEach((c, i) => {
    const where = `changes[${i}]`;
    if (!c || typeof c !== 'object') { errors.push(`${where} is not an object`); return; }
    if (!CHANGE_TYPES.includes(c.type)) {
      errors.push(`${where}.type "${c.type}" is not allowed — use one of: ${CHANGE_TYPES.join(', ')}`);
      return;
    }
    if (!isStr(c.why)) { errors.push(`${where}.why is required — every change must cite the evidence behind it`); return; }
    const target = c.target || {};
    const routine = target.routineId ? routines.get(target.routineId) : null;

    // Targets: everything but add-routine, week and programme must name a routine that exists;
    // anything touching an exercise must name one that is actually in it.
    if (!['add-routine', 'week', 'programme'].includes(c.type)) {
      if (!routine) { errors.push(`${where}.target.routineId "${target.routineId}" is not one of the routines in the plan`); return; }
    }
    const needsEx = ['remove-exercise', 'swap-exercise', 'sets', 'reps', 'repsMin', 'repsMax', 'sec', 'cardio', 'exercise-prog', 'inc', 'superset', 'warmup'];
    let planned = null;
    if (needsEx.includes(c.type)) {
      if (!target.exId) { errors.push(`${where}.target.exId is required for type "${c.type}"`); return; }
      // Exact match first, then the padded reading of the id the model sent (see asLibraryId).
      planned = (routine.ex || []).find(e => e.id === target.exId)
        || (routine.ex || []).find(e => e.id === asLibraryId(target.exId)) || null;
      if (!planned) {
        errors.push(`${where}.target.exId "${target.exId}" is not in routine "${routine.name}" (routineId "${routine.id}") — `
          + `a change's target.exId must be one of that routine's own exercises: ${exIdsOf(routine)}`); return;
      }
    }

    // Two changes under one id share a checkbox on the review screen: ticking one applies
    // both, and React renders the list on duplicate keys.
    let cid = isStr(c.id) ? clampStr(c.id, 40) : 'c' + i;
    if (seenIds.has(cid)) cid = `${cid}-${i}`;
    seenIds.add(cid);

    const out = {
      id: cid,
      type: c.type,
      target: {
        // Same reason as `evidence` below: this is copied into the synced log. For add-routine
        // and week nothing above ever looks at routineId, so it is otherwise unbounded.
        ...(isStr(target.routineId) ? { routineId: clampStr(target.routineId, 40) } : {}),
        // The plan's own spelling of the id, so the client applies against the entry it has,
        // not against whatever quoting the model happened to send.
        ...(planned ? { exId: planned.id } : isStr(target.exId) ? { exId: clampStr(target.exId, 40) } : {}),
        ...(isInt(target.weekday, 0, 6) ? { weekday: target.weekday } : {}),
        ...(c.type === 'programme' && isStr(target.programmeId) ? { programmeId: clampStr(target.programmeId, 64) } : {})
      },
      why: clampText(c.why, 1500),
      // The screen had no way to say WHICH routine: "Remove a routine" was the entire card, and
      // approving one is irreversible from that screen. The name is right here; send it.
      ...(routine ? { routineName: clampStr(routine.name || '', 40) } : {}),
      before: currentOf(c.type, routine, planned, plan, target),
      after: c.after ?? null
    };

    // Per-type checks on `after`. `before` is not checked because it is not taken: it is read
    // off the plan above, which is the only copy either side should trust.
    switch (c.type) {
      case 'add-exercise': {
        const a = c.after || {};
        const aid = resolveExId(a.id, knownEx);
        // The bundle path forbids the same exercise twice in one routine; so must this. A
        // duplicate makes every later reorder unsatisfiable, makes each targeted change resolve
        // to whichever copy comes first, and makes one "drop it" delete both.
        if ((routine.ex || []).some(e => e.id === aid)) {
          dropDuplicate(ALREADY_IN(where, { ...c, after: { ...a, id: aid } }, routine), where, c); return;
        }
        if (!isStr(aid) || !knownEx(aid)) { errors.push(BAD_EX_ID(`${where}.after.id`, a.id)); return; }
        if (offEquipment(ctx, aid)) { errors.push(OFF_EQUIPMENT(`${where}.after.id`, aid)); return; }
        const perSide = !!a.side;
        if (perSide && isInt(a.reps, 1, 100) && a.reps % 2) { errors.push(ODD_PER_SIDE(`${where}.after.reps`)); return; }
        if (isInt(a.repsMax, 1, 100) && isInt(a.repsMin, 1, 100) && a.repsMax < a.repsMin) { errors.push(INVERTED_RANGE(`${where}.after`)); return; }
        out.after = {
          id: aid, name: nameOf(aid, ctx),
          sets: isInt(a.sets, 1, 10) ? a.sets : 3,
          ...(MODES.includes(a.mode) ? { mode: a.mode } : { mode: 'reps' }),
          ...(isInt(a.reps, 1, 100) ? { reps: a.reps } : {}),
          ...(isInt(a.sec, 5, 3600) ? { sec: a.sec } : {}),
          ...cardioTarget(a),
          ...(isNum(a.weight) && a.weight > 0 && a.weight <= MAX_WEIGHT ? { weight: a.weight } : {}),
          ...(POLICIES.includes(a.prog) ? { prog: a.prog } : {}),
          ...(isInt(a.repsMin, 1, 100) ? { repsMin: a.repsMin } : {}),
          ...(isInt(a.repsMax, 1, 100) ? { repsMax: a.repsMax } : {}),
          ...(isInt(a.setsMax, 1, 10) ? { setsMax: a.setsMax } : {}),
          ...(a.bodyweight != null ? { bodyweight: !!a.bodyweight } : {}),
          ...(perSide ? { side: true } : {}),
          ...(isInt(a.position, 0, MAX_EX_PER_ROUTINE) ? { position: a.position } : {})
        };
        break;
      }
      case 'swap-exercise': {
        const a = c.after || {};
        const aid = resolveExId(a.id, knownEx);
        // Same rule, minus the exercise being swapped out — replacing A with B when B is
        // already there is a duplicate, not a swap.
        if ((routine.ex || []).some(e => e.id === aid && e.id !== planned.id)) {
          dropDuplicate(ALREADY_IN(where, { ...c, after: { ...a, id: aid } }, routine), where, c); return;
        }
        if (!isStr(aid) || !knownEx(aid)) { errors.push(BAD_EX_ID(`${where}.after.id`, a.id)); return; }
        if (offEquipment(ctx, aid)) { errors.push(OFF_EQUIPMENT(`${where}.after.id`, aid)); return; }
        if (aid === planned.id) { errors.push(`${where} swaps an exercise for itself`); return; }
        out.after = {
          id: aid, name: nameOf(aid, ctx),
          ...(isInt(a.sets, 1, 10) ? { sets: a.sets } : {}),
          ...(isInt(a.reps, 1, 100) ? { reps: a.reps } : {}),
          ...(isNum(a.weight) && a.weight > 0 && a.weight <= MAX_WEIGHT ? { weight: a.weight } : {})
        };
        break;
      }
      case 'remove-exercise':
      case 'remove-routine':
        out.after = null;
        break;
      case 'sets': if (!isInt(c.after, 1, 10)) { errors.push(`${where}.after must be a whole number of sets (1-10)`); return; } break;
      case 'reps':
        if (!isInt(c.after, 1, 100)) { errors.push(`${where}.after must be a whole number of reps (1-100)`); return; }
        // The plan is what says whether this exercise is unilateral, so the rule is checked
        // against the plan rather than against whatever the change claims about itself.
        if (planned?.side && c.after % 2) { errors.push(ODD_PER_SIDE(`${where}.after`)); return; }
        break;
      case 'repsMin':
        if (!isInt(c.after, 1, 100)) { errors.push(`${where}.after must be a whole number (1-100)`); return; }
        if (planned?.repsMax != null && c.after > planned.repsMax) { errors.push(INVERTED_RANGE(where)); return; }
        break;
      case 'repsMax':
        if (!isInt(c.after, 1, 100)) { errors.push(`${where}.after must be a whole number (1-100)`); return; }
        if (planned?.repsMin != null && c.after < planned.repsMin) { errors.push(INVERTED_RANGE(where)); return; }
        break;
      case 'sec': if (!isInt(c.after, 5, 3600) ) { errors.push(`${where}.after must be seconds (5-3600)`); return; } break;
      case 'cardio': {
        const a = c.after || {};
        if (!isInt(a.min, 1, 180) && !isNum(a.speed)) { errors.push(`${where}.after must carry min and/or speed`); return; }
        out.after = { ...(isInt(a.min, 1, 180) ? { min: a.min } : {}), ...(isNum(a.speed) && a.speed > 0 && a.speed <= MAX_SPEED ? { speed: a.speed } : {}) };
        break;
      }
      case 'inc': if (!isNum(c.after) || c.after <= 0 || c.after > MAX_INC) { errors.push(`${where}.after must be a positive increment no larger than ${MAX_INC}`); return; } break;
      case 'routine-prog':
        if (!ROUTINE_POLICIES.includes(c.after)) { errors.push(`${where}.after must be one of ${ROUTINE_POLICIES.join(', ')}`); return; }
        break;
      case 'exercise-prog':
        if (!POLICIES.includes(c.after)) { errors.push(`${where}.after must be one of ${POLICIES.join(', ')}`); return; }
        break;
      case 'reorder': {
        if (!Array.isArray(c.after)) { errors.push(`${where}.after must be an array of exercise ids in the new order`); return; }
        const have = (routine.ex || []).map(e => e.id);
        // Same padded-id tolerance as everywhere else the model names an exercise back.
        const order = c.after.map(id => (have.includes(id) ? id : asLibraryId(id)));
        // Same ids, each exactly once. Length plus membership is not enough: a list that names
        // one exercise twice and omits another satisfies both, and a reorder is the one change
        // type with nothing to show in the diff column — so it deletes an exercise on apply
        // with no way for the person approving it to see that it would.
        if (order.length !== have.length || new Set(order).size !== order.length || order.some(id => !have.includes(id))) {
          errors.push(`${where}.after must list exactly the ${have.length} exercise ids already in "${routine.name}", each once, reordered`); return;
        }
        out.after = order;
        break;
      }
      case 'superset': {
        const a = c.after || {};
        if (a.link && !isStr(a.with) && !(typeof a.with === 'number' && Number.isInteger(a.with))) { errors.push(`${where}.after.with is required when linking a superset`); return; }
        // The partner resolves against the routine's own entries, padded form tolerated.
        const withId = a.link ? ((routine.ex || []).find(e => e.id === a.with || e.id === asLibraryId(a.with)) || {}).id : null;
        // Supersetting something with itself resolves to a real exercise and passes the
        // membership check below; the apply path then moves the anchor out from under itself.
        if (a.link && withId === planned.id) { errors.push(`${where} supersets an exercise with itself`); return; }
        if (a.link && !withId) { errors.push(`${where}.after.with ${JSON.stringify(a.with)} is not in routine "${routine.name}"`); return; }
        out.after = { link: !!a.link, ...(a.link ? { with: withId } : {}) };
        break;
      }
      case 'add-routine': {
        const a = c.after || {};
        if (!isStr(a.name)) { errors.push(`${where}.after.name is required`); return; }
        // FR-16 again, and for the same reason it applies to a created plan: an id that
        // resolves to nothing invalidates the proposal. Filtering it out instead would build
        // the routine the model asked for minus the exercises it could not have, and hand that
        // to someone as if it were what they were shown.
        const listed = Array.isArray(a.ex) ? a.ex : [];
        // By index: find() hands back the entry itself, and a null in the list was falsy enough
        // to pass this check and crash on the next line instead of going back for repair.
        const badAt = listed.findIndex(e => !e || typeof e !== 'object'
          || (!isStr(e.id) && !(typeof e.id === 'number' && Number.isInteger(e.id)))
          || !knownEx(resolveExId(e.id, knownEx)));
        if (badAt >= 0) {
          const bad = listed[badAt];
          errors.push(bad && typeof bad === 'object' && isStr(bad.id)
            ? `${where}.after.ex "${bad.id}" is not in the exercise library — use an id from the library provided in the payload`
            : `${where}.after.ex[${badAt}] is not an exercise — each entry needs an id from the library provided in the payload`);
          return;
        }
        const offEq = listed.find(e => offEquipment(ctx, resolveExId(e.id, knownEx)));
        if (offEq) { errors.push(OFF_EQUIPMENT(`${where}.after.ex`, resolveExId(offEq.id, knownEx))); return; }
        // The padded reading settled above travels: the applied routine must name the ids the
        // catalogue actually holds, not the quoting the model happened to send.
        const ex = listed.slice(0, MAX_EX_PER_ROUTINE).map(e => ({ ...e, id: resolveExId(e.id, knownEx) }));
        if (!ex.length) { errors.push(`${where}.after.ex must list at least one exercise from the library`); return; }
        const odd = ex.find(e => e.side && isInt(e.reps, 1, 100) && e.reps % 2);
        if (odd) { errors.push(ODD_PER_SIDE(`${where}.after.ex "${odd.id}"`)); return; }
        out.after = {
          name: clampStr(a.name, 40), emoji: glyphStr(a.emoji),
          ...(ROUTINE_POLICIES.includes(a.prog) ? { prog: a.prog } : {}),
          ex: ex.map(e => ({
            id: e.id, name: nameOf(e.id, ctx),
            sets: isInt(e.sets, 1, 10) ? e.sets : 3,
            mode: MODES.includes(e.mode) ? e.mode : 'reps',
            ...(isInt(e.reps, 1, 100) ? { reps: e.reps } : {}),
            ...(isInt(e.sec, 5, 3600) ? { sec: e.sec } : {}),
            ...cardioTarget(e),
            ...(isInt(e.repsMin, 1, 100) ? { repsMin: e.repsMin } : {}),
            ...(isInt(e.repsMax, 1, 100) ? { repsMax: e.repsMax } : {}),
            ...(isInt(e.setsMax, 1, 10) ? { setsMax: e.setsMax } : {}),
            ...(POLICIES.includes(e.prog) ? { prog: e.prog } : {}),
            ...(isNum(e.inc) && e.inc > 0 && e.inc <= MAX_INC ? { inc: e.inc } : {}),
            ...(e.bodyweight != null ? { bodyweight: !!e.bodyweight } : {}),
            ...(e.side ? { side: true } : {})
          }))
        };
        break;
      }
      case 'rename-routine':
        if (!isStr(c.after)) { errors.push(`${where}.after must be the new routine name`); return; }
        out.after = clampStr(c.after, 40);
        break;
      case 'warmup': {
        // How this exercise warms up: Auto (the app ramps by load), a block of its own (shares of
        // the work weight, the bare bar or the body alone), or none. The app does the rounding.
        const a = c.after || {};
        if (!WARMUP_MODES.includes(a.mode)) { errors.push(`${where}.after.mode must be one of ${WARMUP_MODES.join(', ')}`); return; }
        if ((planned.mode || 'reps') !== 'reps') { errors.push(`${where} sets warm-ups on an exercise that is not done in reps — only reps exercises warm up`); return; }
        if (a.mode !== 'own') { out.after = { mode: a.mode }; break; }
        const rows = Array.isArray(a.rows) ? a.rows : [];
        if (!rows.length || rows.length > 5) { errors.push(`${where}.after.rows must list 1-5 warm-up sets when mode is "own"`); return; }
        const clean = [];
        for (let k = 0; k < rows.length; k++) {
          const r = rows[k] || {};
          if (!isInt(r.reps, 1, 30)) { errors.push(`${where}.after.rows[${k}].reps must be a whole number 1-30`); return; }
          if (r.bar === true) { clean.push({ wb: true, r: r.reps }); continue; }
          if (!isNum(r.pct) || r.pct < 0 || r.pct > 95) { errors.push(`${where}.after.rows[${k}].pct must be 0-95 (a share of the work weight; 0 is the body alone) or set "bar": true`); return; }
          const prev = clean[clean.length - 1];
          if (prev && !prev.wb && Math.round(r.pct) <= prev.wp) { errors.push(`${where}.after.rows must climb: each warm-up heavier than the one before`); return; }
          clean.push({ wp: Math.round(r.pct), r: r.reps });
        }
        out.after = { mode: 'own', rows: clean };
        break;
      }
      case 'programme': {
        // A block of weeks over the plan's routines (frontend lib/programmes.js): a new one, or a
        // revision of one the payload lists. The targets name exercises of the plan.
        const a = c.after || {};
        const existing = isStr(target.programmeId) ? (plan?.programmes || []).find(p => p.id === target.programmeId) : null;
        if (isStr(target.programmeId) && !existing) { errors.push(`${where}.target.programmeId "${target.programmeId}" is not one of plan.programmes — leave it out to write a new programme`); return; }
        if (!existing && !isStr(a.name)) { errors.push(`${where}.after.name is required for a new programme`); return; }
        const weeks = Array.isArray(a.weeks) ? a.weeks : [];
        if (!weeks.length || weeks.length > MAX_PROGRAMME_WEEKS) { errors.push(`${where}.after.weeks must list 1-${MAX_PROGRAMME_WEEKS} weeks`); return; }
        const inPlan = new Map([...routines.values()].map(r => [r.id, new Set((r.ex || []).map(e => e.id))]));
        const anywhere = id => [...inPlan.values()].some(set => set.has(id));
        const outWeeks = [];
        for (let k = 0; k < weeks.length; k++) {
          const w = weeks[k] || {};
          const week = {};
          if (w.deload === true) week.deload = true;
          if (w.rpe != null) {
            if (!isNum(w.rpe) || w.rpe < 6 || w.rpe > 10) { errors.push(`${where}.after.weeks[${k}].rpe must be 6-10`); return; }
            week.rpe = halfStep(w.rpe);
          }
          const targets = Array.isArray(w.targets) ? w.targets.slice(0, MAX_WEEK_TARGETS) : [];
          const t = {};
          for (let j = 0; j < targets.length; j++) {
            const x = targets[j] || {};
            const at = `${where}.after.weeks[${k}].targets[${j}]`;
            if (!isStr(x.exId) || !anywhere(x.exId)) { errors.push(`${at}.exId must be an exercise of the plan`); return; }
            if (isStr(x.routineId) && !inPlan.get(x.routineId)?.has(x.exId)) { errors.push(`${at}.routineId must be a routine of the plan that has exercise "${x.exId}"`); return; }
            const pct = isNum(x.pct) && x.pct >= 30 && x.pct <= 110 ? halfStep(x.pct) : null;
            const rpe = isNum(x.rpe) && x.rpe >= 6 && x.rpe <= 10 ? halfStep(x.rpe) : null;
            if (pct == null && rpe == null) { errors.push(`${at} needs pct (30-110, a share of the best estimated 1RM) or rpe (6-10)`); return; }
            t[isStr(x.routineId) ? `${x.routineId}:${x.exId}` : x.exId] = { ...(pct != null ? { pct } : {}), ...(rpe != null ? { rpe } : {}) };
          }
          if (Object.keys(t).length) week.t = t;
          outWeeks.push(week);
        }
        out.after = { ...(isStr(a.name) ? { name: clampStr(a.name, 60) } : existing ? { name: clampStr(existing.name || '', 60) } : {}), weeks: outWeeks };
        out.before = existing ? { name: existing.name || '', weeks: existing.weeks.length } : null;
        break;
      }
      case 'week': {
        // One day's value: null/"rest" clears it, a routine id schedules that routine, and a
        // list of routine ids schedules several routines in training order (a combined day).
        // Every id must be a routine that exists in the plan.
        const dayValue = v => {
          if (v == null || v === 'rest') return [];
          if (isStr(v)) {
            if (!routines.has(v)) {
              errors.push(`${where}.after must be a routine id from the plan, "rest", or null`); return null;
            }
            return [v];
          }
          if (Array.isArray(v)) {
            if (v.length > MAX_ROUTINES) {
              errors.push(`${where}.after lists ${v.length} routines — at most ${MAX_ROUTINES} in one day`); return null;
            }
            const ids = [];
            for (const x of v) {
              if (!isStr(x) || x === 'rest' || !routines.has(x)) {
                errors.push(`${where}.after must be a routine id from the plan, "rest", or null — got ${JSON.stringify(x)}`); return null;
              }
              if (ids.includes(x)) {
                errors.push(`${where}.after lists routine "${x}" twice — a day names each routine once`); return null;
              }
              ids.push(x);
            }
            return ids;
          }
          errors.push(`${where}.after must be a routine id from the plan, "rest", or null`); return null;
        };
        if (target.weekday != null) {
          if (!isInt(target.weekday, 0, 6)) { errors.push(`${where}.target.weekday must be 0-6`); return; }
          const ids = dayValue(c.after);
          if (ids === null) return;
          out.after = ids;
          out.before = weekIds(plan?.week?.[target.weekday]);
          break;
        }
        // Whole-week form: target.weekday omitted, after is a map of weekday ("0"–"6") to that
        // day's new value. Only the days it names are replaced; naming all seven replaces the
        // whole week. This is how one change swaps Monday and Tuesday, or lays out a reorder.
        if (!isDayMap(c.after)) {
          errors.push(`${where}.target.weekday must be 0-6, or omit it and give after as a map of weekday ("0"–"6") to a routine id, a list of routine ids, "rest", or null`); return;
        }
        const keys = Object.keys(c.after);
        if (!keys.length) { errors.push(`${where}.after must name at least one weekday ("0"–"6")`); return; }
        const after = {}, before = {};
        for (const k of keys) {
          if (!WEEK_DAY_KEYS.includes(k)) { errors.push(`${where}.after key "${k}" is not a weekday 0-6`); return; }
          const ids = dayValue(c.after[k]);
          if (ids === null) return;
          after[k] = ids;
          before[k] = weekIds(plan?.week?.[k]);
        }
        out.after = after;
        out.before = before;
        break;
      }
    }
    changes.push(out);
  });

  const namesOf = ch => {
    const a = ch.after && typeof ch.after === 'object' && !Array.isArray(ch.after) ? ch.after : {};
    return [ch.target.exId, a.id, a.with].filter(isStr);
  };
  droppedRefs.forEach(d => {
    const dep = changes.find(ch => ch.target.routineId === d.rid && namesOf(ch).some(id => d.ids.includes(id)));
    if (dep) {
      const id = namesOf(dep).find(x => d.ids.includes(x));
      errors.push(`${d.where} cannot just be left out: change "${dep.id}" (${dep.type}) in the same routine also names exercise "${id}", `
        + `and without ${d.where} it would do something other than what was meant — propose these changes again as one set that holds together`);
    }
  });
  if (errors.length > dropped.length) return fail(errors);
  if (dropped.length && !changes.length) return fail(errors);
  errors.length = 0;
  // Everything above validates one change against the ORIGINAL plan. These are the things that
  // are only wrong in company — each one validates alone, and together they are incoherent or
  // destructive. The user approves a screen, not a change, so the screen has to be coherent.
  const SCALAR = ['sets', 'reps', 'repsMin', 'repsMax', 'sec', 'inc', 'routine-prog', 'exercise-prog', 'rename-routine', 'week'];
  const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  // A week change compares per day: before and after are both routine-id lists for one day,
  // or both maps of weekday to list for the whole-week form.
  const sameWeek = (ch) => {
    if (isDayMap(ch.after)) {
      if (!isDayMap(ch.before)) return false;
      const keys = Object.keys(ch.after);
      if (keys.length !== Object.keys(ch.before).length) return false;
      return keys.every(k => weekKey(ch.after[k]) === weekKey(ch.before[k]));
    }
    return weekKey(ch.before) === weekKey(ch.after);
  };
  const byRoutine = new Map();
  const weekdays = new Set();
  const removedRoutines = new Set();
  const addsPerRoutine = new Map();
  let addedRoutines = 0;
  let programmeChanges = 0;

  // A change whose `after` already equals the plan is dropped rather than refused: one
  // redundant entry should not cost the whole review, and as padding around something
  // destructive it is exactly what should not reach the screen. If they all go, the answer was
  // "no change" and is reported as such below.
  const kept = changes.filter(ch => !(SCALAR.includes(ch.type) && (ch.type === 'week' ? sameWeek(ch) : sameValue(ch.before, ch.after)))
    // Auto or none on a slot that already says so restates the plan the same way.
    && !(ch.type === 'warmup' && ch.after.mode !== 'own' && ch.before === ch.after.mode));

  // Checked per change above against the plan as it stands; two changes that each bring the
  // same exercise into one routine pass that alone and duplicate it together.
  const incoming = new Map();
  const droppedOrSwapped = new Map();
  kept.forEach(ch => {
    const rid = ch.target.routineId;
    if (['add-exercise', 'swap-exercise'].includes(ch.type)) {
      const key = rid + '\u0000' + ch.after.id;
      if (incoming.has(key)) {
        errors.push(`changes "${incoming.get(key)}" and "${ch.id}" both bring exercise "${ch.after.id}" into routine "${routines.get(rid)?.name || rid}" — an exercise can appear in a routine only once, so keep one of them`);
      } else incoming.set(key, ch.id);
    }
    if (ch.type === 'remove-exercise' || ch.type === 'swap-exercise') {
      const key = rid + '\u0000' + ch.target.exId;
      if (droppedOrSwapped.has(key)) {
        errors.push(`changes "${droppedOrSwapped.get(key).id}" and "${ch.id}" both remove or replace exercise "${ch.target.exId}" in routine "${routines.get(rid)?.name || rid}"`);
      } else droppedOrSwapped.set(key, ch);
    }
    if (rid) {
      if (!byRoutine.has(rid)) byRoutine.set(rid, []);
      byRoutine.get(rid).push(ch.type);
    }
    if (ch.type === 'remove-routine') removedRoutines.add(rid);
    if (ch.type === 'add-routine') addedRoutines++;
    if (ch.type === 'programme' && ++programmeChanges === 2) errors.push('only one programme change per review — write or revise one programme at a time');
    if (ch.type === 'add-exercise') addsPerRoutine.set(rid, (addsPerRoutine.get(rid) || 0) + 1);
    if (ch.type === 'week') {
      const days = ch.target.weekday != null ? [ch.target.weekday] : Object.keys(ch.after).map(Number);
      for (const d of days) {
        if (weekdays.has(d)) errors.push(`two changes both reschedule weekday ${d} — only one can win`);
        weekdays.add(d);
      }
    }
  });

  byRoutine.forEach((types, rid) => {
    // A reorder is a permutation of the list as it stands. Applied after something that added,
    // removed or replaced an exercise it no longer describes that list, and the client throws
    // mid-apply — which discards the whole approved set and blames the app.
    if (types.includes('reorder') && types.some(t => ['add-exercise', 'remove-exercise', 'swap-exercise'].includes(t))) {
      errors.push(`routine "${routines.get(rid)?.name || rid}" is both reordered and restructured in one review — propose the reorder next time, against the list it will actually have`);
    }
    if (removedRoutines.has(rid) && types.some(t => t !== 'remove-routine')) {
      errors.push(`routine "${routines.get(rid)?.name || rid}" is removed and also changed in the same review`);
    }
  });

  // A change that targets (or supersets with) an exercise removed or swapped out in the same
  // routine passes per-change validation against the original plan, then throws mid-apply.
  kept.forEach(ch => {
    const rid = ch.target.routineId;
    if (!rid || ch.type === 'remove-exercise' || ch.type === 'swap-exercise') return;
    const refs = [ch.target.exId, ch.type === 'superset' && ch.after?.link ? ch.after.with : null].filter(isStr);
    for (const exId of refs) {
      const killer = droppedOrSwapped.get(rid + '\u0000' + exId);
      if (killer) {
        errors.push(`routine "${routines.get(rid)?.name || rid}" both ${killer.type === 'remove-exercise' ? 'removes' : 'swaps out'} exercise "${exId}" ("${killer.id}") and changes it in "${ch.id}" (${ch.type})`);
      }
    }
  });

  // The bundle path bounds these; the change path did not, so 25 changes could walk past both.
  addsPerRoutine.forEach((n, rid) => {
    const have = (routines.get(rid)?.ex || []).length;
    if (have + n > MAX_EX_PER_ROUTINE) errors.push(`routine "${routines.get(rid)?.name || rid}" would end up with ${have + n} exercises, more than the ${MAX_EX_PER_ROUTINE} allowed`);
  });
  // The cap is on what a review may grow the plan to, not on the plan it was handed. The app has
  // no routine limit of its own, and accepting a created plan adds its routines next to the ones
  // already there (applyCreatedPlan → mergePlan never replaces), so a returning lifter is often
  // past seven before the Coach reviews anything. Counting those refused every answer it could
  // give them, a single swap included, and no repair round could fix it short of deleting
  // routines nobody asked to lose (#471). Past the cap, a review may change and shrink the plan;
  // it still may not leave it any bigger.
  const routinesAfter = routines.size + addedRoutines - removedRoutines.size;
  if (routinesAfter > MAX_ROUTINES && routinesAfter > routines.size) {
    errors.push(`the plan would end up with more than the ${MAX_ROUTINES} routines allowed`);
  }

  // A review's summary is prose the lifter reads, and the model has been known to describe a
  // reorder it then failed to encode: the changes said "Monday -> rest", the summary said
  // "Monday is now the front-chain leg day". When the summary names a weekday with a routine
  // that the kept changes do not actually put there, the answer is incoherent — send it back
  // for the repair round instead of showing a summary that contradicts the screen. Only
  // checked on reviews: an ask answer is conversation, not a proposal (ask-actions marks it
  // with ctx.answerProse).
  if (!ctx.answerProse && isStr(data.summary)) {
    const DAY_WORDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const DAY_ZH = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
    const DAY_RE = /(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|(?:周|星期|礼拜)[日天一二三四五六])/gi;
    const SEP = /^\s*(?:=|＝|:|：|→|->|改为|改成|变为|变成|换成|becomes?|moves?\s+to|is\s+now|now)\s*/i;
    const STOP = /[。；;，,、\n]|\.\s/;
    // Phrases that mention a routine without assigning it to the day: "rest instead of X",
    // "X replaced by Y", "X → Y". Cut the claim at the marker so only what is really put there
    // is matched; a claim with no marker is matched whole.
    const NEG_CUT = /\b(?:instead\s+of|rather\s+than|in\s+place\s+of|replac(?:e|es|ed|ing)\b(?!\s+(?:by|with))|no\s+longer|not\b|without\b|dropping\b|removing\b|was\b|previously\b|used\s+to\b)|而不是|不是|替代|取代|替换|不再|取消|去掉|移除|删掉|不练/i;
    const TRANS = /\b(?:replaced\s+(?:by|with)|changed\s+to|switched\s+to|moved\s+to)\b|换成|改成|改为|变为|变成|→|->/gi;
    const positiveClaim = claim => {
      const trans = [...claim.matchAll(TRANS)].pop();
      if (trans) return claim.slice(trans.index + trans[0].length);
      const neg = claim.search(NEG_CUT);
      return neg >= 0 ? claim.slice(0, neg) : claim;
    };
    const norm = s => String(s || '').toLowerCase().replace(/[\s+＋、，,·:：()（）\-_/]/g, '');
    const routineNames = (plan?.routines || []).map(r => ({ id: r.id, name: norm(r.name), raw: r.name })).filter(r => r.name);
    // Match complete routine names, longest first: with routines "Upper" and "Upper B" a claim
    // saying "Upper B" must not also count as "Upper". A shorter name whose occurrence falls
    // inside a longer, already-matched name is skipped; a separate occurrence still matches.
    const namesIn = claim => {
      const text = norm(claim);
      const spans = [];
      const out = [];
      for (const r of [...routineNames].sort((a, b) => b.name.length - a.name.length)) {
        let from = 0;
        while (r.name) {
          const at = text.indexOf(r.name, from);
          if (at < 0) break;
          const end = at + r.name.length;
          if (!spans.some(s => at < s.end && end > s.start)) {
            spans.push({ start: at, end });
            out.push(r);
            break;
          }
          from = at + 1;
        }
      }
      return out;
    };
    const dayOf = w => {
      const i = DAY_WORDS.indexOf(w.toLowerCase());
      if (i >= 0) return i;
      const m = w.match(/^(?:周|星期|礼拜)([日天一二三四五六])$/);
      return m ? DAY_ZH[m[1]] : -1;
    };
    const eff = d => {
      let v = weekIds(plan?.week?.[d]);
      for (const ch of kept) {
        if (ch.type !== 'week') continue;
        if (ch.target.weekday === d) v = weekIds(ch.after);
        else if (isDayMap(ch.after) && Object.prototype.hasOwnProperty.call(ch.after, String(d))) v = weekIds(ch.after[String(d)]);
      }
      return v;
    };
    const summaryText = String(data.summary);
    const dayMatches = [...summaryText.matchAll(DAY_RE)];
    for (let i = 0; i < dayMatches.length; i++) {
      const m = dayMatches[i];
      const d = dayOf(m[0]);
      if (d < 0) continue;
      // A claim ends at the next weekday declaration as well as at punctuation, so "Monday:
      // Full body B and Wednesday: Full body A." does not read Wednesday's routine as Monday's.
      const end = i + 1 < dayMatches.length ? dayMatches[i + 1].index : summaryText.length;
      const rest = summaryText.slice(m.index + m[0].length, end);
      const sep = rest.match(SEP);
      if (!sep) continue;
      const tail = rest.slice(sep[0].length);
      const stopAt = tail.search(STOP);
      const claim = (stopAt < 0 ? tail : tail.slice(0, stopAt)).trim();
      if (!claim) continue;
      const here = eff(d);
      const named = namesIn(positiveClaim(claim));
      if (named.length) {
        // A day that ends up empty: any routine named there contradicts it. A day that keeps
        // some routine: only the named routines that are not on it contradict it (the summary
        // may name a routine that stays while another joins or leaves).
        const bad = here.length ? named.filter(r => !here.includes(r.id)) : named;
        if (bad.length) {
          errors.push(`summary says ${m[0]} is ${bad.map(r => r.raw).join(' / ')}, but the changes leave ${m[0]} as ${here.length ? here.map(id => routines.get(id)?.name || id).join(' + ') : 'rest'} — make the summary describe only the changes that are actually encoded`);
        }
      }
    }
  }

  if (errors.length) return fail([...errors, ...dropped]);

  // Everything that was proposed turned out to duplicate an exercise or restate the plan. With
  // a duplicate among them this is not an honest "no change" — the summary still describes the
  // swap — so it goes back for repair rather than out as a reading.
  if (!kept.length && dropped.length) return fail(dropped);
  if (!kept.length) {
    // An empty change list and "no changes" are the same outcome; treat it as the latter
    // rather than showing someone an empty proposal screen (FR-25).
    return { ok: true, nochange: true, reading: clampText(data.summary || data.reading || '', 4000) };
  }
  return {
    ok: true,
    proposal: {
      summary: clampText(data.summary || '', 4000),
      evidence: {
        // Clamped because this is stored verbatim in the synced coach log, and trim() cannot
        // shrink a single oversized entry — one answer could push a profile permanently over
        // the state-sync limit.
        from: isStr(data.evidence?.from) ? clampStr(data.evidence.from, 40) : null,
        to: isStr(data.evidence?.to) ? clampStr(data.evidence.to, 40) : null,
        sessions: isInt(data.evidence?.sessions, 0, 10000) ? data.evidence.sessions : null
      },
      changes: kept,
      notes: (Array.isArray(data.notes) ? data.notes : []).filter(isStr).slice(0, 6).map(n => clampText(n, 1500))
    }
  };
}

/**
 * What the plan says right now for whatever a change is about — the `before` the client checks
 * for staleness. Read off the plan rather than copied from the answer, because the model's idea
 * of the current value is the one field on a change that nothing else constrains: an object of
 * any size passes through into the proposal and then into the synced Coach log, and a merely
 * mistyped one ("3 sets" where the plan holds 3) makes markStale() disable a change that was
 * perfectly good. The plan is already in scope here, and it is not a matter of opinion.
 *
 * Mirrors `currentValue` in frontend/src/lib/coach.js — structural changes have no single
 * scalar to compare and get null, which that function reads as "nothing to check".
 */
function currentOf(type, routine, planned, plan, target) {
  switch (type) {
    case 'sets': return planned?.sets ?? null;
    case 'reps': return planned?.reps ?? null;
    case 'repsMin': return planned?.repsMin ?? null;
    case 'repsMax': return planned?.repsMax ?? null;
    case 'sec': return planned?.sec ?? null;
    case 'inc': return planned?.inc ?? null;
    case 'exercise-prog': return planned?.prog ?? null;
    case 'routine-prog': return routine?.prog ?? null;
    case 'rename-routine': return routine?.name ?? null;
    case 'week': return plan?.week?.[target?.weekday] ?? null;
    case 'warmup': return planned?.warmup ?? null;
    default: return null;
  }
}

function fail(errors) { return { ok: false, errors }; }

/* =============================== chat answers =============================== */

export const MAX_ANSWER_CHARS = 2000;

/**
 * Validate an answer to a question in the chat: one non-empty string, and nothing to apply — an
 * answer that tries to carry plan changes is refused, the way a debrief's is.
 * Returns { ok, proposal:{ answer } } | { ok:false, errors }.
 */
export function validateAsk(data, payload = null, ctx = {}) {
  if (!data || typeof data !== 'object') return fail(['the answer was not an object']);
  const errors = [];
  if (Array.isArray(data.changes) && data.changes.length) errors.push('an answer carries no "changes" — put what you would do in "actions" (swap, target, schedule, routine) and say it in "answer"');
  if (!isStr(data.answer) || !data.answer.trim()) errors.push('answer is required — reply to the question in plain text');
  if (errors.length) return fail(errors);
  const answer = clampText(data.answer.trim(), MAX_ANSWER_CHARS);
  // coach-146: actions (core/ask-actions.js). A plan-shaped one turns the answer into the
  // proposal it is (a created plan or a review), checked by those validators.
  const sorted = payload ? sortActions(data, payload, answer, ctx) : { ok: true, kind: 'ask', actions: [] };
  if (!sorted.ok) return sorted;
  if (sorted.kind !== 'ask') return { ok: true, kind: sorted.kind, proposal: sorted.proposal };
  return { ok: true, proposal: { answer, ...(sorted.actions.length ? { actions: sorted.actions } : {}) } };
}

/* =============================== workout debriefs =============================== */

const DEBRIEF_LISTS = ['highlights', 'watch', 'nextTime'];
const MAX_DEBRIEF_ITEMS = 5;

/**
 * Validate a debrief — a reading of one session with nothing to apply. Strings and short lists
 * only: the closed list of change types does not apply because a debrief cannot carry a change
 * at all, and one that tries is refused rather than trimmed.
 * Returns { ok, proposal:{ summary, score, highlights, watch, nextTime } } | { ok:false, errors }.
 */
export function validateDebrief(data) {
  if (!data || typeof data !== 'object') return fail(['the answer was not an object']);
  const errors = [];
  if (data.nochange) errors.push('a debrief was requested — "nochange" is not an answer here; read the session and say what you saw');
  if (Array.isArray(data.changes) && data.changes.length) errors.push('a debrief carries no plan changes — drop "changes" and put advice into "nextTime"');
  if (!isStr(data.summary)) errors.push('summary is required — two or three sentences on how the session went');
  let score = null;
  if (typeof data.score === 'number' && Number.isFinite(data.score)) score = Math.max(1, Math.min(10, Math.round(data.score)));
  else errors.push('score must be a whole number from 1 to 10');
  const lists = {};
  DEBRIEF_LISTS.forEach(k => {
    const v = data[k];
    if (v != null && !Array.isArray(v)) { errors.push(`${k} must be an array of short strings`); lists[k] = []; return; }
    lists[k] = (v || []).filter(isStr).map(x => clampText(x.trim(), 1000)).slice(0, MAX_DEBRIEF_ITEMS);
  });
  if (!DEBRIEF_LISTS.some(k => lists[k].length)) errors.push('at least one of highlights, watch or nextTime must have an item');
  if (errors.length) return fail(errors);
  return { ok: true, proposal: { summary: clampText(data.summary.trim(), 2000), score, ...lists } };
}

/* =============================== the workout in progress =============================== */

// What the Coach may do to the unfinished part of today's session (the `adapt` job). Its own
// closed list, applied by frontend/src/lib/coach-adapt.js one handler per type. None of them can
// reach a set already logged, the routine behind the session, or anything outside it.
export const ADAPT_TYPES = ['swap', 'sets', 'reps', 'weight', 'add', 'skip', 'move', 'rest'];
export const MAX_ADAPT_CHANGES = 6;
const ADAPT_ON_ENTRY = ['swap', 'sets', 'reps', 'weight', 'skip', 'move', 'rest'];

const isWarmRow = s => s && s.warmup === true;
const openWork = en => (en?.sets || []).filter(s => !isWarmRow(s) && !s.done);
const doneWork = en => (en?.sets || []).filter(s => !isWarmRow(s) && s.done);

/**
 * Validate the answer to "Ask the Coach" on an exercise mid-workout against the session it was
 * asked about (`today`, the payload's own copy, each entry with its index `i`).
 * Returns { ok, nochange?, reading?, proposal:{ summary, changes } } | { ok:false, errors }.
 */
export function validateAdapt(data, today, ctx = {}) {
  if (!data || typeof data !== 'object') return fail(['the answer was not an object']);
  if (data.nochange) return { ok: true, nochange: true, reading: clampText(data.reading || data.summary || '', 600) };
  const entries = Array.isArray(today?.entries) ? today.entries : [];
  if (!entries.length) return fail(['there is no workout running to change']);
  const list = Array.isArray(data.changes) ? data.changes : null;
  if (!list) return fail(['changes must be an array (or set "nochange": true with a "reading")']);
  if (!isStr(data.summary)) return fail(['summary is required: one or two sentences on what you suggest and why']);
  const known = new Set(ctx.customIds || []);
  const knownEx = id => libraryHas(id) || known.has(id);
  const inSession = new Set(entries.map(en => en.id));
  const errors = [];
  const changes = [];
  const touched = new Set();
  list.slice(0, MAX_ADAPT_CHANGES).forEach((c, k) => {
    const where = `changes[${k}]`;
    if (!c || typeof c !== 'object') { errors.push(`${where} is not an object`); return; }
    if (!ADAPT_TYPES.includes(c.type)) { errors.push(`${where}.type "${c.type}" is not allowed — use one of: ${ADAPT_TYPES.join(', ')}`); return; }
    if (!isStr(c.why)) { errors.push(`${where}.why is required — say in plain words why this helps today`); return; }
    const out = { id: 'a' + k, type: c.type, why: clampText(c.why, 400) };
    let en = null;
    if (ADAPT_ON_ENTRY.includes(c.type)) {
      if (!isInt(c.entry, 0, entries.length - 1)) { errors.push(`${where}.entry must be the index "i" of an exercise in today.entries`); return; }
      en = entries[c.entry];
      if (isStr(c.exId) && c.exId !== en.id) { errors.push(`${where}.exId "${c.exId}" is not today.entries[${c.entry}] — that one is "${en.id}"`); return; }
      if (!openWork(en).length) { errors.push(`${where} changes today.entries[${c.entry}], whose sets are all logged — logged sets are never changed`); return; }
      if (touched.has(c.entry)) { errors.push(`${where} is a second change to today.entries[${c.entry}] — one change per exercise`); return; }
      touched.add(c.entry);
      out.entry = c.entry; out.exId = en.id;
      // `swapSlice` carries at most ten custom exercises, so the eleventh is absent from
      // `ctx.customNames` even though `cleanToday` named the entry when the payload was built.
      // The entry's own name is the same bounded value the person is looking at on the phone.
      out.name = nameOf(en.id, ctx) || (typeof en.name === 'string' && en.name ? en.name : null);
    }
    // Flat fields rather than one `after` of many shapes: a provider that enforces a strict
    // schema (every object closed) can still write each of them (#804).
    const repsMode = en ? (en.sets || []).some(s => s.r != null) : true;
    switch (c.type) {
      case 'swap': {
        if (!isStr(c.to) || !knownEx(c.to)) { errors.push(`${where}.to must be an exercise id from the library provided in the payload`); return; }
        if (c.to === en.id) { errors.push(`${where} swaps an exercise for itself`); return; }
        if (inSession.has(c.to)) { errors.push(`${where}.to "${c.to}" is already in today's session — pick another`); return; }
        if (offEquipment(ctx, c.to)) { errors.push(OFF_EQUIPMENT(`${where}.to`, c.to)); return; }
        out.to = c.to; out.toName = nameOf(c.to, ctx);
        if (isInt(c.reps, 1, 100)) out.reps = c.reps;
        if (isNum(c.weight) && c.weight >= 0 && c.weight <= MAX_WEIGHT) out.weight = c.weight;
        inSession.add(c.to);
        break;
      }
      case 'sets': {
        const left = openWork(en).length;
        if (!isInt(c.sets, 0, 10)) { errors.push(`${where}.sets must be how many sets are left to do, 0-10`); return; }
        if (c.sets === left) { errors.push(`${where}.sets is the number of sets already left — that is no change`); return; }
        out.sets = c.sets; out.before = left;
        break;
      }
      case 'reps':
        if (!repsMode) { errors.push(`${where} sets reps on an exercise that is not done in reps`); return; }
        if (!isInt(c.reps, 1, 100)) { errors.push(`${where}.reps must be a whole number of reps (1-100)`); return; }
        out.reps = c.reps;
        break;
      case 'weight': {
        const pct = isNum(c.pct) ? Math.round(c.pct) : NaN;
        if (!(pct >= -50 && pct <= 10) || pct === 0) { errors.push(`${where}.pct must change the weight of the open sets by -50 to +10 percent`); return; }
        if (!openWork(en).some(x => (x.w || 0) > 0)) { errors.push(`${where} changes the weight of sets that carry none`); return; }
        out.pct = pct;
        break;
      }
      case 'add': {
        if (!isStr(c.to) || !knownEx(c.to)) { errors.push(`${where}.to must be an exercise id from the library provided in the payload`); return; }
        if (inSession.has(c.to)) { errors.push(`${where}.to "${c.to}" is already in today's session`); return; }
        if (offEquipment(ctx, c.to)) { errors.push(OFF_EQUIPMENT(`${where}.to`, c.to)); return; }
        if (c.entry != null && !isInt(c.entry, 0, entries.length - 1)) { errors.push(`${where}.entry, when given, is the index of the exercise the new one follows`); return; }
        out.to = c.to; out.toName = nameOf(c.to, ctx);
        out.sets = isInt(c.sets, 1, 6) ? c.sets : 3;
        if (isInt(c.sec, 5, 600)) out.sec = c.sec; else out.reps = isInt(c.reps, 1, 50) ? c.reps : 10;
        if (isNum(c.weight) && c.weight > 0 && c.weight <= MAX_WEIGHT) out.weight = c.weight;
        // The anchor's id travels with its index, so the app can find it again if the session changes.
        if (isInt(c.entry, 0, entries.length - 1)) { out.entry = c.entry; out.exId = entries[c.entry].id; }
        inSession.add(c.to);
        break;
      }
      case 'skip':
        break;
      case 'move':
        if (c.place !== 'next' && c.place !== 'last') { errors.push(`${where}.place must be "next" (do it now) or "last" (do it at the end)`); return; }
        if (doneWork(en).length) { errors.push(`${where} moves an exercise that is already under way — only one not started can move`); return; }
        out.place = c.place;
        break;
      case 'rest':
        if (!isInt(c.rest, 0, 600)) { errors.push(`${where}.rest must be the rest in seconds, 0-600`); return; }
        out.rest = c.rest;
        break;
    }
    changes.push(out);
  });
  if (errors.length) return fail(errors);
  if (!changes.length) return { ok: true, nochange: true, reading: clampText(data.summary || data.reading || '', 600) };
  return { ok: true, proposal: { summary: clampText(data.summary, 600), changes } };
}
