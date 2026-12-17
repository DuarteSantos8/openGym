/* The server's copies of three tiny reading rules, pinned against the frontend's originals.
 *
 * api/coach/payload.js re-implements modeOf, isBw and isPerSide because the api container has
 * no build step in common with the frontend and does not copy frontend/ into its image. That
 * trade-off is fine; what is not fine is the copy drifting, which is exactly what happened
 * when v1.2.4 taught the app about bodyweight work and per-side reps: the server kept reading
 * every set as a loaded rep set, so a push-up progression that was working would have looked
 * like a stalled bench press with the weight left at zero.
 *
 * This test only runs under vitest, which can load both runtimes. It compares behaviour over a
 * table of configs rather than comparing source, so the two are free to be written differently
 * as long as they answer the same.
 */
import { describe, it, expect } from 'vitest'
import { modeOf as uiModeOf, isBw as uiIsBw, isPerSide as uiIsPerSide } from './history.ts'
import { modeOf as srvModeOf, isBw as srvIsBw, isPerSide as srvIsPerSide } from '../../../api/coach/core/payload.js'
import { exOr } from './exercises.ts'
import { recordPhaseOf as uiRecordPhaseOf, RECORD_PHASE_GAP_MS as UI_GAP } from './record-period.js'
import { recordPhaseOf as srvRecordPhaseOf, RECORD_PHASE_GAP_MS as SRV_GAP } from '../../../api/coach/core/record-phase.js'

// Real ids from the catalogue, so `eq`/`bp` are whatever the dataset actually says rather than
// whatever this test assumed. 0001 is a bodyweight sit-up; the others are looked up the same way.
const IDS = ['0001', '0025', '0043', 'no-such-exercise']

const CONFIGS = [
  {},
  { mode: 'reps' },
  { mode: 'time' },
  { mode: 'cardio' },
  { mode: 'nonsense' },
  { mode: '' },
  { bodyweight: true },
  { bodyweight: false },
  { bodyweight: true, mode: 'time' },
  { side: true },
  { side: false },
  { side: true, bodyweight: true, mode: 'reps' },
  { reps: 8, sets: 3 },
  { repsMax: 20, reps: 12 }
]

describe('server/client reading rules agree', () => {
  for (const id of IDS) {
    const ex = exOr(id)
    for (const base of CONFIGS) {
      const cfg = { ...base, id }
      const label = `${id} ${JSON.stringify(base)}`

      it(`modeOf — ${label}`, () => {
        expect(srvModeOf(cfg, ex)).toBe(uiModeOf(cfg))
      })

      it(`isBw — ${label}`, () => {
        expect(srvIsBw(cfg, ex)).toBe(uiIsBw(cfg))
      })

      it(`isPerSide — ${label}`, () => {
        expect(srvIsPerSide(cfg)).toBe(uiIsPerSide(cfg))
      })
    }
  }

  it('an explicit flag beats the catalogue, on both sides', () => {
    const bodyweightEx = exOr('0001')
    expect(uiIsBw({ id: '0001' })).toBe(true)
    expect(srvIsBw({ id: '0001' }, bodyweightEx)).toBe(true)
    // A dip done with a belt turns it off; the server must agree, or it keeps reading the
    // added load as no load.
    expect(uiIsBw({ id: '0001', bodyweight: false })).toBe(false)
    expect(srvIsBw({ id: '0001', bodyweight: false }, bodyweightEx)).toBe(false)
  })
})

// #311: the validator keeps a routine glyph only when it is one a routine can hold (or a legacy
// emoji), and the payload sends the plan's icons through the same filter. A glyph the app shows
// and the server does not know would be reset by every plan.
import { GLYPHS, KNOWN_GLYPHS, glyphOf } from './glyphs.js'
import { ICON_NAMES } from '../components/Icon.jsx'
import { ROUTINE_GLYPHS, LEGACY_ROUTINE_GLYPHS, glyphStr } from '../../../api/coach/core/glyphs.js'

describe('routine glyphs', () => {
  it('the server offers exactly the glyphs the picker offers, each a real icon', () => {
    expect([...ROUTINE_GLYPHS].sort()).toEqual([...GLYPHS].sort())
    ROUTINE_GLYPHS.forEach(g => expect(ICON_NAMES).toContain(g))
  })
  it('the server keeps every icon key a routine can hold, and the app shows each as itself', () => {
    expect([...ROUTINE_GLYPHS, ...LEGACY_ROUTINE_GLYPHS].sort()).toEqual([...KNOWN_GLYPHS].sort())
    KNOWN_GLYPHS.forEach(g => {
      expect(glyphStr(g)).toBe(g)
      expect(glyphOf(g)).toBe(g)
    })
  })
})

import { gymSplitView, contextOf as uiContextOf, isGymSplit as uiIsGymSplit, currentGymId as uiCurrentGymId } from './gym-split.js'
import { splitKeeper, contextOf as srvContextOf, isGymSplit as srvIsGymSplit, currentGymId as srvCurrentGymId } from '../../../api/coach/core/gym-split.js'

// The gym split rules, pinned: the server's splitKeeper keeps exactly the entries gymSplitView does.
describe('gym split reading rules agree', () => {
  const sets = [{ w: 10, r: 8, done: true }]
  const en = (id, brand) => ({ id, sets, ...(brand ? { brand } : {}) })
  const wk = (d, gym, ...entries) => ({ id: d, d, ...(gym ? { gym: { id: gym, name: gym } } : {}), entries })
  const workouts = [
    wk('2025-01-01', null, en('a'), en('b')),
    wk('2025-02-01', 'g1', en('a'), en('b', 'Life Fitness')),
    wk('2025-03-01', 'g2', en('a', 'life  fitness'), en('b')),
    wk('2025-04-01', 'g2', en('a'), en('c', 'Technogym')),
    wk('2025-05-01', 'g3', en('a', 'Matrix'), en('b'))
  ]
  const states = [
    { activeEquipId: 'g1' }, { activeEquipId: 'g2' }, { activeEquipId: 'g3' }, { activeEquipId: 'g9' }, {},
    { activeEquipId: 'g1', active: { gym: { id: 'g2' } } },
    { activeEquipId: 'g1', active: { gym: {} } },
    { activeEquipId: 'g3', exGym: { a: { split: true, brands: { g3: 'Matrix', g1: 'Life Fitness' } } } }
  ].map(s => ({ ...s, exGym: { ...(s.exGym || {}), a: s.exGym?.a || { split: true }, b: { split: true, brands: { g2: 'LIFE FITNESS' } }, c: { split: false } } }))

  states.forEach((base, i) => {
    it(`same entries kept, state ${i}`, () => {
      const S = { ...base, workouts }
      const keep = splitKeeper(S)
      for (const id of ['a', 'b', 'c', 'zz']) {
        expect(srvIsGymSplit(S, id)).toBe(uiIsGymSplit(S, id))
        expect(srvContextOf(S, id)).toEqual(uiContextOf(S, id))
        const ui = gymSplitView(S, id).workouts.map(w => w.entries.filter(e => e.id === id).length)
        const srv = workouts.map(w => w.entries.filter(e => e.id === id && keep(w, e)).length)
        expect(srv).toEqual(ui)
      }
      expect(srvCurrentGymId(S)).toBe(uiCurrentGymId(S))
    })
  })
  it('nothing split: no keeper', () => {
    expect(splitKeeper({ workouts, exGym: { a: { split: false } } })).toBeNull()
    expect(splitKeeper({ workouts })).toBeNull()
  })
})

describe('record phase reading rules agree (#78)', () => {
  const DAY = 86400000
  const W = 7 * DAY
  it('the gap is the same 26 weeks on both sides', () => {
    expect(SRV_GAP).toBe(UI_GAP)
    expect(UI_GAP).toBe(26 * W)
  })
  const cases = [
    [[], undefined],
    [[0], undefined],
    [[0, 25 * W], undefined],
    [[0, 26 * W], undefined],
    [[0, 26 * W, 26 * W + DAY], undefined],
    [[0, 10 * W, 40 * W, 41 * W], undefined],
    [[0, 26 * W, 60 * W], 60 * W],
    [[0, 26 * W, 60 * W], 26 * W],
    [[0, 26 * W, 60 * W], 25 * W],
    [[0, 26 * W - 1], 26 * W - 1 + 10 * DAY],
    [[5 * W, 0, 40 * W, 100 * W], 120 * W],
    [[0, Number.NaN, 30 * W], 31 * W],
  ]
  cases.forEach(([times, at], i) => {
    it(`phase of case ${i}`, () => {
      expect(srvRecordPhaseOf(times, at ?? Infinity)).toEqual(uiRecordPhaseOf(times, at))
    })
  })
})
