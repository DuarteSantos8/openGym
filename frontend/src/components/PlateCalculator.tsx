import type { Entry, SetMode, State, WeightUnit } from '../types/model.ts'
import type { Exercise } from '../types/library.ts'
import type { Side } from '../types/training.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { BAR_TYPES, barTypeWeight, usesBar } from '../lib/bar.ts'
import { exUnitOf, inEntryUnit, viewEntry } from '../lib/ex-unit.js'
import { cleanNum, fmtPlate, uid } from '../lib/format.ts'
import { exerciseNameClass, exerciseNameFor, t } from '../lib/i18n.js'
import { isOn } from '../lib/modules.js'
import { NATIVE_KEYBOARD_EVENT, revealAboveKeyboard } from '../lib/native-keyboard.js'
import { baseWeightFor, inventoryFor, loadKindFor, plateStack } from '../lib/plates.ts'
import { barName, plateText } from '../lib/plate-text.js'
import { sheetKeyboardInsets, useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import { isSideSet, markWarmupEdited, setDropAt, setSideDropAt, setSideField, WEIGHT_ORIGIN_MANUAL } from '../lib/workout-model.ts'
import { Button, Stepper } from './ui.jsx'
import Icon from './Icon.jsx'
import './PlateCalculator.css'

// Keep the action out of swipe rows and other transformed ancestors of the input.
function CalculatorKey({ open }: { open: () => void }) {
  const key = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = key.current
    if (!element) return
    const viewport = window.visualViewport
    const sync = () => {
      element.style.bottom = sheetKeyboardInsets(window).bottomInset + 'px'
    }
    const field = document.activeElement
    const reveal = () => {
      sync()
      if (field === document.activeElement) revealAboveKeyboard(field, window, element.offsetHeight)
    }
    reveal()
    window.addEventListener('resize', reveal)
    viewport?.addEventListener('resize', reveal)
    viewport?.addEventListener('scroll', sync)
    window.addEventListener(NATIVE_KEYBOARD_EVENT, reveal)
    return () => {
      window.removeEventListener('resize', reveal)
      viewport?.removeEventListener('resize', reveal)
      viewport?.removeEventListener('scroll', sync)
      window.removeEventListener(NATIVE_KEYBOARD_EVENT, reveal)
    }
  }, [])
  return createPortal(<div className="plate-key" ref={key}>
    <button type="button" onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}
      onClick={open}><Icon name="calculator" />{t('Calculator')}</button>
  </div>, document.body)
}

// Both workout layouts pass the exercise's view (including its weight unit and gym).
export function plateCalculator(S: State, entryIdx: number, ex: Exercise, mode: SetMode, step: number) {
  const active = S.active
  if (!active) return null
  if (mode !== 'reps' || active.editingWorkoutId || !usesBar(ex) || !isOn(S, 'plates') || loadKindFor(S, ex.id) !== 'pairs') return null
  const entry = active.entries[entryIdx]
  if (!entry) return null
  return (i: number, side?: Side | null, drop?: number) => {
    const row = entry.sets[i]
    const part = side ? row?.sides?.[side] : row
    if (!row || !part || row.done || part.done || (!side && isSideSet(row))) return null
    const weight = drop == null ? part.w : part.drops?.[drop]?.w
    const open = () => {
      // Keep this separate from occurrenceId, which controls the mounted list key.
      // The calculator must recognize the entry even after a cross-tab reorder.
      const calculatorEntryId = entry.calculatorEntryId || uid()
      if (!entry.calculatorEntryId) {
        useStore.getState().update((s: State) => {
          const selected = s.active?.entries[entryIdx]
          if (selected && s.active?.id === active.id && selected.id === ex.id && !selected.calculatorEntryId) {
            selected.calculatorEntryId = calculatorEntryId
          }
        }, false)
      }
      // A watch can finish or replace the set while the sheet is open.
      const apply = (w: number) => {
        const { S: now, update } = useStore.getState()
        const current = now.active?.entries[entryIdx]
        if (now.active?.id !== active.id || now.active?.editingWorkoutId || current?.id !== ex.id ||
            current.calculatorEntryId !== calculatorEntryId || current.sets.length !== entry.sets.length || exUnitOf(now, ex.id) !== S.unit ||
            JSON.stringify(viewEntry(now, current).sets[i]) !== JSON.stringify(row)) {
          useUI.getState().toast(t('Your workout moved on, so this one no longer fits.'))
          return
        }
        // Applying a calculated total is scoped to the chosen field. A normal typed edit
        // can cascade to later sets or regenerate the warm-up ramp.
        update((s: State) => inEntryUnit(s, entryIdx, (e: Entry) => {
          const set = e.sets[i]!
          if (drop != null) {
            e.sets[i] = side ? setSideDropAt(set, side, drop, { w }) : setDropAt(set, drop, { w }) ?? set
          } else {
            const next = side ? setSideField(set, side, 'w', w) : { ...set, w }
            const edited = side ? next.sides![side]! : next
            edited.weightOrigin = WEIGHT_ORIGIN_MANUAL
            e.sets[i] = markWarmupEdited(next, 'w')
          }
        }))
      }
      useUI.getState().openSheet((close: () => void) => <PlateCalculator S={S} ex={ex} step={step} weight={weight} apply={apply} close={close} />)
    }
    return { open, displayStep: 0.01, content: <CalculatorKey open={open} /> }
  }
}

// Show the heavy plates closest to the collars, with the same colours on the size buttons.
function colour(w: number, unit: WeightUnit) {
  const sizes = unit === 'kg' ? [25, 20, 15, 10, 5] : [55, 45, 35, 25, 10]
  return ['#e24b4b', '#3980df', '#eab83e', '#32a777', '#aaaeb8'][sizes.indexOf(w)] || '#838899'
}

function LoadedBar({ plates, unit, type }: { plates: number[], unit: WeightUnit, type?: string }) {
  const max = unit === 'kg' ? 25 : 45
  const sleeve = <div className="plate-sleeve">
    {plates.map((w, i) => <span key={i} className="plate-disc"
      style={{ backgroundColor: colour(w, unit), height: (24 + 54 * Math.min(1, Math.sqrt(w / max))) + '%' }} />)}
  </div>
  const shape = type === 'ez barbell' ? 'M0 30H11L25 21L44 39L55 30H65L76 39L95 21L109 30H120'
    : type === 'trap bar' ? 'M0 30H10L34 6H86L110 30L86 54H34L10 30M110 30H120M34 6V54M86 6V54' : null
  return <div className="plate-bar" aria-hidden="true" dir="ltr">
    {sleeve}
    {shape ? <svg className="plate-grip" viewBox="0 0 120 60">
      <path d={shape} fill="none" stroke="#9297a1" strokeWidth="7" strokeLinejoin="round" />
      <path d={shape} fill="none" stroke="#d4d7de" strokeWidth="2" transform="translate(0 -1)" />
    </svg> : <div className={type === 'short bar' ? 'plate-shaft short' : 'plate-shaft'} />}
    {sleeve}
  </div>
}

type BarOption = { type?: string, label: string, w: number }

function barChoices(S: State, ex: Exercise, initialBar: number) {
  const options: BarOption[] = BAR_TYPES.flatMap(type => {
    const w = barTypeWeight(S, type)
    return w == null ? [] : [{ type, label: barName(type), w }]
  })
  options.push({ type: 'none', label: t('No bar'), w: 0 })
  const type = initialBar === 0 ? 'none' : ex.eq
  let initial = options.find(o => o.type === type && o.w === initialBar)
  // Keep an exercise override selectable without replacing its gym preset.
  if (!initial) {
    initial = { type, label: t('Custom'), w: initialBar }
    options.push(initial)
  }
  return { options, initial }
}

interface CalculatorProps {
  S: State
  ex: Exercise
  step: number
  weight?: number | null
  apply: (weight: number) => void
  close: () => void
}

function PlateCalculator({ S, ex, step, weight, apply, close }: CalculatorProps) {
  const ref = useRef<HTMLDivElement>(null)
  const sync = useSheetKeyboard(ref, true, { reveal: true })
  const { unit = 'kg' } = S
  // Keep hundredths on screen even when the +/- buttons move in larger increments.
  const initialBar = cleanNum(baseWeightFor(S, ex.id), 0.01)
  const { options, initial } = barChoices(S, ex, initialBar)
  const [choice, setChoice] = useState<{ type?: string, w: number | null }>(initial)
  const bar = choice.w
  const [target, setTarget] = useState<number | null>(cleanNum(weight || initialBar, 0.01))
  const [excluded, setExcluded] = useState<number[]>([])
  const inventory = inventoryFor(S)
  // Split the difference before rounding. Rounding up each side separately
  // can put more than the requested weight on the bar (134.99 lb on a 45 lb bar).
  const valid = target != null && target > 0 && bar != null && Number.isSafeInteger(Math.round(target * 100)) && Number.isSafeInteger(Math.round(bar * 100))
  const rest = valid ? Math.round(target * 100) - Math.round(bar * 100) : 0
  const { plates } = plateStack(rest / 200, inventory.filter(p => !excluded.includes(p.w)))
  const loaded = plates.reduce((sum, w) => sum + 2 * w, 0)
  const total = (Math.round((bar ?? 0) * 100) + loaded * 100) / 100
  const short = rest / 100 - loaded
  const canApply = valid && rest >= 0 && total > 0
  const fmt = (w: number) => fmtPlate(w) + ' ' + unit
  const summary = !valid ? '–' : plateText({ kind: 'pairs', plates, barOnly: !plates.length, underBar: rest < 0, bar }, { unit })
  return <div className="plate-calc kb-lift" ref={ref} onFocus={sync}>
    <h3>{t('Calculator')}</h3>
    <div className={'small muted ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</div>
    <div className="plate-preview" role="status" aria-atomic="true">
      <strong>{canApply ? fmt(total) : '–'}</strong>
      <LoadedBar plates={plates} unit={unit} type={choice.type} />
      <div>{summary}</div>
      {short > 0 && <div className="plate-short">{t('{0} short', fmt(short))}</div>}
    </div>
    <div className="row cfgrow">
      <Stepper displayStep={0.01} label={t('Target weight')} value={target} step={step} onChange={setTarget} nullable invalid={!valid || rest < 0} />
      <Stepper displayStep={0.01} label={t('Bar ({0})', unit)} value={bar} step={unit === 'kg' ? 2.5 : 5}
        onChange={(w: number | null) => setChoice({ w })} nullable invalid={bar == null} />
    </div>
    <div className="bar-options" role="group" aria-label={t('Bar')}>
      {options.map(option => {
        const active = choice.type === option.type && bar === option.w
        return <button type="button" key={`${option.type}:${option.w}`} aria-pressed={active} onClick={() => setChoice(option)}>
          <span>{option.label}</span>{' '}<bdi>{fmt(option.w)}{active && <Icon name="check" />}</bdi>
        </button>
      })}
    </div>
    <h4 className="sec">{t('Plates')} ({unit})</h4>
    <div className="plate-options">
      {inventory.map(({ w, n }) => {
        const on = !excluded.includes(w)
        return <button type="button" key={w} aria-pressed={on} aria-label={fmt(w) + ', ' + n + ' ' + t('pairs')} onClick={() =>
          setExcluded(on ? [...excluded, w] : excluded.filter(x => x !== w))}>
          <i style={{ backgroundColor: colour(w, unit) }} />{fmtPlate(w)} <small>×{n}</small>
        </button>
      })}
    </div>
    <p className="small muted">{t('Only the total weight is applied to this set.')}</p>
    <div className="plate-actions">
      <Button onClick={close}>{t('Cancel')}</Button>
      <Button variant="primary" disabled={!canApply} onClick={() => { apply(total); close() }}>
        {t('Apply')}{canApply && ' · ' + fmt(total)}
      </Button>
    </div>
  </div>
}
