import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import NoteText from './NoteText.jsx'

const html = (el) => renderToStaticMarkup(el)

describe('NoteText', () => {
  it('bold', () => expect(html(<NoteText text="**a** b" />)).toBe('<strong class="note-b">a</strong> b'))
  it('list with italic', () =>
    expect(html(<NoteText text={'x\n- a\n- *b*\ny'} />)).toBe('x<ul class="note-ul"><li>a</li><li><em>b</em></li></ul>y'))
  it('lines break', () => expect(html(<NoteText text={'a\nb'} />)).toBe('a<br/>b'))
  it('inline mode flattens', () =>
    expect(html(<NoteText inline text={'**x** went\n- a\n- b\n\nend'} />)).toBe('<strong class="note-b">x</strong> went • a • b end'))
  it('never makes raw html', () => {
    const out = html(<NoteText text="3*10 <b>hi</b>" />)
    expect(out).toContain('3*10 &lt;b&gt;hi&lt;/b&gt;')
    expect(out).not.toContain('<b>')
  })
  it('empty renders nothing', () => {
    expect(html(<NoteText text="" />)).toBe('')
    expect(html(<NoteText text={null} />)).toBe('')
  })
  it('inline renders nothing for blank text', () => {
    expect(html(<NoteText inline text={'  \n \t'} />)).toBe('')
    expect(html(<NoteText inline text="" />)).toBe('')
  })
})
