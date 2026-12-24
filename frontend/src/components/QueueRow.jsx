import { useId, useState } from 'react'
import { queueView, queueRemaining } from '../lib/queue.ts'
import { effectiveRoutineIds } from '../lib/history.ts'
import { fmtDate, isoOf, capFirst } from '../lib/format.ts'
import { workoutsOn } from '../lib/backfill.js'
import { t, getLang } from '../lib/i18n.js'
import { baseLang } from '../lib/i18n-core.ts'
import { isoRun } from '../lib/bidi.js'
import { sequenceOf, isSimpleSequence } from '../lib/rotation.js'
import Icon from './Icon.jsx'

// The day the Calendar shows next: the first from today on with something planned it has not
// trained yet, `{ iso, ids }` (those routines), or null. Today a session the queue still has to do
// stays, whatever was logged: a strict pass does not count a workout from before it started. A day planned for a session the pass already did trains it
// (pinState, queue.js), which the chips cannot show, so the status line reads the days themselves.
// shortcut: looks four weeks ahead, past that the chips' answer stands; widen if plans go further out.
function nextPlannedDay(S, today) {
  const due = queueRemaining(S, today)
  for (let i = 0; i < 28; i++) {
    const d = new Date(today + 'T12:00:00')
    d.setDate(d.getDate() + i)
    const iso = isoOf(d)
    const trained = workoutsOn(S, iso).flatMap(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]))
    const ids = effectiveRoutineIds(S, iso, today).filter(id => (iso === today && due.includes(id)) || !trained.includes(id))
    if (ids.length) return { iso, ids }
  }
  return null
}

// Names in order, with a separator in every language: Intl.ListFormat's 'unit' list runs them together
// in Chinese and says "and" in German, as if they were one day. Right to left each name is a run of
// its own, or Latin names read in the wrong order.
const SEPARATOR = { zh: '、', 'zh-TW': '、', ja: '、', ar: '، ', fa: '، ' }
const inOrder = names => names.map(n => isoRun(n)).join(SEPARATOR[baseLang(getLang())] || ', ')

// What comes after today's workout in a loop or a coach week (S.queue): it stands in for the seven
// weekday dots, because these sessions have no weekday, they are done in order, on whatever days
// you train. Under today's row (#1975, asked for by @andrew-manger): "Then Pull, Legs" and how far
// the round is, or, when today holds none of its sessions, when it goes on. A tap opens the list.
// The list: one chip per session in slot order; the next undone one is lit, and any undone chip
// starts its own routine, in whatever order the day calls for. A done chip is inert: that session
// is logged. A session pinned to another day (the day sheet, S.dayPlan) is not lit and wears its
// day instead of a state word; it still starts on a tap.
// Reads through queueView so the words here and the today row (effectiveRoutineIds →
// queueNext) can never disagree about which is next. `shown`: the routines the today row has on it,
// today's or the running workout's.
export default function QueueRow({ S, today, onStart, managed, shown = [] }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const v = queueView(S, today)
  if (!v) return null
  const word = { done: t('Done'), next: t('Up next'), later: t('Later') }
  const next = v.items.find(i => i.state === 'next')
  // With every remaining session pinned to its own day nothing floats, so there is no 'next'
  // chip at all; the status line then names the soonest pinned one with its day.
  const pinned = v.items.filter(i => i.state === 'pinned').sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))[0]
  // "today" only when the today row really offers it: a 'rest' or routine override for today
  // wins over the queue there (effectiveRoutineIds), and this line must not contradict it.
  const shownToday = !!next && effectiveRoutineIds(S, today, today).includes(next.id)
  const day = !v.complete && !v.waiting ? nextPlannedDay(S, today) : null
  const dayNames = day && day.ids.map(id => S.routines.find(r => r.id === id)?.name ?? id).join(' + ')
  // A pass this app manages refills itself (lib/rotation.js) — "ask the coach" and naming a
  // whole week are a planner's copy, wrong for a pass with no coach and no week shape at all.
  const status = v.complete ? (managed ? t('Round complete') : t('Week complete, ask the coach'))
    // A loop with rest days (#536) waits out a rest the same way a new round waits for its day.
    : v.waiting ? (managed ? (isSimpleSequence(sequenceOf(S)) ? t('Next round starts {0}.', fmtDate(v.startsOn, true)) : t('Rest day. The loop goes on {0}.', fmtDate(v.startsOn, true))) : t('Next week starts {0}', fmtDate(v.startsOn, true)))
    : day ? (day.iso === today ? t('Next: {0}, today', dayNames) : t('Next: {0}', dayNames + ' · ' + fmtDate(day.iso, true)))
    : shownToday ? t('Next: {0}, today', next.name)
    : next ? t('Next: {0}', next.name)
    : t('Next: {0}', pinned.name + ' · ' + fmtDate(pinned.on, true))
  // The rest in the order it is likely to happen: what floats first, then what has a day of its own.
  const undone = v.items.filter(i => i.state !== 'done')
  const after = [...undone.filter(i => i.state !== 'pinned'), ...undone.filter(i => i.state === 'pinned').sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))].filter(i => !shown.includes(i.id))
  const going = !v.complete && !v.waiting && (!!S.active || undone.some(i => shown.includes(i.id)))
  // Your own loop is called 'Rotation' in the language on screen: its saved name is only ever
  // the word itself, which older saves kept in the language the loop was made in.
  const label = managed ? t('Rotation') : v.label
  const line = !going ? status : after.length
    ? t('Then {0}', inOrder(after.map(i => i.on ? i.name + ' (' + fmtDate(i.on, true) + ')' : i.name)))
    : label
  const of = v.items.length, done = of - v.remaining.length
  // Your own loop speaks in rounds, as Plan does; a coach's week keeps its plain count.
  const count = managed ? t('{0} of {1} done this round.', done, of) : `${done} / ${of}`
  return <div className="queue">
    <button type="button" className="queue-more" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(o => !o)}>
      <span className="queue-m">
        <span className={'queue-t' + (going ? '' : ' queue-status')}>{line}</span>
        <span className="queue-n">{!managed && line !== label && label ? label + ' · ' + count : count}</span>
      </span>
      <Icon name={open ? 'chevronUp' : 'chevronDown'} />
    </button>
    {/* The state word keeps its sentence case ("Up next", as on Plan; QA 10-06), and routine
        names read as typed: .chip no longer capitalizes (QA 1.4.7). A pinned chip's date starts
        with a capital, so it reads "Seg., 12 out." and not "seg." in Portuguese. */}
    {/* three chips do not fit one phone row and .chips hides its scrollbar — wrap instead */}
    <div id={listId} hidden={!open}>
      {open && <div className="chips" style={{ flexWrap: 'wrap' }}>
        {v.items.map((i, n) => <button key={n} className={'chip' + (i.state === 'next' ? ' on' : '')}
          disabled={i.state === 'done'} onClick={() => onStart(i.id)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, opacity: i.state === 'done' ? 0.55 : undefined }}>
          {i.state === 'done' && <Icon name="check" />}{i.name}<span className={'dim' + (i.state === 'pinned' ? '' : ' qstate')}>{i.state === 'pinned' ? capFirst(fmtDate(i.on, true)) : word[i.state]}</span>
        </button>)}
      </div>}
      {open && going && <div className="small muted queue-status" style={{ marginTop: 8 }}>{status}</div>}
    </div>
  </div>
}
