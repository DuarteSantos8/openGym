// @vitest-environment happy-dom
/* An exercise's settings under any fingers (fast-check): open a slot of any kind, tap whatever is
 * there in any order, save. Whatever the way there, nothing throws, nothing on screen reads
 * "undefined" or NaN, the picture has a bar for every set, the plan that was saved is one the
 * workout can open with, and opening and saving it again changes nothing.
 * PROPERTY_RUNS sets how many walks there are.
 * A failure prints its seed and path; put them in `fc.assert`'s options to walk it again.
 */
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import fc from 'fast-check'

vi.mock('./components/Media.jsx', () => ({ default: () => null, Thumb: () => null }))
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { buildSessionEntry } from './lib/session-start.js'
import { exLine } from './lib/history.ts'
import { _setLangState } from './lib/i18n-core.ts'
import { bindUI } from './components/ui.jsx'

const of = (what, f) => { const e = EXDB.find(f); if (!e) throw new Error('no exercise: ' + what); return e }
// One of every kind the settings treat differently.
const KINDS = [
  of('barbell', e => e.eq === 'barbell'), of('dumbbell', e => e.eq === 'dumbbell'), of('cable', e => e.eq === 'cable'),
  of('machine', e => e.eq === 'leverage machine'), of('smith', e => e.eq === 'smith machine'), of('sled', e => e.eq === 'sled machine'),
  of('bodyweight', e => e.eq === 'body weight' && !e.hd && e.bp !== 'cardio'), of('weighted', e => e.eq === 'weighted'), of('assisted', e => e.eq === 'assisted'),
  of('band', e => e.eq === 'band'), of('hold', e => e.hd), of('cardio', e => e.bp === 'cardio'), of('kettlebell', e => e.eq === 'kettlebell'),
]
const START = [
  null, { sets: 3, reps: 10, weight: 80, mode: 'reps' }, { sets: 1, reps: 1, weight: 0, mode: 'reps' },
  { sets: 4, reps: 12, repsMin: 8, weight: 60, mode: 'reps', prog: 'double', side: true },
  { sets: 3, reps: 5, weight: 100, mode: 'reps', backoff: true, warmup: 'auto', lastToFailure: true },
  { sets: 3, reps: 10, mode: 'reps', pyramid: [12, 8, 'max'], pyramidWeight: [60, 80, 0] },
  { sets: 3, reps: 5, weight: 60, mode: 'reps', prog: 'wendler', tm: 100, tmU: 'kg' },
  { sets: 3, sec: 45, mode: 'time', side: true }, { sets: 2, m: 30, weight: 32, mode: 'distance' },
]
// Leaves the sheet, or belongs to the exercise everywhere and has tests of its own.
const SKIP = '.cfg-save,.cfg-thumb,.fav,[data-skip],.btn.danger'
const mounted = []
function open(ex, cfg) {
  const saved = []
  exConfigSheet(ex, cfg, v => saved.push(v))
  const host = document.createElement('div'), root = createRoot(host)
  const sheet = useUI.getState().sheets.at(-1)
  document.body.appendChild(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => {})))
  return { host, saved, save: () => { act(() => host.querySelector('.cfg-save').click()); return saved.at(-1) } }
}
const fresh = () => { act(() => mounted.splice(0).forEach(r => r.unmount())); document.body.innerHTML = ''; useUI.setState({ sheets: [], toastMsg: '', toastAction: null }) }

beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; _setLangState('en', null, null, null); bindUI(useUI) })
afterEach(fresh)

it('any walk through the settings ends in a plan that holds', async () => {
  const base = structuredClone(useStore.getState().S)
  await fc.assert(fc.asyncProperty(
    fc.constantFrom(...KINDS), fc.constantFrom(...START), fc.constantFrom('kg', 'lb'), fc.array(fc.nat(), { minLength: 1, maxLength: 14 }),
    async (ex, start, unit, taps) => {
      fresh()
      // A breath between walks: what the last one left is only freed once its timers have run.
      await new Promise(done => setTimeout(done))
      useStore.setState({ S: { ...structuredClone(base), unit } })
      const { host, save } = open(ex, start && structuredClone(start))
      for (const n of taps) {
        const all = [...host.querySelectorAll('button')].filter(b => !b.disabled && !b.matches(SKIP))
        act(() => all[n % all.length].click())
        const words = host.querySelector('.cfg').textContent
        if (/undefined|NaN|\[object/.test(words + host.querySelector('.setchart').outerHTML)) throw new Error('broken words after: ' + (all[n % all.length].getAttribute('aria-label') || all[n % all.length].textContent))
        expect(host.querySelectorAll('[data-bar]').length).toBeGreaterThan(0)
      }
      if (host.querySelector('.cfg-save').disabled) return
      const plan = save()
      expect(plan.sets).toBeGreaterThan(0)
      expect(exLine({ ...plan, id: ex.id }, unit)).not.toMatch(/undefined|NaN/)
      const S = useStore.getState().S
      expect(buildSessionEntry(S, ex.id, { ...plan, id: ex.id }, null, null).sets.length).toBeGreaterThan(0)
      const again = open(ex, structuredClone(plan)).save()
      expect(again).toEqual(plan)
    }), { numRuns: Number(process.env.PROPERTY_RUNS) || 120 })
}, 120000)
