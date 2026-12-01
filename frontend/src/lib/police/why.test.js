import { describe, it, expect } from 'vitest'
import { whyFor, STANDARDS_SOURCE } from './why.js'

describe('whyFor', () => {
  it('names what each kind of run does for the test, with its source', () => {
    expect(whyFor({ kind: 'run', run: { cat: 'vo2' } })).toMatchObject({ line: expect.stringMatching(/VO2 max/), source: expect.stringMatching(/^Helgerud/) })
    expect(whyFor({ kind: 'run', run: { cat: 'beep' } }).source).toMatch(/^Léger/)
    expect(whyFor({ kind: 'run', run: { cat: 'tempo' } }).line).toMatch(/fade/)
    expect(whyFor({ kind: 'run', run: { cat: 'base' } }).source).toMatch(/^Seiler/)
  })
  it('a walk or a recovery run needs no paper; a rest day needs no case at all', () => {
    expect(whyFor({ kind: 'walk', run: { cat: 'walk' } })).toMatchObject({ source: null })
    expect(whyFor({ kind: 'run', run: { cat: 'recovery' } }).source).toBeNull()
    expect(whyFor({ kind: 'rest' })).toBeNull()
  })
  it('gym days, the first session and test week have their own reasons', () => {
    expect(whyFor({ kind: 'gym' }).source).toMatch(/^Lauersen/)
    expect(whyFor({ kind: 'first' }).source).toMatch(/Tiny Habits/)
    expect(whyFor({ kind: 'gym', testWeek: true }).source).toMatch(/^Bosquet/)
  })
  it('says the standards are the published ones and that BadgeFit is not the police', () => {
    expect(STANDARDS_SOURCE).toMatch(/Not affiliated/)
  })
})
