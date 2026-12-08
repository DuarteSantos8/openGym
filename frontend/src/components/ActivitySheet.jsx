import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtDate, fmtNum, todayISO, uid } from '../lib/format.js'
import { NOTE_MAX } from '../lib/history.js'
import { tappable, useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import { MOBILE } from '../lib/mobile.js'
import { readDayWorkouts } from '../lib/health-sync.js'
import { isRecoveryMetricOn } from '../lib/recovery-sessions.js'
import { packKgFromDisplay, packDisplayFromKg, packText } from '../lib/health-metrics.js'
import {
  SPORTS, SPORT_LABEL, SPORT_ICON, SPORT_PRESETS, RUCK_PACK_PRESETS, ACTIVITY_MIN_MAX,
  activitiesOf, withActivity, activityName, healthActivityId, matchingActivitySessions,
} from '../lib/activities.js'
import SessionSpecs, { distText, sessionPickSummary } from './SessionSpecs.jsx'
import DateField from './DateField.jsx'
import Icon from './Icon.jsx'
import { Button, Stepper } from './ui.jsx'

export { distText }

// Activities (lib/activities.js): a run, a ride, a ruck, a padel match. Most arrive by themselves
// from Apple Health or Health Connect, or can be picked on demand from the phone's health store
// (with recorded details) or logged by hand. Opened from History and a day in the calendar.

const GENERIC_RUCK_TITLE = /^((other\s+)?workout|other|hiking|walking|hike|walk)$/i
const titleForSport = (title, sport) => {
  const s = typeof title === 'string' ? title.trim() : ''
  if (!s) return ''
  if (sport === 'ruck' && GENERIC_RUCK_TITLE.test(s)) return ''
  return s
}
const SOURCE_LINE = {
  hc: 'From Health Connect',
  ah: 'From Apple Health',
  import: 'From an import',
  or: 'From openRunning',
}

function ActivityLog({ id = null, day = null, close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const unit = S?.unit === 'lb' ? 'lb' : 'kg'
  const had = id ? activitiesOf(S).find(a => a.id === id) : null
  const lastRuckPackKg = useMemo(() => {
    const prev = activitiesOf(S).find(a => a.sport === 'ruck' && a.packKg > 0)
    return prev ? prev.packKg : 0
  }, [S])
  const [sport, setSport] = useState(had?.sport || 'run')
  const [min, setMin] = useState(had?.min || SPORT_PRESETS[1])
  const [d, setD] = useState(had?.d || day || todayISO())
  const [packVal, setPackVal] = useState(() => (had?.packKg > 0 ? packDisplayFromKg(had.packKg, unit) : 0))
  const [note, setNote] = useState(had?.note || '')
  const [dayWorkouts, setDayWorkouts] = useState({ d: null, records: [], src: null })
  const [checkingDay, setCheckingDay] = useState(null)
  const [pickedItems, setPickedItems] = useState([])
  const prevMinRef = useRef(null)
  const autoNoteRef = useRef('')
  const noteRef = useRef(null)
  const onNoteFocus = useSheetKeyboard(noteRef)

  const canSuggest = !had && MOBILE
  // Pre-fetch all workouts for the selected day on mobile so switching between Rucking, Run,
  // Hike, etc. immediately surfaces matching Health Connect / Apple Health sessions.
  useEffect(() => {
    if (!canSuggest) return
    if (dayWorkouts.d === d) return
    let cancelled = false
    setCheckingDay(d)
    readDayWorkouts(d, S, { sports: null }).then(res => {
      if (!cancelled) {
        setDayWorkouts({ d, records: res.records, src: res.src })
        setCheckingDay(cur => (cur === d ? null : cur))
      }
    }).catch(() => {
      if (!cancelled) {
        setDayWorkouts({ d, records: [], src: null })
        setCheckingDay(cur => (cur === d ? null : cur))
      }
    })
    return () => { cancelled = true }
  }, [canSuggest, d, S, dayWorkouts.d])

  const checking = canSuggest && checkingDay === d && dayWorkouts.d !== d
  const matches = useMemo(() => {
    if (!canSuggest || dayWorkouts.d !== d) return []
    return matchingActivitySessions(dayWorkouts.records, S, { d, sport, src: dayWorkouts.src })
  }, [canSuggest, dayWorkouts, d, sport, S])

  const pickedSet = useMemo(() => new Set(pickedItems.map(m => m.id)), [pickedItems])
  const singlePicked = pickedItems.length === 1 ? pickedItems[0] : null
  const multiPicked = pickedItems.length > 1
  const allSelected = matches.length > 0 && matches.every(m => pickedSet.has(m.id))
  const showPackWeight = sport === 'ruck' || (!!had && had.packKg > 0)
  const packKg = showPackWeight ? packKgFromDisplay(packVal, unit) : 0
  const packPresets = RUCK_PACK_PRESETS[unit]

  const pickTitle = m => {
    if (m.title) return m.title
    if (!m.exact && m.rawSport === 'walk') return t('Walk')
    if (!m.exact && SPORT_LABEL[m.rawSport]) return t(SPORT_LABEL[m.rawSport])
    return t(SPORT_LABEL[m.sport])
  }

  const clearAutoNote = () => {
    if (autoNoteRef.current && note === autoNoteRef.current) setNote('')
    autoNoteRef.current = ''
  }

  const applyAutoNote = text => {
    const prefill = text ? text.slice(0, NOTE_MAX) : ''
    if (!note.trim() || note === autoNoteRef.current) {
      setNote(prefill)
      autoNoteRef.current = prefill
    }
  }

  const pickSport = k => {
    const wasPicked = pickedItems.length > 0
    setSport(k)
    setPickedItems([])
    prevMinRef.current = null
    clearAutoNote()
    if (wasPicked) setMin(SPORT_PRESETS[1])
    if (!had) {
      if (k === 'ruck' && !(packVal > 0) && lastRuckPackKg > 0) setPackVal(packDisplayFromKg(lastRuckPackKg, unit))
      else if (k !== 'ruck') setPackVal(0)
    }
  }

  const pickDate = nextD => {
    setD(nextD)
    if (pickedItems.length > 0) {
      setPickedItems([])
      setMin(prevMinRef.current ?? SPORT_PRESETS[1])
      prevMinRef.current = null
      clearAutoNote()
    }
  }

  const setManualMin = nextMin => {
    setMin(nextMin)
    if (singlePicked && nextMin !== singlePicked.min) {
      setPickedItems([])
      prevMinRef.current = null
    }
  }

  const togglePick = item => {
    const exists = pickedItems.some(x => x.id === item.id)
    const nextList = exists ? pickedItems.filter(x => x.id !== item.id) : [...pickedItems, item]
    if (!exists && pickedItems.length === 0) prevMinRef.current = min
    setPickedItems(nextList)
    if (nextList.length === 0) {
      setMin(prevMinRef.current ?? SPORT_PRESETS[1])
      prevMinRef.current = null
      clearAutoNote()
    } else if (nextList.length === 1) {
      setMin(nextList[0].min)
      applyAutoNote(nextList[0].notes)
    } else {
      clearAutoNote()
    }
  }

  const toggleAll = () => {
    if (allSelected) {
      setPickedItems([])
      setMin(prevMinRef.current ?? SPORT_PRESETS[1])
      prevMinRef.current = null
      clearAutoNote()
      return
    }
    if (pickedItems.length === 0) prevMinRef.current = min
    setPickedItems(matches)
    if (matches.length === 1) {
      setMin(matches[0].min)
      applyAutoNote(matches[0].notes)
    } else {
      clearAutoNote()
    }
  }

  const specFrom = (o, nextSport = sport) => {
    const title = titleForSport(o.title, nextSport)
    return {
      at: o.start ?? o.at, src: o.src, srcId: o.srcId, app: o.app, title,
      km: o.km, kcal: o.kcal, steps: o.steps, hr: o.hr, elev: o.elev,
      speed: o.speed, cadence: o.cadence, floors: o.floors, laps: o.laps,
    }
  }
  const activeSpec = singlePicked
    ? specFrom(singlePicked)
    : (had && had.d === d ? specFrom(had) : null)

  const idForPicked = item => (item.replaceId
    || (item.srcId && item.src
      ? healthActivityId({ id: item.srcId, start: item.start, sport }, item.src)
      : 'm' + uid()))

  const save = () => {
    if (d > todayISO()) return
    if (!id && multiPicked) {
      const ordered = [...pickedItems].sort((a, b) => (a.start || 0) - (b.start || 0))
      const typedNote = note.trim().slice(0, NOTE_MAX)
      let count = 0
      const baseNow = Date.now()
      update(s => {
        const existing = activitiesOf(s)
        const seenSrc = new Set(existing.map(a => a.srcId).filter(Boolean))
        const insertedStarts = []
        let map = s.activities
        for (const item of ordered) {
          const dup = (!item.replaceId && (
            (item.srcId && seenSrc.has(item.srcId))
            || (item.start > 0 && existing.some(a => a.d === d && a.at > 0 && Math.abs(a.at - item.start) < 60e3))
          )) || (item.start > 0 && insertedStarts.some(at => Math.abs(at - item.start) < 60e3))
          if (dup) continue
          if (item.srcId) seenSrc.add(item.srcId)
          if (item.start > 0) insertedStarts.push(item.start)
          const targetId = idForPicked(item)
          const prev = item.replaceId ? existing.find(a => a.id === item.replaceId) : null
          const itemNote = typedNote || (item.notes ? item.notes.slice(0, NOTE_MAX) : '') || prev?.note || ''
          const next = {
            ...(prev || {}),
            ...specFrom(item),
            d, sport, min: item.min, note: itemNote,
            src: item.src || prev?.src || 'manual',
          }
          if (packKg > 0) next.packKg = packKg
          else if (prev?.packKg > 0 && sport === 'ruck') next.packKg = prev.packKg
          else delete next.packKg
          if (!next.title) delete next.title
          map = withActivity(map, targetId, next, baseNow + count)
          count++
        }
        if (count > 0) s.activities = map
      })
      close()
      if (count === 1) toast(t('{0} logged. Your legs have opinions.', t(SPORT_LABEL[sport])))
      else if (count > 1) toast(t('{0} activities logged. Your legs have opinions.', count))
      return
    }
    if (!(min >= 1)) return
    let inserted = true
    update(s => {
      const existing = activitiesOf(s)
      const logged = !id && singlePicked && !singlePicked.replaceId && (
        (singlePicked.srcId && existing.some(a => a.srcId === singlePicked.srcId))
        || existing.some(a => a.d === d && a.at > 0 && Math.abs(a.at - singlePicked.start) < 60e3)
      )
      if (logged) { inserted = false; return }
      const entryId = id || (singlePicked ? idForPicked(singlePicked) : 'm' + uid())
      const baseline = had || (singlePicked?.replaceId ? existing.find(a => a.id === singlePicked.replaceId) : null)
      const typedNote = note.trim().slice(0, NOTE_MAX)
      const next = {
        ...(baseline || {}),
        ...(activeSpec || {}),
        d, sport, min,
        note: had ? typedNote : (typedNote || baseline?.note || ''),
        src: (singlePicked?.src) || baseline?.src || 'manual',
      }
      if (packKg > 0) next.packKg = packKg
      else if (!had && baseline?.packKg > 0 && sport === 'ruck') next.packKg = baseline.packKg
      else delete next.packKg
      if (!next.title) delete next.title
      s.activities = withActivity(s.activities, entryId, next)
    })
    close()
    if (inserted) toast(had ? t('Saved') : t('{0} logged. Your legs have opinions.', t(SPORT_LABEL[sport])))
  }
  const remove = () => {
    update(s => { s.activities = withActivity(s.activities, id, null) })
    close()
    toast(t('Activity removed'))
  }
  const totalMin = multiPicked ? pickedItems.reduce((sum, m) => sum + (m.min || 0), 0) : 0
  const totalKm = multiPicked ? pickedItems.reduce((sum, m) => sum + (m.km > 0 ? m.km : 0), 0) : 0
  return <>
    <h3>{had ? t('Edit activity') : t('Log an activity')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {had && SOURCE_LINE[had.src] ? t(SOURCE_LINE[had.src]) + '. ' : ''}
      {t('Sport outside the gym. It shows in your history and calendar and tires the muscles it used, but adds no sets.')}
    </div>
    <div className="chips rec-kinds" role="radiogroup" aria-label={t('Sport')} style={{ margin: '0 0 12px', flexWrap: 'wrap' }}>
      {SPORTS.map(k => <button key={k} type="button" role="radio" aria-checked={sport === k}
        className={'chip nocap ichip' + (sport === k ? ' on' : '')} onClick={() => pickSport(k)}>
        <Icon name={SPORT_ICON[k]} />{t(SPORT_LABEL[k])}</button>)}
    </div>
    {checking && <div className="rec-checking" role="status" aria-live="polite">
      <span className="rec-spinner" aria-hidden="true" />
      <span>{t('Checking…')}</span>
    </div>}
    {matches.length > 0 && <>
      <div className="rec-picks-head">
        <div className="small muted">{dayWorkouts.src === 'ah' ? t('From Apple Health') : t('From Health Connect')}</div>
        {matches.length > 1 && <button type="button" className="rec-select-all" onClick={toggleAll}>
          {allSelected ? t('Clear') : t('Select all')}
        </button>}
      </div>
      <div className="rec-picks">
        {matches.map(m => {
          const on = pickedSet.has(m.id)
          return <button key={m.id} type="button" className={'rec-pick' + (on ? ' on' : '')}
            aria-pressed={on} onClick={() => togglePick(m)}>
            <span className={'rec-pick-i' + (on ? '' : ' act-i')} aria-hidden="true"><Icon name={on ? 'check' : (SPORT_ICON[m.sport] || 'flag')} /></span>
            <span className="rec-pick-txt">
              <span className="rec-pick-t">{pickTitle(m)}</span>
              <span className="rec-pick-s">{sessionPickSummary(S, m)}</span>
            </span>
          </button>
        })}
      </div>
    </>}
    {multiPicked && <div className="rec-batch-summary small muted" role="status" aria-live="polite">
      {[
        t('{0} selected', pickedItems.length),
        t('{0} min total', totalMin),
        isRecoveryMetricOn(S, 'km') && totalKm > 0 ? distText(S, totalKm) : null,
      ].filter(Boolean).join(' · ')}
    </div>}
    {activeSpec && <SessionSpecs S={S} spec={activeSpec} min={min} update={update} titleKey="Activity details" packKg={packKg} />}
    {!multiPicked && <>
      <div className="small muted" style={{ marginBottom: 6 }}>{t('How long')}</div>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {SPORT_PRESETS.map(m => <button key={m} type="button" className={'chip nocap' + (min === m ? ' on' : '')}
          aria-pressed={min === m} onClick={() => setManualMin(m)}>{t('{0} min', m)}</button>)}
        <Stepper value={min} min={1} max={ACTIVITY_MIN_MAX} step={5} decimal={false} onChange={setManualMin} unit={t('min')} ariaLabel={t('Minutes')} />
      </div>
    </>}
    {showPackWeight && <>
      <div className="small muted" style={{ marginBottom: 6 }}>{t('Pack weight (optional)')}</div>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {packPresets.map(w => <button key={w} type="button" className={'chip nocap' + (packVal === w ? ' on' : '')}
          aria-pressed={packVal === w} onClick={() => setPackVal(packVal === w ? 0 : w)}>{`${fmtNum(w)} ${unit}`}</button>)}
        <Stepper value={packVal} min={0} max={unit === 'lb' ? 400 : 200} step={unit === 'lb' ? 5 : 1} decimal={true}
          onChange={setPackVal} unit={unit} ariaLabel={t('Pack weight')} />
      </div>
    </>}
    <label className="measure-date">
      <span>{t('Date')}</span>
      <DateField value={d} max={todayISO()} onChange={pickDate} label={t('Date')} />
    </label>
    <textarea ref={noteRef} className="input" rows={2} maxLength={NOTE_MAX} value={note}
      placeholder={t('How was it? (optional)')} onFocus={onNoteFocus} onChange={e => { autoNoteRef.current = ''; setNote(e.target.value) }} />
    <div style={{ height: 16 }} />
    <Button variant="primary" icon="check" onClick={save} disabled={!multiPicked && !(min >= 1)}>
      {multiPicked ? t('Log {0} sessions', pickedItems.length) : t('Save')}
    </Button>
    {had && <><div style={{ height: 8 }} /><Button variant="ghost" icon="trash" onClick={remove}>{t('Remove')}</Button></>}
  </>
}

/** Log a new activity (on `day`, else today), or open the one with `id`. */
export const activitySheet = ({ id = null, day = null } = {}) =>
  useUI.getState().openSheet(close => <ActivityLog id={id} day={day} close={close} />)

/** One activity as a list row, the way History lists a workout. */
export function ActivityRow({ a, showDate = true }) {
  const S = useStore(s => s.S)
  return <div className="item act-row" data-activity={a.id} {...tappable(() => activitySheet({ id: a.id }))}>
    <span className="lrow-i act-i" aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19 }}><Icon name={SPORT_ICON[a.sport] || 'flag'} /></span>
    <div className="grow"><div className="tt">{activityName(a, t)}</div>
      <div className="ss">{[
        showDate ? fmtDate(a.d, true) : null,
        t('{0} min', a.min),
        isRecoveryMetricOn(S, 'km') && a.km > 0 ? distText(S, a.km) : null,
        a.packKg > 0 ? packText(S, a.packKg) : null,
        isRecoveryMetricOn(S, 'hr') && a.hr?.avg > 0 ? t('{0} bpm', fmtNum(a.hr.avg)) : null,
        isRecoveryMetricOn(S, 'kcal') && a.kcal > 0 ? t('{0} kcal', fmtNum(a.kcal)) : null,
        a.app || null,
        a.note,
      ].filter(Boolean).join(' · ')}</div></div>
    <Icon name="chevronRight" className="chev" />
  </div>
}

export { ActivityLog }
