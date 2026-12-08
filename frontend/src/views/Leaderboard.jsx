// The friends' leaderboard (docs/LEADERBOARD.md), a tab of its own once Settings → Modules →
// Leaderboard is on and the server runs LEADERBOARD=on. A profile that has not joined sees what it
// is and a Join button, never the board. Once joined, four parts:
//
//   Board        the ranking by one number at a time, a card per competitor, the latest records
//   Charts       everyone on one chart, a line each (components/LeaderboardCharts.jsx)
//   Challenges   goals with dates that people join (components/LeaderboardChallenges.jsx)
//   Settings     what you share and which notifications you get (components/LeaderboardSettings.jsx)
//
//   /leaderboard           the board
//   /leaderboard/p/:id     one person (Compare, and for an admin: take off the board)
//   /leaderboard/vs/:id    you and them, head to head
//   /leaderboard/c/:id     one challenge
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { getBoard, joinBoard, rankRows, giveKudos, removeFromBoard, getChallenges, boardLifts, METRICS } from '../lib/leaderboard.ts'
import { confirmSheet } from '../sheets.jsx'
import { Segmented, Button, Switch } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import { Ranking, PersonCard, RecordsFeed, PersonDetail, METRIC_LABEL, liftName } from '../components/LeaderboardParts.jsx'
import LeaderboardCharts from '../components/LeaderboardCharts.jsx'
import LeaderboardVs from '../components/LeaderboardVs.jsx'
import LeaderboardSettings from '../components/LeaderboardSettings.jsx'
import { ChallengeList, ChallengeDetail, newChallengeSheet } from '../components/LeaderboardChallenges.jsx'

const PERIOD_OPTIONS = () => [
  { value: 'week', label: '1W' }, { value: 'month', label: '1M' }, { value: 'year', label: '1Y' }, { value: 'all', label: t('All') },
]
const VIEW_OPTIONS = () => [
  { value: 'board', label: t('Board') }, { value: 'charts', label: t('Charts') },
  { value: 'challenges', label: t('Challenges') }, { value: 'settings', label: t('Settings') },
]
// Kept for this visit of the app only (never stored): going to a person and back keeps the
// period, metric and part, and does not fetch the board again for a few seconds. It belongs to
// one signed-in profile: another one signing in starts afresh.
const fresh = () => ({ uid: null, period: 'month', metric: 'workouts', view: 'board', board: null, at: 0, challenges: null })
const memo = fresh()
const CACHE_MS = 15000
// Each board request, cached or not, takes a number; only the latest one's answer is used, so a
// slow answer for a period picked earlier (or for a profile since signed out) never lands.
let gen = 0
// Records with a clap on its way: another tap waits for the answer rather than racing it.
const clapping = new Set()
export const _resetForTests = () => { Object.assign(memo, fresh()); gen++; clapping.clear() }

export default function Leaderboard() {
  const nav = useNavigate()
  const { kind, id } = useParams()
  const uid = useStore(s => s.user?.id ?? null)
  if (memo.uid !== uid) { Object.assign(memo, fresh(), { uid }); gen++; clapping.clear() }
  const toast = useUI(s => s.toast)
  const refreshConfig = useStore(s => s.refreshConfig)
  const unit = useStore(s => s.S?.unit) === 'lb' ? 'lb' : 'kg'
  const [period, setPeriodState] = useState(memo.period)
  const [metric, setMetricState] = useState(memo.metric)
  const [view, setViewState] = useState(memo.view)
  const [board, setBoardState] = useState(memo.board?.period === memo.period ? memo.board : null)
  const [challenges, setChallengesState] = useState(memo.challenges)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shareWeight, setShareWeight] = useState(false)

  const setBoard = b => {
    if (b?.joined) { memo.board = b; memo.at = Date.now() }
    // Off the board: nothing of the board stays behind for the next visit.
    else { memo.board = null; memo.challenges = null; setChallengesState(null) }
    setBoardState(b)
  }
  const setChallenges = list => { memo.challenges = list; setChallengesState(list) }
  const load = useCallback((force = false) => {
    const mine = ++gen
    setFailed(false)
    if (!force && memo.board && memo.board.period === period && Date.now() - memo.at < CACHE_MS) { setBoardState(memo.board); return }
    getBoard(period).then(b => { if (mine === gen) setBoard(b) }).catch(() => { if (mine === gen) setFailed(true) })
  }, [period])
  useEffect(() => load(), [load])
  const needChallenges = !!board?.joined && (view === 'challenges' || kind === 'c')
  const loadChallenges = useCallback(() => getChallenges().then(r => setChallenges(r.challenges)).catch(() => toast(t('Could not load'))), [toast])
  useEffect(() => { if (needChallenges) loadChallenges() }, [needChallenges, loadChallenges])
  const setPeriod = p => { memo.period = p; setPeriodState(p) }
  const setMetric = m => { memo.metric = m; setMetricState(m) }
  const setView = v => { memo.view = v; setViewState(v) }

  const join = (yes, weight) => {
    setBusy(true)
    joinBoard(yes, weight).then(() => { refreshConfig(); load(true) })
      .catch(() => toast(t('Something went wrong')))
      .finally(() => setBusy(false))
  }
  const open = row => nav('/leaderboard/p/' + encodeURIComponent(row.id))
  // A clap shows at once; the server's count replaces it, and a failure puts it back.
  const patchRecord = (rowId, rec, next) => setBoardState(b => {
    if (!b?.joined || !b.rows) return b
    const nb = { ...b, rows: b.rows.map(r => r.id !== rowId ? r
      : { ...r, prList: (r.prList || []).map(p => (p.d === rec.d && p.id === rec.id ? { ...p, ...next } : p)) }) }
    memo.board = nb
    return nb
  })
  const kudos = (row, rec, on) => {
    const key = row.id + '|' + rec.d + '|' + rec.id
    if (clapping.has(key)) return
    clapping.add(key)
    const session = memo.uid
    patchRecord(row.id, rec, { mine: on, kudos: Math.max(0, (rec.kudos || 0) + (on ? 1 : -1)) })
    giveKudos(row.id, rec.d, rec.id, on)
      .then(r => { if (memo.uid === session) patchRecord(row.id, rec, r) })
      .catch(() => { if (memo.uid !== session) return; patchRecord(row.id, rec, { mine: rec.mine, kudos: rec.kudos }); toast(t('Something went wrong')) })
      .finally(() => clapping.delete(key))
  }
  const removePerson = row => confirmSheet({
    title: t('Take {0} off the board?', row.name), message: t('They can join again whenever they like.'), confirmText: t('Take off the board'), danger: true,
    onConfirm: () => removeFromBoard(row.id).then(() => { load(true); nav('/leaderboard') }).catch(() => toast(t('Something went wrong'))),
  })

  const rows = board?.joined ? board.rows : []
  const me = rows.find(r => r.me)
  const person = (kind === 'p' || kind === 'vs') && id ? rows.find(r => r.id === id) : null
  const challenge = kind === 'c' && id ? (challenges || []).find(c => c.id === id) : null
  const lifts = boardLifts(rows)
  const names = exId => { const l = lifts.find(x => x.id === exId); return liftName(l?.row || me || {}, exId) }

  const title = kind === 'vs' && person ? t('You vs {0}', person.name)
    : person ? (person.me ? t('You') : person.name)
    : challenge ? challenge.title : t('Leaderboard')
  const back = kind === 'vs' && person ? '/leaderboard/p/' + encodeURIComponent(person.id) : '/leaderboard'
  const header = <div className="hdr">
    {kind && <button className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={t('Back')}><Icon name="chevronLeft" /></button>}
    <div style={{ flex: 1, marginInlineStart: kind ? 12 : 0 }}>
      <h1>{title}</h1>
      <div className="sub">{t('Friends on this server, side by side.')}</div>
    </div>
  </div>
  const wrap = body => <div className="narrow lb">{header}{body}</div>

  if (failed) return wrap(<div className="empty">{t('Could not load')}<p><Button variant="tinted" onClick={() => load(true)}>{t('Try again')}</Button></p></div>)
  if (!board) return wrap(null)

  if (!board.joined) return wrap(<section className="card lb-join">
    <Icon name="trophy" />
    <p>{t('See who trains the most and who gets stronger fastest. Only people who join are on the board, and only they can see it.')}</p>
    <p className="sub">{t('People on the board: {0}', board.people)}</p>
    <div className="lb-opt">
      <span><b>{t('Show my body weight change')}</b><span className="sub">{t('Only the change shows, never your weight itself.')}</span></span>
      <Switch aria-label={t('Show my body weight change')} checked={shareWeight} onChange={setShareWeight} />
    </div>
    <Button variant="primary" disabled={busy} onClick={() => join(true, shareWeight)}>{t('Join')}</Button>
  </section>)

  const periodPick = <Segmented options={PERIOD_OPTIONS()} value={period} onChange={setPeriod} />
  const missing = <div className="empty">{t('Could not load')}</div>

  if (kind === 'c') return wrap(challenge
    ? <ChallengeDetail c={challenge} meId={me?.id} names={names} unit={unit}
      onChanged={c => setChallenges(challenges.map(x => (x.id === c.id ? c : x)))}
      onGone={() => { setChallenges(challenges.filter(x => x.id !== id)); nav('/leaderboard') }} />
    : challenges ? missing : null)
  if (kind === 'vs') return wrap(<>{periodPick}{person && me && !person.me ? <LeaderboardVs me={me} them={person} unit={unit} /> : missing}</>)
  if (kind === 'p') return wrap(<>{periodPick}{person ? <>
    <PersonDetail row={person} unit={unit} onKudos={kudos} />
    <div className="lb-ch-actions">
      {!person.me && me && <Button variant="tinted" onClick={() => nav('/leaderboard/vs/' + encodeURIComponent(person.id))}>{t('Compare with you')}</Button>}
      {board.admin && !person.me && <Button variant="danger" onClick={() => removePerson(person)}>{t('Take off the board')}</Button>}
    </div>
  </> : missing}</>)
  if (kind) return wrap(missing)

  const viewPick = <Segmented options={VIEW_OPTIONS()} value={view} onChange={setView} className="lb-views" />
  if (view === 'settings') return wrap(<>{viewPick}
    <LeaderboardSettings board={board} busy={busy} onLeave={() => join(false)}
      onSaved={p => { setBoard({ ...board, ...p }); load(true) }} />
  </>)
  if (view === 'challenges') return wrap(<>{viewPick}
    {challenges ? <ChallengeList list={challenges} meId={me?.id} names={names} unit={unit}
      onOpen={c => nav('/leaderboard/c/' + encodeURIComponent(c.id))}
      onNew={() => newChallengeSheet(lifts, c => { setChallenges([c, ...(memo.challenges || [])]); nav('/leaderboard/c/' + encodeURIComponent(c.id)) })} /> : null}
  </>)
  if (view === 'charts') return wrap(<>{viewPick}{periodPick}<LeaderboardCharts period={period} rows={rows} unit={unit} /></>)

  // The strength ratio is a chip only once someone shares it.
  const metrics = METRICS.filter(m => m !== 'ratio' || rows.some(r => r.ratio != null))
  const shown = metrics.includes(metric) ? metric : 'workouts'
  const ordered = rankRows(rows, shown).map(r => r.row)
  return wrap(<>
    {viewPick}
    {periodPick}
    <h4 className="sec">{t('Ranking')}</h4>
    <div className="chips lb-metrics" role="toolbar" aria-label={t('Ranking')}>
      {metrics.map(m => <button key={m} type="button" className={'chip nocap' + (m === shown ? ' on' : '')}
        aria-pressed={m === shown} onClick={() => setMetric(m)}>{t(METRIC_LABEL[m])}</button>)}
    </div>
    <Ranking rows={rows} metric={shown} unit={unit} onOpen={open} />
    {shown === 'progress' && <p className="sect-f">{t('Progress is how much stronger: the median gain in estimated 1RM per exercise, against before this period.')}</p>}
    {shown === 'ratio' && <p className="sect-f">{t('Squat, bench and deadlift together over body weight. Only for people who share it.')}</p>}

    <h4 className="sec">{t('Competitors')}</h4>
    <div className="lb-cards">{ordered.map(row => <PersonCard key={row.id} row={row} unit={unit} onOpen={open} />)}</div>

    <h4 className="sec">{t('Latest records')}</h4>
    <RecordsFeed rows={rows} onOpen={open} onKudos={kudos} />
  </>)
}
