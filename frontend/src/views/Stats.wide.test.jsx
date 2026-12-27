// @vitest-environment happy-dom
// Stats with Settings → Look & Home → Desktop layout (Beta) on, from xl (1200px) wide: each part's
// cards flow down two columns (desktop.css), and the part's heading, the headline numbers and the
// year's heatmap keep the full width. A browser draws the columns; this checks the rule is only
// there with the setting on and from xl, and that the cards carry the classes it names.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Stats from './Stats.jsx'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('../store/useStore.js', () => ({ useStore: selector => selector({ S: mocks.S }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {},
  WorkoutRow: () => null, bwDeltaColor: () => 'inherit',
}))
vi.mock('../components/LineChart.jsx', () => ({ default: () => null }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const css = readFileSync(resolve(process.cwd(), 'src/desktop.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// The @media block that holds a selector, and the declarations of that selector's rule.
const block = sel => css.split('@media').find(b => b.includes(sel)) || ''
const rule = sel => block(sel).match(new RegExp('(^|[{}])\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}'))?.[2] || ''

const start = Date.now() - 2 * 86400000
const workout = { id: 'w1', d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, name: 'Push',
  entries: [{ id: '0025', target: { id: '0025', sets: 1, reps: 5 }, sets: [{ w: 60, r: 5, done: true }] }] }
let root, host
afterEach(() => { if (root) { act(() => root.unmount()); host.remove(); root = null } })

describe('Stats in two columns on a wide screen', () => {
  it('flows each part into two columns, only with the desktop layout on and from 1200px', () => {
    expect(rule('html.desktop-layout .stats-sect')).toMatch(/column-count:2/)
    expect(block('html.desktop-layout .stats-sect{')).toMatch(/^\s*\(min-width:1200px\) and \(min-height:540px\)/)
    expect(css).not.toMatch(/(^|[},])\s*\.stats-sect\{[^}]*column-count/)
  })

  it('keeps the heading, the headline numbers and the heatmap full width, and a card whole', () => {
    const span = block('.stats-sect-h,')
    expect(span).toMatch(/\.stats-sect-h,html\.desktop-layout \.stats-sect \.kpis,html\.desktop-layout \.stats-sect \.stats-wide\{column-span:all\}/)
    expect(span).toMatch(/\.stats-sect \.arr>\*\{break-inside:avoid\}/)
    // lists go back to one column inside a column (#app .list is two-up from 1000px)
    expect(span).toMatch(/#app \.stats-sect \.list\{display:flex;flex-direction:column\}/)
  })

  it('grows the heatmap squares to fill the full-width card, within 11 to 22px', () => {
    expect(rule('html.desktop-layout .stats-sect .stats-wide')).toMatch(/container-type:inline-size/)
    const hm = rule('html.desktop-layout .stats-wide .hm-wrap')
    expect(hm).toMatch(/--hm:clamp\(11px,calc\(\(100cqi - 30px - 160px\) \/ 53\),22px\)/)
    expect(hm).toMatch(/display:block/)
    expect(rule('html.desktop-layout .stats-wide .hm-grid .hm-c')).toMatch(/width:var\(--hm\);height:var\(--hm\)/)
    // month names stay over their week, and day labels beside their row
    expect(rule('html.desktop-layout .stats-wide .hm-months span')).toMatch(/width:calc\(var\(--hm\) \+ 3px\)/)
    expect(rule('html.desktop-layout .stats-wide .hm-days span')).toMatch(/height:var\(--hm\);line-height:var\(--hm\)/)
    // only inside the setting's xl block, so the phone heatmap and the legend squares keep 11px and 10px
    expect(block('html.desktop-layout .stats-wide .hm-wrap')).toMatch(/^\s*\(min-width:1200px\) and \(min-height:540px\)/)
    expect(css).not.toMatch(/(^|[},])\s*\.stats-wide \.hm/)
  })

  it('the cards carry the classes the rule names', () => {
    mocks.S = { body: 'male', effort: 'none', unit: 'kg', targetW: null, bodyweight: [], routines: [], exWeights: {}, workouts: [workout] }
    host = document.createElement('div'); document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(<Stats />))
    const overview = host.querySelector('#stats-overview')
    expect(overview.querySelector('.kpis')).toBeTruthy()
    expect([...overview.querySelectorAll('.card.stats-wide h2')].map(h => h.textContent)).toEqual(['Activity (last 12 months)'])
  })
})
