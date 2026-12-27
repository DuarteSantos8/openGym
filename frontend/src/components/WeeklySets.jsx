// Weekly sets per muscle against a target range (lib/muscle-targets.js): the optional Home line
// and the sheet that sets each muscle's range. On Stats the ranges are drawn in the Muscles card
// (Stats.jsx MusclesCard), the bars beside the map.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum, todayISO } from '../lib/format.ts'
import { weeklyMuscleSets, mostRoom, targetOf, withTarget, TARGET_MUSCLES, TARGET_MAX } from '../lib/muscle-targets.js'
import { MUSCLE_NAME } from '../lib/muscles.ts'
import Icon from './Icon.jsx'
import { Button, Stepper } from './ui.jsx'

/** Home (Settings → Look & Home → Weekly sets on Home): the muscle with the most room this week. */
export function WeeklySetsHomeLine({ S, onOpen }) {
  const today = todayISO()
  const rows = weeklyMuscleSets(S, today)
  if (!rows.some(r => r.sets > 0)) return null
  const room = mostRoom(rows)
  return <button type="button" className="wsets-home small" onClick={onOpen}>
    <Icon name="figureStrength" />
    <span>{room
      ? t('Most room this week: {0}, {1} of {2}–{3} sets', t(room.name), fmtNum(room.sets), room.lo, room.hi)
      : t('Every main muscle is in range this week. Tidy.')}</span>
    <Icon name="chevronRight" className="chev" />
  </button>
}

// One muscle's range. Typing goes in a digit at a time, so "15" typed over the high end passes
// through 1 first: pulling the low end down to it then left the range at 1–15. A range typed out
// of order waits on screen until the field is left, and only then does the end being typed move
// the other one. The − and + buttons still move it at once (11 on the low end of 10–10 is 11–11).
function TargetRow({ slug, range, set }) {
  const [lo, hi] = range
  // { pair, end } while a typed range is out of order; end is the one being typed (0 low, 1 high).
  const [draft, setDraft] = useState(null)
  const stepped = useRef(false)
  const onStep = (v, step, dir) => { stepped.current = true; return v + dir * step }
  const [a, b] = draft ? draft.pair : [lo, hi]
  const settle = d => set(slug, d.end === 0 ? [d.pair[0], Math.max(d.pair[0], d.pair[1])] : [Math.min(d.pair[0], d.pair[1]), d.pair[1]])
  const change = (end, v) => {
    const pair = end === 0 ? [v, b] : [a, v]
    const byButton = stepped.current
    stepped.current = false
    if (pair[0] <= pair[1] || byButton) { setDraft(null); settle({ pair, end }) }
    else setDraft({ pair, end })
  }
  // Closing the sheet mid-edit keeps what was typed.
  const live = useRef(null)
  live.current = { draft, settle }
  useEffect(() => () => { const { draft, settle } = live.current; if (draft) settle(draft) }, [])
  const leave = () => { if (draft) { setDraft(null); settle(draft) } }
  return <div className="wsets-edit">
    <div className="wsets-edit-n">{t(MUSCLE_NAME[slug])}</div>
    <div className="wsets-edit-r" onBlur={leave}>
    <Stepper ariaLabel={t('{0}: low end', t(MUSCLE_NAME[slug]))} value={a} step={1} min={0} max={TARGET_MAX} decimal={false}
      onStep={onStep} onChange={v => change(0, v)} />
    <span className="dim" aria-hidden="true">–</span>
    <Stepper ariaLabel={t('{0}: high end', t(MUSCLE_NAME[slug]))} value={b} step={1} min={0} max={TARGET_MAX} decimal={false}
      onStep={onStep} onChange={v => change(1, v)} />
    </div>
  </div>
}

function TargetsEditor() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const set = (slug, range) => update(s => {
    const next = withTarget(s.muscleTargets, slug, range)
    if (Object.keys(next).length) s.muscleTargets = next; else delete s.muscleTargets
  })
  const own = S.muscleTargets && Object.keys(S.muscleTargets).length > 0
  return <>
    <h3>{t('Weekly sets per muscle')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Starting points from hypertrophy research: below the low end is room for more, past the high end extra sets stop paying. Tweak them to fit you.')}</div>
    {TARGET_MUSCLES.map(slug => <TargetRow key={slug} slug={slug} range={targetOf(S, slug)} set={set} />)}
    {own && <><div style={{ height: 12 }} /><Button variant="ghost" icon="reset" onClick={() => update(s => { delete s.muscleTargets })}>{t('Back to the defaults')}</Button></>}
  </>
}
export const muscleTargetsSheet = () => useUI.getState().openSheet(() => <TargetsEditor />)
