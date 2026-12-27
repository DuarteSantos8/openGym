import { Fragment, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { confirmSheet } from '../sheets.jsx'
import { t, exerciseNameFor, exerciseNameClass, dateLocale } from '../lib/i18n.js'
import { dayHead, todayISO, weekdayInText, weekOrder, weekStartOf } from '../lib/format.ts'
import { exLine } from '../lib/history.ts'
import { exOr } from '../lib/exercises.ts'
import { activeProfile, profileEquipment } from '../lib/equipment.js'
import { profileMachines } from '../lib/machine-kinds.js'
import { undoMarks, markUndone } from '../lib/sync-merge.ts'
import { buildStarterPlan, starterPlanDays, plansFor, AWAY_PLANS, KITS } from '../lib/starter.js'
import { loadPlan, planStart, presetDays, scheduleOn, undoLoad } from '../lib/starter-load.ts'
import { glyphOf } from '../lib/glyphs.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import Icon from './Icon.jsx'
import { Thumb } from './Media.jsx'
import { Button } from './ui.jsx'

const ui = () => useUI.getState()
const store = () => useStore.getState()

// Plan names and blurbs live here, not in lib/starter.js: check-source-strings.mjs only finds
// string literals written inside a t() call, so copy parked in the catalog and passed in as a
// variable is invisible to it — it would quietly stay English in every language.
const PLAN_COPY = {
  ppl: () => ({ name: t('Push / Pull / Legs'), about: t('Push, pull and legs each get their own day.') }),
  'upper-lower': () => ({ name: t('Upper / Lower'), about: t('Upper body twice, lower body twice.') }),
  'full-body': () => ({ name: t('Full Body'), about: t('Three sessions, the whole body each time.') }),
  '5x5': () => ({ name: t('5×5'), about: t('Five sets of five on the main barbell lifts.') }),
  'home-bw': () => ({ name: t('No equipment'), about: t('Your body and the floor. A table for rows, that’s it.') }),
  dumbbells: () => ({ name: t('Dumbbells only'), about: t('One pair of dumbbells, no bench needed.') }),
  bands: () => ({ name: t('Resistance bands'), about: t('A set of bands and a door to anchor them.') }),
  hotel: () => ({ name: t('Hotel room'), about: t('Twenty-five minutes between the bed and the desk chair.') })
}
// Where someone who has never logged a workout is pointed: every muscle three times a week, and a
// missed day costs least.
const FIRST_PLAN = 'full-body'
const PLAN_ICON = { hotel: 'bed', dumbbells: 'dumbbell', 'home-bw': 'house', bands: 'house' }
const KIT_COPY = { gym: () => t('Gym'), dumbbells: () => t('Dumbbells'), bands: () => t('Bands'), none: () => t('Nothing') }

// Intl joins the days the way each language does it — "and" vs "und", "、" in Chinese.
const list = names => new Intl.ListFormat(dateLocale()).format(names)
const dayList = days => list(days.map(weekdayInText))

/* ---------- the chooser ---------- */
// "What do you have?" sorts the list and changes nothing in the plans: a set of dumbbells puts the
// plans that need no more on top, the rest stay below as written. An equipment profile knows more,
// so its plans are fitted to it, and the preview shows what that swapped. Nothing is stored.
function StarterPlanChooser({ close }) {
  const profiles = useStore(s => s.S.equipProfiles) || []
  const beginner = useStore(s => !(s.S.workouts || []).length)
  // It starts on the profile you already filter by.
  const [have, setHave] = useState(() => activeProfile(store().S)?.id || '')
  const profile = profiles.find(p => p.id === have) || null
  const taken = new Set(profiles.map(p => String(p.name).trim().toLowerCase()))
  const chips = [
    ...profiles.map(p => ({ id: p.id, label: p.name })),
    ...Object.keys(KITS).map(id => ({ id, label: KIT_COPY[id]() })).filter(k => !taken.has(k.label.toLowerCase())),
  ]
  const kit = profile ? profileEquipment(profile) : KITS[have]
  const { fits, rest } = plansFor(kit, profileMachines(profile))
  const tip = beginner && fits.find(o => o.id === FIRST_PLAN)
  if (tip) fits.sort((a, b) => (b === tip) - (a === tip))
  const groups = kit
    ? [[t('Fits what you have'), fits], [profile ? t('Fitted to what you have') : t('Needs other equipment'), rest]]
    : [['', fits.filter(o => !AWAY_PLANS.includes(o.id))], [t('Away from the gym'), fits.filter(o => AWAY_PLANS.includes(o.id))]]
  return <>
    <h3>{t('Choose starter plan')}</h3>
    <div className="small dim" id="sp-have" style={{ margin: '0 0 8px' }}>{t('What do you have?')}</div>
    <div className="chips fit" role="group" aria-labelledby="sp-have" style={{ margin: '0 0 14px' }}>
      {chips.map(c => <button key={c.id} type="button" className={'chip nocap' + (have === c.id ? ' on' : '')} aria-pressed={have === c.id}
        onClick={() => setHave(have === c.id ? '' : c.id)}>{c.label}</button>)}
    </div>
    {groups.filter(([, plans]) => plans.length).map(([head, plans]) => <Fragment key={head}>
      {head && <h4 className="sec">{head}</h4>}
      <div className="list" style={{ marginBottom: 16 }}>
        {plans.map(({ id, days }) => {
          const { name, about } = PLAN_COPY[id]()
          return <div key={id} className="item" data-plan={id} {...tappable(() => previewPlan(id, profile, close))}>
            <span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name={PLAN_ICON[id] || 'clipboard'} /></span>
            <div className="grow"><div className="tt sp-tt"><span>{name}</span>{tip?.id === id && <span className="tag acc sp-first">{t('Good first plan')}</span>}</div><div className="ss">{t('{0} days per week', days)} · {about}</div></div>
            <Icon name="chevronRight" className="chev" />
          </div>
        })}
      </div>
    </Fragment>)}
  </>
}

export const starterPlanSheet = () => ui().openSheet(close => <StarterPlanChooser close={close} />)

/* ---------- the preview ---------- */
// What you are about to get: every routine with its exercises, on the days you pick. Nothing is
// written before the button at its foot.
const previewPlan = (id, profile, closeChooser) =>
  ui().openSheet(close => <PlanPreview id={id} profile={profile} close={close} done={() => { close(); closeChooser() }} />)

function PlanPreview({ id, profile, done }) {
  const S = useStore(s => s.S)
  const { name, about } = PLAN_COPY[id]()
  const plan = useMemo(() => buildStarterPlan(id, profile ? profileEquipment(profile) : undefined, profileMachines(profile)), [id, profile])
  const [start, setStart] = useState(() => planStart(S, todayISO(), new Date().getHours()))
  const [days, setDays] = useState(() => presetDays(S, starterPlanDays(id), start))
  const schedule = scheduleOn(plan.routines, days, start)
  const daysOf = r => schedule.filter(x => x.routineId === r.id).map(x => x.day)
  const nameOf = rid => plan.routines.find(r => r.id === rid).name
  const spare = plan.routines.filter(r => !daysOf(r).length).map(r => r.name)
  const first = schedule[0]
  const today = todayISO()
  const firstDay = first && (start === today && first.day === new Date(today + 'T12:00:00').getDay() ? t('Today') : weekdayInText(first.day))
  // Late in the evening a plan begins tomorrow, but today tapped by hand means today, not next week
  // (unless today is trained already).
  const toggle = d => {
    const add = !days.includes(d)
    if (d === new Date(today + 'T12:00:00').getDay()) setStart(planStart(S, today, add ? 0 : new Date().getHours()))
    setDays(add ? [...days, d] : days.filter(x => x !== d))
  }

  const use = () => {
    const load = () => { done(); applyPlan(name, plan.routines, schedule, start) }
    // A confirmation is only worth showing when one of those days is actually occupied — by a
    // routine that still exists, not by a stale id the Plan already shows as "Rest".
    const { week, routines } = store().S
    const occupied = d => [].concat(week?.[d] || []).some(rid => routines.some(r => r.id === rid))
    if (!schedule.some(x => occupied(x.day))) { load(); return }
    confirmSheet({
      title: t('Load {0}?', name),
      message: t('The new plan goes on {0}. Your existing routines stay; only those days of the weekly plan change.', dayList(schedule.map(x => x.day))),
      confirmText: t('Load plan'),
      onConfirm: load
    })
  }

  return <>
    <h3 style={{ marginBottom: 2 }}>{name}</h3>
    <div className="muted small">{about}</div>
    {plan.fit && plan.fit.swapped + plan.fit.dropped > 0 && <div className="muted small" data-fit>{t('Fitted to “{0}”: {1} swapped, {2} left out.', profile.name, plan.fit.swapped, plan.fit.dropped)}</div>}
    <h4 className="sec" id="sp-days" style={{ marginTop: 16 }}>{t('Which days?')}</h4>
    <div className="sp-days" role="group" aria-labelledby="sp-days">
      {weekOrder(weekStartOf(S)).map(d => <button key={d} type="button" data-day={d} className={days.includes(d) ? 'on' : ''}
        aria-pressed={days.includes(d)} aria-label={weekdayInText(d)} onClick={() => toggle(d)}>{dayHead(d)}</button>)}
    </div>
    <div className="small muted" role="status" style={{ margin: '8px 0 4px' }}>
      {first ? t('First up: {0}, {1}', firstDay, nameOf(first.routineId)) : t('Pick at least one day.')}
      {first && spare.length > 0 && <div>{t('No day left for {0}. Start it whenever you like.', list(spare))}</div>}
    </div>
    {plan.routines.map(r => <Fragment key={r.id}>
      <h4 className="sec sp-routine"><Icon name={glyphOf(r.emoji)} /><span>{r.name}</span>
        {daysOf(r).length > 0 && <span className="sp-on">{dayList(daysOf(r))}</span>}</h4>
      <ul className="list preview-list" aria-label={r.name}>
        {r.ex.map(e => {
          const ex = exOr(e.id)
          return <li key={e.id} className="lrow"><Thumb ex={ex} /><span className="lrow-m">
            <span className={'lrow-t ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
            <span className="lrow-s">{exLine(e, S.unit)}</span></span></li>
        })}
      </ul>
    </Fragment>)}
    <div className="mk-foot"><Button variant="primary" icon="check" disabled={!first} onClick={use}>{t('Use this plan')}</Button></div>
  </>
}

/* ---------- loading and taking it back ---------- */
function applyPlan(name, routines, schedule, start) {
  const before = store().S
  let rec
  store().update(s => { rec = loadPlan(s, routines, schedule, start) })
  const msg = t('{0} loaded', name)
  if (!rec.added.length && !rec.days.length) { ui().toast(msg); return }
  // So a weekday another device planned before it saw this still wins over the Undo.
  const marks = undoMarks(before, store().S)
  ui().toast(msg, {
    action: t('Undo'), ms: 8000,
    onAction: () => {
      let kept = []
      store().update(s => { kept = undoLoad(s, rec); markUndone(s, marks) })
      if (kept.length) ui().toast(t('Undone, but {0} stays: you’re already using it.', list(kept)))
    },
  })
}
