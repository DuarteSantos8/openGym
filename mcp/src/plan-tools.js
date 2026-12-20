/* draft_plan: the rule-based plan generator (api/domain/plan-generator.js, roadmap O7) as a
   read tool. It takes the "Find my plan" quiz's own fields, reads the profile's muscle targets
   and, for a gym, its active equipment profile, and answers with a draft: the plan bundle the app
   imports, plain notes on what the week covers and what it leaves short, and the create_routine arguments
   that save it. It saves nothing. Design: docs/superpowers/specs/2026-12-08-plan-generator-design.md
   §5.10; plan: docs/superpowers/plans/2026-12-08-plan-generator-mcp.md. */
import { z } from 'zod'
import { getState } from './state.js'
import { muscleName } from './labels.js'
import { draftInputFor, planOptsFor } from '../../frontend/src/lib/planner.js'
import { WEEKDAYS } from '../../frontend/src/lib/routine-write.js'
import { exOr } from '../../frontend/src/lib/exercises.js'
import { generatePlan } from '../../api/domain/plan-generator.js'
import { toCoachPlan, NAMES } from '../../api/domain/plan-names.js'
import { POOL } from '../../api/domain/plan-pool-data.js'

const MINUTES = [20, 30, 45, 60]
const DAYS_RANGE = 'days must be 2 to 5'

const NOTE = {
  'gen-split-full': 'Every session trains the whole body, with a different main lift each day.',
  'gen-split-upper-lower': 'Upper-body and lower-body days take turns, so each half of the body is trained twice a week.',
  'gen-split-ppl': 'An upper and a lower day, then a day each for pushing, pulling and legs, so five sessions share the work.',
  'gen-floors-met': 'Every muscle gets at least the low end of its weekly set target.',
  'gen-twice-weekly': 'Each muscle is trained on at least two days a week.',
  'gen-single-sets': 'Some exercises are a single hard set, to reach more muscles in the time given.',
}
const PATTERN = {
  squat: 'a squat', lunge: 'single-leg work', hinge: 'a hip hinge', 'push-h': 'a horizontal press',
  'push-v': 'an overhead press', 'pull-h': 'a row', 'pull-v': 'a vertical pull', core: 'core work',
}
const list = names => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1])

function shortNote(short, extra) {
  const head = `With this time and equipment, these get fewer weekly sets than the low end of their target: ${list(short.map(s => muscleName(s.muscle)))}.`
  if (!extra) return head + ' No longer session or extra day within the plan\'s limits would cover them.'
  if (extra.minutes && extra.days) return head + ` Sessions of ${extra.minutes} min, or ${extra.days} days a week, would cover them.`
  return head + (extra.minutes ? ` Sessions of ${extra.minutes} min would cover them.` : ` ${extra.days} days a week would cover them.`)
}

/** draft_plan — a week drafted by the plan generator, to show the user and save with create_routine. */
export const draftPlan = {
  name: 'draft_plan',
  description: [
    'Draft a week of training with openGym\'s own plan generator, the one behind "Find my plan": it builds each session from movement patterns, aims to train each muscle on two days a week, and fills each muscle toward its weekly set target (the user\'s own targets if they set any) within the minutes given.',
    'Equipment "gym" uses the user\'s active equipment profile when they have one; the others are fixed kits (dumbbells, bands, none = body weight only, hotel = body weight and chairs).',
    'Days are capped by experience (never: 3, some: 4, regular: 5). Set caution for any injury, condition or limitation: the draft is gentler, and it says to check with a doctor or physiotherapist first.',
    'It saves nothing. Show the draft and its notes (they say honestly which muscles fall short), then save each routine with create_routine using save_with_create_routine, dry_run: true first, once the user agrees.',
  ].join(' '),
  schema: {
    goal: z.enum(['general', 'muscle', 'strength', 'fatloss']).describe('What the user wants most: general fitness, muscle, strength or fat loss.'),
    days: z.number().int().min(2, DAYS_RANGE).max(5, DAYS_RANGE).describe('Training days a week, 2 to 5.'),
    minutes: z.number().int().refine(v => MINUTES.includes(v), { message: 'minutes must be one of 20, 30, 45, 60' }).describe('Minutes a session: 20, 30, 45 or 60.'),
    equipment: z.enum(['gym', 'dumbbells', 'bands', 'none', 'hotel']).describe('What they train with. gym follows their active equipment profile.'),
    experience: z.enum(['never', 'some', 'regular']).describe('never lifted, some experience, or trains regularly.'),
    caution: z.boolean().optional().describe('Any injury, condition, pregnancy or limitation.'),
  },
  handler: p => {
    const S = getState()
    if (!S) return noState()
    const opts = planOptsFor(S)
    const fromProfile = p.equipment === 'gym' && opts.kit != null
    const input = draftInputFor(p, opts)
    const gen = generatePlan(input, POOL)
    const caution = p.caution === true

    const notes = []
    for (const code of gen.why) {
      if (code === 'gen-floors-scaled') {
        notes.push(shortNote(gen.short, gen.extra))
        // Under one hard set a week is no training for that muscle; say so by name.
        const none = gen.short.filter(s => s.sets < 1 - 1e-9).map(s => muscleName(s.muscle))
        if (none.length) notes.push(`These get less than one hard set a week: ${list(none)}.`)
      }
      else if (code.startsWith('no-exercise:')) notes.push(`No exercise for ${PATTERN[code.slice(12)] || code.slice(12)} fits this equipment, so that slot is left out.`)
      else if (NOTE[code]) notes.push(NOTE[code])
    }
    if (input.days < p.days) notes.push(`${input.days} days a week, not ${p.days}: at this experience more days is not better in the first months, recovered is.`)
    if (caution) notes.push('A gentler plan, two sets of 12 at most. Please check with a doctor or physiotherapist before starting: they know the user\'s situation and this app does not.')

    const plan = toCoachPlan(gen, { name: 'Drafted plan', summary: notes[0] || '' })
    // create_routine refuses a name the profile has, and Find my plan's routines carry these very
    // names: "Full Body A" becomes "Full Body A (2)" next to an existing one.
    const taken = new Set((S.routines || []).map(r => String(r?.name || '').toLowerCase()))
    const freeName = base => {
      let name = base
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`
      taken.add(name.toLowerCase())
      return name
    }
    const save = gen.sessions.map(s => ({
      name: freeName(NAMES[s.key] || s.key),
      weekdays: [WEEKDAYS[s.day]],
      exercises: s.items.map(item => ({
        exercise: item.id, sets: item.sets,
        ...(item.mode === 'time' ? { seconds: item.seconds } : { reps: item.reps }),
        rest_sec: gen.dose.rest,
      })),
    }))
    // The draft as a person reads it, one line per exercise: the ids alone name nothing.
    const week = save.map(r => ({
      weekday: r.weekdays[0], routine: r.name,
      exercises: r.exercises.map(e => `${e.sets} × ${e.seconds ? e.seconds + ' s' : e.reps} ${exOr(e.exercise).n}`),
    }))
    return {
      answers: { goal: p.goal, days: p.days, minutes: p.minutes, equipment: p.equipment, experience: p.experience, caution },
      days_asked: p.days,
      days: input.days,
      session_minutes: gen.minutes,
      dose: { reps: gen.dose.reps, rest_sec: gen.dose.rest },
      equipment_from: fromProfile ? 'equipment profile' : 'bucket',
      targets_from: opts.targets ? 'own' : 'defaults',
      covered: gen.short.length === 0,
      short: gen.short.map(s => ({ muscle: s.muscle, name: muscleName(s.muscle), weekly_sets: Math.round(s.sets * 10) / 10, low: s.low })),
      would_cover: gen.extra,
      notes,
      week,
      plan,
      save_with_create_routine: save,
      next: 'Show the user the draft and its notes. To save it, call create_routine once per entry of save_with_create_routine, with dry_run: true first, and save after the user agrees. create_routine puts each routine on its weekday next to whatever is already planned there: if the draft replaces their current plan, ask first what to do with those routines.',
    }
  },
}

export const PLAN_TOOLS = [draftPlan]

function noState() {
  return { error: 'no synced state yet: sign in at least once from a device so the openGym api can save a state file for this profile' }
}
