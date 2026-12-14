import { useId, useState } from 'react'
import { t, tn } from '../lib/i18n.js'
import { DAYN, routineCount, weekOrder } from '../lib/format.js'
import { exLine } from '../lib/history.js'
import { exName } from '../lib/coach.js'
import { EXIDX, isCustomEx } from '../lib/exercises.js'
import { glyphOf } from '../lib/glyphs.js'
import Icon from './Icon.jsx'
import './CoachPlanPreview.css'

/** The proposal as written, shared by the approval card and its read-only history. */
export default function CoachPlanPreview({ bundle, weekStart, additive = false, rotation = false, unit, speedUnit }) {
  const [tab, setTab] = useState(0)
  const id = useId()
  const routines = Array.isArray(bundle?.routines) ? bundle.routines.filter(Boolean) : []
  const selected = Math.min(tab, routines.length - 1)
  const r = routines[selected]
  const byId = new Map(routines.map(routine => [routine.id, routine]))
  // Old saved proposals use one bare ID. New ones keep every routine in the day's order.
  const days = weekOrder(weekStart).map(day => ({
    day,
    routines: [].concat(bundle?.week?.[day] ?? []).map(rid => byId.get(rid)).filter(Boolean),
  }))
  const hasSchedule = rotation ? routines.length > 0 : days.some(day => day.routines.length > 0)
  const detailId = `${id}-routine`

  return <div className="coach-plan-preview">
    {hasSchedule && <section className="coach-schedule" aria-label={rotation ? t('Rotation') : t('Week schedule')}>
      <div className="coach-schedule-h">
        <h3 id={`${id}-schedule`}>{rotation ? t('Rotation') : t('Week schedule')}</h3>
        <span>{t('Preview')}</span>
      </div>
      {additive && <p className="coach-schedule-note">{t('Existing routines stay first. Only new routines are added, in the order shown.')}</p>}
      {rotation
        ? <>
          <span className="coach-schedule-count">{routineCount(routines.length)}</span>
          <ol className="coach-rotation-list">
            {routines.map((routine, i) => <li key={routine.id || i}><bdi>{routine.name || t('Shared routine')}</bdi></li>)}
          </ol>
        </>
        : <dl className="coach-schedule-days">
          {days.map(({ day, routines: scheduled }) => <div className="coach-schedule-day" data-weekday={day} key={day}>
            <dt className={'pcard-wd' + (scheduled.length ? ' on' : '')}>{t(DAYN[day])}</dt>
            <dd>
              {scheduled.length
                ? <>
                  <span className="coach-schedule-count">{routineCount(scheduled.length)}</span>
                  <ol className="coach-schedule-routines">
                    {scheduled.map((routine, i) => <li key={`${routine.id}-${i}`}><bdi>{routine.name || t('Shared routine')}</bdi></li>)}
                  </ol>
                </>
                : <span className="coach-schedule-empty">{additive ? t('Unchanged') : t('Rest day')}</span>}
            </dd>
          </div>)}
        </dl>}
    </section>}

    {routines.length > 1 && <div className="pcard-tabs" role="group" aria-label={t('Routines')}>
      {routines.map((routine, i) => <button type="button" key={routine.id || i}
        className={'pcard-tab' + (i === selected ? ' on' : '')}
        aria-pressed={i === selected} aria-controls={detailId} onClick={() => setTab(i)}>
        <Icon name={glyphOf(routine.emoji)} /><bdi>{routine.name || t('Shared routine')}</bdi>
      </button>)}
    </div>}

    {r && <RoutineBlock r={r} unit={unit} speedUnit={speedUnit} id={detailId} />}
  </div>
}

function RoutineBlock({ r, unit, speedUnit, id }) {
  const exercises = Array.isArray(r.ex) ? r.ex : []
  return <section className="pcard-rt" id={id} aria-label={r.name || t('Shared routine')}>
    <div className="pcard-rt-h"><b id={`${id}-title`}><Icon name={glyphOf(r.emoji)} /><bdi>{r.name || t('Shared routine')}</bdi></b><span>{tn('{0} exercise', '{0} exercises', exercises.length)}</span></div>
    {!!r.why && <div className="pcard-why">{r.why}</div>}
    {exercises.map((e, i) => <div key={i} className="pcard-ex">
      <div className="pcard-ex-r"><span className={'pcard-ex-n' + (isCustomEx(EXIDX[e.id]) ? ' nocap' : '')}>{exName(e.id)}</span><span className="pcard-ex-l">{exLine(e, unit, speedUnit)}</span></div>
      {!!e.why && <div className="pcard-ex-w">{e.why}</div>}
      {/* Keep the cue and the backups that were shown before approval in the saved proposal. */}
      {!!e.note && <div className="pcard-ex-x"><Icon name="info" />{e.note}</div>}
      {Array.isArray(e.subs) && e.subs.length > 0 && <div className="pcard-ex-x"><Icon name="swap" />{t('Backups: {0}', e.subs.map(exName).join(', '))}</div>}
    </div>)}
  </section>
}
