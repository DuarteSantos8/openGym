import React, { forwardRef, Fragment, useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { t } from '../lib/i18n.js'
import { SCHEME } from '../../../api/coach/core/note-format.js'
import { activeMarks, insertLink, linkOk, toggleList, toggleMark } from '../lib/note-edit.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import Icon from './Icon.jsx'

// A note box with a formatting bar. Desktop: the bar (.note-bar) sits under the box, always. Phone: the foot
// (.note-foot) shows only while this box has focus, so several boxes in one sheet share one foot at a time.
// With onSave the foot also holds Save (data-has-save); the sheet hides its own Save while that foot shows.
// The text stays plain: every button writes **bold**, *italic*, ~~strike~~, "- " or [text](url) by hand-typed rules.

// read once per mount; no resize listener
const readPhone = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse), (hover: none)').matches
const isApple = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '')
const mod = () => (isApple() ? '\u2318' : 'Ctrl+')
const shiftMod = () => (isApple() ? '\u21E7\u2318' : 'Ctrl+Shift+')
// the text can no longer grow into a link: it has a space, or neither leads toward nor starts with http:// or https://
const linkDead = u => u !== '' && (/\s/.test(u) || !(SCHEME.test(u) || 'https://'.startsWith(u.toLowerCase()) || 'http://'.startsWith(u.toLowerCase())))
// when a foot last went away: a foot that mounts right after (focus moved to another box) skips its fade, so it hands over without a flash
let footGone = 0
const NONE = { b: false, i: false, s: false }
// read when used: some suites import this module in a node environment, where HTMLTextAreaElement does not exist
const setValue = (el, v) => Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)

const NoteField = forwardRef(function NoteField ({ value, onChange, maxLength, onSave, className = 'input', onFocus, onBlur, onKeyDown, onKeyUp, onSelect, onClick, ...rest }, ref) {
  const ta = useRef(null)
  const bar = useRef(null)
  const field = useRef(null)
  const saved = useRef({ start: 0, end: 0 })
  const pressing = useRef(false) // a bar press is under way: an iOS blur with no relatedTarget is not a real leave
  const timer = useRef(0)
  const [phone] = useState(readPhone)
  const [focused, setFocused] = useState(false)
  const [link, setLink] = useState(false)
  const [url, setUrl] = useState('')
  const [marks, setMarks] = useState(NONE)
  const [said, setSaid] = useState('') // the polite line for a refused press
  const saidTimer = useRef(0)
  const max = maxLength ?? Infinity
  const instant = useRef(false) // this foot mounted right after another one left
  const swapped = useRef(false) // the link row swapped in or out: only then do the buttons fade (140 ms)
  // The sheet stands on the keyboard while the foot shows (index.css .sheet:has(.note-foot)); the focused box is
  // scrolled clear of the foot as well as the keys.
  const footHeight = useCallback(() => bar.current?.offsetHeight || 0, [])
  const syncKeyboard = useSheetKeyboard(ta, phone, { reveal: true, inset: footHeight })

  const setRef = el => { ta.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }
  const sync = () => {
    const el = ta.current
    if (!el) return
    const m = activeMarks(el.value, el.selectionStart, el.selectionEnd)
    setMarks(p => (p.b === m.b && p.i === m.i && p.s === m.s ? p : m))
  }

  // Replace only the changed range through execCommand so native undo survives; else set the value and fire `input`.
  const apply = edit => {
    const el = ta.current
    el.focus()
    const old = el.value
    if (edit.value === old) { el.setSelectionRange(edit.start, edit.end); sync(); return }
    let p = 0
    while (p < old.length && p < edit.value.length && old[p] === edit.value[p]) p++
    let s = 0
    while (s < old.length - p && s < edit.value.length - p && old[old.length - 1 - s] === edit.value[edit.value.length - 1 - s]) s++
    const text = edit.value.slice(p, edit.value.length - s)
    el.setSelectionRange(p, old.length - s)
    if (typeof document.execCommand === 'function') text ? document.execCommand('insertText', false, text) : document.execCommand('delete')
    if (el.value !== edit.value) {
      setValue(el, edit.value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    el.setSelectionRange(edit.start, edit.end)
    sync()
  }
  const sel = () => [ta.current.selectionStart, ta.current.selectionEnd]
  // 'cap': the result would pass maxLength; 'no': the text refuses it. Both shake; only 'cap' also speaks.
  // No answer when there is nothing to act on (white space only, a caret on a blank list line): that is not a refusal.
  const run = (fn, marks = true) => {
    const [a, b] = sel()
    const v = ta.current.value
    const edit = fn(v, a, b, max)
    if (edit) { apply(edit); return }
    if (max < Infinity && fn(v, a, b, Infinity)) return 'cap'
    return (a < b ? v.slice(a, b).trim() : marks) ? 'no' : undefined
  }
  const bold = () => run((v, a, b, m) => toggleMark(v, a, b, '**', m))
  const italic = () => run((v, a, b, m) => toggleMark(v, a, b, '*', m))
  const strike = () => run((v, a, b, m) => toggleMark(v, a, b, '~~', m))
  const list = () => run((v, a, b, m) => toggleList(v, a, b, m), false)
  // one 180 ms shake of the pressed button (data-denied, cleared on animationend) and a line for screen readers
  const deny = (el, why) => {
    if (el && !el.hasAttribute('data-denied')) el.setAttribute('data-denied', '')
    if (why !== 'cap') return
    setSaid(t('No room left in this note'))
    clearTimeout(saidTimer.current)
    saidTimer.current = setTimeout(() => setSaid(''), 2000)
  }
  const openLink = () => {
    const [start, end] = sel()
    saved.current = { start, end }
    swapped.current = true // before the render, so the bar carries data-swap from the first frame and no later keystroke replays the fade
    flushSync(() => { setUrl(''); setLink(true) })
    field.current?.focus()
  }
  const closeLink = () => { setLink(false); ta.current.focus(); ta.current.setSelectionRange(saved.current.start, saved.current.end); swapped.current = true }
  const addLink = () => {
    const edit = insertLink(ta.current.value, saved.current.start, saved.current.end, url, max)
    if (!edit) return max < Infinity && insertLink(ta.current.value, saved.current.start, saved.current.end, url, Infinity) ? 'cap' : 'no'
    setLink(false)
    apply(edit)
    swapped.current = true
  }

  const onShortcut = e => {
    onKeyDown?.(e)
    const n = e.nativeEvent
    if (e.defaultPrevented || n.isComposing || n.keyCode === 229 || e.altKey || !(isApple() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return
    // a latin letter matches by key (Dvorak); any other layout (Cyrillic, Greek, Arabic) by key position
    const k = e.key.toLowerCase()
    const is = (ch, code) => (/^[a-z]$/.test(k) ? k === ch : e.code === code)
    const fn = e.shiftKey
      ? (is('x', 'KeyX') ? strike : (e.code === 'Digit8' || k === '*') ? list : null)
      : (is('b', 'KeyB') ? bold : is('i', 'KeyI') ? italic : is('k', 'KeyK') ? openLink : null)
    if (fn) { e.preventDefault(); fn() }
  }

  // A button acts on click only (touch, mouse, keyboard and screen reader alike); the press itself just keeps focus and
  // selection in the box, and `pressing` tells the blur handling that a tap is under way.
  const start = () => { pressing.current = true; clearTimeout(timer.current); timer.current = setTimeout(stop, 400) }
  const stop = () => { pressing.current = false; clearTimeout(timer.current) }
  const press = fn => ({
    onPointerDown: e => { start(); if (e.button <= 0) e.preventDefault() },
    onMouseDown: e => { start(); e.preventDefault() },
    onTouchStart: start,
    onPointerUp: stop,
    onPointerCancel: stop,
    onClick: e => { stop(); const why = fn(); if (why) deny(e.currentTarget, why) },
    onAnimationEnd: e => e.currentTarget.removeAttribute('data-denied')
  })
  const inField = el => el && (el === ta.current || bar.current?.contains(el))
  // focus left the box and its bar for good (not mid-press, not into the bar): the caller hears it, Tab-out included
  const leave = e => { if (!pressing.current && !inField(e.relatedTarget)) { onBlur?.(e); footGone = Date.now(); setFocused(false); setLink(false) } }
  // a press on the foot's empty parts must not pull focus off the box; the link field itself stays tappable
  const keepFocus = e => { if (e.target !== field.current) e.preventDefault() }

  // desktop: the tooltip names the shortcut ("Bold  \u2318B")
  const btn = (label, fn, children, extra, keys) => (
    <button type="button" className="note-btn" aria-label={label} title={!phone && keys ? `${label}  ${keys}` : undefined} {...extra} {...press(fn)}>{children}</button>
  )
  const toolbar = (
    <div ref={bar} className={phone ? 'note-foot' : 'note-bar'} data-swap={swapped.current ? '' : undefined} data-instant={instant.current ? '' : undefined} role="toolbar" aria-label={t('Format note')} data-has-save={phone && onSave ? '' : undefined} onBlur={leave} onPointerDown={keepFocus} onMouseDown={keepFocus}>
      {link
        ? <Fragment key="link">
            {btn(t('Cancel link'), closeLink, <Icon name="chevronLeft" />, { 'data-cancel': '' })}
            <input
              ref={field} className="input" type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
              aria-label={t('Link address')} placeholder="https://" aria-invalid={linkDead(url)} value={url}
              onChange={e => setUrl(e.target.value)}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                if (e.key === 'Enter') { e.preventDefault(); if (linkOk(url)) addLink() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLink() }
              }}
            />
            <button type="button" className="btn primary" disabled={!linkOk(url)} {...press(() => { if (linkOk(url)) return addLink() })}>{t('Add')}</button>
          </Fragment>
        : <Fragment key="marks">
            {btn(t('Bold'), bold, <b>B</b>, { 'aria-pressed': marks.b }, mod() + 'B')}
            {btn(t('Italic'), italic, <i>I</i>, { 'aria-pressed': marks.i }, mod() + 'I')}
            {btn(t('Strikethrough'), strike, <s>S</s>, { 'aria-pressed': marks.s }, shiftMod() + 'X')}
            <span className="note-sep" aria-hidden="true" />
            {btn(t('Bulleted list'), list, <Icon name="list" />, undefined, shiftMod() + '8')}
            {btn(t('Insert link'), openLink, <Icon name="link" />, undefined, mod() + 'K')}
            {phone && onSave && <button type="button" className="btn primary note-save" aria-label={t('Save')} {...press(() => { onSave() })}><span>{t('Save')}</span><Icon name="check" /></button>}
          </Fragment>}
      <span className="vh" aria-live="polite">{said}</span>
    </div>
  )

  const area = (
    <textarea
      {...rest} ref={setRef} className={className} value={value} maxLength={maxLength}
      onChange={e => { onChange?.(e); sync() }}
      onFocus={e => { instant.current = Date.now() - footGone < 300; setFocused(true); setLink(false); swapped.current = false; syncKeyboard(); onFocus?.(e) }}
      onBlur={leave}
      onKeyDown={onShortcut}
      onKeyUp={e => { onKeyUp?.(e); sync() }}
      onSelect={e => { onSelect?.(e); sync() }}
      onClick={e => { onClick?.(e); sync() }}
    />
  )
  // Desktop: one frame holds box and bar, so the focus ring wraps both.
  if (!phone) return <div className="note-wrap">{area}{toolbar}</div>
  return <>{area}{focused && toolbar}</>
})

export default NoteField
