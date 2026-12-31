// Resistance bands (lib/bands.js, Reddit): the chips under a set that say which bands it was done
// with, the same chips for a plan slot's starting bands, and the editor for your own bands
// (Settings → Equipment → Resistance bands).
import { useEffect, useId, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.ts'
import { bandsOf, cleanBands, starterBands, newBandId, setBandsOf, bandLabel, BAND_COLORS, BAND_PALETTE, inBandPalette, bandColourName, BAND_NAME_MAX, BAND_LEVEL_MAX, MAX_BANDS, bandRangesOf, bandRangeInfo, bandRangeKg, withBandRange } from '../lib/bands.js'
import { Button, TextField, NumberField } from './ui.jsx'
import Icon from './Icon.jsx'
import { useListReorder, moved } from '../lib/use-list-reorder.js'

const KG_PER_LB = 0.45359237
const update = (...a) => useStore.getState().update(...a)
// A band range in kg as the profile shows weights, to a tenth: "15–35 kg", or "20 kg" for one value.
const rangeText = (range, unit) => {
  const [lo, hi] = range.map(kg => fmtNum(Math.round((unit === 'lb' ? kg / KG_PER_LB : kg) * 10) / 10))
  return lo === hi ? `${lo} ${unit}` : `${lo}–${hi} ${unit}`
}

/**
 * One chip per band; a tap picks or unpicks it. `value` is the picked ids, `onToggle(id)` the
 * tap. Without any bands yet, one chip that opens the editor instead.
 */
export function BandChips({ value, onToggle, className = '', label }) {
  const list = useStore(s => s.S.bands)
  const ranges = useStore(s => s.S.bandRanges)
  const unit = useStore(s => s.S.unit)
  const bands = bandsOf({ bands: list })
  const picked = new Set(value || [])
  // The picked bands' rated range together, shown once it is a range rather than one value.
  const range = bandRangeKg(setBandsOf({ bands: value }), bands, ranges)
  if (!bands.length) {
    return <div className={'bandchips ' + className}>
      <button type="button" className="chip add" onClick={() => bandsSheet()}><Icon name="plus" />{t('Add your bands')}</button>
    </div>
  }
  return <div className={'bandchips ' + className} role="group" aria-label={label || t('Bands')}>
    {bands.map(b => (
      <button key={b.id} type="button" className={'chip band nocap' + (picked.has(b.id) ? ' on-band' : '')}
        style={{ '--band': b.color }} aria-pressed={picked.has(b.id)} onClick={() => onToggle(b.id)}>
        <span className="banddot" aria-hidden="true" />{b.name}{b.level && <span className="band-lvl">{b.level}</span>}
      </button>
    ))}
    {range && range[0] !== range[1] && <span className="band-range">{rangeText(range, unit === 'lb' ? 'lb' : 'kg')}</span>}
  </div>
}

/**
 * A text field that keeps what is typed while typing. Every keystroke saves, and saving trims
 * (cleanBand), so a space vanished the moment it was typed ("Level 3" came out "Level3") and an
 * emptied name snapped back to the old one (night QA 146). The draft shows until the field is left.
 */
function DraftField({ value, onSave, ...rest }) {
  const [draft, setDraft] = useState(null)
  return <TextField className="input" {...rest} value={draft ?? value}
    onChange={e => { setDraft(e.target.value); onSave(e.target.value) }} onBlur={() => setDraft(null)} />
}

/** The editor: your bands, lightest first. Order is what "a heavier band" means to progression. */
function BandsSheet({ close }) {
  const S = useStore(s => s.S)
  const lb = S.unit === 'lb'
  const bands = bandsOf(S)
  const ranges = bandRangesOf(S)
  const [editing, setEditing] = useState(null)
  const save = list => update(s => { s.bands = cleanBands(list) })
  // A range writes the band's kg and its entry in one change, so one edit is one sync stamp.
  const setRange = (id, lo, hi) => update(s => {
    if (!bandsOf(s).some(b => b.id === id)) return
    const out = withBandRange(s, id, lo, hi)
    s.bands = out.bands
    if (Object.keys(out.bandRanges).length) s.bandRanges = out.bandRanges
    else delete s.bandRanges
  })
  const remove = id => {
    update(s => {
      s.bands = cleanBands(bandsOf(s).filter(x => x.id !== id))
      const { [id]: _gone, ...left } = bandRangesOf(s)
      if (Object.keys(left).length) s.bandRanges = left
      else delete s.bandRanges
    })
    setEditing(null)
  }
  const move = (i, d) => {
    const j = i + d
    if (j < 0 || j >= bands.length) return
    const next = bands.slice()
    ;[next[i], next[j]] = [next[j], next[i]]
    save(next)
  }
  const patch = (id, p) => save(bands.map(b => (b.id === id ? { ...b, ...p } : b)))
  // Hold a band and drag it, like every list in the app; the arrows stay for a keyboard.
  const reorder = useListReorder(bands.length, (from, to) => save(moved(bands, from, to)))
  const add = () => {
    const id = newBandId(bands)
    save([...bands, { id, name: t('Band {0}', bands.length + 1), color: BAND_COLORS[bands.length % BAND_COLORS.length] }])
    setEditing(id)
  }
  // Resistance is stored in kg like every weight; shown and typed in the profile's unit.
  const shown = kg => (kg > 0 ? Math.round((lb ? kg / KG_PER_LB : kg) * 10) / 10 : null)
  const stored = v => (Number(v) > 0 ? (lb ? Number(v) * KG_PER_LB : Number(v)) : null)
  const rowRange = b => {
    const { range } = bandRangeInfo(b, ranges)
    return range ? rangeText(range, S.unit) : ''
  }
  return <>
    <h3>{t('Resistance bands')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('Lightest at the top. Tap a band under a set to say you used it, two at once if you doubled up. When every set hits the top of its reps, the next session hands you the next band.')}
    </div>
    <div className="muted small" style={{ marginBottom: 14 }}>{t('No colours on yours? Name them by level instead, like “Level 3”, and keep the grey.')}</div>
    {bands.length > 0 && <div className="list menu-list bandlist" style={{ marginBottom: 12 }} ref={reorder.listRef}>
      {bands.map((b, i) => <div key={b.id} className="bandrow" data-reorder-row data-reorder-key={b.id} style={reorder.rowStyle(i)} {...reorder.press(i)}>
        {bands.length > 1 && <button type="button" className="reorder-grip" aria-label={t('Move {0}', b.name)} title={t('Drag to reorder')} {...reorder.handle(i)}><Icon name="grip" /></button>}
        <button type="button" className="bandrow-main" data-row-open aria-expanded={editing === b.id} onClick={() => setEditing(editing === b.id ? null : b.id)}>
          <span className="banddot big" style={{ '--band': b.color }} aria-hidden="true" />
          <span className="bandrow-name">{bandLabel(b)}</span>
          <span className="dim small">{rowRange(b)}</span>
        </button>
        <button type="button" className="vh" aria-label={t('Move {0} up', b.name)} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="chevronUp" /></button>
        <button type="button" className="vh" aria-label={t('Move {0} down', b.name)} disabled={i === bands.length - 1} onClick={() => move(i, 1)}><Icon name="chevronDown" /></button>
        {editing === b.id && <div className="bandedit">
          <DraftField value={b.name} maxLength={BAND_NAME_MAX} aria-label={t('Name')}
            onSave={v => { if (v.trim()) patch(b.id, { name: v }) }} />
          <DraftField value={b.level || ''} maxLength={BAND_LEVEL_MAX} aria-label={t('Level or strength (optional)')}
            placeholder={t('Level or strength (optional), like “Heavy”')} onSave={v => patch(b.id, { level: v })} />
          <div className="bandswatches" role="radiogroup" aria-label={t('Colour')}>
            {/* light, middle, dark: one column per hue */}
            {BAND_PALETTE.flat().map(c => <button key={c} type="button" role="radio" aria-checked={b.color === c} aria-label={bandColourName(c)}
              className={'bandswatch' + (b.color === c ? ' on' : '')} style={{ '--band': c }} onClick={() => patch(b.id, { color: c })} />)}
          </div>
          <BandColorInput value={b.color} onPick={c => patch(b.id, { color: c })} />
          <BandRangeFields band={b} ranges={ranges} unit={S.unit} shown={shown} stored={stored} onSet={(lo, hi) => setRange(b.id, lo, hi)} />
          <Button variant="danger" size="sm" icon="trash" onClick={() => remove(b.id)}>{t('Remove {0}', b.name)}</Button>
        </div>}
      </div>)}
    </div>}
    {!bands.length && <Button onClick={() => update(s => { s.bands = starterBands(); delete s.bandRanges })} style={{ marginBottom: 8 }}>{t('Start with the usual five')}</Button>}
    {bands.length < MAX_BANDS && <Button icon="plus" onClick={add} style={{ marginBottom: 8 }}>{t('Add a band')}</Button>}
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}

/**
 * A band's resistance as a range, low and high in the profile's unit, as band makers rate loop
 * bands ("15–35 kg"). One value is both: the high stays empty while it equals the low and shows
 * the low as its placeholder, so a band with a single resistance is edited as before.
 *
 * The two fields are drafts while typed in and the range is saved once focus leaves them, the
 * editor closes or the page is hidden. Saving each keystroke broke the pair: with a low of 20, a
 * high typed as 2, 20, 200 read "20" as one value and emptied the field, and clearing the low to
 * retype it filled it from the high. A bound not typed in keeps its stored kg, not the tenth the
 * field shows. A draft keeps the unit it was started in, shown and saved, if a sync changes the
 * profile's unit while it is open. When an older app has changed the band's resistance since the range was set
 * (bandRangeInfo, stale), the fields show that resistance with a note to check the range.
 */
function BandRangeFields({ band, ranges, unit, shown, stored, onSet }) {
  const { range, stale } = bandRangeInfo(band, ranges)
  const own = range || [null, null]
  const lo = shown(own[0])
  const high = own[1] !== own[0] ? shown(own[1]) : null
  // { lo, hi, loT, hiT, unit, toKg }: what is typed, which of the two fields were typed in, and
  // the unit it is typed in with its conversion to kg, taken at the first keystroke.
  const [draft, setDraft] = useState(null)
  const edit = (key, v) => setDraft(d => ({ lo, hi: high, loT: false, hiT: false, unit, toKg: stored, ...d, [key]: v, [key + 'T']: true }))
  const latest = useRef(null)
  latest.current = { draft, own, high, onSet }
  const commit = () => {
    const { draft: d, own: kg, high: hi, onSet: set } = latest.current
    if (!d) return false
    latest.current.draft = null
    setDraft(null)
    set(d.loT ? d.toKg(d.lo) : kg[0], d.hiT ? d.toKg(d.hi) : hi != null ? kg[1] : null)
    return true
  }
  // Closing the editor unmounts the fields without a blur, and a phone switching apps may hide or
  // discard the page with a field still focused. The store flushes its debounced sync and file
  // mirror on the same events, and its listeners came first: what is saved here goes out with a
  // flush of its own.
  useEffect(() => {
    const hide = () => { if (commit()) useStore.getState().flush() }
    const vis = () => { if (document.visibilityState === 'hidden') hide() }
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('pagehide', hide)
    document.addEventListener('pause', hide)
    return () => {
      document.removeEventListener('visibilitychange', vis)
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('pause', hide)
      commit()
    }
  }, [])
  const labelId = useId()
  const shownUnit = draft ? draft.unit : unit
  const loShown = draft ? draft.lo : lo
  const hiShown = draft ? draft.hi : high
  return <div>
    <div id={labelId} className="muted small bandrange-label">{t('Resistance ({0}, optional)', shownUnit)}</div>
    <div className="bandrange" role="group" aria-labelledby={labelId} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) commit() }}>
      <NumberField className="input" decimal nullable value={loShown ?? ''} placeholder={t('Low ({0})', shownUnit)}
        aria-label={t('Low ({0})', shownUnit)} onChange={v => edit('lo', v)} />
      <span className="dim" aria-hidden="true">–</span>
      <NumberField className="input" decimal nullable value={hiShown ?? ''} placeholder={loShown != null ? fmtNum(loShown) : t('High ({0})', shownUnit)}
        aria-label={t('High ({0})', shownUnit)} onChange={v => edit('hi', v)} />
    </div>
    {stale && <div className="small" role="status" style={{ marginTop: 6 }}>{t('Changed on another device: check the range')}</div>}
  </div>
}

/**
 * Any colour at all, after the swatches: the system's colour picker. Saved once the picker is
 * closed (the native change event), not on every step of a drag through it, so one pick is one
 * edit to sync. Marked as picked while the band's colour is none of the swatches.
 */
function BandColorInput({ value, onPick }) {
  const ref = useRef(null)
  const pick = useRef(onPick)
  pick.current = onPick
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const on = () => { if (/^#[0-9a-f]{6}$/i.test(el.value)) pick.current(el.value.toLowerCase()) }
    el.addEventListener('change', on)
    return () => el.removeEventListener('change', on)
  }, [])
  // A swatch picked meanwhile: the picker opens on the band's colour, not on the last one typed.
  useEffect(() => { if (ref.current && ref.current.value !== value) ref.current.value = value }, [value])
  const own = !inBandPalette(value)
  return <label className={'bandcustom' + (own ? ' on' : '')}>
    <span className="bandswatch bandcustom-sw" style={{ '--band': value }} aria-hidden="true" />
    <input ref={ref} type="color" className="bandcustom-in" defaultValue={value} />
    <span>{t('Any colour')}</span>
  </label>
}

export const bandsSheet = () => useUI.getState().openSheet(close => <BandsSheet close={close} />)

/** "Red + Yellow" as dots, for a plan line or a summary. */
export function BandDots({ ids }) {
  const list = useStore(s => s.S.bands)
  const m = new Map(bandsOf({ bands: list }).map(b => [b.id, b]))
  const picked = setBandsOf({ bands: ids })
  if (!picked.length) return null
  return <span className="banddots" aria-hidden="true">{picked.map(id => <span key={id} className="banddot" style={{ '--band': m.get(id)?.color || '#8d8d8d' }} />)}</span>
}
