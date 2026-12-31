import { readdirSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { policyFor, profileRule, nextPrescription } from './progression.ts'
import { EXDB, isAssisted } from './exercises.ts'

// A plainly loaded lift, as in progression.test.js.
const LIFT = EXDB.find(e => e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp) && !['body weight', 'band', 'resistance band'].includes(e.eq) && !isAssisted(e.id)).id
const clean = progDefault => ({
  unit: 'kg', ...(progDefault ? { progDefault } : {}),
  workouts: [{ d: '2026-01-01', entries: [{ id: LIFT, target: { sets: 3, reps: 5, weight: 60 }, sets: [5, 5, 5].map(r => ({ w: 60, r, done: true })) }] }],
})
const cfg = { id: LIFT, sets: 3, reps: 5, weight: 60 }

describe('the profile’s default progression rule', () => {
  it('is linear when the profile has none, or an unknown one', () => {
    expect(profileRule({})).toBe('linear')
    expect(profileRule(null)).toBe('linear')
    expect(profileRule({ progDefault: 'time' })).toBe('linear')
    expect(profileRule({ progDefault: 'off' })).toBe('off')
    expect(profileRule({ progDefault: 'double' })).toBe('double')
  })

  it('applies to a reps exercise only when neither it nor its routine sets a rule', () => {
    expect(policyFor(cfg, {}, 'reps', 'off')).toBe('off')
    expect(policyFor(cfg, {}, 'reps')).toBe('linear')
    expect(policyFor(cfg, { prog: 'linear' }, 'reps', 'off')).toBe('linear')
    expect(policyFor({ ...cfg, prog: 'double' }, {}, 'reps', 'off')).toBe('double')
    expect(policyFor({ id: LIFT, mode: 'time', sec: 30 }, {}, 'time', 'linear')).toBe('off')
  })

  it('decides the next session: Off keeps the weight, the default still adds a step', () => {
    expect(nextPrescription(clean('off'), cfg, {})).toMatchObject({ kind: 'off' })
    expect(nextPrescription(clean(), cfg, {})).toMatchObject({ kind: 'up', weight: 62.5 })
    expect(nextPrescription(clean('off'), cfg, { prog: 'linear' })).toMatchObject({ kind: 'up', weight: 62.5 })
  })
})

// QA 1.4.8: "Nothing logged yet" stood under "Best: 45 kg" after a day edited to other numbers.
describe('the reason for a first session', () => {
  const day = extra => ({ unit: 'kg', workouts: [{ d: '2026-01-01', entries: [{ id: LIFT, sets: [{ w: 45, r: 5, done: true }], ...extra }] }] })
  it('says so when only edited days were trained', () => {
    const p = nextPrescription(day({ dayEdit: { apart: true } }), cfg, {})
    expect(p).toMatchObject({ kind: 'first', why: ['Only trained on edited days so far, so this session sets the baseline.'] })
    expect(p.weight).toBeUndefined()
  })
  it('stays "nothing logged" without history, or with one kept out of progression', () => {
    const none = ['Nothing logged yet, so this session sets the baseline.']
    expect(nextPrescription({ unit: 'kg', workouts: [] }, cfg, {}).why).toEqual(none)
    expect(nextPrescription(day({ dayEdit: { apart: true }, noProg: true }), cfg, {}).why).toEqual(none)
  })
  it('is translated in every pack', async () => {
    for (const f of readdirSync(new URL('../locales/', import.meta.url)).filter(f => f.endsWith('.js'))) {
      const pack = (await import(new URL('../locales/' + f, import.meta.url).href)).default
      expect(pack['Only trained on edited days so far, so this session sets the baseline.'], f).toBeTruthy()
    }
  })
})
