// Challenges on the friends' leaderboard (views/Leaderboard.jsx, docs/LEADERBOARD.md): someone
// names a goal and the days it runs, others join, and the standings come from the same numbers as
// the board over exactly those days. The list, one challenge's page, and the sheet that makes one.
import { useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { fmtDate, fmtNum, todayISO } from '../lib/format.js'
import { createChallenge, joinChallenge, deleteChallenge, metricText, signedPct, CHALLENGE_METRICS } from '../lib/leaderboard.ts'
import { confirmSheet } from '../sheets.jsx'
import { Avatar } from './TrainerMember.jsx'
import { Button } from './ui.jsx'
import DateField from './DateField.jsx'
import Icon from './Icon.jsx'
import { liftName } from './LeaderboardParts.jsx'

export const CHALLENGE_LABEL = {
  workouts: 'Most workouts', activeDays: 'Most active days', volumeKg: 'Most volume', minutes: 'Most training time',
  prs: 'Most PRs', progress: 'Biggest progress', lift: 'Biggest gain on one lift',
}
const TITLE_MAX = 60
const STATUS = { live: 'Running', upcoming: 'Starts soon', done: 'Over' }

// Calendar days, all in UTC so no time zone moves them (the server counts the same way).
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const monthEnd = iso => { const d = new Date(iso + 'T12:00:00Z'); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10) }
// As the server: a challenge runs a year at most.
const MAX_SPAN_DAYS = 365

/** A challenge's score as text: a lift challenge scores its gain, the rest like the board. */
export function scoreText(c, value, unit) {
  if (value == null) return '–'
  if (c.metric === 'lift') return signedPct(value, fmtNum)
  return metricText(c.metric === 'activeDays' ? 'workouts' : c.metric, value, unit, t, fmtNum)
}
const what = (c, names) => (c.metric === 'lift' ? t('{0}: biggest gain', names(c.ex)) : t(CHALLENGE_LABEL[c.metric]))
const days = c => fmtDate(c.start) + ' – ' + fmtDate(c.end)

/** One challenge in the list: title, what counts, when, who leads. */
export function ChallengeCard({ c, meId, names, unit, onOpen }) {
  const lead = c.standings.filter(s => s.rank === 1)
  const mine = c.standings.find(s => s.id === meId)
  return <button type="button" className={'card lb-ch' + (c.status === 'done' ? ' done' : '')} onClick={() => onOpen(c)}>
    <div className="lb-ch-h">
      <Icon name={c.status === 'done' ? 'trophy' : 'flag'} />
      <div className="lb-card-t">
        <div className="lb-name">{c.title}</div>
        <div className="sub">{what(c, names)} · {days(c)}</div>
      </div>
      <span className={'lb-pill' + (c.status === 'live' ? ' up' : '')}>{t(STATUS[c.status])}</span>
    </div>
    <div className="sub lb-ch-f">
      {tn('{0} person', '{0} people', c.members)}
      {lead.length > 0 && lead[0].value != null && <> · {c.status === 'done' ? t('Won by {0}', lead.map(s => s.id === meId ? t('You') : s.name).join(', ')) : t('Leading: {0}', lead.map(s => s.id === meId ? t('You') : s.name).join(', '))}</>}
      {mine?.rank > 0 && c.status !== 'done' && <> · {t('You are #{0}', mine.rank)}</>}
    </div>
  </button>
}

/** One challenge: the standings, join or leave, end it. */
export function ChallengeDetail({ c, meId, names, unit, onChanged, onGone }) {
  const toast = useUI(s => s.toast)
  const [busy, setBusy] = useState(false)
  const run = p => { setBusy(true); p.catch(() => toast(t('Something went wrong'))).finally(() => setBusy(false)) }
  const join = yes => run(joinChallenge(c.id, yes).then(r => onChanged(r.challenge)))
  const remove = () => confirmSheet({
    title: t('End this challenge?'), message: t('It goes away for everyone in it.'), confirmText: t('End challenge'), danger: true,
    onConfirm: () => run(deleteChallenge(c.id).then(onGone)),
  })
  return <>
    <div className="card lb-ch-top">
      <div className="sub">{what(c, names)}</div>
      <div className="lb-name">{days(c)} · {t(STATUS[c.status])}</div>
    </div>
    <h4 className="sec">{c.status === 'done' ? t('Final standings') : t('Standings')}</h4>
    {c.status === 'upcoming' ? <p className="sect-f">{t('Standings show once it starts.')}</p>
      : c.standings.length ? <ol className="lb-rows">
        {c.standings.map(s => <li key={s.id} className={'lb-row' + (s.id === meId ? ' me' : '')}>
          <div className="lb-row-b">
            <span className={'lb-rank' + (s.rank === 1 ? ' top' : '')}>{s.rank === 1 && c.status === 'done' ? <Icon name="trophy" /> : s.rank || ''}</span>
            <Avatar id={s.id} name={s.name} size={36} />
            <span className="lb-name">{s.id === meId ? t('You') : s.name}</span>
            <span className="lb-val">{scoreText(c, s.value, unit)}</span>
          </div>
        </li>)}
      </ol> : <p className="sect-f">{t('Nobody yet')}</p>}
    <div className="lb-ch-actions">
      {c.status !== 'done' && (c.joined
        ? <Button variant="ghost" disabled={busy} onClick={() => join(false)}>{t('Leave challenge')}</Button>
        : <Button variant="primary" disabled={busy} onClick={() => join(true)}>{t('Join challenge')}</Button>)}
      {c.canDelete && <Button variant="danger" disabled={busy} onClick={remove}>{t('End challenge')}</Button>}
    </div>
  </>
}

/** The sheet that makes a challenge. `lifts` are the lifts on the board, for a lift challenge. */
function NewChallenge({ close, lifts, onMade }) {
  const toast = useUI(s => s.toast)
  const today = todayISO()
  const [title, setTitle] = useState('')
  const [metric, setMetric] = useState('workouts')
  const [ex, setEx] = useState(lifts[0]?.id || null)
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(monthEnd(today) > addDays(today, 6) ? monthEnd(today) : addDays(today, 29))
  const [busy, setBusy] = useState(false)
  const ok = title.trim() && end >= start && end >= today && end <= addDays(start, MAX_SPAN_DAYS) && (metric !== 'lift' || ex)
  const save = () => {
    setBusy(true)
    createChallenge({ title: title.trim(), metric, ex: metric === 'lift' ? ex : null, start, end })
      .then(r => { close(); onMade(r.challenge) })
      .catch(() => toast(t('Something went wrong')))
      .finally(() => setBusy(false))
  }
  return <div className="lb-new">
    <h3>{t('New challenge')}</h3>
    <input className="input" maxLength={TITLE_MAX} placeholder={t('Name, like December grind')} aria-label={t('Name')} value={title} onChange={e => setTitle(e.target.value)} />
    <h4 className="sec">{t('Who wins')}</h4>
    <div className="chips lb-metrics" role="radiogroup" aria-label={t('Who wins')}>
      {CHALLENGE_METRICS.map(m => <button key={m} type="button" role="radio" aria-checked={m === metric} className={'chip nocap' + (m === metric ? ' on' : '')}
        disabled={m === 'lift' && !lifts.length} onClick={() => setMetric(m)}>{t(CHALLENGE_LABEL[m])}</button>)}
    </div>
    {metric === 'lift' && <div className="chips lb-metrics" role="radiogroup" aria-label={t('Exercise')}>
      {lifts.slice(0, 12).map(l => <button key={l.id} type="button" role="radio" aria-checked={l.id === ex} className={'chip nocap' + (l.id === ex ? ' on' : '')}
        onClick={() => setEx(l.id)}>{liftName(l.row, l.id)}</button>)}
    </div>}
    <div className="lb-dates">
      <div><div className="sub">{t('Starts')}</div><DateField value={start} min={addDays(today, -31)} onChange={setStart} label={t('Starts')} /></div>
      <div><div className="sub">{t('Ends')}</div><DateField value={end} min={start > today ? start : today} max={addDays(start, MAX_SPAN_DAYS)} onChange={setEnd} label={t('Ends')} /></div>
    </div>
    <Button variant="primary" disabled={!ok || busy} onClick={save}>{t('Create')}</Button>
  </div>
}

export const newChallengeSheet = (lifts, onMade) =>
  useUI.getState().openSheet(close => <NewChallenge close={close} lifts={lifts} onMade={onMade} />)

/** The list: running and upcoming first, then the finished ones. */
export function ChallengeList({ list, meId, names, unit, onOpen, onNew }) {
  const open = list.filter(c => c.status !== 'done')
  const done = list.filter(c => c.status === 'done')
  return <>
    <p className="lb-new-b"><Button variant="tinted" icon="plus" onClick={onNew}>{t('New challenge')}</Button></p>
    {!list.length && <p className="sect-f">{t('No challenges yet. Start one and invite the others to beat you.')}</p>}
    {open.map(c => <ChallengeCard key={c.id} c={c} meId={meId} names={names} unit={unit} onOpen={onOpen} />)}
    {done.length > 0 && <h4 className="sec">{t('Finished')}</h4>}
    {done.map(c => <ChallengeCard key={c.id} c={c} meId={meId} names={names} unit={unit} onOpen={onOpen} />)}
  </>
}
