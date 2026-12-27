// The sparkle is the Coach's (1.4.9). It stood for recovery, motion, What's new, the year card and
// a few more besides, so it told nobody anything. A new row that wants one needs its own icon.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ICON_NAMES } from './components/Icon.jsx'
import { RECOVERY_ICON } from './lib/recovery-sessions.js'
import { SEARCH } from './views/settings-pages.js'

// Coach screens, and the lists that name the Coach among others.
const COACH = /(Coach\w*|Assistants)\.jsx$/
const NAMES_COACH = ['src/sheets.jsx', 'src/views/Plan.jsx', 'src/views/Workout.jsx', 'src/views/settings-pages.js', 'src/lib/modules.js', 'src/lib/integrations.js']
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)])

it('only the Coach wears the sparkle', () => {
  const lines = ['src/components', 'src/views', 'src/lib'].flatMap(files).concat('src/sheets.jsx')
    .filter(f => /\.(jsx?|ts)$/.test(f) && !/\.test\./.test(f) && !COACH.test(f) && !f.endsWith('Icon.jsx'))
    .flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => /['"]sparkles['"]/.test(l)).map(l => [f, l]))
  expect(lines.length).toBeGreaterThan(0)
  for (const [f, l] of lines) {
    expect(NAMES_COACH, l).toContain(f)
    expect(l).toMatch(/coach/i)
  }
})

it('every icon a settings row or a recovery session names is drawn', () => {
  for (const e of SEARCH) expect(ICON_NAMES, e.title).toContain(e.icon)
  for (const n of Object.values(RECOVERY_ICON)) expect(ICON_NAMES).toContain(n)
})

it('Customize shows its grip on a phone too; the other lists keep theirs for a mouse', () => {
  const css = readFileSync('src/index.css', 'utf8')
  expect(css).toMatch(/\n\.lay-grip\{display:grid/)
  expect(css).toMatch(/@media \(hover:hover\) and \(pointer:fine\)\{\.reorder-grip\{display:grid\}/)
})
