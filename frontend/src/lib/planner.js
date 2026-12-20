// "Find my plan" (EP22): six answers in, one plan out. No model, no network, no account: the same
// answers always give the same plan, on any device, in any build.
//
// What it does, in order:
//   1. picks one of the starter plans (api/domain/starter-plans.js) from the equipment, the
//      days and the experience;
//   2. spreads that plan's sessions over as many weekdays as asked for, never two hard days more
//      in a row than the count forces, and never more days than a first month should have;
//   3. sets a starting dose (sets, reps, rest) for the goal when the person is new, and leaves
//      the plan as written for someone who has trained for a while;
//   4. trims each session from the end (the main lifts come first in every starter plan) until
//      it fits the minutes;
//   5. says why, as codes the screen turns into sentences (views/Onboarding.jsx), so every line
//      of the explanation is something this file actually did.
//
// The numbers follow general resistance-training guidance for healthy adults, not anyone's
// medical situation: novices 2 to 3 days a week, 1 to 3 sets of 8 to 12 repetitions, more days
// and sets with experience (ACSM position stand, Progression Models in Resistance Training for
// Healthy Adults, Med Sci Sports Exerc 2009;41(3):687-708), and muscle-strengthening work on at
// least 2 days a week (WHO guidelines on physical activity and sedentary behaviour, 2020).
// Ticking a limitation only ever makes the plan gentler. It diagnoses nothing, is never stored,
// and two of the answers add a line asking the person to check with a professional first.
import { STARTER_PLANS } from '../../../api/domain/starter-plans.js'
import { WEEKDAYS, sessionMinutes, writtenRestFor } from '../../../api/domain/session-minutes.js'
import { targetsFor, generatePlan } from '../../../api/domain/plan-generator.js'
import { NAMES, EMOJI } from '../../../api/domain/plan-names.js'
import { TARGET_MUSCLES, POOL } from '../../../api/domain/plan-pool-data.js'
import { ALL_EQUIPMENT, activeProfile, profileEquipment } from './equipment.js'
import { profileMachines } from './machine-kinds.js'
import { ownsNoDumbbells } from './dumbbells.js'
import { levelFor, MAX_DAYS, planIdFor, doseFor, buildInput, targetsOf } from '../../../api/domain/plan-input.js'
import { musclesOf } from './muscles.js'
import { EXIDX } from './exercises.js'

export const GOALS = ['general', 'muscle', 'strength', 'fatloss', 'mobility']
export const EQUIPMENT = ['gym', 'dumbbells', 'bands', 'none', 'hotel']
export const EXPERIENCE = ['never', 'some', 'regular']
export const DAYS = [2, 3, 4, 5]
export const MINUTES = [20, 30, 45, 60]
export const LIMITS = ['knees', 'back', 'shoulders', 'pregnancy', 'clinician']
// The two that ask for a professional's word before starting, not only a gentler plan.
const ASK_FIRST = ['pregnancy', 'clinician']

export const DEFAULT_ANSWERS = Object.freeze({ goal: 'general', days: 3, minutes: 45, equipment: 'gym', experience: 'never', limits: [] })

const pick = (v, list, fallback) => (list.includes(v) ? v : fallback)

/** Answers with every field one of its options: anything else falls back to the default. */
export function cleanAnswers(a) {
  const x = a && typeof a === 'object' ? a : {}
  return {
    goal: pick(x.goal, GOALS, DEFAULT_ANSWERS.goal),
    days: pick(Number(x.days), DAYS, DEFAULT_ANSWERS.days),
    minutes: pick(Number(x.minutes), MINUTES, DEFAULT_ANSWERS.minutes),
    equipment: pick(x.equipment, EQUIPMENT, DEFAULT_ANSWERS.equipment),
    experience: pick(x.experience, EXPERIENCE, DEFAULT_ANSWERS.experience),
    limits: LIMITS.filter(l => Array.isArray(x.limits) && x.limits.includes(l)),
  }
}

/** The experience level (lib/experience.js) an answer stands for. The quiz never says Experienced.
 * levelFor, MAX_DAYS, planIdFor and doseFor live in api/domain/plan-input.js, shared with the Coach. */
export { levelFor }
// What the estimate assumes between sets when the plan is left as written (session-minutes.js).
export { writtenRestFor }

const isTimed = line => line[3] === 'time'
const dosed = (line, dose) => {
  if (!dose) return line
  // A hold keeps its seconds; only how often it is done follows the dose.
  if (isTimed(line)) return [line[0], Math.min(line[1], dose.sets), line[2], 'time']
  return [line[0], dose.sets, dose.reps]
}

// Moved to api/domain/session-minutes.js so the plan generator can use it; still exported here.
export { sessionMinutes }

const MIN_EXERCISES = 3
function trimmed(list, minutes, rest) {
  const out = [...list]
  // Two minutes of grace: an estimate is not worth a dropped exercise.
  while (out.length > MIN_EXERCISES && sessionMinutes(out, rest) > minutes + 2) out.pop()
  return out
}

/**
 * Today's plan for a set of answers, from the starter plans:
 *   { planId, level, days, weekdays, routines, schedule, dose, minutes, why, caution, askFirst }
 * `routines` and `schedule` are in the starter catalogue's own shape, ready for
 * lib/starter.js buildPlanFrom. `dose` is null when the plan is used as written. `minutes` is the
 * longest session's estimate. `why` is a list of codes, in the order the screen shows them.
 */
export function starterPlanFor(answers) {
  const a = cleanAnswers(answers)
  const caution = a.limits.length > 0
  const days = Math.min(a.days, MAX_DAYS[a.experience])
  const planId = planIdFor(a, days, caution)
  const plan = STARTER_PLANS[planId]
  const dose = doseFor(a, planId, caution)
  const rest = dose ? dose.rest : writtenRestFor(planId)

  const weekdays = WEEKDAYS[days]
  // Session i is the plan's routine i, round and round: two bodyweight sessions fill three days as A, B, A.
  const used = weekdays.map((_, i) => plan.routines[i % plan.routines.length])
  let trimmedAny = false
  const routines = [...new Set(used)].map(([key, name, glyph, list]) => {
    const fitted = trimmed(list.map(line => dosed(line, dose)), a.minutes, rest)
    if (fitted.length < list.length) trimmedAny = true
    return [key, name, glyph, fitted]
  })
  const schedule = weekdays.map((day, i) => [day, used[i][0]])

  const why = []
  if (a.equipment !== 'gym') why.push('equipment')
  else why.push('plan-' + planId)
  // With a limitation ticked the dose is the gentle one, not the goal's: the goal line would claim
  // something this plan does not do.
  if (!caution) why.push('goal-' + a.goal)
  if (days < a.days) why.push('days-capped')
  if (trimmedAny) why.push('trimmed')
  if (caution) why.push('caution')

  return {
    planId, level: levelFor(a.experience), days, weekdays, routines, schedule, dose,
    rest, minutes: Math.max(...routines.map(r => sessionMinutes(r[3], rest))),
    why, caution, askFirst: a.limits.some(l => ASK_FIRST.includes(l)),
  }
}

// --- The plan generator (api/domain/plan-generator.js, roadmap O7) ---
// Design: docs/superpowers/specs/2026-12-08-plan-generator-design.md.

/**
 * The generator's input for a set of answers, or null where it does not apply: the mobility goal
 * and the answers that get 5x5 keep today's plan (§5.8). `opts`: { kit, machines, targets } from
 * the active equipment profile and S.muscleTargets; a gym without a profile has every equipment value.
 */
export function inputFor(answers, opts = {}) {
  const a = cleanAnswers(answers)
  return buildInput(a, a.limits.length > 0, gymKit(opts), true)
}

/**
 * The generator's input for an assistant's draft (MCP draft_plan): the quiz's fields with a
 * `caution` flag in place of the limitation list. Where Find my plan hands out 5x5 as written,
 * an assistant asked for a draft gets one, from the full-body preferences. Callers validate the
 * fields; mobility gives null.
 */
export function draftInputFor(fields, opts = {}) {
  const f = fields && typeof fields === 'object' ? fields : {}
  return buildInput(cleanAnswers({ ...f, limits: [] }), f.caution === true, gymKit(opts), false)
}

// A gym without an equipment profile has every equipment value.
function gymKit(opts = {}) {
  return { ...opts, kit: opts.kit || ALL_EQUIPMENT }
}

/** planFor's `opts` from the app state: the active equipment profile (as lib/equipment.js exAvailable reads it) and the personal targets. */
export function planOptsFor(S) {
  const p = activeProfile(S)
  const kit = p ? profileEquipment(p).filter(e => !(e === 'dumbbell' && ownsNoDumbbells(S))) : null
  // Each muscle's range as Settings and Stats show it (plan-input.js targetOf: older keys,
  // numbers typed as text, the limits), so the plan aims at the ranges the person sees.
  const targets = targetsOf(S)
  return { kit, machines: p ? profileMachines(p) : null, targets }
}

/** Today's plan (planFor's result) as one list of lines per training day. */
export const todayLines = plan => plan.schedule.map(([, key]) => plan.routines.find(r => r[0] === key)[3])

// Hard-set credit per target muscle over a week of lines, by the app's muscle model.
function weekCredit(week) {
  const credit = Object.fromEntries(TARGET_MUSCLES.map(m => [m, 0]))
  for (const lines of week) for (const [id, sets] of lines) {
    const ex = EXIDX[id]
    if (!ex) continue
    const w = musclesOf(ex)
    for (const m of TARGET_MUSCLES) credit[m] += sets * (w[m] || 0)
  }
  return credit
}

/** Sets short of the low floors over a week of lines: the sum over muscles of max(0, low - credit). */
export function shortfallOf(week, targets) {
  const t = targetsFor(targets), credit = weekCredit(week)
  return TARGET_MUSCLES.reduce((n, m) => n + Math.max(0, t[m][0] - credit[m]), 0)
}
// Muscles with a floor that get less than one hard set a week.
function untrainedOf(week, targets) {
  const t = targetsFor(targets), credit = weekCredit(week)
  return TARGET_MUSCLES.filter(m => t[m][0] > 0 && credit[m] < 1 - 1e-9).length
}

const weekSets = week => week.reduce((n, lines) => n + lines.reduce((m, l) => m + l[1], 0), 0)
const linesOfItems = items => items.map(i => (i.mode === 'time' ? [i.id, i.sets, i.seconds, 'time'] : [i.id, i.sets, i.reps]))

/**
 * Whether the generated plan is shown instead of today's for these answers (§8): it fits the
 * minutes (or runs no longer than today's where today's runs over too), it found an exercise for
 * every slot, it leaves fewer sets short of the floors, and no more muscles under one hard set.
 * With a limitation ticked it is also no harder than today's: no more weekly sets, no longer.
 */
export function servedBy(gen, today, answers, targets = null) {
  const a = cleanAnswers(answers), limit = a.minutes + 2
  if (gen.minutes > limit && !(today.minutes > limit && gen.minutes <= today.minutes)) return false
  if (gen.why.some(w => w.startsWith('no-exercise'))) return false
  const mine = gen.sessions.map(s => linesOfItems(s.items)), theirs = todayLines(today)
  // A limitation only ever makes the plan gentler (§3): never more sets in the week, nor longer
  // sessions, than today's gentle plan.
  if (a.limits.length && (weekSets(mine) > weekSets(theirs) || gen.minutes > today.minutes)) return false
  return shortfallOf(mine, targets) < shortfallOf(theirs, targets) - 1e-9 && untrainedOf(mine, targets) <= untrainedOf(theirs, targets)
}

// Find my plan builds only from exercises with a form guide, so every exercise it hands out is
// explained from the first session (exercise-guide.test.js); the Coach and MCP use the whole pool.
export const GUIDED_POOL = POOL.filter(e => e.tier === 0)

const SPLIT = { 'gen-split-full': 'full', 'gen-split-upper-lower': 'upper-lower', 'gen-split-ppl': 'ppl' }

// The generated plan in the starter shape (starterPlanFor's), so the screen and lib/starter.js
// buildPlanFrom take either.
function fromGenerated(gen, a, input, today) {
  const routines = gen.sessions.map(s => [s.key, NAMES[s.key] || s.key, EMOJI[s.kind] || 'figureStrength', linesOfItems(s.items)])
  const splitCode = gen.why.find(w => SPLIT[w])
  const why = [a.equipment !== 'gym' ? 'equipment' : splitCode, ...gen.why.filter(w => w !== splitCode)]
  if (input.days < a.days) why.push('days-capped')
  if (today.caution) why.push('caution')
  return {
    planId: 'generated', split: SPLIT[splitCode], level: today.level, days: input.days,
    weekdays: gen.sessions.map(s => s.day), routines, schedule: gen.sessions.map(s => [s.day, s.key]),
    dose: gen.dose, rest: gen.dose.rest, minutes: gen.minutes, why,
    caution: today.caution, askFirst: today.askFirst, share: gen.share, short: gen.short, extra: gen.extra,
  }
}

/**
 * The plan "Find my plan" shows (§8): the generated plan where it fits the minutes and covers the
 * muscles' floors better than today's starter plan, otherwise today's plan unchanged. Same shape
 * as starterPlanFor; a generated plan adds planId 'generated', split, share, short and extra.
 * `opts`: { kit, machines, targets } as for inputFor.
 */
export function planFor(answers, opts = {}) {
  const today = starterPlanFor(answers)
  const input = inputFor(answers, opts)
  if (!input) return today
  const gen = generatePlan(input, GUIDED_POOL)
  return servedBy(gen, today, answers, input.targets) ? fromGenerated(gen, cleanAnswers(answers), input, today) : today
}

/** Every combination of answers (without the limitations), for tests and for checking the catalogue. */
export function everyAnswer() {
  const out = []
  for (const goal of GOALS) for (const days of DAYS) for (const minutes of MINUTES)
    for (const equipment of EQUIPMENT) for (const experience of EXPERIENCE) out.push({ goal, days, minutes, equipment, experience, limits: [] })
  return out
}
