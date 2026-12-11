// @vitest-environment happy-dom
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NoteField from './NoteField.jsx'
import { setField } from './note-test-helpers.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
const realMM = window.matchMedia
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove(); window.matchMedia = realMM })

const phone = on => { window.matchMedia = () => ({ matches: on }) }
const fire = (el, type, init = {}) => act(() => { el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...init })) })
const key = (el, k, extra = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra })
  act(() => { el.dispatchEvent(e) })
  return e
}
const click = (btn, detail = 1) => act(() => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })) })
// one tap: down, up, then the click that acts
const press = btn => { fire(btn, 'pointerdown'); fire(btn, 'pointerup'); click(btn) }
const keyPress = btn => click(btn, 0)
const addBtn = () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Add')
const btn = label => host.querySelector(`[aria-label="${label}"]`)
const sel = (ta, a, b) => { ta.setSelectionRange(a, b) }

// A controlled wrapper, like the sheets use; `seen` records the event values onChange got.
function Harness ({ initial = '', maxLength = 140, seen, onBlur, onSave, n = 1 }) {
  const [v, setV] = useState(initial)
  return Array.from({ length: n }, (_, i) => (
    <NoteField key={i} value={v} maxLength={maxLength} data-testid={'ta' + i} onBlur={onBlur} onSave={i === 0 ? onSave : undefined}
      onChange={e => { seen?.push(e.target.value); setV(e.target.value) }} />
  ))
}
const mount = props => { act(() => root.render(<Harness {...props} />)); return host.querySelector('textarea') }

describe('NoteField', () => {
  it('Bold with a selection calls onChange with the wrapped text', () => {
    const seen = []
    const ta = mount({ initial: 'hello world', seen })
    ta.focus(); sel(ta, 0, 5)
    press(btn('Bold'))
    expect(seen.at(-1)).toBe('**hello** world')
    expect(ta.value).toBe('**hello** world')
  })

  it('one tap (pointerdown then click) acts once; the pointerdown alone does nothing; a click alone acts once', () => {
    const seen = []
    const ta = mount({ initial: 'hello', seen })
    ta.focus(); sel(ta, 0, 5)
    fire(btn('Bold'), 'pointerdown')
    expect(seen).toEqual([])
    fire(btn('Bold'), 'pointerup')
    click(btn('Bold'))
    expect(seen).toHaveLength(1)
    keyPress(btn('Bold')) // keyboard or screen reader: a click with no pointer before it
    expect(seen).toHaveLength(2)
  })

  it('keeps the textarea attributes', () => {
    const ta = mount({})
    expect(ta.maxLength).toBe(140)
    expect(ta.getAttribute('data-testid')).toBe('ta0')
  })

  it('leaves the value alone when the result passes maxLength', () => {
    const seen = []
    const ta = mount({ initial: 'hello', maxLength: 5, seen })
    ta.focus(); sel(ta, 0, 5)
    const bold = btn('Bold')
    press(bold)
    expect(seen).toEqual([])
    expect(ta.value).toBe('hello')
    // a refused press says no: a one-shot shake and a polite line for screen readers
    expect(bold.hasAttribute('data-denied')).toBe(true)
    expect(host.querySelector('[aria-live="polite"]').textContent).toBe('No room left in this note')
    fire(bold, 'animationend')
    expect(bold.hasAttribute('data-denied')).toBe(false)
  })

  it('a press the text refuses for another reason shakes too, with no line and no change', () => {
    const seen = []
    const ta = mount({ initial: '**ab** cd', seen })
    ta.focus(); sel(ta, 0, 9)
    press(btn('Italic'))
    expect(ta.value).toBe('**ab** cd')
    expect(btn('Italic').hasAttribute('data-denied')).toBe(true)
    expect(host.querySelector('[aria-live="polite"]').textContent).toBe('')
  })

  it('a press that does nothing for another reason is not refused', () => {
    const ta = mount({ initial: '', maxLength: 5 })
    ta.focus()
    press(btn('Bulleted list')) // "- " fits
    expect(ta.value).toBe('- ')
    sel(ta, 0, 0)
    press(btn('Insert link'))
    expect(btn('Insert link')).toBeNull()
    expect(host.querySelector('[aria-live="polite"]').textContent).toBe('')
  })

  it('the link field is red only when the text can no longer become a link', () => {
    const ta = mount({ initial: 'see' })
    ta.focus(); sel(ta, 0, 3)
    press(btn('Insert link'))
    const field = btn('Link address')
    const type = v => act(() => setField(field, v))
    for (const v of ['h', 'http', 'https://', 'HTTPS://']) {
      type(v)
      expect(field.getAttribute('aria-invalid'), v).toBe('false')
      expect(addBtn().disabled, v).toBe(true)
    }
    for (const v of ['ftp://x', 'x.y', 'https://a b']) {
      type(v)
      expect(field.getAttribute('aria-invalid'), v).toBe('true')
    }
  })

  it('link mode adds a link and gives focus back', () => {
    const seen = []
    const ta = mount({ initial: 'see docs now', seen })
    ta.focus(); sel(ta, 4, 8)
    press(btn('Insert link'))
    const field = btn('Link address')
    expect(field).toBeTruthy()
    expect(btn('Bold')).toBeNull()
    const add = addBtn()
    expect(add.disabled).toBe(true)
    act(() => setField(field, 'https://x.io'))
    expect(addBtn().disabled).toBe(false)
    press(addBtn())
    expect(seen.at(-1)).toBe('see [docs](https://x.io) now')
    expect(document.activeElement).toBe(ta)
    expect(btn('Link address')).toBeNull()
  })

  it('the bar carries data-swap from the first render of link mode, so typing never replays the fade', () => {
    phone(true)
    const ta = mount({ initial: 'see docs now' })
    act(() => { ta.focus() })
    press(btn('Insert link'))
    expect(host.querySelector('[role=toolbar]').hasAttribute('data-swap')).toBe(true)
  })

  it('Escape in the link field cancels and restores the selection', () => {
    const ta = mount({ initial: 'see docs now' })
    ta.focus(); sel(ta, 4, 8)
    press(btn('Insert link'))
    key(btn('Link address'), 'Escape')
    expect(document.activeElement).toBe(ta)
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([4, 8])
    expect(ta.value).toBe('see docs now')
  })

  it('Enter in the link field adds, an invalid address adds nothing', () => {
    const seen = []
    const ta = mount({ initial: 'docs', seen })
    ta.focus(); sel(ta, 0, 4)
    press(btn('Insert link'))
    const field = btn('Link address')
    const type = v => act(() => setField(field, v))
    type('nope'); key(field, 'Enter')
    expect(seen).toEqual([])
    type('https://x.io'); key(field, 'Enter')
    expect(seen.at(-1)).toBe('[docs](https://x.io)')
  })

  it('Enter in the link field refuses like Add does: no change, a shake and the line when the cap is why', () => {
    const ta = mount({ initial: 'docs', maxLength: 10 })
    ta.focus(); sel(ta, 0, 4)
    press(btn('Insert link'))
    act(() => setField(btn('Link address'), 'https://x.io')); key(btn('Link address'), 'Enter')
    expect(ta.value).toBe('docs')
    expect(btn('Link address')).toBeTruthy()
    expect(addBtn().hasAttribute('data-denied')).toBe(true)
    expect(host.querySelector('[aria-live="polite"]').textContent).toBe('No room left in this note')
  })

  it('aria-pressed follows the caret', () => {
    const ta = mount({ initial: 'a **bold** b' })
    ta.focus(); sel(ta, 5, 5); fire(ta, 'keyup')
    expect(btn('Bold').getAttribute('aria-pressed')).toBe('true')
    expect(btn('Italic').getAttribute('aria-pressed')).toBe('false')
    sel(ta, 0, 0); fire(ta, 'keyup')
    expect(btn('Bold').getAttribute('aria-pressed')).toBe('false')
  })

  it('shortcuts work, and nothing fires while composing', () => {
    const seen = []
    const ta = mount({ initial: 'hello', seen })
    ta.focus(); sel(ta, 0, 5)
    const e1 = key(ta, 'b', { ctrlKey: true, isComposing: true })
    expect(seen).toEqual([])
    expect(e1.defaultPrevented).toBe(false)
    key(ta, 'b', { ctrlKey: true, keyCode: 229 })
    expect(seen).toEqual([])
    const e2 = key(ta, 'b', { ctrlKey: true })
    expect(e2.defaultPrevented).toBe(true)
    expect(seen.at(-1)).toBe('**hello**')
    const e3 = key(ta, 'a', { ctrlKey: true })
    expect(e3.defaultPrevented).toBe(false)
  })

  it('a bar press is prevented and a blur with no related target mid-press changes nothing', () => {
    phone(true)
    const onBlur = vi.fn()
    const ta = mount({ initial: 'hello', onBlur })
    act(() => ta.focus()); sel(ta, 0, 5)
    const e = new Event('pointerdown', { bubbles: true, cancelable: true })
    act(() => { btn('Italic').dispatchEvent(e) })
    expect(e.defaultPrevented).toBe(true)
    fire(btn('Bold'), 'pointerdown')
    act(() => ta.blur()) // iOS: blur with relatedTarget null while a button is pressed
    expect(onBlur).not.toHaveBeenCalled()
    expect(host.querySelector('.note-foot')).toBeTruthy()
    fire(btn('Bold'), 'pointerup')
    act(() => ta.focus()); act(() => ta.blur())
    expect(onBlur).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.note-foot')).toBeNull()
  })

  it('a click back into the textarea leaves link mode', () => {
    const ta = mount({ initial: 'see docs now' })
    ta.focus(); sel(ta, 4, 8)
    press(btn('Insert link'))
    expect(btn('Link address')).toBeTruthy()
    act(() => ta.focus())
    expect(btn('Link address')).toBeNull()
    expect(addBtn()).toBeUndefined()
    expect(btn('Bold')).toBeTruthy()
  })

  it('entering link mode does not fire the consumer onBlur', () => {
    const onBlur = vi.fn()
    const ta = mount({ initial: 'docs', onBlur })
    ta.focus(); sel(ta, 0, 4)
    press(btn('Insert link'))
    expect(document.activeElement).toBe(btn('Link address'))
    expect(onBlur).not.toHaveBeenCalled()
  })

  it('shortcuts fall back to the key position on non-latin layouts', () => {
    const seen = []
    const ta = mount({ initial: 'hello', seen })
    ta.focus(); sel(ta, 0, 5)
    key(ta, 'и', { ctrlKey: true, code: 'KeyB' })
    expect(seen.at(-1)).toBe('**hello**')
  })

  it('toolbar and buttons are labelled', () => {
    mount({})
    const bar = host.querySelector('[role="toolbar"]')
    expect(bar.getAttribute('aria-label')).toBe('Format note')
    for (const l of ['Bold', 'Italic', 'Strikethrough', 'Bulleted list', 'Insert link']) expect(btn(l)).toBeTruthy()
  })

  it('desktop: every box has its bar without focus', () => {
    phone(false)
    mount({ n: 2 })
    expect(host.querySelectorAll('.note-bar').length).toBe(2)
    expect(host.querySelectorAll('.note-foot').length).toBe(0)
  })

  it('phone: the foot shows only for the focused box and hands over', () => {
    phone(true)
    mount({ n: 2 })
    const [a, b] = host.querySelectorAll('textarea')
    expect(host.querySelectorAll('.note-foot').length).toBe(0)
    act(() => a.focus())
    expect(host.querySelectorAll('.note-foot').length).toBe(1)
    expect(a.nextElementSibling.classList.contains('note-foot')).toBe(true)
    act(() => b.focus())
    expect(host.querySelectorAll('.note-foot').length).toBe(1)
    expect(b.nextElementSibling.classList.contains('note-foot')).toBe(true)
    act(() => b.blur())
    expect(host.querySelectorAll('.note-foot').length).toBe(0)
  })

  it('phone: Save in the foot calls onSave', () => {
    phone(true)
    const onSave = vi.fn()
    const ta = mount({ onSave })
    act(() => ta.focus())
    const foot = host.querySelector('.note-foot')
    expect(foot.hasAttribute('data-has-save')).toBe(true)
    fire(foot.querySelector('.btn.primary'), 'pointerdown')
    expect(onSave).not.toHaveBeenCalled()
    press(foot.querySelector('.btn.primary'))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('phone: a press on the empty foot is prevented, so focus stays in the box; the link field stays tappable', () => {
    phone(true)
    const ta = mount({ initial: 'see docs' })
    act(() => ta.focus())
    for (const type of ['pointerdown', 'mousedown']) {
      const e = new Event(type, { bubbles: true, cancelable: true })
      act(() => { host.querySelector('.note-foot').dispatchEvent(e) })
      expect(e.defaultPrevented, type).toBe(true)
    }
    expect(host.querySelector('.note-foot')).toBeTruthy()
    sel(ta, 0, 3)
    press(btn('Insert link'))
    const e = new Event('pointerdown', { bubbles: true, cancelable: true })
    act(() => { btn('Link address').dispatchEvent(e) })
    expect(e.defaultPrevented).toBe(false)
  })

  it('Tab out of the bar is a leave: the caller onBlur runs once, moving inside never does', () => {
    phone(true)
    const onBlur = vi.fn()
    const ta = mount({ initial: 'hello', onBlur })
    act(() => ta.focus())
    const bold = btn('Bold')
    act(() => { ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: bold })) })
    expect(onBlur).not.toHaveBeenCalled()
    act(() => { bold.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: btn('Italic') })) })
    expect(onBlur).not.toHaveBeenCalled()
    act(() => { btn('Italic').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body })) })
    expect(onBlur).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.note-foot')).toBeNull()
  })
})
