import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum, setCount } from '../lib/format.ts'
import { sessionLoad, sessionLoadKey, sessionLevels, MUSCLES, MUSCLE_NAME } from '../lib/muscles.ts'
import BodyMap from './BodyMap.jsx'
import { Button } from './ui.jsx'

// What the running session hits (#670): a tiny body in the workout header that lights up as sets
// are ticked, and a sheet behind it with the full map and done/planned sets per muscle. The
// header re-renders on every keystroke in a set row, so recalculate the map only
// when the exercises or their effective set counts change, not when a weight is typed.
export function useSessionLoad(entries) {
  const key = sessionLoadKey(entries)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => sessionLoad(entries), [key])
}

const any = load => MUSCLES.some(m => (load[m] || 0) > 0)

/** The header button. Nothing at all until the session has a working set to show. */
export function SessionMapButton({ entries, body }) {
  const load = useSessionLoad(entries)
  const levels = useMemo(() => sessionLevels(load), [load])
  if (!any(load.planned)) return null
  return <button type="button" className="iconbtn whdr-map" data-session-map aria-label={t('What this session hits')}
    title={t('What this session hits')} onClick={sessionMusclesSheet}>
    <BodyMap className="bm-mini bm-session" levels={levels} body={body} />
  </button>
}

// Weighted credits can land just to either side of a half set. Keep those halves visible,
// but continue rounding other fractions without displaying positive shares as zero.
const sets = v => {
  const twiceNearestHalf = Math.round(v * 2)
  if (twiceNearestHalf % 2 !== 0 && Math.abs(v - twiceNearestHalf / 2) < 1e-9) {
    return fmtNum(twiceNearestHalf / 2)
  }
  return v > 0 && v < 0.5 ? '<1' : fmtNum(Math.round(v))
}
const ROWS = 6

// The sheet reads the live session itself, so a set ticked behind it (the watch, another tab)
// shows up while it is open.
export function SessionMuscles({ close }) {
  const entries = useStore(s => s.S.active?.entries)
  const body = useStore(s => s.S.body)
  const load = useSessionLoad(entries)
  const levels = useMemo(() => sessionLevels(load), [load])
  const [all, setAll] = useState(false)
  const { done, planned } = load
  const muscles = MUSCLES.filter(m => (planned[m] || 0) > 0)
    .sort((a, b) => (done[b] || 0) - (done[a] || 0) || planned[b] - planned[a] || MUSCLES.indexOf(a) - MUSCLES.indexOf(b))
  return <div className="sm-sheet">
    <div className="row between" style={{ marginBottom: 8 }}>
      <h3 style={{ margin: 0 }}>{t('What this session hits')}</h3>
      <Button size="sm" variant="ghost" onClick={close}>{t('Done')}</Button>
    </div>
    <BodyMap className="bm-session" levels={levels} body={body} hits={muscles} />
    <div className="hm-legend sm-legend">
      <span className="hm-c l4" />{t('Already worked')}<span className="hm-c l1" />{t('Still to come')}
    </div>
    {(all ? muscles : muscles.slice(0, ROWS)).map(m => {
      const d = done[m] || 0
      const p = planned[m]
      return <div className="mrow" key={m} data-muscle-session={m}>
        <span className="nm">{t(MUSCLE_NAME[m])}</span>
        <span className="bar"><i style={{ width: Math.round(Math.min(d / p, 1) * 100) + '%' }} /></span>
        <span className="v sess" aria-label={`${t('Completed')} ${setCount(d, sets(d))} · ${t('Planned')} ${setCount(p, sets(p))}`}>
          {sets(d)}/{sets(p)}
        </span>
      </div>
    })}
    {muscles.length > ROWS && <>
      <div style={{ height: 8 }} />
      <Button trailingIcon={all ? 'chevronUp' : 'chevronDown'} aria-expanded={all} onClick={() => setAll(v => !v)}>
        {t(all ? 'Show less' : 'Show more')}
      </Button>
    </>}
  </div>
}

/** Opens the session's muscle sheet from the workout header. */
export function sessionMusclesSheet() {
  return useUI.getState().openSheet(close => <SessionMuscles close={close} />)
}
