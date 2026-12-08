// Every catalogue exercise has a rank standard, or says why it has none (docs/SOCIAL.md), and the
// generated table api/social/exercise-specs.js is what classify.js says today with the app's own
// muscles. When this fails: node scripts/social/build-rank-specs.mjs
import { describe, it, expect } from 'vitest'
import { CATALOGUE } from './exercises.js'
import { musclesOf, MUSCLES } from './muscles.js'
import { classify, WHY_NONE } from '../../../api/social/classify.js'
import { encodeSpec, decodeSpec } from '../../../api/social/spec-code.js'
import { SPECS } from '../../../api/social/exercise-specs.js'
import { SOURCED, ENDURANCE } from '../../../api/social/standards.js'

const topOf = m => Object.entries(m).sort((a, b) => b[1] - a[1] || MUSCLES.indexOf(a[0]) - MUSCLES.indexOf(b[0]))[0]?.[0] || null

describe('rank standards for the catalogue', () => {
  it('the generated table is current', () => {
    const drawn = ex => Object.fromEntries(Object.entries(musclesOf(ex)).filter(([k]) => MUSCLES.includes(k)))
    const stale = CATALOGUE.filter(ex => SPECS[ex.id] !== encodeSpec(classify(ex, topOf(drawn(ex))), drawn(ex))).map(ex => ex.id)
    expect(stale.slice(0, 5)).toEqual([])
    expect(Object.keys(SPECS).length).toBe(CATALOGUE.length)
  })
  it('every exercise has a standard that exists, or a reason it has none', () => {
    for (const ex of CATALOGUE) {
      const s = decodeSpec(SPECS[ex.id])
      if (s.none) { expect(WHY_NONE[s.none], ex.id).toBeTruthy(); continue }
      expect(SOURCED[s.std] || ENDURANCE[s.std], ex.id + ' ' + s.std).toBeTruthy()
      expect(s.k, ex.id).toBeGreaterThan(0)
      expect(['s', 'd', 'e', 'g'], ex.id).toContain(s.conf)
      for (const m of Object.keys(s.muscles)) expect(MUSCLES, ex.id).toContain(m)
    }
  })
  it('the big lifts are graded on their own Strength Level tables', () => {
    const std = id => decodeSpec(SPECS[id])
    expect(std('0025')).toMatchObject({ std: 'bench-press', k: 1, conf: 's' }) // barbell bench press
    expect(std('0043')).toMatchObject({ std: 'squat', conf: 's' })
    expect(std('0032')).toMatchObject({ std: 'deadlift', conf: 's' })
    expect(std('0652')).toMatchObject({ std: 'pull-ups', share: 1, conf: 's' })
    expect(std('0289')).toMatchObject({ std: 'dumbbell-bench-press', conf: 's' })
  })
  it('leverage machines are lifts, not front or back lever holds', () => {
    const std = id => decodeSpec(SPECS[id])
    expect(std('0585')).toMatchObject({ std: 'leg-extension', conf: 's' }) // lever leg extension
    expect(std('0577')).toMatchObject({ std: 'chest-press', conf: 's' }) // lever chest press
    expect(std('0599')).toMatchObject({ std: 'seated-leg-curl', conf: 's' }) // lever seated leg curl
    expect(std('4362')).toMatchObject({ std: 'squat' }) // barbell squat 2 sec hold, a paused squat
    const machines = CATALOGUE.filter(ex => /^lever /.test(ex.name || ex.n || '') && !/isometric|hold/.test(ex.name || ex.n || '') && decodeSpec(SPECS[ex.id]).none === 'hold')
    expect(machines.map(ex => ex.id)).toEqual([])
  })
  it('most of the catalogue is ranked, and stretches are not (a hang held as a stretch still is)', () => {
    const ranked = CATALOGUE.filter(ex => !decodeSpec(SPECS[ex.id]).none)
    expect(ranked.length / CATALOGUE.length).toBeGreaterThan(0.65)
    const stretches = CATALOGUE.filter(ex => ex.cat === 'stretching')
    expect(stretches.every(ex => { const s = decodeSpec(SPECS[ex.id]); return s.none || ['dead-hang', 'plank', 'wall-sit'].includes(s.std) })).toBe(true)
  })
})
