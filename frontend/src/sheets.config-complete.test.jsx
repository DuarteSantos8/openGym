// @vitest-environment happy-dom
// Nothing an exercise can be told may lose its control. Every field a slot saves (sheets.jsx
// ExConfig commitDraft) and every setting kept for the exercise everywhere is listed here with a
// slot it applies to and the control that has to be on the sheet for it. A new field belongs in
// the list; the second test fails until it is.
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'

vi.mock('./components/Media.jsx', () => ({ default: () => null, Thumb: () => null }))
import { EXDB } from './lib/exercises.ts'
import { inclineFits, levelFits } from './lib/incline.js'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { _setLangState } from './lib/i18n-core.ts'
import { bindUI } from './components/ui.jsx'

const eq = name => EXDB.find(e => e.eq === name)
const bar = eq('barbell'), bell = eq('dumbbell'), cable = eq('cable'), body = EXDB.find(e => e.eq === 'body weight' && !e.hd && e.bp !== 'cardio')
const tread = EXDB.find(e => inclineFits(e)), bike = EXDB.find(e => levelFits(e))
const plain = { sets: 3, reps: 10, weight: 40, mode: 'reps' }
const field = label => h => [...h.querySelectorAll('.stp-l')].some(l => l.textContent === label)
const row = title => h => [...h.querySelectorAll('.lrow-t')].some(l => l.textContent === title)
const css = sel => h => !!h.querySelector(sel)
const cell = end => h => [...h.querySelectorAll('.cfg-pyr [aria-label]')].some(e => e.getAttribute('aria-label').endsWith(end))
const button = name => h => [...h.querySelectorAll('button')].some(b => b.textContent.trim() === name)

// field(s): [exercise, slot, control]
const FIELDS = {
  mode: [bar, plain, css('.seg-range')], sets: [bar, plain, field('Sets')], reps: [bar, plain, field('Reps')], weight: [bar, plain, field('Weight (kg)')],
  repsMin: [bar, { ...plain, prog: 'double' }, field('At least')], repsMax: [body, { ...plain, weight: 0 }, field('Top of the range')],
  setsMax: [bar, { ...plain, prog: 'triple' }, field('Sets up to')], sec: [bar, { ...plain, mode: 'time' }, field('Seconds')], m: [bar, { ...plain, mode: 'distance' }, field('Metres')],
  min: [tread, { sets: 1, min: 20, speed: 8 }, field('Minutes')], speed: [tread, { sets: 1, min: 20, speed: 8 }, field('Speed (km/h)')],
  incline: [tread, { sets: 1, min: 20, speed: 8 }, field('Incline (%)')], level: [bike, { sets: 1, min: 20, speed: 8 }, field('Level')],
  bodyweight: [bar, plain, row('Bodyweight')], dbLoad: [bell, plain, button('Each')], bands: [eq('band'), plain, css('.plan .chip, .chip.band')],
  side: [bar, plain, row('Per side')], tempo: [bar, plain, row('Tempo')], repHold: [bar, plain, field('Hold each rep (s)')], autoHold: [bar, { ...plain, mode: 'time' }, row('Holds start by themselves')],
  note: [bar, plain, css('textarea')], subs: [bar, plain, row('Backups')], subCfg: [bar, plain, row('Backups')],
  prog: [bar, plain, row('Rule')], inc: [bar, plain, field('Step (kg)')], deloadFactor: [bar, plain, field('Deload 1RM (%)')], restMin: [bar, { ...plain, prog: 'density' }, field('Rest down to (s)')],
  tm: [bar, { ...plain, prog: 'wendler' }, field('Training max (kg)')], tmU: [bar, { ...plain, prog: 'wendler' }, field('Training max (kg)')], tmInc: [bar, { ...plain, prog: 'wendler' }, field('Add each cycle (kg)')],
  accPct: [bar, { ...plain, prog: 'accumulation' }, field('Light (% of TM)')], intSets: [bar, { ...plain, prog: 'accumulation' }, field('Heavy sets')], intReps: [bar, { ...plain, prog: 'accumulation' }, field('Heavy reps')],
  intPct: [bar, { ...plain, prog: 'accumulation' }, field('Heavy (% of TM)')], intWins: [bar, { ...plain, prog: 'accumulation' }, field('Heavy sessions')],
  pyramid: [bar, plain, css('[data-shape="pyramid"]')], pyramidRest: [bar, { ...plain, pyramid: [10, 8] }, cell(': Rest')], pyramidWeight: [bar, { ...plain, pyramid: [10, 8] }, cell(': Weight (kg)')],
  intensifier: [bar, plain, h => ['dropset', 'restpause', 'cluster'].every(k => h.querySelector(`[data-shape="${k}"]`))],
  lastToFailure: [bar, plain, css('.failure-chips')], failureSets: [bar, plain, css('.failure-chips')],
  backoff: [bar, plain, css('[data-shape="backoff"]')], backoffPct: [bar, { ...plain, backoff: true, backoffPct: 85 }, field('Lighter by (%)')], backoffReps: [bar, { ...plain, backoff: true, backoffPct: 85 }, css('.cfg-block + .cfg-block .stp-w:nth-child(2)')],
  warmup: [bar, plain, row('Warm-ups')], warmupRows: [bar, { ...plain, warmup: 'own', warmupRows: [{ wp: 50, r: 8 }] }, field('Warm-up 1')], warmupSets: [bar, { ...plain, warmupSets: 2 }, field('Warm-up sets')],
  restSec: [bar, plain, row('Rest for this exercise')], restOff: [bar, plain, row('Rest for this exercise')], nextRestSec: [bar, plain, row('Rest before the next exercise')], nextRestOff: [bar, plain, row('Rest before the next exercise')],
  warmupRestSec: [bar, { ...plain, warmup: 'auto' }, row('Rest between warm-ups')], warmupRestOff: [bar, { ...plain, warmup: 'auto' }, row('Rest between warm-ups')],
  sideRestSec: [bar, { ...plain, side: true }, row('Rest between sides')], sideRestOff: [bar, { ...plain, side: true }, row('Rest between sides')],
}
// What is asked inside another control: how a drop set drops, what a rest-pause adds.
const INSIDE = {
  'drop set: every set or the last': [bar, { ...plain, intensifier: { type: 'dropset', count: 1, pct: 20 } }, css('.seg-drops')],
  'drop set: drops': [bar, { ...plain, intensifier: { type: 'dropset', count: 1, pct: 20 } }, field('Drops')], 'drop set: percent': [bar, { ...plain, intensifier: { type: 'dropset', count: 1, pct: 20 } }, field('Weight drop (%)')],
  'rest-pause: reps': [bar, { ...plain, intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } }, field('Rest-pause reps')], 'rest-pause: rest': [bar, { ...plain, intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } }, field('Rest (s)')],
  'rest-pause: one long set or the last': [bar, { ...plain, intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } }, css('.seg-drops')],
  'hold: a time range': [bar, { sets: 3, sec: 40, weight: 10, mode: 'time', prog: 'timeDouble' }, h => field('Seconds from')(h) && field('Seconds up to')(h)],
  'a rep range without a rule': [bar, { ...plain, prog: 'off' }, button('Add a rep range')], 'taking it out': [bar, { ...plain, prog: 'off', repsMin: 8 }, button('Remove the rep range')],
  'cluster: size': [bar, { ...plain, intensifier: { type: 'cluster', size: 3, restSec: 20 } }, field('Reps per mini-set')],
  'back-off by the step or by percent': [bar, { ...plain, backoff: true, backoffPct: 85 }, row('Back-off weight')],
  'added weight': [body, { ...plain, weight: 0 }, field('Added (kg)')], 'pyramid: as many as possible': [bar, { ...plain, pyramid: [10, 8] }, cell(': Max')], 'pyramid: presets': [bar, { ...plain, pyramid: [10, 8] }, css('.cfg-plan .chips .chip')],
  'pyramid: add and remove': [bar, { ...plain, pyramid: [10, 8] }, h => button('Add set')(h) && cell(': Remove set')(h)],
  'which warm-ups': [bar, { ...plain, warmup: 'auto' }, row('Warm-up sets')],
}
// Kept for the exercise in every routine.
const EVERYWHERE = {
  'weight unit': [bar, plain, row('Weight unit')], 'log with bands': [bar, plain, row('Log with bands')], 'no bar': [bar, plain, row('No bar')], 'bar weight': [bar, plain, field('Bar (kg)')], 'your bars': [bar, plain, row('Your bars')],
  'weight stack': [cable, plain, h => [...h.querySelectorAll('h4')].some(x => x.textContent === 'Weight stack')], favourite: [bar, plain, css('.cfg-head > button:last-child')],
}

const mounted = []
function open([ex, cfg]) {
  exConfigSheet(ex, cfg, () => {}, () => {}, null, null, () => {}, undefined, { backups: true })
  const host = document.createElement('div'), root = createRoot(host), sheet = useUI.getState().sheets.at(-1)
  document.body.appendChild(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => {})))
  // Folded parts that are only drawn once opened.
  act(() => [...host.querySelectorAll('button')].filter(b => b.textContent.trim() === 'More options').forEach(b => b.click()))
  return host
}
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; _setLangState('en', null, null, null); bindUI(useUI); useUI.setState({ sheets: [] }); useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } })) })
afterEach(() => { act(() => mounted.splice(0).forEach(r => r.unmount())); document.body.innerHTML = '' })

describe('an exercise’s settings are all there', () => {
  it.each(Object.entries({ ...FIELDS, ...INSIDE, ...EVERYWHERE }))('%s', (_name, spec) => {
    expect(spec[2](open(spec))).toBe(true)
  })

  it('replace, remove and the way it is done', () => {
    const host = open([bar, plain])
    for (const name of ['Replace exercise', 'Remove from routine', 'Save']) expect(button(name)(host), name).toBe(true)
    expect(host.querySelector('.cfg-stage .cfg-how')).not.toBeNull()
  })

  it('knows every field the sheet saves', () => {
    const src = readFileSync(resolve(__dirname, 'sheets.jsx'), 'utf8')
    const save = src.slice(src.indexOf('  const draftCfg = () => {'), src.indexOf('  // The latest draft\'s save'))
    expect(save.length).toBeGreaterThan(2000)
    // `out.x = …`, `prog.x = …`, `flags.x = …` and the keys of the object literals it spreads together.
    const names = new Set([...save.matchAll(/\b(?:out|prog|flags)\.(\w+) = /g)].map(m => m[1]))
    for (const m of save.matchAll(/\? \{ (\w+)(?:: [^{}]+)? \}/g)) names.add(m[1])
    expect(names.size).toBeGreaterThan(20)
    expect([...names].filter(n => !(n in FIELDS))).toEqual([])
  })
})
