// openGym control set.
//
// Every input in the app is built here rather than styled on top of a native
// widget. Native controls are the single loudest "unfinished" tell: a checkbox
// renders blue on iOS and grey on Android, a range slider paints its own white
// track that no theme reaches, and a <select> opens a system list that ignores
// dark mode entirely. Rebuilding them means one visual language and one focus
// treatment across every platform.
//
// Shared rules:
//   · every control is driven by (value, onChange) — no internal source of truth
//   · hit targets are ≥44px even when the painted control is smaller
//   · :active gives a scale/tint response so touch feels acknowledged
//   · focus-visible draws a ring; pointer interaction never does

import { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo, forwardRef, createContext, useContext, useId } from 'react'
import Icon from './Icon.jsx'
import { sheetKeyboardInsets } from '../lib/use-sheet-keyboard.js'
import { NATIVE_KEYBOARD_EVENT } from '../lib/native-keyboard.js'
import { t, useLang } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { cleanNum } from '../lib/format.ts'
import { canonicalNumber, localiseNumber } from '../lib/number-input.js'

/* ============================ text ============================ */

// Width of a numeric string in `ch`, for a field sized to its own digits (NumberField's
// `fit`): with tabular numerals every digit is exactly one ch, a decimal point or comma roughly half.
// `steady` keeps the digits where they are when a decimal comes or goes (80, 82.5, 85): the field is
// as wide as three digits and one decimal always, and the room of a missing decimal stays empty.
const STEADY_CH = 4.5
// How wide the separator really is beside a tabular digit, in the system fonts. (numWidthCh rounds it
// up to a half, which moved the digits by two pixels.)
const POINT_CH = 0.32
export function steadyStyle(shown) {
  const s = String(shown), i = s.search(/[.,]/), decimals = i < 0 ? 0 : s.length - i - 1
  const missing = decimals > 0 ? 0 : i < 0 ? POINT_CH + 1 : 1
  return { width: Math.max(STEADY_CH, numWidthCh(s) + missing) + 'ch', paddingInlineEnd: missing + 'ch', textAlign: 'end' }
}
export const numWidthCh = s => Math.max(1, [...s].reduce((n, c) => n + (c === '.' || c === ',' ? 0.5 : 1), 0))

// Numeric input. A text field with a decimal keypad rather than type="number": that one reports
// "" for a comma in half the browsers and locales (value snaps to 0), and iOS decimal keypads in
// many regions only offer a comma. Typing "," or "." both work in every language, and the field
// shows the separator the text beside it uses ("72,5" in German, "72.5" in English), whichever
// key was pressed (lib/number-input.js). What it hands to onChange is a plain number, unchanged.
// Keeps a local string draft while focused so partial input like "33," survives.
// `nullable` is for fields where "nothing entered" and 0 mean different things (RIR: a
// logged 0 is a set taken to failure). Those clear back to null instead of snapping to 0.
// `clock` is for whole minutes: "31:20" counts 31, as "31.2" does (lib/number-input.js).
// `fit` sizes the field to the digits on screen instead of filling its cell — for the big
// weight read-out, where the unit sits right beside the number.
export function NumberField({ value, onChange, decimal = true, nullable = false, fit = false, clock = false, step, className = '', onPaste, onKeyDown, ...rest }) {
  // Re-render on a language switch even under a memoised parent: the separator shown is the language's.
  useLang()
  const [draft, setDraft] = useState(null)
  const committed = useRef(null)
  // Focus selects the number so typing replaces it. In WebKit (Safari, the iOS app) the release
  // of the tap that focused the field then moves the caret to the finger and drops that
  // selection: 65 typed over 62.5 read 6265.5. The first mouseup after focus keeps its default
  // off; a later tap on the focused field still places the caret to edit one digit.
  const justFocused = useRef(false)
  // A paste arrives whole and may carry thousands separators ("1.234,5"); keystrokes never do.
  const pasted = useRef(false)
  // Dictation and autofill also put a whole number in at once, over a selection too and without
  // a paste event. The browser's own beforeinput says so (React's onBeforeInput is rebuilt from
  // key presses and never sees it). A composing keyboard is left out: it hands over what was
  // typed so far, key by key.
  const field = useRef(null)
  useEffect(() => {
    const el = field.current
    if (!el) return
    const before = e => {
      const kind = e.inputType || ''
      if (/^insertFrom|^insertReplacementText$/.test(kind) || (kind !== 'insertCompositionText' && !e.isComposing && String(e.data ?? '').length > 1)) pasted.current = true
    }
    el.addEventListener('beforeinput', before)
    return () => el.removeEventListener('beforeinput', before)
  }, [])
  // Where the caret was when a keystroke got rewritten ("." shown as ","): React puts it at the
  // end of a value it had to change, which is wrong for a separator typed into the middle.
  const caret = useRef(null)
  useLayoutEffect(() => {
    const c = caret.current
    caret.current = null
    if (c && document.activeElement === c.el) { try { c.el.setSelectionRange(c.at, c.at) } catch { /* not selectable */ } }
  })
  // null and undefined are the same "empty" here — a nullable field's key is dropped once cleared.
  if (draft !== null && (committed.current ?? null) !== (value ?? null)) { setDraft(null); committed.current = null }
  // Shown clean (lib/format.js cleanNum), so a stored 20.4117 never fills the field; typing replaces it.
  const shown = localiseNumber(draft ?? (typeof value === 'number' ? cleanNum(value, step) : (value ?? '')))
  const commit = e => {
    const raw = e.target.value
    const kind = e.nativeEvent?.inputType || ''
    // In one go: a paste, a drop, or anything that put in more than one character at once
    // (autofill, dictation). Those are read as a written-out number, grouping signs and all.
    const bulk = pasted.current || kind === 'insertFromPaste' || kind === 'insertFromDrop' || raw.length - String(shown).length > 1
    pasted.current = false
    const s = canonicalNumber(raw, { bulk, clock })
    const i = s.indexOf('.')
    // A whole-number field keeps what was typed after a separator on screen until blur and
    // counts only the part before it: cutting the separator off at each keystroke read 8.5 as 85.
    const whole = !decimal && i !== -1 ? s.slice(0, i) : s
    const n = whole === '' || whole === '.' ? (nullable ? null : 0) : Math.max(0, parseFloat(whole))
    const next = localiseNumber(s)
    if (next !== raw && next.length === raw.length && typeof e.target.selectionStart === 'number') caret.current = { el: e.target, at: e.target.selectionStart }
    committed.current = n
    setDraft(s)
    onChange(n)
  }
  return (
    <input
      ref={field}
      type="text"
      inputMode={decimal ? 'decimal' : 'numeric'}
      className={'num ' + className}
      value={shown}
      // `fit` hugs the digits on screen — a big read-out with its unit sitting right beside
      // it — where the default fills whatever cell the field is in.
      style={fit === 'steady' ? steadyStyle(shown) : fit ? { width: numWidthCh(String(shown)) + 'ch' } : undefined}
      onFocus={e => { justFocused.current = true; e.target.select() }}
      onMouseUp={e => { if (justFocused.current) { justFocused.current = false; e.preventDefault() } }}
      onPaste={e => { pasted.current = true; onPaste?.(e) }}
      // A paste that changed nothing (the same number again, an empty clipboard) fires no change, so
      // its mark would wait for the next keystroke and read that one as a paste. A key press clears it;
      // the key of a real paste comes before the paste itself.
      onKeyDown={e => { pasted.current = false; onKeyDown?.(e) }}
      onChange={commit}
      onBlur={() => { setDraft(null); committed.current = null; justFocused.current = false; pasted.current = false }}
      {...rest}
    />
  )
}

/** A set's number as a button, where a tap opens the number wheel (NumberWheel.jsx) instead of the
 *  keyboard. An <input type="button">, so it takes the field's look in every stepper as it is. */
export function TapNumber({ value, step, onOpen, className = '', 'aria-label': label, ...rest }) {
  useLang()
  const shown = localiseNumber(cleanNum(Number(value) || 0, step))
  return <input type="button" className={'num num-tap ' + className} value={shown} aria-haspopup="dialog"
    aria-label={label ? nameIn(label, shown) : undefined} onClick={onOpen} {...rest} />
}

// forwardRef so callers can focus it or read its value imperatively
export const TextField = forwardRef(function TextField({ className = '', ...rest }, ref) {
  return <input ref={ref} className={'field ' + className} {...rest} />
})

export function TextArea({ className = '', ...rest }) {
  return <textarea className={'field area ' + className} {...rest} />
}

export const SearchField = forwardRef(function SearchField({ value, onChange, onClear, ...rest }, ref) {
  return (
    <div className="searchf">
      <Icon name="magnifier" className="lead" />
      <input ref={ref} className="field" value={value} onChange={onChange} {...rest} />
      {!!value && (
        /* type="button": inside a form the first button is what Enter presses, and that must be
           the form's own Search, not this (the gym map's search cleared itself on Enter). */
        <button type="button" className="clear" onClick={onClear} aria-label={t('Clear')}>
          <Icon name="xmark" />
        </button>
      )}
    </div>
  )
})

/* ============================ switch ============================ */

// The id of the Row title a control sits in: its name for a screen reader unless it brings its own.
const RowTitle = createContext(null)

export function Switch({ checked, onChange, disabled, ...accessibility }) {
  // A switch nobody named takes the title of the list row it sits in: without it a screen reader
  // said only "switch, on" for about fifty of them. A caller's own aria-label always wins.
  const ref = useRef(null)
  const named = !!(accessibility['aria-label'] || accessibility['aria-labelledby'])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || named) return
    const name = el.closest('.lrow')?.querySelector('.lrow-t')?.textContent?.trim()
    if (name) el.setAttribute('aria-label', name)
  })
  return (
    <button
      ref={ref}
      {...accessibility}
      role="switch"
      aria-checked={!!checked}
      disabled={disabled}
      className={'sw' + (checked ? ' on' : '')}
      onClick={() => onChange(!checked)}
    >
      <span className="knob" />
    </button>
  )
}

/* ============================ segmented ============================ */

// options: [{ value, label, icon? }]  — the selected pill slides between cells.
// `tour`: the app tour's anchor for this control (data-tour, lib/tour.js); likewise below.
// `ariaLabelledby` names the choice for a screen reader by its visible label (a group of
// pressed buttons otherwise reads as three loose words).
// `of` names the card a segmented control belongs to, for a screen reader: Stats has a "1M / 3M /
// 1Y / All" on five cards, and each button then says whose it is, "Body weight: 1M" (P4).
// A row of segments that scrolls sideways (.seg-scroll): the chosen one is brought into view, and
// `data-more` says to which side there is more, so index.css can fade that end. Only the row's own
// sideways offset changes; the page must not jump while someone reads.
function useSegScroll(on, value, options) {
  const ref = useRef(null)
  const key = options.map(o => o.value + ':' + o.label).join('|')
  useEffect(() => {
    const row = on ? ref.current : null, chosen = row?.querySelector('button.on')
    if (!chosen) return
    // The room of the fade (28px), or the chosen tab would stand half under it.
    const left = chosen.offsetLeft - 28, right = chosen.offsetLeft + chosen.offsetWidth + 28
    if (left < row.scrollLeft) row.scrollLeft = left
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth
  }, [on, value, key])
  useEffect(() => {
    const row = on ? ref.current : null
    if (!row) return undefined
    const mark = () => {
      const max = row.scrollWidth - row.clientWidth
      // Right to left the row starts at its right end and scrolls to negative offsets.
      const x = getComputedStyle(row).direction === 'rtl' ? max + row.scrollLeft : row.scrollLeft
      const more = max > 2 && [x > 2 && 'left', x < max - 2 && 'right'].filter(Boolean).join(' ')
      if (more) row.dataset.more = more
      else delete row.dataset.more
    }
    mark()
    row.addEventListener('scroll', mark, { passive: true })
    const size = typeof ResizeObserver === 'function' ? new ResizeObserver(mark) : null
    size?.observe(row)
    for (const b of row.querySelectorAll('button')) size?.observe(b)
    return () => { row.removeEventListener('scroll', mark); size?.disconnect() }
  }, [on, key])
  return ref
}

export function Segmented({ options, value, onChange, className = '', tour, ariaLabelledby: own, of }) {
  const row = useSegScroll(className.includes('seg-scroll'), value, options)
  const rowTitle = useContext(RowTitle)
  const ariaLabelledby = own || rowTitle
  const i = Math.max(0, options.findIndex(o => o.value === value))
  return (
    <div ref={row} className={'seg ' + className} style={{ '--n': options.length, '--i': i }} data-tour={tour}
      role={ariaLabelledby ? 'group' : undefined} aria-labelledby={ariaLabelledby}>
      <span className="seg-sel" aria-hidden="true" />
      {options.map(o => (
        <button
          key={o.value}
          className={o.value === value ? 'on' : ''}
          aria-pressed={o.value === value}
          aria-label={of && typeof o.label === 'string' && o.label ? nameIn(of, o.label) : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} />}
          {o.label && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  )
}

/* ============================ stepper ============================ */

// `min` and `max` hold for the buttons at once, but for typing only once the field is left:
// clamped on every keystroke, a field emptied to type a new number snapped to the minimum, and
// the digits typed next landed after it (a 48 retyped as 75 saved 175).
export function Stepper({ value, step = 1, min = 0, max = Infinity, onChange, decimal = true, className = '', label, unit, invalid = false, disabled = false, onStep, ariaLabel, display, of, nullable = false, clock = false, placeholder, fit = false, onOpen }) {
  const clamp = v => Math.min(max, Math.max(min, v))
  const set = v => onChange(clamp(Math.round((v || 0) * 100) / 100))
  // Holding a button repeats the step; the latest value/step live in a ref so
  // the interval doesn't keep stepping from the value it was started with.
  const live = useRef({ value, step, set })
  live.current = { value, step, set }
  const hold = useRef({ delay: null, tick: null, count: 0, repeated: false })
  // From the number on screen (cleanNum), not a stored 44.996 behind it.
  const bump = dir => { const { value, step, set } = live.current; const v = cleanNum(+value || 0, step); set(onStep ? onStep(v, step, dir) : v + dir * step) }
  const stopHold = () => {
    const h = hold.current
    window.clearTimeout(h.delay); window.clearInterval(h.tick)
    h.delay = h.tick = null
  }
  const startHold = dir => {
    stopHold()
    const h = hold.current
    h.repeated = false; h.count = 0
    h.delay = window.setTimeout(() => {
      const run = () => {
        h.repeated = true; h.count++
        bump(dir)
        // modest acceleration after a bit of holding so a long hold covers ground
        if (h.count === 15) { window.clearInterval(h.tick); h.tick = window.setInterval(run, 40) }
      }
      h.tick = window.setInterval(run, 80)
    }, 400)
  }
  // The click that follows pointerup must not add a step once the hold repeated.
  const click = dir => {
    if (hold.current.repeated) { hold.current.repeated = false; return }
    bump(dir)
  }
  useEffect(() => stopHold, [])
  const holdProps = dir => ({
    onPointerDown: e => { if (e.button === 0 || e.button == null) startHold(dir) },
    onPointerUp: stopHold, onPointerCancel: stopHold, onPointerLeave: stopHold, onBlur: stopHold,
    onClick: () => click(dir),
  })
  // Without an ariaLabel the − and + take the stepper's own label ("Sets: Decrease"), so a sheet
  // with three steppers has no three buttons all called "Decrease" (P4, lib/a11y-name.js). `of`
  // is the row a stepper sits in when a list repeats it: "Set 2: Rest (s)", "Set 2: Rest (s): Decrease".
  const own = nameIn(of, typeof label === 'string' ? label : '')
  const inner = (
    <div className={'stp ' + className}>
      <button {...holdProps(-1)} aria-label={ariaLabel ? `${t('Decrease')} ${ariaLabel}` : nameIn(own, t('Decrease'))} disabled={disabled}><Icon name="minus" /></button>
      <span className="val" onBlur={() => { const v = +value || 0; if (clamp(v) !== v) onChange(clamp(v)) }}>
        {/* `display`: a word instead of the number at a special value ("Bar" for an empty bar), the
            +/- still step from `value`. */}
        {display != null ? <span className="stp-word">{display}</span>
          : onOpen ? <TapNumber value={value} step={step} disabled={disabled} onOpen={onOpen} aria-label={ariaLabel || own || undefined} />
          : <NumberField value={value} decimal={decimal} step={step} onChange={onChange} disabled={disabled} aria-invalid={invalid ? 'true' : undefined}
            nullable={nullable} clock={clock} placeholder={placeholder} fit={fit}
            aria-label={ariaLabel || own || undefined} />}
        {display == null && unit && <i>{unit}</i>}
      </span>
      <button {...holdProps(1)} aria-label={ariaLabel ? `${t('Increase')} ${ariaLabel}` : nameIn(own, t('Increase'))} disabled={disabled}><Icon name="plus" /></button>
    </div>
  )
  if (!label) return inner
  return <div className="stp-w"><span className="stp-l">{label}</span>{inner}</div>
}

/* ============================ slider ============================ */

// Pointer-driven so the fill, track and thumb are all ours — no ::-webkit-*
// pseudo-elements, which is the only way the control looks identical on every
// platform and can pick up the accent colour.
export const SLIDER_GRAB_PX = 22
export function Slider({ value, min = 0, max = 100, step = 1, onChange, onEnd, className = '', disabled = false, ariaLabel, ariaValueText }) {
  const ref = useRef(null)
  const [drag, setDrag] = useState(false)
  // Grabbing the knob drags it relative to where the finger landed; a finger
  // is ~22px wide, so a touch that far off still means "the knob", not "jump".
  const offset = useRef(0)
  const pct = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))

  const posToValue = useCallback(clientX => {
    const el = ref.current
    if (!el) return value
    const r = el.getBoundingClientRect()
    // The fraction is read from the physical left edge, then mirrored in RTL where the
    // minimum sits at the inline-start (right) end of the track.
    let f = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
    if (document.documentElement.dir === 'rtl') f = 1 - f
    const raw = min + f * (max - min)
    const snapped = Math.round(raw / step) * step
    // step can be fractional (0.1) — round away binary noise
    return Math.min(max, Math.max(min, Math.round(snapped * 1000) / 1000))
  }, [min, max, step, value])

  useEffect(() => {
    if (!drag) return
    const move = e => {
      e.preventDefault()
      onChange(posToValue((e.touches ? e.touches[0].clientX : e.clientX) - offset.current))
    }
    const up = () => { setDrag(false); onEnd?.() }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [drag, onChange, onEnd, posToValue])

  const key = e => {
    if (disabled) return
    // The arrow pointing at the inline-end (max) end still increases; in RTL that is Left.
    const inc = document.documentElement.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    const dec = document.documentElement.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
    const d = e.key === inc || e.key === 'ArrowUp' ? step
      : e.key === dec || e.key === 'ArrowDown' ? -step : 0
    if (!d) return
    e.preventDefault()
    onChange(Math.min(max, Math.max(min, Math.round((value + d) * 1000) / 1000)))
    onEnd?.()
  }

  return (
    <div
      ref={ref}
      className={'sld' + (drag ? ' dragging' : '') + ' ' + className}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      aria-label={ariaLabel} aria-valuetext={ariaValueText}
      aria-disabled={disabled}
      data-nodrag                                  /* keeps the sheet from swipe-dismissing */
      onKeyDown={key}
      onPointerDown={e => {
        if (disabled) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        const r = e.currentTarget.getBoundingClientRect()
        // The knob is measured from inline-start: left in LTR, right in RTL.
        const knobX = document.documentElement.dir === 'rtl'
          ? r.right - (pct / 100) * r.width
          : r.left + (pct / 100) * r.width
        const d = e.clientX - knobX
        offset.current = Math.abs(d) <= SLIDER_GRAB_PX ? d : 0
        setDrag(true)
        if (!offset.current) onChange(posToValue(e.clientX))
      }}
    >
      <span className="sld-track"><span className="sld-fill" style={{ width: pct + '%' }} /></span>
      <span className="sld-knob" style={{ insetInlineStart: pct + '%' }} />
    </div>
  )
}

/* ============================ checkbox ============================ */

export function Check({ checked, onChange, className = '', size, label, tour }) {
  return (
    <button
      data-tour={tour}
      role="checkbox"
      aria-checked={!!checked}
      aria-label={label}
      className={'chk' + (checked ? ' on' : '') + ' ' + className}
      style={size ? { width: size, height: size } : null}
      onClick={() => onChange(!checked)}
    >
      <Icon name="check" />
    </button>
  )
}

/* ============================ grouped list ============================ */

// The inset-grouped list is the app's main structural primitive: a titled
// section holding rows separated by hairlines that stop short of the leading
// edge, so the icon column reads as a continuous rail.
export function Section({ title, footer, children, className = '', tour }) {
  const id = useId()
  return (
    <section className={'sect ' + className} data-tour={tour} aria-labelledby={title ? id : undefined}>
      {title && <h2 className="sect-t" id={id}>{title}</h2>}
      <div className="sect-b">{children}</div>
      {footer && <p className="sect-f">{footer}</p>}
    </section>
  )
}

/** How long a value may be and still sit beside a row's title and subtitle on a phone. */
export const VALUE_BESIDE_MAX = 14
/** The same on a 320 px phone, for a row with or without an icon and subtitle. */
export const VALUE_BESIDE_MAX_SMALL = 11

export function Row({ icon, iconTint, title, subtitle, value, accessory = 'none', onClick, danger, children, className = '', tour }) {
  const Tag = onClick ? 'button' : 'div'
  // A worded value on a row that also has a subtitle ("Wie die Arbeitssätze" beside "Pause vor der
  // nächsten Übung") leaves the title a column a word wide on a phone: it goes under the text
  // there instead (index.css .lrow-vlong). Numbers and short words stay beside the title.
  const vlong = icon && subtitle && !children && typeof value === 'string' && value.length > VALUE_BESIDE_MAX
  // On the narrowest phones (index.css, 359 px) a shorter one already goes there: "Wie im Profil (kg)".
  const vsmall = !vlong && onClick && !children && typeof value === 'string' && value.length > VALUE_BESIDE_MAX_SMALL
  const id = useId()
  return (
    <Tag className={'lrow' + (onClick ? ' tap' : '') + (danger ? ' danger' : '') + (vlong ? ' lrow-vlong' : vsmall ? ' lrow-vsmall' : '') + ' ' + className} onClick={onClick} data-tour={tour}>
      {icon && <span className="lrow-i" style={iconTint ? { '--tint': iconTint } : null}><Icon name={icon} /></span>}
      <span className="lrow-m">
        <span className="lrow-t" id={id}>{title}</span>
        {subtitle && <span className="lrow-s">{subtitle}</span>}
      </span>
      <RowTitle.Provider value={id}>{children}</RowTitle.Provider>
      {value != null && <span className="lrow-v">{value}</span>}
      {accessory === 'chevron' && <Icon name="chevronRight" className="lrow-c" />}
      {accessory === 'check' && <Icon name="check" className="lrow-k" />}
    </Tag>
  )
}

/* ============================ picker ============================ */

// Replaces <select>. A native select opens a system list that ignores the app's
// theme entirely — on dark mode it flashes a white sheet — and can't show more
// than a bare label per option. This opens our own sheet with a checkmark on the
// current value, which is also how iOS itself handles a long option list.
export function SelectRow({ icon, iconTint, title, subtitle, value, options, onChange, sheetTitle, stackedValue = false, search }) {
  const cur = options.find(o => o.value === value)
  const open = () => {
    const { openSheet } = require_ui()
    const h = openSheet(close => <SelectSheet title={sheetTitle || title} value={value} options={options}
      onChange={onChange} search={search} close={close} />)
    return h
  }
  return (
    <Row icon={icon} iconTint={iconTint} title={title} subtitle={subtitle} value={cur ? cur.label : value} accessory="chevron" onClick={open}
      className={stackedValue ? 'lrow-stack-value' : ''} />
  )
}

/** The picker sheet of SelectRow on its own, for a control that is not a row (Stats' menu buttons). */
export function openSelectSheet({ title, value, options, onChange, search }) {
  const { openSheet } = require_ui()
  return openSheet(close => <SelectSheet title={title} value={value} options={options} onChange={onChange} search={search} close={close} />)
}

/**
 * A compact button that names the current choice and opens the picker sheet: for a choice that
 * would overflow a segmented control (Stats: the chart of an exercise, the muscles' period).
 * The accessible name says what is chosen for what ("Period: Week").
 */
export function MenuButton({ title, value, options, onChange, className = '' }) {
  const cur = options.find(o => o.value === value) || options[0]
  return <Button size="sm" trailingIcon="chevronDown" className={'menu-btn' + (className ? ' ' + className : '')}
    aria-haspopup="dialog" aria-label={title + ': ' + (cur?.label ?? '')}
    onClick={() => openSelectSheet({ title, value, options, onChange })}>{cur?.label}</Button>
}

function SelectSheet({ title, value, options, onChange, search, close }) {
  const [query, setQuery] = useState('')
  const inputRef = useRef(null)
  const firstVisibleRef = useRef(null)
  const syncPickerViewport = useCallback(() => {
    const input = inputRef.current
    const sheet = input?.closest('.sheet')
    const viewport = window.visualViewport
    if (!sheet || !viewport) return
    // the visual viewport, or on Android 15 the keyboard the app passes (lib/native-keyboard.js)
    const { bottomInset, visualHeight } = sheetKeyboardInsets(window)
    sheet.style.setProperty('--picker-keyboard-bottom', `${bottomInset}px`)
    sheet.style.setProperty('--picker-visual-height', `${visualHeight}px`)
  }, [])
  const matcher = typeof search === 'function' ? search : search?.match
  // `search.more`: options that only a search brings, listed after the ones it leaves.
  const more = search?.more
  const extra = useMemo(() => (more && query.trim() ? more(query) : []), [more, query])
  const matching = matcher ? options.filter(o => matcher(o, query)) : options
  const visible = extra.length ? [...matching, ...extra] : matching

  useEffect(() => {
    if (!search) return
    const viewport = window.visualViewport
    if (!viewport) return
    const sync = () => syncPickerViewport()
    sync()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    window.addEventListener(NATIVE_KEYBOARD_EVENT, sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      window.removeEventListener(NATIVE_KEYBOARD_EVENT, sync)
      const sheet = inputRef.current?.closest('.sheet')
      sheet?.style.removeProperty('--picker-keyboard-bottom')
      sheet?.style.removeProperty('--picker-visual-height')
    }
  }, [search, syncPickerViewport])

  // Filtering can leave the first result underneath the mobile keyboard. Keep the
  // correction local to the sheet instead of letting focus/scrollIntoView move the page.
  useEffect(() => {
    if (!query.trim() || !visible.length) return
    const input = inputRef.current
    if (!input || document.activeElement !== input) return
    const schedule = callback => window.requestAnimationFrame
      ? window.requestAnimationFrame(callback)
      : window.setTimeout(callback, 0)
    const cancel = frame => window.cancelAnimationFrame
      ? window.cancelAnimationFrame(frame)
      : window.clearTimeout(frame)
    const frame = schedule(() => {
      if (document.activeElement !== input) return
      const option = firstVisibleRef.current
      const sheet = option?.closest('.sheet')
      if (!option || !sheet) return
      const viewport = window.visualViewport
      const visualBottom = viewport ? (viewport.offsetTop || 0) + viewport.height : window.innerHeight
      const sheetBottom = sheet.getBoundingClientRect().bottom || visualBottom
      const hiddenBy = option.getBoundingClientRect().bottom - Math.min(visualBottom, sheetBottom) + 8
      if (hiddenBy <= 0) return
      const maxScroll = Math.max(0, sheet.scrollHeight - sheet.clientHeight)
      const nextScroll = Math.min(maxScroll, Math.max(0, sheet.scrollTop + hiddenBy))
      if (nextScroll !== sheet.scrollTop) sheet.scrollTop = nextScroll
    })
    return () => cancel(frame)
  }, [query, visible.length])

  return (
    <>
      <h3>{title}</h3>
      {search && <div className="picker-search">
        <SearchField value={query} onChange={e => setQuery(e.target.value)} onInput={e => setQuery(e.target.value)}
          onClear={() => setQuery('')} onFocus={syncPickerViewport} ref={inputRef} placeholder={search.placeholder} aria-label={search.label || search.placeholder} />
      </div>}
      <div className="sect-b">
        {visible.map((o, index) => (
          <button key={o.value} ref={index === 0 ? firstVisibleRef : undefined} className="lrow tap" onClick={() => { close(); onChange(o.value) }}>
            <span className="lrow-m"><span className="lrow-t">{o.label}</span>
              {o.subtitle && <span className="lrow-s">{o.subtitle}</span>}</span>
            {o.value === value && <Icon name="check" className="lrow-k" />}
          </button>
        ))}
        {!visible.length && search && <div className="empty">
          <div className="ico"><Icon name="magnifier" /></div>{search.emptyLabel}
        </div>}
      </div>
      <div style={{ height: 8 }} />
    </>
  )
}

/** Multi-select row for additive exercise metadata. The sheet mirrors selection locally so
 * each tap updates its checkmark immediately while the caller persists the value. */
// `summary` replaces the joined labels on the row (a count, when the names would run long);
// `hint` is a line under the sheet's title; `search` filters the list, as SelectRow's does.
export function MultiSelectRow({ icon, iconTint, title, values, options, onToggle, sheetTitle, noneLabel, doneLabel, summary, hint, search, max, className = '' }) {
  const selected = options.filter(o => values.includes(o.value))
  const shown = selected.length ? (summary ?? selected.map(o => o.label).join(', ')) : (noneLabel || '')
  const open = () => {
    const { openSheet } = require_ui()
    openSheet(close => <MultiSelectSheet values={values} options={options} onToggle={onToggle}
      title={sheetTitle || title} doneLabel={doneLabel} hint={hint} search={search} max={max} close={close} />)
  }
  return (
    <Row icon={icon} iconTint={iconTint} title={title} value={shown} accessory="chevron" onClick={open} className={className} />
  )
}

function MultiSelectSheet({ values, options, onToggle, title, doneLabel, hint, search, max, close }) {
  const [sel, setSel] = useState(values)
  const [query, setQuery] = useState('')
  const full = max > 0 && sel.length >= max
  const toggle = value => {
    if (full && !sel.includes(value)) return
    setSel(current => current.includes(value) ? current.filter(x => x !== value) : [...current, value])
    onToggle(value)
  }
  const matcher = typeof search === 'function' ? search : search?.match
  const visible = matcher && query.trim() ? options.filter(o => matcher(o, query)) : options
  return (
    <>
      <h3>{title}</h3>
      {hint && <p className="small dim" style={{ margin: '0 0 12px' }}>{hint}</p>}
      {search && <div className="picker-search">
        <SearchField value={query} onChange={e => setQuery(e.target.value)} onInput={e => setQuery(e.target.value)}
          onClear={() => setQuery('')} placeholder={search.placeholder} aria-label={search.label || search.placeholder} />
      </div>}
      <div className="sect-b">
        {!visible.length && search && <div className="empty">
          <div className="ico"><Icon name="magnifier" /></div>{search.emptyLabel}
        </div>}
        {visible.map(o => {
          const on = sel.includes(o.value)
          return (
            <button key={o.value} className={'lrow tap' + (on ? ' on' : '')} aria-pressed={on} disabled={full && !on} onClick={() => toggle(o.value)}>
              <span className="lrow-m"><span className="lrow-t">{o.label}</span>
                {o.subtitle && <span className="lrow-s">{o.subtitle}</span>}</span>
              {on && <Icon name="check" className="lrow-k" />}
            </button>
          )
        })}
      </div>
      <div style={{ height: 8 }} />
      <Button variant="primary" onClick={close}>{doneLabel || 'Done'}</Button>
    </>
  )
}

// Late import keeps this module free of a cycle at load time (useUI pulls in the
// store, which pulls in helpers that import controls).
let _ui = null
export function bindUI(store) { _ui = store }
function require_ui() {
  if (!_ui) throw new Error('ui store not bound — call bindUI(useUI) once at boot')
  return _ui.getState()
}

/* ============================ buttons ============================ */

export function Button({ variant = 'plain', size, icon, trailingIcon, children, className = '', ...rest }) {
  return (
    <button className={`btn ${variant}${size ? ' ' + size : ''} ${className}`} {...rest}>
      {icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
      {trailingIcon && <Icon name={trailingIcon} />}
    </button>
  )
}
