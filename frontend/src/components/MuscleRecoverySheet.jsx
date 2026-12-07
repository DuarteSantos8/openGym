import { useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { dateLocale } from '../lib/i18n-core.js'
import { uid } from '../lib/format.js'
import { MUSCLE_NAME } from '../lib/muscles.js'
import { fatigueEventsOf, fatigueHalfLifeOf, LB_TO_KG } from '../lib/recovery.js'
import { activityStimuli } from '../lib/activities.js'
import { fatigueStateOf, fatigueRecoveryMs, fmtRecoveryIn, fmtReadyAt } from '../lib/recovery-view.js'
import {
  FEEL_WORDS, defaultReadyHours, feelEntryHours, isInformative, modelValueAt,
  personalInfo, personalHalfLives, withEntry, withReset,
} from '../lib/recovery-personal.js'
import { Button } from './ui.jsx'

// One muscle's recovery, opened from the Fatigue map and its Ready again rows (#1857). Say how tired
// the muscle really is, by dragging the bar or by tapping a word, and the app learns a recovery time
// of its own for it (lib/recovery-personal.js). Nothing to save: the first change of a visit makes
// one entry and every later change in the visit overwrites it, so closing never adds a second.

function fatigueLabel(value) {
  const state = fatigueStateOf(value)
  return t(state === 'ready' ? 'Ready' : state === 'recovering' ? 'Recovering' : 'Fatigued')
}

const clampPct = n => Math.min(100, Math.max(0, Math.round(n)))

/* The three map bands as one zone bar: a marker at the muscle's value with the percentage above
   it, the 0–100% endpoints below, and each band's name under its own zone. Zones are the legend's
   own ramp (green ready, yellow recovering, red fatigued) and their boundaries match
   fatigueStateOf, so the bar and the map shade never disagree. With `drag` ({ onCommit }) it is a
   slider: drag it, or use the arrow keys in 5% steps, and the value follows live; onCommit gets the
   percentage once, when the finger lifts or a key is pressed. */
export function FatigueBar({ value, drag = null }) {
  const [live, setLive] = useState(null)
  const liveRef = useRef(null)
  const startRef = useRef(0)
  const wrapRef = useRef(null)
  const shown = live ?? Math.round(Math.min(1, Math.max(0, value)) * 100)
  const exact = live == null ? value : live / 100 // the word follows the same boundaries as the map
  const at = `clamp(0px, calc(${shown}% - 1.5px), calc(100% - 3px))`
  const atValue = `clamp(16px, ${shown}%, calc(100% - 16px))`
  const pctOf = e => {
    const r = wrapRef.current?.getBoundingClientRect?.()
    if (!r || !(r.width > 0)) return liveRef.current ?? shown
    const f = (e.clientX - r.left) / r.width
    const rtl = typeof document !== 'undefined' && document.documentElement?.dir === 'rtl'
    return clampPct((rtl ? 1 - f : f) * 100)
  }
  const set = p => { liveRef.current = p; setLive(p) }
  const finish = commit => {
    const p = liveRef.current
    liveRef.current = null
    setLive(null)
    if (commit && p != null && p !== startRef.current) drag.onCommit(p)
  }
  const handlers = drag ? {
    onPointerDown: e => {
      if (e.button != null && e.button > 0) return
      startRef.current = Math.round(Math.min(1, Math.max(0, value)) * 100)
      try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* not every WebView has it */ }
      set(pctOf(e))
    },
    onPointerMove: e => { if (liveRef.current != null) set(pctOf(e)) },
    onPointerUp: () => finish(true),
    onPointerCancel: () => finish(false),
    onKeyDown: e => {
      const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -10, PageUp: 10 }[e.key]
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? 100 : step != null ? clampPct(shown + step) : null
      if (to == null) return
      e.preventDefault()
      if (to !== shown) drag.onCommit(to)
    },
  } : {}
  return <>
    <div ref={wrapRef} className={'fbarwrap' + (drag ? ' fdrag' : '')} {...handlers}
      {...(drag ? { role: 'slider', tabIndex: 0, 'data-nodrag': true, 'aria-label': t('How tired it feels'), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': shown, 'aria-valuetext': `${shown}% · ${fatigueLabel(exact)}` } : {})}>
      <div className="fbar" {...(drag ? {} : { role: 'img', 'aria-label': `${t('Fatigue')}: ${shown}% · ${fatigueLabel(exact)}` })}>
        <span className="zone ready" />
        <span className="zone recovering" />
        <span className="zone fatigued" />
      </div>
      <span className={drag ? 'knob thumb' : 'knob'} style={{ insetInlineStart: at }} />
      <span className="fval" style={{ insetInlineStart: atValue }}>{shown}%</span>
    </div>
    <div className="fends"><span>0%</span><span>100%</span></div>
    <div className="fzones">
      <span className="z ready">{t('Ready')}</span>
      <span className="z recovering">{t('Recovering')}</span>
      <span className="z fatigued">{t('Fatigued')}</span>
    </div>
  </>
}

// "3 d" or "18 h": a recovery time in the platform's own unit words. Hours under 72, then days in
// half-day steps.
function fmtSpan(hours) {
  const [n, unit] = hours < 72 ? [Math.max(1, Math.round(hours)), 'hour'] : [Math.round(hours / 12) / 2, 'day']
  try { return new Intl.NumberFormat(dateLocale(), { style: 'unit', unit, unitDisplay: 'narrow', maximumFractionDigits: 1 }).format(n) }
  catch { return `${n} ${unit[0]}` }
}

// The inputs fatigueOf takes, from the profile: the body-mass part of a bodyweight exercise's load,
// the unit of unstamped loads, and runs and matches.
function fatigueOptsOf(S, now) {
  const last = (S.bodyweight || []).slice().sort((a, b) => String(a.d).localeCompare(String(b.d))).at(-1)
  const bodyweightKg = last && last.w > 0 ? (S.unit === 'lb' ? last.w * LB_TO_KG : last.w) : null
  return { bodyweightKg, unit: S.unit, activities: activityStimuli(S, now) }
}

function MuscleRecovery({ slug, close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const visit = useRef(null)
  const now = useMemo(() => Date.now(), [S.workouts, S.recoveryFeel, S.activities]) // eslint-disable-line react-hooks/exhaustive-deps
  const events = useMemo(() => fatigueEventsOf(S.workouts, now, fatigueOptsOf(S, now))[slug] || [], [S.workouts, S.activities, S.bodyweight, S.unit, now, slug]) // eslint-disable-line react-hooks/exhaustive-deps
  const defaultHl = fatigueHalfLifeOf(slug)
  const info = useMemo(() => personalInfo(S, slug), [S.recoveryFeel, slug]) // eslint-disable-line react-hooks/exhaustive-deps
  const inUse = personalHalfLives(S)[slug] || defaultHl
  const value = modelValueAt(events, now, inUse)
  const informative = isInformative(events, now, defaultHl)
  const recovery = fatigueRecoveryMs(value, slug, inUse)
  const state = fatigueStateOf(value)

  // One entry per visit: the first change makes it, later ones overwrite it. Each is worked out
  // against what the app used before this visit's own entry, so two taps of one word agree.
  const answer = a => {
    const at = Date.now()
    const map = S.recoveryFeel && typeof S.recoveryFeel === 'object' ? { ...S.recoveryFeel } : {}
    if (visit.current) delete map[visit.current]
    const baseHl = personalHalfLives({ recoveryFeel: map })[slug] || defaultHl
    const T = feelEntryHours(events, at, a, baseHl, defaultHl)
    if (T == null) return
    if (!visit.current) visit.current = uid()
    const id = visit.current
    const entry = {
      m: slug, at, kind: 'feel', ...(a.felt ? { felt: a.felt } : { pct: a.pct }),
      model: Math.round(modelValueAt(events, at, baseHl) * 1000) / 1000, T: Math.round(T * 100) / 100,
    }
    update(s => { s.recoveryFeel = withEntry(s.recoveryFeel, id, entry, at) })
  }
  const useDefault = () => {
    const at = Date.now()
    visit.current = null
    update(s => { s.recoveryFeel = withReset(s.recoveryFeel, slug, at, at) })
  }

  return <>
    <h3>{t(MUSCLE_NAME[slug])}</h3>
    {informative && <div className="muted small" style={{ marginBottom: 2 }}>{t('Drag the bar to how tired it feels right now.')}</div>}
    <FatigueBar value={value} drag={informative ? { onCommit: pct => answer({ pct }) } : null} />
    {recovery.toRecoveringMs != null && <div className="small dim" style={{ marginTop: 6 }}>{t('Recovering {0}', fmtRecoveryIn(recovery.toRecoveringMs))}</div>}
    {recovery.toReadyMs != null && <div className="small dim">{t('Ready {0}', fmtRecoveryIn(recovery.toReadyMs))} ({fmtReadyAt(now + recovery.toReadyMs, now)})</div>}
    {informative
      ? <>
        <div className="small muted" style={{ margin: '14px 0 6px' }}>{t('Or tap how it feels')}</div>
        <div className="chips rec-feel" role="group" aria-label={t('Or tap how it feels')} style={{ margin: 0 }}>
          {FEEL_WORDS.map(w => <button key={w} type="button" data-feel={w} className={'chip nocap' + (state === w ? ' on' : '')}
            aria-pressed={state === w} onClick={() => answer({ felt: w })}>{t(w === 'ready' ? 'Ready' : w === 'recovering' ? 'Recovering' : 'Fatigued')}</button>)}
        </div>
      </>
      : <div className="small muted" style={{ marginTop: 14 }}>{t('Train it first: with no recent sets there is nothing to learn from.')}</div>}
    <h4 className="sec" style={{ marginTop: 18, paddingInline: 0 }}>{t('What the app uses')}</h4>
    {info && <>
      <div className="small muted" style={{ marginBottom: 6 }}>{t('Ready again after a hard session')}</div>
      <div className="mchips rec-entries" data-rec-entries>{info.entries.map(e => <span key={e.id} className="mchip">{fmtSpan(e.T)}</span>)}</div>
      <div className="rec-avg" data-rec-avg><b>{t('Your average: {0}', fmtSpan(info.avgHours))}</b></div>
    </>}
    <div className="small dim" data-rec-default style={{ marginTop: info ? 2 : 0 }}>{t("The app's estimate: {0}", fmtSpan(defaultReadyHours(slug)))}</div>
    <div style={{ height: 16 }} />
    {info && <><Button variant="ghost" icon="undo" onClick={useDefault}>{t('Use the default')}</Button><div style={{ height: 8 }} /></>}
    <Button variant="primary" icon="check" onClick={close}>{t('Done')}</Button>
  </>
}

/** Open one muscle's recovery sheet. */
export const muscleRecoverySheet = slug =>
  useUI.getState().openSheet(close => <MuscleRecovery slug={slug} close={close} />)
