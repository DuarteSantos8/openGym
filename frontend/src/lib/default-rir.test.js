import { expect, it } from 'vitest'
import { proposedRir } from './default-rir.js'

const profile = { effort: 'rir' }
const entry = { target: { mode: 'reps' } }
const set = { done: false, w: 80, r: 8 }
it('proposes RIR 0 for an open work set without mutating it', () => {
  expect(proposedRir(profile, entry, set)).toBe(0)
  expect(set.rir).toBeUndefined()
})
it('keeps explicit ratings and leaves disabled, completed and unsuitable sets alone', () => {
  for (const [state, en, row] of [
    [{ ...profile, defaultRir: false }, entry, set],
    [{ effort: 'rpe' }, entry, set],
    [{ effort: 'none' }, entry, set],
    [profile, entry, { ...set, rir: 2 }],
    [profile, entry, { ...set, rpe: 8 }],
    [profile, entry, { ...set, done: true }],
    [profile, entry, { ...set, warmup: true }],
    [profile, { target: { mode: 'time' } }, { done: true, sec: 30 }],
    [profile, { target: { mode: 'cardio' } }, { done: true, min: 20 }],
  ]) expect(proposedRir(state, en, row)).toBeNull()
})
