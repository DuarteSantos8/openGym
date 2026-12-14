// draft_plan (mcp/src/plan-tools.js): the plan generator (O7) as an MCP read tool. The engine has
// its own tests (api/test/plan-generator.test.js); here: the fields, what it reads from the
// profile, and an answer an assistant can show and save as it stands.
import { describe, test, expect, afterAll } from 'vitest'
import { z } from 'zod'
import { _seedStateForTests } from '../src/state.js'
import { draftPlan } from '../src/plan-tools.js'
import { toolAllowed, ALL_TOOLS } from '../src/server.js'
import { createRoutineTool } from '../src/routine-tools.js'
import { createRoutine } from '../../frontend/src/lib/routine-write.js'
import { validatePlan } from '../../api/domain/validate.js'
import { kitFits } from '../../api/domain/plan-kit.js'
import { POOL } from '../../api/domain/plan-pool-data.js'
import { draftInputFor, planOptsFor } from '../../frontend/src/lib/planner.js'
import { EXIDX } from '../../frontend/src/lib/exercises.js'

const fields = { goal: 'general', days: 3, minutes: 45, equipment: 'gym', experience: 'some' }
const draft = (S, p = {}) => { _seedStateForTests(S); return draftPlan.handler({ ...fields, ...p }) }
const exercises = out => out.plan.routines.flatMap(r => r.ex)
const byId = new Map(POOL.map(e => [e.id, e]))
const homeOnly = { equipFilterOn: true, activeEquipId: 'p1', equipProfiles: [{ id: 'p1', name: 'Home', equipment: ['body weight'] }] }

afterAll(() => _seedStateForTests(null))

describe('draft_plan', () => {
  test('drafts the plan bundle shape, which validatePlan accepts', () => {
    const out = draft({})
    const res = validatePlan(out.plan)
    expect(res.ok, JSON.stringify(res.errors)).toBe(true)
    expect(out.plan.routines).toHaveLength(3)
    expect(out.days).toBe(3)
  })

  test('every exercise id is in the catalogue', () => {
    for (const p of [{}, { equipment: 'none', days: 2, minutes: 20 }, { equipment: 'hotel', days: 5, experience: 'regular' }]) {
      for (const ex of exercises(draft({}, p))) expect(EXIDX[ex.id], ex.id).toBeTruthy()
    }
  })

  test('the gym bucket follows the active equipment profile', () => {
    const out = draft(homeOnly)
    const { kit, machines } = planOptsFor(homeOnly)
    expect(out.equipment_from).toBe('equipment profile')
    for (const ex of exercises(out)) expect(kitFits(byId.get(ex.id), kit, machines), ex.id).toBe(true)
    expect(draft({}).equipment_from).toBe('bucket')
    expect(draft(homeOnly, { equipment: 'bands' }).equipment_from).toBe('bucket')
  })

  test('reads stored targets the way Settings shows them', () => {
    const S = { muscleTargets: { chest: ['18', '24'] } }
    const out = draft(S)
    expect(out.targets_from).toBe('own')
    expect(draftInputFor({ ...fields }, planOptsFor(S)).targets.chest).toEqual([18, 24])
    expect(draft({}).targets_from).toBe('defaults')
  })

  test('says what is short and what would cover it', () => {
    const out = draft({}, { equipment: 'none', days: 2, minutes: 20, experience: 'never' })
    expect(out.covered).toBe(false)
    expect(out.short.length).toBeGreaterThan(0)
    for (const s of out.short) {
      expect(s.weekly_sets).toBeLessThan(s.low)
      expect(typeof s.name).toBe('string')
    }
    expect(out.notes.join(' ')).toContain(out.short[0].name)
  })

  test('caps days by experience and says so', () => {
    const out = draft({}, { days: 5, experience: 'never' })
    expect([out.days_asked, out.days]).toEqual([5, 3])
    expect(out.notes.some(n => /3 days/.test(n))).toBe(true)
    expect(out.plan.routines).toHaveLength(3)
  })

  test('caution: the gentle dose and a professional first', () => {
    const out = draft({}, { caution: true, days: 4, minutes: 60 })
    for (const ex of exercises(out)) expect(ex.sets).toBeLessThanOrEqual(2)
    expect(out.dose.reps).toBe(12)
    expect(out.notes.some(n => /doctor or physiotherapist/.test(n))).toBe(true)
  })

  test("save_with_create_routine passes create_routine's own schema", () => {
    const out = draft({})
    expect(out.save_with_create_routine).toHaveLength(out.plan.routines.length)
    const schema = z.object(createRoutineTool.schema).strict()
    for (const args of out.save_with_create_routine) {
      const res = schema.safeParse({ ...args, dry_run: true })
      expect(res.success, JSON.stringify(res.error?.issues)).toBe(true)
      expect(args.weekdays.length).toBeGreaterThan(0)
    }
    expect(out.next).toMatch(/create_routine/)
    expect(out.next).toMatch(/dry_run/)
  })

  test('no synced state answers like the other read tools', () => {
    _seedStateForTests(null)
    const out = draftPlan.handler(fields)
    expect(out.error).toMatch(/no synced state/)
  })

  test('refuses out-of-range fields with the allowed values', () => {
    const schema = z.object(draftPlan.schema)
    const refused = p => {
      const res = schema.safeParse({ ...fields, ...p })
      expect(res.success).toBe(false)
      return res.error.issues.map(i => i.message).join(' ')
    }
    expect(refused({ days: 6 })).toMatch(/2 to 5/)
    expect(refused({ days: 1 })).toMatch(/2 to 5/)
    expect(refused({ minutes: 50 })).toMatch(/20, 30, 45, 60/)
    expect(refused({ goal: 'mobility' })).toMatch(/general/)
    expect(schema.safeParse({ ...fields, caution: true }).success).toBe(true)
  })

  test('is offered to a Plans: See token and not to a workouts-only one', () => {
    expect(ALL_TOOLS.some(t => t.name === 'draft_plan')).toBe(true)
    expect(toolAllowed('draft_plan', { plans: 'view' })).toBe(true)
    expect(toolAllowed('draft_plan', { workouts: 'apply' })).toBe(false)
  })
  test('names every exercise in a readable week', () => {
    const out = draft({})
    expect(out.week.map(d => d.weekday)).toEqual(['monday', 'wednesday', 'friday'])
    out.week.forEach((d, i) => {
      expect(d.routine).toBe(out.save_with_create_routine[i].name)
      d.exercises.forEach((line, j) => expect(line).toContain(EXIDX[out.save_with_create_routine[i].exercises[j].exercise].n))
    })
  })

  test('says which muscles get no hard set at all, and claims nothing it does not do', () => {
    const out = draft({}, { goal: 'muscle', days: 5, minutes: 20, equipment: 'none', experience: 'never', caution: true })
    const none = out.short.filter(s => s.weekly_sets < 1)
    expect(none.length).toBeGreaterThan(0)
    const text = out.notes.join(' ')
    // 0.8 sets is less than one, not none
    expect(text).toContain('less than one hard set a week')
    expect(text).not.toMatch(/no hard set at all/)
    for (const s of none) expect(text).toContain(s.name)
    expect(text).not.toMatch(/every muscle gets some work/)
  })
  test('the description promises nothing the generator does not always do', () => {
    // twice a week is what it aims for, not what every answer gets (2 days x 20 min, for one)
    expect(draftPlan.description).not.toMatch(/trains every muscle on at least two days/)
  })

  test('saves next to routines of the same name, which Find my plan gives everyone', () => {
    const S = { routines: [{ id: 'a', name: 'Full Body A', ex: [] }, { id: 'b', name: 'Full Body B', ex: [] }, { id: 'c', name: 'full body b (2)', ex: [] }], week: {} }
    const out = draft(S)
    const doc = structuredClone(S)
    for (const args of out.save_with_create_routine) {
      const res = createRoutine(doc, args)
      expect(res.problems, JSON.stringify(res.problems)).toBeUndefined()
    }
    expect(out.save_with_create_routine.map(r => r.name)).toEqual(['Full Body A (2)', 'Full Body B (3)', 'Full Body C'])
    expect(out.week.map(d => d.routine)).toEqual(out.save_with_create_routine.map(r => r.name))
    expect(out.next).toMatch(/already planned/)
  })
})
