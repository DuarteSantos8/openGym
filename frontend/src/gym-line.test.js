import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// 'Filter by "{0}"' carries the gym's name in a button that could neither shrink nor wrap: with a
// long name it ran off a phone's screen. The line is on the Library, By muscle and the picker.
describe('the line that says which gym filters the exercises', () => {
  const read = f => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')
  it('wraps, and keeps a long gym name inside the screen', () => {
    const css = read('index.css')
    expect(css).toMatch(/\.gym-line\{flex-wrap:wrap\}/)
    expect(css).toMatch(/\.gym-line \.chip\{max-width:100%;overflow-wrap:anywhere\}/)
  })
  it('does the same for "Copy from" another gym', () => {
    const css = read('index.css')
    expect(css).toMatch(/\.gym-of-list\{flex-wrap:wrap\}/)
    expect(css).toMatch(/\.gym-of-list>\*\{max-width:100%;overflow-wrap:anywhere\}/)
    expect(read('sheets.jsx')).toContain('className="row between gym-of-list"')
  })
  it.each(['views/Library.jsx', 'components/MuscleExplorer.jsx', 'sheets.jsx'])('is that line in %s', f => {
    expect(read(f)).toMatch(/gym-line"[^\n]*\n[^\n]*\n\s*<span>\{showAll \? t\('Showing all equipment'\)/)
  })
})
