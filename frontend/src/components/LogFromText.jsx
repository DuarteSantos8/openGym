// Log a past workout from text (R5): pasted from a notes app or typed after the fact, one exercise
// per line, and the app's own "Copy as text" reads back. Each line shows what it was read as (the
// exercise and its sets) or plainly why it was left out, and a name that matched nothing can be
// given its exercise from the usual picker. Nothing is logged here: Continue hands what was read
// to the past-workout flow, which opens it on the usual workout screen to finish and save
// (sheets.jsx LogPastWorkout). The reading itself is lib/log-text.js.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { readLogText } from '../lib/log-text.js'
import { createRegistry, reconcileSessions, sameSessionContent } from '../lib/log-text-reconcile.js'
import { EXIDX } from '../lib/exercises.js'
import { exerciseNameText, fmtDate, todayISO } from '../lib/format.js'
import { setLabel } from '../lib/history.js'
import { speedUnitOf } from '../lib/speed.js'
import { workoutsOn } from '../lib/backfill.js'
import { bandsSheet } from './Bands.jsx'
import DateField from './DateField.jsx'
import { Button, TextArea } from './ui.jsx'

const exName = id => (EXIDX[id] ? exerciseNameText(EXIDX[id]) : id)

// A session as its day choice sees it: the whole session, the way the reconcile registry
// sees it (sheets.jsx strips the same): line numbers stripped (they move when a session
// above is removed) and superset tags numbered in the order seen within the session.
// The choice is bound to the session's identity anchor, never to its parsed days.
const identityItemOf = (it, groups) => {
  if (!it || typeof it !== 'object') return it
  const { at, ...rest } = it
  if (rest.sg == null) return rest
  let k = groups.indexOf(rest.sg)
  if (k < 0) { groups.push(rest.sg); k = groups.length - 1 }
  return { ...rest, sg: k }
}
const identitySessionOf = s => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return s
  const groups = []
  return { ...s, items: (s.items || []).map(it => identityItemOf(it, groups)) }
}

// The sets as the history writes them, in the profile's unit when there is a weight.
function setsText(it, unit, speedUnit) {
  const cfg = { id: it.id, mode: it.mode, bodyweight: !!it.bodyweight, ...(it.dbLoad ? { dbLoad: it.dbLoad } : {}) }
  const labels = it.sets.map(s => setLabel(it.id, s, cfg, speedUnit)).join(', ')
  const loaded = it.sets.some(s => s.w > 0 || (s.drops || []).some(d => d.w > 0))
  return loaded ? `${labels} ${unit}` : labels
}

export default function LogFromText({ onPick, onContinue, onContinueAll, pickedDate, registryRef, onEquipment = bandsSheet }) {
  const S = useStore(s => s.S)
  const [text, setText] = useState('')
  const [picks, setPicks] = useState({})
  const shown = useDeferredValue(text)
  // A paste can leave the previous sessions visible until the deferred parse catches up.
  const previewPending = shown !== text
  const read = useMemo(() => readLogText(S, shown, { picks }), [S, shown, picks])
  // Several sessions in one text (A05): each on its own tab, reviewed and continued on its own,
  // never merged. The first tab shows the first session as before, later sessions past it.
  const [sel, setSel] = useState(0)
  const safeSel = Math.min(sel, read.sessions.length - 1)
  const session = read.sessions[safeSel]
  const shownItems = safeSel === 0 ? read.items : session.items
  const understood = shownItems.some(it => it.kind === 'exercise')
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  const choose = it => onPick(ex => { if (ex?.id) setPicks(p => ({ ...p, [it.at]: { id: ex.id, name: it.name } })) })
  const chooseButton = (it, label) => <Button size="sm" variant="ghost" className="ltx-pick" onClick={() => choose(it)}>{label}</Button>

  // The day the text names (A03): the reader's proposal, confirmed or corrected here, or the day
  // picked when the text names none, two days, or one still ahead. The choice resets whenever the
  // text's dates change under it. `chosenDate` is a day only, never a time.
  const today = todayISO()
  const proposed = session.proposedDate || null
  const conflict = session.dateConflict || null
  // One choice per session, bound to that session's identity anchor from the reconcile
  // registry (lib/log-text-reconcile.js), never to parsed days, an index or item text.
  // The whole session is reconciled, so a correction can never move to another session
  // whose days happen to match: different content is a different anchor. While a row is
  // unmatched or ambiguous and has no decision yet, its correction is held, not applied.
  // The sheet never writes to the workflow's registry (sheets.jsx LogPastWorkout): content
  // typed here is not an established identity until a submission has reconciled it. It keeps
  // a registry of its own for the day choices, seeded from the workflow's when it is given
  // one, so a session already seen keeps its id across this sheet being reopened; on its own
  // the review keeps a registry that lasts as long as it is open.
  const localCell = useRef(null)
  if (!localCell.current) localCell.current = { current: registryRef ? registryRef.current : createRegistry() }
  const cell = localCell.current
  const fullRows = useMemo(() => read.sessions.map(identitySessionOf), [read.sessions])
  const reconciled = useMemo(() => reconcileSessions(cell.current, fullRows), [cell, fullRows])
  useEffect(() => {
    if (reconciled.registry.entries.length !== cell.current.entries.length) cell.current = reconciled.registry
  }, [cell, reconciled])
  const rowKeyOf = k => (reconciled.results[k] ? reconciled.results[k].key : 'row-' + k)
  const myKey = rowKeyOf(safeSel)
  const [dateChoices, setDateChoices] = useState({})
  // An ambiguous row is keyed by its position, which another session can later take; a
  // stored choice counts only when the session it answered is still this session, whole.
  const choiceFor = k => {
    const st = dateChoices[rowKeyOf(k)]
    return st && st.proj && sameSessionContent(st.proj, fullRows[k]) ? st : { choice: null, fix: '' }
  }
  const dateUi = choiceFor(safeSel)
  const setDateUi = updater => setDateChoices(u => ({ ...u, [myKey]: { proj: fullRows[safeSel], ...updater(choiceFor(safeSel)) } }))
  const fix = dateUi.fix || ''
  const dateChoice = proposed ? (dateUi.choice || 'text') : (fix ? 'text' : 'picked')
  const chosenDate = dateChoice === 'text' ? (fix || proposed || null) : null
  const dateDup = chosenDate && workoutsOn(S, chosenDate).length > 0
  const continued = {
    ...read, name: session.name, date: session.date, note: session.note,
    proposedDate: session.proposedDate, dateConflict: session.dateConflict, dateInFuture: session.dateInFuture,
    items: shownItems, sessions: read.sessions, sessionIndex: safeSel, dateChoice, chosenDate,
  }

  // Every session for Log all (A05 continuation): its identity is the session as the text
  // reads it (the text day, or the day picked in the sheet behind it when the text names
  // none), and a corrected day rides along as `heldIso` for the workflow to resolve after
  // the decisions (sheets.jsx LogPastWorkout). Identity never depends on whether a correction
  // is held or applied: a session saved with a corrected day used to lose its identity on the
  // next submission, because the corrected day was sent as `iso` once its row was matched.
  // A tab never opened keeps the default its chooser would show. Each session's items pass
  // through untouched, never merged.
  const sessionsForAll = () => read.sessions.map((s, k) => {
    const p = s.proposedDate || null
    const ui = choiceFor(k)
    const f = ui.fix || ''
    const heldChoice = p ? (ui.choice || 'text') : (f ? 'text' : 'picked')
    const heldChosen = heldChoice === 'text' ? (f || p || null) : null
    const heldIso = heldChosen || pickedDate || null
    const plain = p || pickedDate || null
    return { iso: plain, heldIso: heldIso !== plain ? heldIso : null, name: s.name, note: s.note, items: s.items }
  })
  const anyUnderstood = read.sessions.some(s => s.items.some(it => it.kind === 'exercise'))

  const body = it => {
    switch (it.kind) {
      case 'exercise': return <>
        <div className="ltx-ex"><b className={EXIDX[it.id] ? '' : 'nocap'}>{exName(it.id)}</b>{chooseButton(it, t('Change'))}</div>
        <div className="small ltx-sets">{setsText(it, unit, speedUnitOf(S))}</div>
        {it.note && <div className="small dim">{t('Note')}: {it.note}</div>}
      </>
      case 'nomatch': return <><div className="small ltx-out">{t('No exercise matched “{0}”. Choose one or it’s left out.', it.name)}</div>{chooseButton(it, t('Choose exercise'))}{it.note && <div className="small dim">{t('Note')}: {it.note}</div>}</>
      case 'several': return <><div className="small ltx-out">{t('More than one exercise matches “{0}”. Choose one or it’s left out.', it.name)}</div>{chooseButton(it, t('Choose exercise'))}{it.note && <div className="small dim">{t('Note')}: {it.note}</div>}</>
      case 'badsets': return <>
        <div className="ltx-ex"><b>{exName(it.id)}</b>{chooseButton(it, t('Change'))}</div>
        <div className="small ltx-out">{it.cardio ? t('Not understood. Try 30 min, or 5 km 25:00.')
          : it.carry ? t('Not understood. Try 40 m, or 40 m · 32.')
            : it.bodyweight ? t('Not understood. Try 12, or +10x8x3 with added weight.') : t('Not understood. Try 100x5 or 100x5x3.')}</div>
      </>
      case 'nosets': return <><div className="ltx-ex"><b>{exName(it.id)}</b></div><div className="small ltx-out">{t('No sets found. Left out.')}</div></>
      case 'name': return <div className="small dim">{t('Used as the workout’s name.')}</div>
      // With a day to confirm, the chooser under the list says which day it will be logged on;
      // the old line would now be wrong. It stays for a date that is not proposed (two days named,
      // or one still ahead), where the picked day is still what happens.
      case 'date': return proposed ? null : <div className="small dim">{t('A date. The workout is logged on the day you picked.')}</div>
      case 'later': return <div className="small ltx-out">{t('Another workout starts here. Log it on its own.')}</div>
      case 'note': return <div className="small dim">{t('Note')}</div>
      case 'skipped': return <div className="small dim">{t('Left out.')}</div>
      // A band that is not one of yours: named, with the band editor one tap away. Nothing is
      // created here; once the band exists the line reads as its exercise.
      case 'unknown': return it.bandNames?.length ? <>
        <div className="small ltx-out" style={{ overflowWrap: 'anywhere' }}>{t('Unknown bands: {0}.', it.bandNames.join(', '))}</div>
        <div style={{ marginTop: 4 }}><Button size="sm" variant="ghost" className="ltx-pick" onClick={onEquipment}>{t('Add bands')}</Button></div>
      </> : <div className="small ltx-out">{t('Not understood. Left out.')}</div>
      default: return <div className="small ltx-out">{t('Not understood. Left out.')}</div>
    }
  }

  const radio = (value, label) => <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
    <input type="radio" name="ltx-date" checked={dateChoice === value} onChange={() => setDateUi(u => ({ ...u, choice: value }))} />
    <span>{label}</span>
  </label>

  return <>
    <h3>{t('Log from text')}</h3>
    <div className="muted small" style={{ marginBottom: 10 }}>{t('One exercise per line, like “Squat 140x5x3” or “Bench 80x8, 80x7”. A workout copied as text reads back too.')}</div>
    <TextArea className="ltx-text" rows={7} value={text} aria-label={t('Log from text')}
      autoCapitalize="off" autoComplete="off" spellCheck={false} onChange={e => setText(e.target.value)} />
    {read.sessions.length > 1 && <div data-log-text-sessions role="tablist" style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
      {read.sessions.map((s, k) => {
        const sub = [s.name, s.date && fmtDate(s.date, true, true)].filter(Boolean).join(' · ')
        return <Button key={k} size="sm" variant={k === safeSel ? 'primary' : 'plain'} role="tab" aria-selected={k === safeSel} onClick={() => setSel(k)}>
          {t('Workout {0} of {1}', k + 1, read.sessions.length)}{sub ? ` ${sub}` : ''}
        </Button>
      })}
    </div>}
    {session.date != null && <div className="ltx-item" data-log-text-date style={{ marginTop: 12 }}>
      {conflict && <div className="small ltx-out" style={{ marginBottom: 6 }}>{t('The text names more than one day ({0}). Pick one, or keep the day picked.', conflict.map(d => fmtDate(d, true, true)).join(', '))}</div>}
      {!conflict && !proposed && <div className="small ltx-out" style={{ marginBottom: 6 }}>{t('The text names a day in the future ({0}). Pick a day up to today, or keep the day picked.', fmtDate(session.date, true, true))}</div>}
      {proposed && <>
        {radio('text', t('Log on {0}, the day the text names', fmtDate(fix || proposed, true, true)))}
        {radio('picked', t('Log on the day picked'))}
      </>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
        <span className="small dim">{t('Correct the day')}</span>
        <DateField value={fix} max={today} onChange={v => setDateUi(u => ({ ...u, fix: v || '' }))} label={t('Correct the day')} />
      </div>
      {dateDup && <div className="small ltx-out" style={{ marginTop: 6 }}>{t('There is already a workout on that day.')}</div>}
    </div>}
    {shownItems.length > 0 && <ul className="ltx-list" data-log-text-review>
      {shownItems.map(it => <li key={it.at} className="ltx-item" data-kind={it.kind}>
        <div className="small dim ltx-line">{it.text}</div>
        {body(it)}
      </li>)}
    </ul>}
    {shown.trim() && !understood && <div className="small ltx-out" role="status">{t('Nothing understood yet.')}</div>}
    <div style={{ height: 14 }} />
    <Button variant="primary" disabled={previewPending || !understood} onClick={() => onContinue(continued)}>{t('Continue')}</Button>
    {read.sessions.length > 1 && onContinueAll && <>
      <div style={{ height: 8 }} />
      <Button variant="primary" disabled={previewPending || !anyUnderstood} onClick={() => onContinueAll(sessionsForAll(), read.sessions)}>{t('Log all workouts')}</Button>
    </>}
  </>
}
