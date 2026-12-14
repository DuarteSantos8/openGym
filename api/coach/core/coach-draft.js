/* The plan generator's draft for a Coach `create` job: the intake mapped onto the engine's input,
 * the plan in the Coach's create.md shape on the person's preferred weekdays, and plain notes on
 * where it falls short of what they asked. The Coach starts from it (create.md, "The draft").
 * Design: docs/superpowers/specs/2026-12-08-plan-generator-coach-design.md §4.
 */
import { buildInput, targetsOf, MAX_DAYS } from '../../domain/plan-input.js';
import { generatePlan } from '../../domain/plan-generator.js';
import { toCoachPlan } from '../../domain/plan-names.js';
import { POOL } from '../../domain/plan-pool-data.js';
import { DEFAULT_REST, sessionMinutes } from '../../domain/session-minutes.js';
import { ACCESSORIES, gymAccessories, gymMachines, ownsNoDumbbells, benchKind, equipmentAllows, machineAllows } from '../../domain/library.js';

const GOALS = new Set(['strength', 'muscle', 'general', 'fatloss']);
const EXPERIENCE = { new: 'never', returning: 'some', regular: 'regular' };
const MINUTE_STEPS = [20, 30, 45, 60];
// Every equipment value the pool knows: an empty Coach list is the whole library, as the Coach
// treats it today.
const ALL_KIT = [...new Set(POOL.map(e => e.eq).filter(Boolean))];
const DAY_CAP_WHY = { never: 'openGym holds a new lifter to 3 days', some: 'openGym holds a returning lifter to 4 days' };

// A Coach plan carries no rest (create.md), so a workout rests by the person's own timers (Settings):
// S.restSec between sets (0 is "no timer", not no rest), and S.nextRestSec into the next exercise
// (absent like the work sets). The draft is fitted to the time with those rests.
const MAX_REST = 15 * 60; // Settings' REST_MAX (frontend/src/lib/duration.js)
// Minutes a session may run over the answer before the draft says so (plan-generator.js GRACE).
const GRACE = 2;
const timer = v => (Number.isFinite(v) && v > 0 && v <= MAX_REST ? v : null);
const restOf = S => timer(S?.restSec) ?? DEFAULT_REST;
// 0 is "No timer" into the next exercise: the person moves straight on (supersetFlow.js
// transitionRestFor), and the setup time already covers the walk.
const nextOf = S => (S?.nextRestSec === 0 ? 0 : timer(S?.nextRestSec) ?? restOf(S));

const round1 = n => Math.round(n * 10) / 10;
const names = list => list.map(s => s.muscle.replace(/-/g, ' ')).join(', ');

/* The Coach's equipment chips contain catalogue equipment, not accessories. Use the same active
   profile and migrations as the Coach library; without one, assume accessories except where the
   person's bench setting says otherwise. */
function kitFor(S, equipment, profileAccessories) {
  const listed = Array.isArray(equipment) ? equipment.filter(e => typeof e === 'string' && e).map(e => e.toLowerCase()).filter(e => !ACCESSORIES.includes(e)) : [];
  const bench = benchKind(S);
  const accessories = (profileAccessories ?? ACCESSORIES).filter(a => a !== 'bench' && a !== 'adjustable bench');
  if (bench === 'flat' || bench === 'adjustable') accessories.push('bench');
  if (bench === 'adjustable') accessories.push('adjustable bench');
  const kit = [...new Set([...(listed.length ? listed : ALL_KIT), ...accessories])];
  return ownsNoDumbbells(S) ? kit.filter(e => e !== 'dumbbell') : kit;
}

/* The days between each session and the next, the week wrapping round, smallest first: the higher
   this reads (compared entry by entry), the more rest every session gets. */
function gaps(days) {
  if (days.length < 2) return [7];
  return days.map((d, i) => (days[(i + 1) % days.length] - d + 7) % 7 || 7).sort((a, b) => a - b);
}
function better(a, b, engine) {
  const ga = gaps(a), gb = gaps(b);
  for (let i = 0; i < ga.length; i++) if (ga[i] !== gb[i]) return ga[i] > gb[i];
  const kept = days => days.filter(d => engine.includes(d)).length;
  if (kept(a) !== kept(b)) return kept(a) > kept(b);
  return a.join() < b.join();
}
function choose(list, k) {
  if (k === 0) return [[]];
  const out = [];
  list.forEach((d, i) => { for (const rest of choose(list.slice(i + 1), k - 1)) out.push([d, ...rest]); });
  return out;
}

/**
 * One weekday per session, in session order, all distinct and ascending. With no preferred days,
 * or preferred days that hold the engine's own, the engine's days stand. Otherwise the days come
 * from the preferred ones (all of them when there are too few, topped up from the engine's days),
 * chosen so the shortest rest between sessions is as long as the week allows (create.md: "spaced
 * for recovery"), then keeping as many of the engine's days as possible.
 */
export function placeDays(engineDays, preferred) {
  const n = engineDays.length;
  const want = [...new Set((Array.isArray(preferred) ? preferred : []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  if (!want.length || engineDays.every(d => want.includes(d))) return [...engineDays];
  const options = want.length >= n
    ? choose(want, n)
    : choose(engineDays.filter(d => !want.includes(d)), n - want.length).map(extra => [...want, ...extra].sort((a, b) => a - b));
  return options.reduce((best, o) => (better(o, best, engineDays) ? o : best));
}

const linesOf = r => r.ex.map(e => (e.mode === 'time' ? [e.id, e.sets, e.sec, 'time'] : [e.id, e.sets, e.reps]));

function gapsOf(asked, input, minutes, sessionMin, gen, caution, experience, plan) {
  const gaps = [];
  if (asked > input.days) {
    const why = input.days === MAX_DAYS[experience] && DAY_CAP_WHY[experience] || 'openGym plans at most 5 days';
    gaps.push(`They asked for ${asked} days; the draft has ${input.days} (${why}). Add ${asked - input.days} days.`);
  }
  // The engine keeps a floor of exercises and sets, so a long rest and little time can run over; it
  // may run up to GRACE minutes over the answer without a word, as Find my plan does.
  // Only the sessions that run over are named, each with its own estimate.
  const over = plan.routines.map(r => [r.id, sessionMinutes(linesOf(r), input.dose.rest, input.dose.next, input.dose.end)]).filter(([, m]) => m > sessionMin + GRACE);
  if (over.length) gaps.push(`These sessions run over their ${sessionMin} minutes: ${over.map(([id, m]) => `${id} about ${m}`).join(', ')}. Trim them to fit: fewer sets, or supersets.`);
  else if (sessionMin > minutes) gaps.push(`The draft is built for ${minutes} minutes a session; they have ${sessionMin}. Use the extra time where it helps most, or leave it.`);
  if (gen.short.length) gaps.push(`With this time and equipment, these get fewer weekly sets than their target: ${names(gen.short)}.`);
  const none = gen.short.filter(s => s.sets < 1);
  if (none.length) gaps.push(`These get less than one hard set a week: ${names(none)}.`);
  if (caution) gaps.push('A gentler plan because they listed limitations; their limitations text still applies.');
  return gaps;
}

/**
 * The draft for a cleaned Coach profile (payload.js cleanProfile, after its equipment fallbacks):
 * { plan, covers: { days, minutes }, gaps, short: [{ muscle, weekly_sets }] }, or null when the
 * intake is not near anything the engine builds. Never throws: a create job must not fail on it.
 */
export function draftForCoach(S, profile) {
  try {
    if (!profile || typeof profile !== 'object') return null;
    const experience = EXPERIENCE[profile.experience];
    const asked = profile.daysPerWeek;
    const sessionMin = profile.sessionMin;
    if (!GOALS.has(profile.goal) || !experience || !Number.isInteger(asked) || asked < 2 || !Number.isFinite(sessionMin)) return null;
    const minutes = [...MINUTE_STEPS].reverse().find(m => m <= sessionMin);
    if (!minutes) return null;
    const caution = typeof profile.limitations === 'string' && profile.limitations.trim() !== '';
    const a = { goal: profile.goal, days: Math.min(asked, 5), minutes, equipment: 'gym', experience };
    const machines = gymMachines(S);
    const profileAccessories = gymAccessories(S);
    const input = buildInput(a, caution, { kit: kitFor(S, profile.equipment, profileAccessories), machines, targets: targetsOf(S) }, false);
    if (!input) return null;
    // No timer runs after the final set (Workout), so no rest is counted there.
    input.dose = { ...input.dose, rest: restOf(S), next: nextOf(S), end: 0 };
    // kitFits lets a machine on the gym's list stand in for its equipment value, as the app does for
    // a gym; the Coach's equipment answer can be narrower than that gym, and its validator
    // (validate.js offEquipment) holds a plan to the answer and the machine list both.
    const pool = POOL.filter(e => equipmentAllows(profile.equipment, e.id, profileAccessories) && machineAllows(machines, e.id));
    const gen = generatePlan(input, pool);
    const days = placeDays(gen.sessions.map(s => s.day), profile.preferredDays);
    const placed = { ...gen, sessions: gen.sessions.map((s, i) => ({ ...s, day: days[i] })) };
    // The name, summary and basis are the Coach's to write, in the person's language; the draft's
    // per-day and per-exercise `why` lines stay as notes on what each slot is for.
    const { name: _n, summary: _s, basedOn: _b, ...plan } = toCoachPlan(placed, { name: '', summary: '' });
    return {
      plan,
      covers: { days: input.days, minutes },
      gaps: gapsOf(asked, input, minutes, sessionMin, gen, caution, experience, plan),
      short: gen.short.map(s => ({ muscle: s.muscle, weekly_sets: round1(s.sets) })),
    };
  } catch {
    return null;
  }
}
