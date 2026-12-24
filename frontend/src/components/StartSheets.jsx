import Icon from './Icon.jsx'
import { useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { startFlow, menuSheet, starterPlanSheet, logPastWorkoutSheet } from '../sheets.jsx'
import { t, tn, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { exCount, todayISO, DAYN, fmtDaysAgo, fmtDur } from '../lib/format.ts'
import { setLabel, setsFromRows } from '../lib/history.ts'
import { keepRun } from '../lib/bidi.js'
import { isWarmupRow } from '../lib/workout-model.ts'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.js'
import { daySessionsStatus } from '../lib/day-sessions.js'
import { exOr } from '../lib/exercises.ts'
import { speedUnitOf } from '../lib/speed.js'
import { glyphOf } from '../lib/glyphs.js'
import { leftoversBefore } from '../lib/leftovers.js'
import { plannedMinutes, usualMinutes } from '../lib/session-length.ts'
import { navToWorkout } from '../lib/nav.js'
import { Button, Row } from './ui.jsx'
import MiniBodyMap from './MiniBodyMap.jsx'
import { Thumb } from './Media.jsx'
import { askGymFirst } from './AskGym.jsx'
import RoutineGroups, { RoutineName } from './RoutineGroups.jsx'
import { activitySheet } from './ActivitySheet.jsx'
import { recoverySheet } from './RecoverySheet.jsx'
import { anyDayEdited, editDay, editedLabel } from './DayEdit.jsx'

const ui = () => useUI.getState()
const S = () => useStore.getState().S

// Settings → Workout → "Preview before starting" (#976): a planned session opens on what it
// holds, with Start at its foot, instead of starting on the tap. Off (the default) starts at once,
// the way it always did. Every start of a planned session goes through here. `gymAsked`: this start
// has its gym already (components/AskGym.jsx, #2014), so nothing further along asks again.
const startWith = (ids, gymAsked, opts) => (gymAsked || opts ? startFlow(ids, { ...opts, ...(gymAsked ? { gymAsked } : {}) }) : startFlow(ids))
export function startOrPreview(routineIds, { gymAsked = false } = {}) {
  if (!gymAsked && askGymFirst(() => startOrPreview(routineIds, { gymAsked: true }))) return
  const ids = [].concat(routineIds || [])
  // #985: the last session ended before its routine did. Asked once per such session, then the
  // answer is remembered (S.leftoverSeen) and Start goes back to one tap.
  const left = ids.length ? leftoversBefore(S(), todayISO(), ids) : null
  if (left) return askLeftovers(left, ids, gymAsked)
  if (S().previewStart === true && ids.length) { previewSheet(ids, { gymAsked }); return }
  startWith(ids, gymAsked)
}

const answered = left => useStore.getState().update(s => { s.leftoverSeen = left.key })
const leftFrom = left => t('From {0}, {1}', deriveSessionName(left.routines.map(r => r.name)), fmtDaysAgo(left.d))
/** Starts the leftovers first, then `ids` (today's plan, or nothing). */
export function startWithLeftovers(left, ids = [], { gymAsked = false } = {}) {
  answered(left)
  startWith(ids, gymAsked, { lead: left })
}
function askLeftovers(left, ids, gymAsked) {
  const n = left.ex.length
  menuSheet({
    title: tn('You didn’t get to {0} exercise last time', 'You didn’t get to {0} exercises last time', n),
    subtitle: leftFrom(left),
    items: [
      { icon: 'play', label: tn('Start with the {0} exercise you didn’t get to', 'Start with the {0} exercises you didn’t get to', n), sub: t('Then today’s plan, as usual'), onClick: () => startWithLeftovers(left, ids, { gymAsked }) },
      { icon: 'skipForward', label: t('Just today’s plan'), sub: t('Let them go. No one’s counting.'), onClick: () => { answered(left); startOrPreview(ids, { gymAsked }) } },
    ],
  })
}

/* ---------- the start picker (#930) ---------- */
// Which workout to start, straight from the Start button (a long press, or every tap with
// Settings → Workout → Fine-tuning → Start button → "Lets you pick"), and from Home's "Choose a different
// workout": today's plan on top, every other routine below it (scheduled on another day or on
// none), and a freestyle session last. One tap starts it, or opens its preview. Under it, a run
// or a sauna for today (#1545): the day sheet's two rows, here too because a rotation shows no
// week strip on Home to open that sheet from.
function StartPicker({ gymAsked, close }) {
  const st = useStore(s => s.S)
  const today = todayISO()
  const sessions = daySessionsStatus(st, today).filter(x => x.routines.length)
  const planned = new Set(sessions.flatMap(x => x.ids))
  const others = (st.routines || []).filter(r => !planned.has(r.id))
  const go = ids => { close(); startOrPreview(ids, { gymAsked }) }
  const nameOf = s => deriveSessionName(s.routines.map(r => r.name))
  const firstOpen = sessions.find(x => !x.done)
  const left = leftoversBefore(st, today, firstOpen ? firstOpen.ids : [])
  return <>
    <h3 style={{ marginBottom: 2 }}>{t('What are we training?')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {sessions.length ? t('Today is {0}. Or pick anything else.', sessions.map(nameOf).join(', ')) : !(st.routines || []).length ? t('No plan yet. Pick one, or just start.') : t('Rest day, but no one’s stopping you.')}
    </div>
    {left && <div className="list menu-list" style={{ marginBottom: 14 }}>
      <Row icon="history" iconTint="var(--orange)" title={tn('Start with the {0} exercise you didn’t get to', 'Start with the {0} exercises you didn’t get to', left.ex.length)}
        subtitle={leftFrom(left) + (firstOpen ? ' · ' + t('then {0}', nameOf(firstOpen)) : '')} accessory="chevron"
        onClick={() => { close(); startWithLeftovers(left, firstOpen ? firstOpen.ids : [], { gymAsked }) }} />
    </div>}
    {sessions.length > 0 && <>
      <h4 className="sec">{t('Today')} · {t(DAYN[new Date(today + 'T12:00:00').getDay()])}</h4>
      <div className="list menu-list start-today" style={{ marginBottom: 14 }}>
        {sessions.map((s, i) => <Row key={s.ids.join('+')} icon={s.done ? 'checkCircle' : glyphOf(s.routines[0].emoji)}
          iconTint="var(--acc)" title={nameOf(s)}
          subtitle={s.done ? t('Done today. Again?') : exCount(s.routines.reduce((n, r) => n + (r.ex || []).length, 0))}
          accessory="chevron" className={!s.done && i === sessions.findIndex(x => !x.done) ? 'start-first' : ''}
          onClick={() => go(s.ids)} />)}
      </div>
    </>}
    {/* Under their folders, as on Plan (#2091), with a search over all of them, today's too (#2108). */}
    {(st.routines || []).length > 0 && <RoutineGroups routines={others} searchIn={st.routines} listClass="list menu-list"
      heading={<h4 className="sec">{sessions.length ? t('Other routines') : t('Your routines')}</h4>}
      row={(r, folder) => <Row key={r.id} icon={glyphOf(r.emoji)} title={<RoutineName r={r} />}
        subtitle={[exCount((r.ex || []).length), folder].filter(Boolean).join(' · ')} accessory="chevron" onClick={() => go([r.id])} />} />}
    <div className="list menu-list" style={{ marginBottom: 14 }}>
      {!(st.routines || []).length && <Row icon="clipboard" iconTint="var(--acc)" title={t('Pick a starter plan')} accessory="chevron" onClick={() => { close(); starterPlanSheet() }} />}
      <Row icon="shuffle" title={t('Freestyle workout (pick as you go)')} accessory="chevron" onClick={() => { close(); startWith([], gymAsked) }} />
    </div>
    <div className="list menu-list start-log" style={{ marginBottom: 14 }}>
      <Row icon="figureRun" iconTint="var(--blue)" title={t('Log an activity')} subtitle={t('A run, a ride, a match')} accessory="chevron"
        onClick={() => { close(); activitySheet({ day: today }) }} />
      <Row icon="recovery" iconTint="var(--teal)" title={t('Log recovery')} subtitle={t('Sauna, ice bath, massage, mobility')} accessory="chevron"
        onClick={() => { close(); recoverySheet({ day: today }) }} />
      {/* The one you never hit start for: only History and the day sheet led there (1.4.9). */}
      <Row icon="history" title={t('Log a past workout')} subtitle={t('Forgot one?')} accessory="chevron"
        onClick={() => { close(); logPastWorkoutSheet() }} />
    </div>
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}
// Buttons hand this their click event; only `gymAsked: true` counts (the preview's way back here).
export const startPickerSheet = opts => ui().openSheet(close => <StartPicker gymAsked={opts?.gymAsked === true} close={close} />)

/* ---------- the preview (#976) ---------- */
// What the session will put on screen, built the way Start builds it (lib/session-merge.js), so
// the weights shown are the ones you will get: each exercise with its work sets, and the warm-ups
// counted. Nothing is started or stored until Start.
function setsLine(entry, speedUnit) {
  const sets = entry.sets || []
  const work = sets.filter(s => !isWarmupRow(s))
  const warm = sets.length - work.length
  const labels = work.map(s => keepRun(setLabel(entry.id, s, entry.target, speedUnit)))
  const same = labels.length > 0 && labels.every(l => l === labels[0])
  // A per-side hold is a left and a right row per set (buildSets): 3 × 0:45 per side is 3 sets,
  // not 6 (QA 1.4.7), and says it is per side, as the finish summary does.
  const perSide = work.some(s => s.side === 'L' || s.side === 'R')
  const n = perSide ? setsFromRows({ ...entry.target, id: entry.id }, labels.length) : labels.length
  const body = !labels.length ? '' : same ? `${tn('{0} set', '{0} sets', n)} · ${labels[0]}${perSide ? ' · ' + t('per side') : ''}` : labels.join(', ')
  return [body, warm ? t('warm-ups: {0}', String(warm)) : ''].filter(Boolean).join(' · ')
}

// The superset an exercise is done in, by its name or "Superset", as the workout card says it; ''
// for one done on its own. A group is neighbours sharing a tag (lib/circuit.js).
function supersetOf(entries, i) {
  const sg = entries[i]?.sg
  if (sg == null || sg === '' || (entries[i - 1]?.sg !== sg && entries[i + 1]?.sg !== sg)) return ''
  return entries[i].target?.sgName || t('Superset')
}

// How long it takes: your own last sessions of it, or the plan's estimate until there are two.
function lengthLine(st, built) {
  const usual = usualMinutes(st, built.routineIds)
  if (usual) return t('Usually {0}', fmtDur(usual * 60000))
  const planned = plannedMinutes(built.entries, st.restSec)
  return planned ? t('About {0}', fmtDur(planned * 60000)) : ''
}

function Preview({ ids, gymAsked, close }) {
  const st = useStore(s => s.S)
  const built = useMemo(() => buildCombinedEntries(st, ids, { day: todayISO() }), [st, ids])
  const name = built.routines.length ? deriveSessionName(built.routines.map(r => r.name)) : t('Freestyle')
  const length = lengthLine(st, built)
  const speedUnit = speedUnitOf(st)
  // A workout may have begun while the preview was open (the watch, another start): never replace it.
  const start = () => { close(); if (useStore.getState().S.active) navToWorkout(); else startWith(built.routineIds, gymAsked) }
  const other = () => { close(); startPickerSheet({ gymAsked }) }
  // Edit for today (lib/day-edit.ts): the routine's exercises changed for today only, the routine
  // left alone. What is shown here is already the edited list (buildCombinedEntries `day`).
  const today = todayISO()
  const edited = anyDayEdited(st, today, built.routineIds)
  return <>
    <div className="row between" style={{ gap: 12, marginBottom: 4 }}>
      <div style={{ minWidth: 0 }}>
        <h3 style={{ marginBottom: 2 }}>{name}</h3>
        <div className="muted small">{exCount(built.entries.length)}{length && <span className="preview-time"> · {length}</span>}{edited && <span className="day-edited"> · {editedLabel(today)}</span>}</div>
      </div>
      <MiniBodyMap routines={built.routines} body={st.body} />
    </div>
    {built.entries.length
      ? <ol className="list preview-list" style={{ margin: '12px 0 16px' }} aria-label={t('In this workout')}>
        {built.entries.map((e, i) => {
          const ex = exOr(e.id)
          // Its picture, as the library and the routine editor show it (#1856): a still, or the
          // plain tile for an exercise without one. Decoration beside the name, nothing to tap.
          return <li key={e.id + ':' + i} className="lrow">
            <Thumb ex={ex} />
            <span className="lrow-m">
              <span className={'lrow-t ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
              <span className="lrow-s">{[supersetOf(built.entries, i), setsLine(e, speedUnit) || t('Pick sets as you go')].filter(Boolean).join(' · ')}</span>
            </span>
          </li>
        })}
      </ol>
      : <div className="muted small" style={{ margin: '12px 0 16px' }}>{t('No exercises in it yet. You can add them once it runs.')}</div>}
    <Button variant="primary" icon="play" onClick={start}>{t('Start {0}', name)}</Button>
    <div style={{ height: 8 }} />
    {built.routineIds.length > 0 && <><Button variant="ghost" className="dim" icon="pencil" onClick={() => editDay(today, built.routineIds, close)}>{t('Edit for today')}</Button>
      <div style={{ height: 8 }} /></>}
    <Button variant="ghost" className="dim" icon="swap" onClick={other}>{t('Choose a different workout')}</Button>
  </>
}
export const previewSheet = (ids, { gymAsked = false } = {}) => ui().openSheet(close => <Preview ids={[].concat(ids || [])} gymAsked={gymAsked} close={close} />)
