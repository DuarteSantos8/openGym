import { useEffect, useMemo, useRef, useState } from 'react'
import { confirmSheet } from '../sheets.jsx'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { dateLocale } from '../lib/i18n-core.ts'
import { uid } from '../lib/format.ts'
import { MUSCLE_NAME } from '../lib/muscles.ts'
import { fatigueEventsOf, fatigueHalfLifeOf, LB_TO_KG } from '../lib/recovery.ts'
import { activityStimuli } from '../lib/activities.js'
import { countedS } from '../lib/counted-log.js'
import { fatigueStateOf, fatigueRecoveryMs, fmtRecoveryIn, fmtReadyAt } from '../lib/recovery-view.js'
import {
  FEEL_WORDS, defaultReadyHours, feelEntryHours, isInformative, modelValueAt,
  personalInfo, personalHalfLives, resetAtOf, withEntry, withReset,
} from '../lib/recovery-personal.ts'
import { Button } from './ui.jsx'

// One muscle's recovery, opened from the Fatigue map and its Ready again rows (#1857). Say how tired
// the muscle really is, by dragging the bar or by tapping a word, and the app learns a recovery time
// of its own for it (lib/recovery-personal.ts). Nothing to save: the first change of a visit makes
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
   slider: drag it, or use the arrow keys in 5% steps, and the value follows live; onLive gets the
   percentage on every move (null when the drag ends) and onCommit once, when the finger lifts or a
   key is pressed. */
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
  const set = p => { liveRef.current = p; setLive(p); drag?.onLive?.(p) }
  const finish = commit => {
    const p = liveRef.current
    liveRef.current = null
    setLive(null)
    if (commit && p != null && p !== startRef.current) drag.onCommit(p)
    drag?.onLive?.(null)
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

// Whose copy the store holds: the signed-in account and the browser's owner key, which another tab
// signing in or out changes under this one (useStore.js, the gym_owner storage handler).
function ownerNow() {
  let owner = null
  try { owner = localStorage.getItem('gym_owner') } catch { /* no storage */ }
  return `${useStore.getState().user?.id ?? ''}|${owner ?? ''}`
}

// Changes made in the sheet (a bar drag, a word tap, Use the default) are a draft until Done. The
// draft is one entry for the visit (the latest answer wins) and maybe a reset before it. `guard`
// is what the sheet asks before the backdrop, a swipe or Back closes it with a draft open.
// The draft belongs to the profile the sheet opened on (`owner`): when another account's copy
// takes its place, the draft is dropped and the sheet closes without writing.
function MuscleRecovery({ slug, close, guardRef, owner }) {
  const S = useStore(s => s.S)
  useStore(s => s.user)
  const update = useStore(s => s.update)
  const [draft, setDraft] = useState({ id: null, resetAt: null, entry: null })
  const [livePct, setLivePct] = useState(null) // the bar while it is being dragged
  const stale = ownerNow() !== owner
  const dirty = !stale && (draft.resetAt != null || draft.entry != null)
  useEffect(() => { if (stale) close() }, [stale]) // eslint-disable-line react-hooks/exhaustive-deps
  // The same history the Stats map reads: what is kept out of progression is kept out here too.
  const C = useMemo(() => countedS(S), [S])
  const now = useMemo(() => Date.now(), [C.workouts, S.recoveryFeel, S.activities]) // eslint-disable-line react-hooks/exhaustive-deps
  const events = useMemo(() => fatigueEventsOf(C.workouts, now, fatigueOptsOf(C, now))[slug] || [], [C.workouts, S.activities, S.bodyweight, S.unit, now, slug]) // eslint-disable-line react-hooks/exhaustive-deps
  const defaultHl = fatigueHalfLifeOf(slug)
  // What is saved, with the draft laid over it: everything below reads this.
  const applyDraft = (map, d) => {
    let next = map
    if (d.resetAt != null) next = withReset(next, slug, d.resetAt, d.resetAt)
    if (d.entry) next = withEntry(next, d.id, d.entry, d.entry.at)
    return next
  }
  // The entry an answer makes: worked out against what the app used before it (the saved entries,
  // after a reset in this visit), so two taps of one word agree. Null when there is nothing to learn.
  const entryFor = (a, d = draft) => {
    const resetAt = d.resetAt
    // Ordered after the saved reset and this visit's own, even if this clock is behind a reset another device made.
    const at = Math.max(Date.now(), (resetAt ?? 0) + 1, resetAtOf(S.recoveryFeel, slug) + 1)
    const base = { recoveryFeel: resetAt != null ? withReset(S.recoveryFeel, slug, resetAt, resetAt) : S.recoveryFeel }
    const baseHl = personalHalfLives(base)[slug] || defaultHl
    const T = feelEntryHours(events, at, a, baseHl, defaultHl)
    if (T == null) return null
    return {
      m: slug, at, kind: 'feel', ...(a.felt ? { felt: a.felt } : { pct: a.pct }),
      model: Math.round(modelValueAt(events, at, baseHl) * 1000) / 1000, T: Math.round(T * 100) / 100,
    }
  }
  // While the bar is dragged the sheet reads the entry that drag would make, on every move.
  const liveEntry = livePct != null ? entryFor({ pct: livePct }) : null
  const shownDraft = liveEntry ? { ...draft, id: draft.id || 'live', entry: liveEntry } : draft
  const view = { recoveryFeel: applyDraft(S.recoveryFeel, shownDraft) }
  const info = personalInfo(view, slug)
  const inUse = personalHalfLives(view)[slug] || defaultHl
  // The forecast is read at the time of the answer shown, the same instant it was solved at.
  const obsNow = shownDraft.entry?.at ?? now
  const value = modelValueAt(events, obsNow, inUse)
  // The bar keeps the percentage the person set (a drag or the keys), also after release; the
  // forecast lines and the average follow the newest-eight average.
  const selectedPct = shownDraft.entry?.pct ?? null
  const barValue = selectedPct != null ? selectedPct / 100 : value
  const informative = isInformative(events, now, defaultHl)
  const recovery = fatigueRecoveryMs(value, slug, inUse)
  // The pressed word is the answer being given (a word, or the band of the percentage set), and
  // with no answer yet the band the bar shows; the averaged forecast only drives the lines above.
  const picked = shownDraft.entry?.felt ?? fatigueStateOf(barValue)
  const save = () => {
    if (!dirty || ownerNow() !== owner) return
    update(s => { s.recoveryFeel = applyDraft(s.recoveryFeel, draft) })
  }
  guardRef.current = { dirty, save }

  // The latest answer replaces the draft's entry.
  const answer = a => {
    const entry = entryFor(a)
    if (entry) setDraft(d => ({ ...d, id: d.id || uid(), entry }))
  }
  const useDefault = () => {
    // With nothing saved there is nothing to forget: the draft is just dropped.
    if (!personalInfo(S, slug)) { setDraft({ id: null, resetAt: null, entry: null }); return }
    setDraft({ id: null, resetAt: Math.max(Date.now(), resetAtOf(S.recoveryFeel, slug) + 1), entry: null })
  }
  const done = () => { save(); close() }

  return <>
    <h3>{t(MUSCLE_NAME[slug])}</h3>
    {informative && <div className="muted small" style={{ marginBottom: 2 }}>{t('Drag the bar to how tired it feels right now.')}</div>}
    <FatigueBar value={barValue} drag={informative ? { onCommit: pct => answer({ pct }), onLive: setLivePct } : null} />
    {recovery.toRecoveringMs != null && <div className="small dim" style={{ marginTop: 6 }}>{t('Recovering {0}', fmtRecoveryIn(recovery.toRecoveringMs))}</div>}
    {recovery.toReadyMs != null && <div className="small dim">{t('Ready {0}', fmtRecoveryIn(recovery.toReadyMs))} ({fmtReadyAt(obsNow + recovery.toReadyMs, obsNow)})</div>}
    {informative
      ? <>
        <div className="small muted" style={{ margin: '14px 0 6px' }}>{t('Or tap how it feels')}</div>
        <div className="chips rec-feel" role="group" aria-label={t('Or tap how it feels')} style={{ margin: 0 }}>
          {FEEL_WORDS.map(w => <button key={w} type="button" data-feel={w} className={'chip nocap' + (picked === w ? ' on' : '')}
            aria-pressed={picked === w} onClick={() => answer({ felt: w })}>{t(w === 'ready' ? 'Ready' : w === 'recovering' ? 'Recovering' : 'Fatigued')}</button>)}
        </div>
      </>
      : <div className="small muted" style={{ marginTop: 14 }}>{t('Train it first: with no recent sets there is nothing to learn from.')}</div>}
    <h4 className="sec" style={{ marginTop: 18, paddingInline: 0 }}>{t('What the app uses')}</h4>
    {info && <div className="rec-avg" data-rec-avg><b>{t('Your average: {0}', fmtSpan(info.avgHours))}</b></div>}
    <div className="small dim" data-rec-default style={{ marginTop: info ? 2 : 0 }}>{t("The app's estimate: {0}", fmtSpan(defaultReadyHours(slug)))}</div>
    <div style={{ height: 16 }} />
    {info && <><Button variant="ghost" icon="undo" onClick={useDefault}>{t('Use the default')}</Button><div style={{ height: 8 }} /></>}
    <Button variant="primary" icon="check" onClick={done}>{t('Done')}</Button>
  </>
}

/** Open one muscle's recovery sheet. */
export function muscleRecoverySheet(slug) {
  const guardRef = { current: { dirty: false, save() {} } }
  let handle = null
  // Backdrop, swipe, Back or Escape with a change open: ask first. No change closes as ever.
  const guard = () => {
    if (!guardRef.current.dirty) return false
    const { save } = guardRef.current
    confirmSheet({
      title: t('Keep changes?'), confirmText: t('Keep'), cancelText: t('Discard'),
      onConfirm: () => { save(); handle?.close() },
      onCancel: () => handle?.close(),
    })
    return true
  }
  const owner = ownerNow()
  handle = useUI.getState().openSheet(close => <MuscleRecovery slug={slug} close={close} guardRef={guardRef} owner={owner} />, { guard })
  return handle
}
