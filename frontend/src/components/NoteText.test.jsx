// @vitest-environment happy-dom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import NoteText from './NoteText.jsx'
import { openExternal } from '../lib/media-refs.js'

vi.mock('../lib/media-refs.js', async (orig) => ({ ...(await orig()), openExternal: vi.fn() }))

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

  describe('links', () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    const T = 'see [form](https://x.y) now'
    it('block: an anchor', () =>
      expect(html(<NoteText text={T} />)).toBe('see <a class="note-a" href="https://x.y" target="_blank" rel="noopener noreferrer">form</a> now'))
    it('inline and links={false}: plain text', () => {
      expect(html(<NoteText inline text={T} />)).toBe('see form now')
      expect(html(<NoteText links={false} text={T} />)).toBe('see form now')
    })
    it('draws no anchor for an address the app would refuse to open', () => {
      for (const u of ['http://nas:5000/x', 'https://x', 'https://user:pw@x.y', 'https://my_gym.com', 'https://a.com/' + 'x'.repeat(2100)]) {
        const out = html(<NoteText text={`see [form](${u}) now`} />)
        expect(out, u).not.toContain('<a')
        expect(out, u).toContain('see form now')
      }
    })
    it('never an anchor for javascript:', () => {
      const bad = '[x](javascript:alert(1))'
      expect(html(<NoteText text={bad} />)).not.toContain('<a')
      expect(html(<NoteText inline text={bad} />)).not.toContain('<a')
    })
    it('a click opens it once, is prevented and does not bubble', () => {
      const outer = document.createElement('div')
      const host = document.createElement('div')
      outer.appendChild(host)
      document.body.appendChild(outer)
      const parent = vi.fn()
      outer.addEventListener('click', parent)
      act(() => createRoot(host).render(<NoteText text={T} />))
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
      host.querySelector('a').dispatchEvent(ev)
      expect(openExternal).toHaveBeenCalledTimes(1)
      expect(openExternal).toHaveBeenCalledWith('https://x.y')
      expect(ev.defaultPrevented).toBe(true)
      expect(parent).not.toHaveBeenCalled()
    })
  })
})
