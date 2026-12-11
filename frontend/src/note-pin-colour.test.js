// @vitest-environment happy-dom
// Bold inside a tinted note keeps the note's colour (.note-b is --label elsewhere).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = f => readFileSync(resolve(process.cwd(), 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const sel = (src) => src.match(/([^{}]*\.note-b)\s*\{\s*color:\s*inherit\s*\}/)?.[1]?.split(',').map(s => s.trim()) ?? []

describe('bold in a pinned note', () => {
  const sels = [...sel(css('index.css')), ...sel(css('views/FocusView.css'))]
  const host = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d.querySelector('.note-b') }

  it('inherits the colour in the yellow pin, the per-gym pin and the focus pin', () => {
    const cases = [
      '<div class="exnote" style="color: var(--yellow)"><span class="note-b">x</span></div>',
      '<div class="exnote gym-pin"><span class="note-b">x</span></div>',
      '<div class="focus-note pinned"><span><span class="note-b">x</span></span></div>',
    ]
    for (const html of cases) expect(sels.some(s => host(html).matches(s)), html).toBe(true)
  })

  it('leaves bold in an untinted note on --label', () => {
    for (const html of ['<div class="exnote"><span class="note-b">x</span></div>', '<div class="focus-note"><span class="note-b">x</span></div>'])
      expect(sels.some(s => host(html).matches(s)), html).toBe(false)
  })
})
