// @vitest-environment happy-dom
// Bold and links inside a tinted note keep the note's colour (.note-b is --label, .note-a is --acc-ink elsewhere).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = f => readFileSync(resolve(process.cwd(), 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// Every `a,b{color:inherit}` rule's selectors that name the class (other rules may share the list).
const sel = (src, cls) => [...src.matchAll(/([^{}]+)\{\s*color:\s*inherit\s*\}/g)]
  .flatMap(m => m[1].split(',').map(s => s.trim())).filter(s => s.endsWith(cls))

describe.each(['note-b', 'note-a'])('.%s in a pinned note', (cls) => {
  const sels = [...sel(css('index.css'), '.' + cls), ...sel(css('views/FocusView.css'), '.' + cls)]
  const host = (html) => { const d = document.createElement('div'); d.innerHTML = html.replaceAll('NOTE', cls); return d.querySelector('.' + cls) }

  it('inherits the colour in the yellow pin, the per-gym pin and the focus pin', () => {
    const cases = [
      '<div class="exnote" style="color: var(--yellow)"><span class="NOTE">x</span></div>',
      '<div class="exnote gym-pin"><span class="NOTE">x</span></div>',
      '<div class="focus-note pinned"><span><span class="NOTE">x</span></span></div>',
    ]
    for (const html of cases) expect(sels.some(s => host(html).matches(s)), html).toBe(true)
  })

  it('leaves an untinted note on its own colour', () => {
    for (const html of ['<div class="exnote"><span class="NOTE">x</span></div>', '<div class="focus-note"><span class="NOTE">x</span></div>'])
      expect(sels.some(s => host(html).matches(s)), html).toBe(false)
  })
})
