// Settings > Live widget > Per exercise type: five kinds in one segmented control. In Danish
// "Kondition" and "Bæreøvelser" ran out of their segments and into each other at 390px (QA 1.4.5),
// and "Strength" broke in two at 320px with the largest text. The row scrolls sideways instead.
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = f => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

it('the kinds are a scrolling segment row and no name is broken', () => {
  expect(read('components/LiveWidgetSettings.jsx')).toMatch(/<Segmented className="gl-kinds seg-scroll"/)
  const css = read('index.css')
  expect(css).toMatch(/\.seg\.seg-scroll>button\{flex:1 0 auto;[^}]*white-space:nowrap/)
  expect(css).not.toMatch(/\.gl-kinds[^{]*\{[^}]*(hyphens|overflow-wrap)/)
})
