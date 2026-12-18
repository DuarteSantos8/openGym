import { describe, it, expect } from 'vitest'
import { planFor, planOptsFor, starterPlanFor, inputFor, draftInputFor, cleanAnswers, levelFor, sessionMinutes, everyAnswer, GOALS, EQUIPMENT, EXPERIENCE, DAYS, MINUTES, LIMITS, DEFAULT_ANSWERS } from './planner.js'
import { STARTER_PLANS } from '../../../api/coach/core/starter-plans.js'
import { BUCKET_KIT } from '../../../api/coach/core/plan-kit.js'
import { buildPlanFrom } from './starter.js'
import { EXIDX } from './exercises.js'
import { targetOf } from './muscle-targets.js'

const base = { goal: 'general', days: 3, minutes: 45, equipment: 'gym', experience: 'never', limits: [] }

describe('cleanAnswers', () => {
  it('falls back to the defaults for anything that is not an option', () => {
    expect(cleanAnswers(null)).toEqual({ ...DEFAULT_ANSWERS, limits: [] })
    expect(cleanAnswers({ goal: 'abs', days: 9, minutes: 5, equipment: 'yacht', experience: 'pro', limits: 'knees' }))
      .toEqual({ ...DEFAULT_ANSWERS, limits: [] })
  })
  it('keeps valid answers, numbers given as text included, and only known limitations', () => {
    expect(cleanAnswers({ goal: 'muscle', days: '4', minutes: '30', equipment: 'bands', experience: 'some', limits: ['back', 'hair', 'knees'] }))
      .toEqual({ goal: 'muscle', days: 4, minutes: 30, equipment: 'bands', experience: 'some', limits: ['knees', 'back'] })
  })
})

describe('starterPlanFor (today\'s plan)', () => {
  it('gives the same plan for the same answers, every time', () => {
    for (const a of everyAnswer().filter((_, i) => i % 7 === 0)) expect(starterPlanFor(a)).toEqual(starterPlanFor({ ...a }))
  })

  it('covers every combination of answers with a usable plan', () => {
    const all = everyAnswer()
    expect(all.length).toBe(GOALS.length * DAYS.length * MINUTES.length * EQUIPMENT.length * EXPERIENCE.length)
    for (const a of all) {
      const p = starterPlanFor(a)
      const label = JSON.stringify(a)
      expect(STARTER_PLANS[p.planId], label).toBeTruthy()
      expect(p.days, label).toBeLessThanOrEqual(a.days)
      expect(p.weekdays.length, label).toBe(p.days)
      expect(p.schedule.length, label).toBe(p.days)
      expect(new Set(p.weekdays).size, label).toBe(p.days)
      const keys = new Set(p.routines.map(r => r[0]))
      for (const [day, key] of p.schedule) {
        expect(day >= 0 && day <= 6, label).toBe(true)
        expect(keys.has(key), label).toBe(true)
      }
      for (const [, , , list] of p.routines) {
        expect(list.length, label).toBeGreaterThanOrEqual(1)
        for (const line of list) {
          expect(EXIDX[line[0]], label + ' ' + line[0]).toBeTruthy()
          expect(line[1] >= 1 && line[1] <= 5, label).toBe(true)
          expect(line[2] > 0, label).toBe(true)
        }
      }
      expect(p.why.length, label).toBeGreaterThanOrEqual(2)
    }
  })

  it('never uses equipment the answer did not offer', () => {
    const want = { dumbbells: 'dumbbells', bands: 'bands', none: 'home-bw', hotel: 'hotel' }
    for (const a of everyAnswer()) {
      const p = starterPlanFor(a)
      if (a.equipment === 'gym') expect(['full-body', 'upper-lower', 'ppl', '5x5']).toContain(p.planId)
      else expect(p.planId).toBe(want[a.equipment])
    }
  })

  it('starts someone who never lifted on full body, three days at most, at a beginner dose', () => {
    for (const days of DAYS) for (const goal of GOALS) {
      const p = starterPlanFor({ ...base, days, goal })
      expect(p.planId).toBe('full-body')
      expect(p.level).toBe('beginner')
      expect(p.days).toBe(Math.min(days, 3))
      expect(p.dose.sets).toBeLessThanOrEqual(3)
      expect(p.dose.reps).toBeGreaterThanOrEqual(8)
      expect(p.dose.reps).toBeLessThanOrEqual(12)
    }
    expect(starterPlanFor({ ...base, days: 5 }).why).toContain('days-capped')
    expect(starterPlanFor({ ...base, days: 3 }).why).not.toContain('days-capped')
  })

  it('applies the dose to every repetition exercise and keeps a hold in seconds', () => {
    const p = starterPlanFor({ ...base, equipment: 'none', goal: 'general', minutes: 60 })
    expect(p.planId).toBe('home-bw')
    const lines = p.routines.flatMap(r => r[3])
    for (const line of lines.filter(l => l[3] !== 'time')) expect(line.slice(1, 3)).toEqual([p.dose.sets, p.dose.reps])
    const hold = lines.find(l => l[3] === 'time')
    expect(hold).toBeTruthy()
    expect(hold[1]).toBe(p.dose.sets)
    expect(hold[2]).toBeGreaterThanOrEqual(30)
  })

  it('fills the week by taking the sessions in turns', () => {
    const p = starterPlanFor({ ...base, equipment: 'none', days: 3 })
    expect(p.schedule.map(s => s[1])).toEqual(['home-a', 'home-b', 'home-a'])
    expect(p.weekdays).toEqual([1, 3, 5])
    expect(starterPlanFor({ ...base, days: 2 }).schedule).toEqual([[1, 'fb-a'], [4, 'fb-b']])
    expect(starterPlanFor({ ...base, days: 2 }).routines.map(r => r[0])).toEqual(['fb-a', 'fb-b'])
  })

  it('leaves the plan as written for someone who trains regularly', () => {
    const p = starterPlanFor({ ...base, experience: 'regular', goal: 'muscle', days: 4, minutes: 60 })
    expect(p.planId).toBe('upper-lower')
    expect(p.level).toBe('intermediate')
    expect(p.dose).toBe(null)
    const written = STARTER_PLANS['upper-lower'].routines.find(r => r[0] === 'lower-a')[3]
    expect(p.routines.find(r => r[0] === 'lower-a')[3]).toEqual(written)
  })

  it('picks the plan by days and goal once there is experience', () => {
    const reg = { ...base, experience: 'regular', minutes: 60 }
    expect(starterPlanFor({ ...reg, goal: 'strength', days: 3 }).planId).toBe('5x5')
    expect(starterPlanFor({ ...reg, goal: 'strength', days: 3, minutes: 45 }).planId).toBe('full-body')
    expect(starterPlanFor({ ...reg, goal: 'muscle', days: 5 }).planId).toBe('ppl')
    expect(starterPlanFor({ ...reg, goal: 'muscle', days: 5 }).schedule.map(s => s[1])).toEqual(['push', 'pull', 'legs', 'push', 'pull'])
    expect(starterPlanFor({ ...reg, goal: 'general', days: 3 }).planId).toBe('full-body')
    const some = starterPlanFor({ ...base, experience: 'some', days: 5 })
    expect(some.planId).toBe('upper-lower')
    expect(some.days).toBe(4)
    expect(some.level).toBe('beginner')
  })

  it('trims a session to the minutes, from the end, and says so', () => {
    const long = starterPlanFor({ ...base, minutes: 60 })
    const short = starterPlanFor({ ...base, minutes: 20 })
    expect(long.why).not.toContain('trimmed')
    expect(short.why).toContain('trimmed')
    for (const [key, , , list] of short.routines) {
      const full = long.routines.find(r => r[0] === key)[3]
      expect(list.length).toBeGreaterThanOrEqual(3)
      expect(list).toEqual(full.slice(0, list.length))
    }
    expect(short.minutes).toBeLessThanOrEqual(22)
  })

  it('stays within a few minutes of what was asked wherever three exercises can fit', () => {
    for (const a of everyAnswer()) {
      const p = starterPlanFor(a)
      const shortest = Math.min(...p.routines.map(r => r[3].length))
      if (shortest > 3) expect(p.minutes, JSON.stringify(a)).toBeLessThanOrEqual(a.minutes + 2)
    }
  })

  it('only ever gets gentler with a limitation ticked, and never recommends heavy fives', () => {
    for (const limit of LIMITS) for (const a of everyAnswer().filter((_, i) => i % 11 === 0)) {
      const plain = starterPlanFor(a), careful = starterPlanFor({ ...a, limits: [limit] })
      expect(careful.caution).toBe(true)
      expect(careful.why).toContain('caution')
      expect(careful.planId).not.toBe('5x5')
      expect(careful.dose.sets).toBeLessThanOrEqual(2)
      expect(careful.dose.reps).toBeGreaterThanOrEqual(12)
      expect(careful.days).toBe(plain.days)
    }
    expect(starterPlanFor(base).caution).toBe(false)
  })

  it('asks for a professional first only for the two answers that call for one', () => {
    expect(starterPlanFor({ ...base, limits: ['knees', 'back', 'shoulders'] }).askFirst).toBe(false)
    expect(starterPlanFor({ ...base, limits: ['pregnancy'] }).askFirst).toBe(true)
    expect(starterPlanFor({ ...base, limits: ['clinician'] }).askFirst).toBe(true)
  })

  it('explains itself with reasons it acted on', () => {
    expect(starterPlanFor(base).why).toEqual(['plan-full-body', 'goal-general'])
    expect(starterPlanFor({ ...base, equipment: 'bands', goal: 'fatloss' }).why).toEqual(['equipment', 'goal-fatloss'])
    // the goal's own reason is left out when the gentle dose replaced the goal's
    expect(starterPlanFor({ ...base, days: 5, minutes: 20, limits: ['back'] }).why).toEqual(['plan-full-body', 'days-capped', 'trimmed', 'caution'])
    expect(starterPlanFor({ ...base, goal: 'muscle', limits: ['knees'] }).why).toEqual(['plan-full-body', 'caution'])
  })

  it('maps the experience answer to a level', () => {
    expect(levelFor('never')).toBe('beginner')
    expect(levelFor('some')).toBe('beginner')
    expect(levelFor('regular')).toBe('intermediate')
  })
})

describe('sessionMinutes', () => {
  it('counts sets, rests, moving between exercises and a warm-up', () => {
    // 5 min warm-up + 2 × (2 sets × (40 s + 60 s) + 60 s) = 300 + 520 s
    expect(sessionMinutes([['0043', 2, 12], ['0025', 2, 12]], 60)).toBe(Math.round(820 / 60))
    // a hold counts its own seconds
    expect(sessionMinutes([['0463', 3, 40, 'time']], 60)).toBe(Math.round((300 + 3 * 100 + 60) / 60))
  })
})

describe('with the starter builder', () => {
  it('turns every plan into routines on its weekdays', () => {
    for (const a of everyAnswer().filter((_, i) => i % 13 === 0)) {
      const p = starterPlanFor(a)
      const built = buildPlanFrom(p)
      expect(built.routines.length).toBe(p.routines.length)
      expect(built.schedule.map(s => s.day)).toEqual(p.weekdays)
      const ids = new Set(built.routines.map(r => r.id))
      for (const s of built.schedule) expect(ids.has(s.routineId)).toBe(true)
      for (const r of built.routines) for (const e of r.ex) expect(e.sets).toBeGreaterThan(0)
    }
  })
  it('refuses what is not a plan', () => {
    expect(buildPlanFrom(null)).toBe(null)
    expect(buildPlanFrom({ routines: [] })).toBe(null)
  })
})

describe('planFor', () => {
  const served = { goal: 'muscle', days: 3, minutes: 45, equipment: 'gym', experience: 'some', limits: [] }

  it('uses the generated plan where it covers the muscles better, in the starter shape', () => {
    const p = planFor(served)
    expect(p.planId).toBe('generated')
    expect(p.split).toBe('full')
    expect(p.days).toBe(3)
    expect(p.weekdays).toEqual([1, 3, 5])
    expect(p.schedule.map(s => s[0])).toEqual(p.weekdays)
    const keys = new Set(p.routines.map(r => r[0]))
    for (const [, key] of p.schedule) expect(keys.has(key)).toBe(true)
    for (const [key, name, glyph, lines] of p.routines) {
      expect(typeof key).toBe('string')
      expect(name.length).toBeGreaterThan(0)
      expect(['figureStrength', 'barbell', 'legs', 'pullup']).toContain(glyph)
      for (const line of lines) {
        expect(EXIDX[line[0]], line[0]).toBeTruthy()
        if (line[3] === 'time') expect(line.length).toBe(4)
        else expect(line.length).toBe(3)
        expect(line[1]).toBeGreaterThanOrEqual(1)
        expect(line[2]).toBeGreaterThan(0)
      }
    }
    expect(p.why[0]).toBe('gen-split-full')
    expect(typeof p.share).toBe('number')
    expect(Array.isArray(p.short)).toBe(true)
    const built = buildPlanFrom({ routines: p.routines, schedule: p.schedule })
    expect(built).not.toBe(null)
    expect(built.schedule.map(s => s.day)).toEqual(p.weekdays)
  })

  it('says equipment first for a plan away from the gym', () => {
    const away = everyAnswer().filter(a => a.equipment !== 'gym').map(a => planFor(a)).find(p => p.planId === 'generated')
    expect(away).toBeTruthy()
    expect(away.why[0]).toBe('equipment')
    expect(away.why.some(w => w.startsWith('gen-split'))).toBe(false)
  }, 60000)

  it('keeps today\'s plan for mobility, for 5x5 and where the kit has nothing for a slot', () => {
    expect(planFor({ ...served, goal: 'mobility' })).toEqual(starterPlanFor({ ...served, goal: 'mobility' }))
    const fives = { ...served, goal: 'strength', experience: 'regular', minutes: 60 }
    expect(planFor(fives).planId).toBe('5x5')
    const bare = planFor(served, { kit: ['body weight'] })
    expect(bare).toEqual(starterPlanFor(served))
  })

  it('caps the days by experience in the generated plan too', () => {
    const p = planFor({ goal: 'muscle', days: 5, minutes: 45, equipment: 'gym', experience: 'never', limits: [] })
    expect(p.planId).toBe('generated')
    expect(p.days).toBe(3)
    expect(p.why).toContain('days-capped')
    if (p.extra && p.extra.days) expect(p.extra.days).toBeLessThanOrEqual(3)
  })

  it('keeps caution and asking first whichever plan it shows', () => {
    for (const limits of [['knees'], ['pregnancy']]) {
      const p = planFor({ ...served, limits })
      expect(p.caution).toBe(true)
      expect(p.why[p.why.length - 1]).toBe('caution')
      expect(p.askFirst).toBe(limits[0] === 'pregnancy')
      expect(p.dose).toEqual({ sets: 2, reps: 12, rest: 90 })
    }
  })

  it('never shows a harder plan than today\'s when a limitation is ticked', () => {
    const weekSets = p => p.schedule.reduce((n, [, key]) => n + p.routines.find(r => r[0] === key)[3].reduce((m, l) => m + l[1], 0), 0)
    for (const a of everyAnswer().filter((_, i) => i % 4 === 0).map(x => ({ ...x, limits: ['back'] }))) {
      const p = planFor(a), today = starterPlanFor(a), label = JSON.stringify(a)
      if (p.planId !== 'generated') continue
      expect(weekSets(p), label).toBeLessThanOrEqual(weekSets(today))
      expect(p.minutes, label).toBeLessThanOrEqual(today.minutes)
    }
  }, 60000)

  it('shows either today\'s plan exactly or a generated one that fits the minutes', () => {
    for (const a of everyAnswer().flatMap(x => [x, { ...x, limits: ['back'] }]).filter((_, i) => i % 9 === 0)) {
      const p = planFor(a), today = starterPlanFor(a), label = JSON.stringify(a)
      if (p.planId !== 'generated') { expect(p, label).toEqual(today); continue }
      expect(p.days, label).toBe(today.days)
      expect(p.caution, label).toBe(today.caution)
      if (today.minutes <= a.minutes + 2) expect(p.minutes, label).toBeLessThanOrEqual(a.minutes + 2)
      else expect(p.minutes, label).toBeLessThanOrEqual(today.minutes)
    }
  }, 60000)
})

describe('draftInputFor (an assistant\'s draft, MCP draft_plan)', () => {
  const f = { goal: 'general', days: 3, minutes: 45, equipment: 'gym', experience: 'some', caution: false }
  it('matches inputFor for answers Find my plan generates for', () => {
    expect(draftInputFor(f)).toEqual(inputFor({ ...f, limits: [] }))
  })
  it('a caution flag gives the gentle dose, as a ticked limitation does', () => {
    expect(draftInputFor({ ...f, caution: true })).toEqual(inputFor({ ...f, limits: ['back'] }))
  })
  it('drafts where Find my plan would hand out 5x5, with the full-body preferences and the trained strength dose', () => {
    const strong = { ...f, goal: 'strength', minutes: 60 }
    expect(inputFor({ ...strong, limits: [] })).toBe(null)
    const input = draftInputFor(strong)
    expect(input.planId).toBe('full-body')
    // some experience is still a beginner's dose; a regular gets the trained strength dose
    expect(input.dose).toEqual({ sets: 3, reps: 8, rest: 120 })
    expect(inputFor({ ...strong, experience: 'regular', limits: [] })).toBe(null)
    expect(draftInputFor({ ...strong, experience: 'regular' }).dose).toEqual({ sets: 4, reps: 6, rest: 150 })
  })
  it('caps the days by experience, as the quiz does', () => {
    expect(draftInputFor({ ...f, days: 5, experience: 'never' }).days).toBe(3)
  })
  it('the gym bucket takes the profile kit, the others their bucket', () => {
    expect(draftInputFor(f, { kit: ['body weight'] }).kit).toEqual(['body weight'])
    expect(draftInputFor({ ...f, equipment: 'bands' }, { kit: ['body weight'] }).kit).toEqual([...BUCKET_KIT.bands])
  })
})

describe('planOptsFor', () => {
  it('reads the active gym profile, the dumbbell switch and the personal targets', () => {
    expect(planOptsFor({})).toEqual({ kit: null, machines: null, targets: null })
    const S = { equipProfiles: [{ id: 'p', name: 'Home', equipment: ['body weight', 'dumbbell', 'barbell'], accV: 3 }], activeEquipId: 'p', equipFilterOn: true, muscleTargets: { calves: [4, 8] } }
    // A version 3 profile with a barbell keeps its dips until saved again (equipment.js ACC_V 4).
    expect(planOptsFor(S)).toMatchObject({ kit: ['body weight', 'dumbbell', 'barbell', 'dip bars'], machines: [] })
    expect(planOptsFor(S).targets.calves).toEqual([4, 8])
    expect(planOptsFor({ ...S, dumbbells: { none: { on: true } } }).kit).toEqual(['body weight', 'barbell', 'dip bars'])
    expect(planOptsFor({ ...S, equipFilterOn: false }).kit).toBe(null)
  })
  it('reads personal targets the way the rest of the app does', () => {
    const S = { muscleTargets: { deltoids: [14, 20], chest: ['12', '20'] } }
    const t = planOptsFor(S).targets
    for (const m of ['side-delts', 'rear-delts', 'chest']) expect(t[m], m).toEqual(targetOf(S, m))
    expect(t.chest).toEqual([12, 20])
    expect(t.calves).toEqual(targetOf({}, 'calves'))
  })
})

describe('the bundle', () => {
  // lib/starter.js is in the first load; planner.js brings the generator and its 1,209-exercise
  // pool, which only Find my plan needs, so starter.js reads the session estimate elsewhere.
  it('keeps the generator out of lib/starter.js', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('./starter.js', import.meta.url), 'utf8')
    expect(src).not.toMatch(/from '\.\/planner\.js'/)
  })
})
