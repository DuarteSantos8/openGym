// The gate for the plan generator (design §8), over the form-guided pool Find my plan uses: over every answer it serves, is its
// plan deterministic, a valid plan bundle (the shape the MCP draft hands out), and does it leave fewer sets short of the muscles'
// floors than today's starter plan? The report snapshot shows how many answers per equipment
// bucket the generator would serve and by how much it closes the gap.
import { describe, it, expect } from 'vitest'
import { everyAnswer, starterPlanFor, GUIDED_POOL, inputFor, servedBy, shortfallOf, todayLines } from './planner.js'
import { generatePlan } from '../../../api/domain/plan-generator.js'
import { toCoachPlan } from '../../../api/domain/plan-names.js'
import { validatePlan } from '../../../api/domain/validate.js'
import { EXIDX } from './exercises.js'

const answers = everyAnswer().flatMap(a => [a, { ...a, limits: ['knees'] }]).filter(a => inputFor(a))
const linesOf = s => s.items.map(i => (i.mode === 'time' ? [i.id, i.sets, i.seconds, 'time'] : [i.id, i.sets, i.reps]))
const round1 = n => Math.round(n * 10) / 10

describe('plan generator gate', () => {
  it('leaves out mobility and the 5x5 answers', () => {
    expect(inputFor({ goal: 'mobility', days: 3, minutes: 45, equipment: 'gym', experience: 'some', limits: [] })).toBe(null)
    expect(inputFor({ goal: 'strength', days: 3, minutes: 60, equipment: 'gym', experience: 'some', limits: [] })).toBe(null)
    expect(inputFor({ goal: 'muscle', days: 5, minutes: 45, equipment: 'gym', experience: 'never', limits: [] }).days).toBe(3)
  })

  it('is deterministic, a valid plan bundle, and reported per bucket', () => {
    const report = {}
    answers.forEach((a, i) => {
      const input = inputFor(a)
      const gen = generatePlan(input, GUIDED_POOL)
      if (i % 25 === 0) expect(generatePlan(inputFor(a), GUIDED_POOL)).toEqual(gen)
      const bundle = validatePlan(toCoachPlan(gen, { name: 'Plan', summary: 'Generated.' }))
      expect(bundle.ok, JSON.stringify(bundle.errors)).toBe(true)
      const today = todayLines(starterPlanFor(a))
      const r = (report[a.equipment] ??= { answers: 0, served: 0, shortfallToday: 0, shortfallGenerated: 0 })
      r.answers++
      if (servedBy(gen, starterPlanFor(a), a)) r.served++
      r.shortfallToday += shortfallOf(today, input.targets)
      r.shortfallGenerated += shortfallOf(gen.sessions.map(linesOf), input.targets)
    })
    for (const r of Object.values(report)) {
      r.shortfallToday = round1(r.shortfallToday / r.answers)
      r.shortfallGenerated = round1(r.shortfallGenerated / r.answers)
    }
    expect(report).toMatchSnapshot()
  }, 120000)

  it('reads as real plans', () => {
    const show = a => generatePlan(inputFor(a), GUIDED_POOL).sessions.map(s => `${s.key}: ` + s.items.map(i => `${i.sets}x ${EXIDX[i.id].n}`).join(', '))
    expect({
      'gym muscle 3x45 some': show({ goal: 'muscle', days: 3, minutes: 45, equipment: 'gym', experience: 'some', limits: [] }),
      'gym strength 4x60 regular': show({ goal: 'strength', days: 4, minutes: 60, equipment: 'gym', experience: 'regular', limits: [] }),
      'dumbbells general 2x30 never': show({ goal: 'general', days: 2, minutes: 30, equipment: 'dumbbells', experience: 'never', limits: [] }),
    }).toMatchSnapshot()
  })
})
