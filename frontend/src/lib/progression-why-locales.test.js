// The progression line's reasons (`why: ['Stuck for {0} sessions. …', …]` in progression.ts and
// training-max.ts, which builds the 5/3/1 and accumulation / intensification lines) reach
// t() as a variable, so check-source-strings.mjs, which collects only t('literal'), cannot see
// them: two of them rendered in English in every language until this test. Every such reason
// must be in every locale pack.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const src = ['./progression.ts', './training-max.ts'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n')
// A reason is the first string of an array literal that also holds a placeholder value: ['…', x]
const reasons = [...new Set([...src.matchAll(/\[\s*'([^'\n]*\{0\}[^'\n]*)'\s*,/g)].map(m => m[1]))]

describe('progression reasons', () => {
  it('are found in progression.ts and training-max.ts', () => {
    expect(reasons.length).toBeGreaterThan(5)
    expect(reasons).toContain('Stuck for {0} sessions. Deload to {1} {2}.')
    expect(reasons).toContain('New 5/3/1 cycle: training max up {0} {1} to {2} {1}.')
    expect(reasons).toContain('Intensification: {0} reps at {1} {2} ({3} of {4} good sessions).')
  })
  const dir = new URL('../locales/', import.meta.url)
  for (const file of readdirSync(dir).filter(f => f.endsWith('.js'))) {
    it(`are all translated in ${file}`, async () => {
      const pack = (await import(new URL(file, dir).href)).default
      expect(reasons.filter(k => !(k in pack))).toEqual([])
    })
  }
})
