// The conversation with the Coach.
//
// Everything the Coach does happens here: your answers as the opening message, a typing
// bubble while a job runs (with how long it usually takes), the plan or the suggestions as a
// card you page through, a composer to say what to change, and one button that imports the
// result. History stays in the thread — come back any time, ask for a review, refine again.
//
// The thread is `S.coach.chat` (small, synced) plus whatever is live right now from the
// status poll: a running job or a pending proposal. Nothing about the proposal is copied into
// the chat until a decision is made about it, so two devices can never disagree on what is
// pending. Once decided, the chat line carries a `ref` into `S.coach.log`, where the whole
// proposal — every change, accepted or not, the notes, the evidence — is kept, so saying yes
// or no never makes it disappear. Turning the Coach off is the admin's decision, not a control
// on this screen.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { closeThenNav } from '../lib/nav.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn, exerciseAsTypedClass } from '../lib/i18n.js'
import { fmtDate, fmtNum, fmtChatTimestamp, DAYS, weekOrder, weekStartOf, isoOf, uid } from '../lib/format.ts'
import { exLine } from '../lib/history.ts'
import { speedUnitOf } from '../lib/speed.js'
import { DEMO } from '../lib/demo.js'
import { MOBILE } from '../lib/mobile.js'
import { scheduleModeOf } from '../lib/rotation.js'
import ChatInput from '../components/ChatInput.jsx'
import {
  coachAvailable, hasConsent, emptyCoach, appendChat, recordTiming, estimateMs, profileLines,
  markStale, applicable, applyChangeSet, applyCreatedPlan, recordDismissal, recordDebrief, decisionBody, logEntry,
  changeTitle, changeValues, changeMeaning, exName, canRevert, revertLast
} from '../lib/coach.js'
import { AdaptProposal, adaptTitle } from '../components/WorkoutCoachSheet.jsx'
import { insightsFor, sessionInsights } from '../lib/coach-insights.js'
import { useCoachStatus, requestReview, requestDebrief, requestPlan, refinePlan, askCoach, resolvePending, cohortStats, setCohortShare, jobErrorText, awaitedJob, settleAwaited, JOB_ERRORS, agreeCadence, recheckCadence, isDeclined, coachSessionMessages, appendSessionUiMessage } from '../lib/coach-api.js'
import { AiConsentSection } from '../components/CoachConsentSheet.jsx'
import { ActionCards, Sources } from '../components/CoachActions.jsx'
import { CoachSeesSection } from '../components/CoachSees.jsx'
import { useCoachGate } from '../lib/use-coach-gate.js'
import { confirmSheet } from '../sheets.jsx'
import { EXIDX } from '../lib/exercises.ts'
// Names are title-cased by the CSS, as in the exercise list: a pack with its own casing
// (CASED_NAME_LANGS) and your own exercises keep theirs.
const typed = id => (EXIDX[id] && exerciseAsTypedClass(EXIDX[id]) ? ' nocap' : '')
import { activeProfile } from '../lib/equipment.js'
import { NotHereButton } from '../components/MachinePicker.jsx'
import Icon from '../components/Icon.jsx'
import { glyphOf } from '../lib/glyphs.js'
import LineChart from '../components/LineChart.jsx'
import { Button, Check, Switch, Section, Row, SelectRow } from '../components/ui.jsx'
import '../coach.css'
import { isoRun } from '../lib/bidi.js'

export default function CoachChat() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const coachLocal = useStore(s => s.coachLocal)
  const update = useStore(s => s.update)
  const storeReady = useStore(s => s.ready)
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  // Before the status poll: it only runs where there is a Coach to ask (see useCoachStatus).
  const gate = useCoachGate()
  const { job, pending, cap, loading, lastError, last, refresh, maxMessageLen } = useCoachStatus(gate.ok)
  const [text, setText] = useState('')
  // The message box opened into a tall editor (components/ChatInput.jsx); closed again on send.
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const endRef = useRef(null)
  const prevJob = useRef(null)
  const coachMode = coachLocal?.mode

  const ok = gate.ok
  const ready = ok && hasConsent(S) && !!S.coach?.profile
  // Server mode: the thread is the server's Coach session (decision A — the client is a UI).
  // BYOK keeps its own session (localStorage) the same way; only the demo build has no session.
  const serverMode = !DEMO
  const [sessionMsgs, setSessionMsgs] = useState(null)
  const retryRef = useRef(null)
  const aliveRef = useRef(true)
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; clearTimeout(retryRef.current) } }, [])
  const reloadSession = useCallback(() => {
    if (!serverMode) return
    coachSessionMessages()
      .then(m => { if (aliveRef.current && Array.isArray(m)) setSessionMsgs(m) })
      .catch(() => {
        // A failed read must not be taken for an empty session: keep what is on screen and try
        // again shortly (a retry can succeed without a remount). Never after the screen is gone.
        if (!aliveRef.current) return
        clearTimeout(retryRef.current)
        retryRef.current = setTimeout(() => { if (aliveRef.current) reloadSession() }, 5000)
      })
  }, [serverMode])
  useEffect(() => {
    if (!ready || loading) return
    reloadSession()
  }, [ready, loading, serverMode, last?.id, last?.outcome, pending?.id, job?.id, reloadSession])
  // Only once the server has a session with messages does the thread come from it; before that
  // (or in a mode with no server chat) the state chat is shown.
  const serverChat = serverMode && Array.isArray(sessionMsgs) && sessionMsgs.length > 0
  // A UI-only line (applied, dismissed, reverted, error, …) goes to the session file
  // (ui_message). While the first read is still loading — or a session exists but has no
  // messages yet — it also goes into the state chat as before, and to the session too, so that
  // when the thread switches over to the session the line is not lost.
  const say = useCallback(entry => {
    // One id before either write: the state-chat fallback and the session row are the same line,
    // and a later import/appends of the two must not show it twice.
    const e = entry.id ? entry : { ...entry, id: 'ui-' + uid() }
    if (serverChat) { appendSessionUiMessage(e).then(reloadSession).catch(() => {}); return }
    update(s => appendChat(s, e))
    if (serverMode) appendSessionUiMessage(e).then(r => { if (r) reloadSession() }).catch(() => {})
  }, [serverChat, serverMode, reloadSession, update])
  // Not before the store has loaded: a cold start straight on #/coach would otherwise read an
  // empty state, decide there is no consent, and bounce a consenting user into the intake. Nor
  // before the server said for this session whether it has a Coach (lib/use-coach-gate.js).
  useEffect(() => {
    if (!storeReady || !gate.known) return
    if (!ok) nav('/home', { replace: true })
    else if (!ready) nav('/coach/intake', { replace: true })
  }, [storeReady, gate.known, ok, ready])

  // A job that ends is either a proposal, "nothing to change", or a failure. The server tells
  // the client none of that directly — the job simply stops appearing — so the transition is
  // read here, once, and written into the thread as the Coach's reply. Two ways to see it end:
  // the job was seen running and is now gone, or the run this app started (its id came back
  // from the start request) is already the server's last outcome — a provider that refuses the
  // connection fails the run before the first status poll, and it is never seen running at all.
  useEffect(() => {
    if (loading) return
    const was = prevJob.current
    prevJob.current = job
    if (job) return
    const mine = awaitedJob()
    const endedUnseen = !was && !!mine && last?.id === mine
    if (!was && !endedUnseen) return
    settleAwaited(was ? was.id : mine)
    const ms = was?.startedAt ? Date.now() - was.startedAt : 0
    let said = null
    update(s => {
      // A run that ended unseen has no duration worth learning from.
      if (was) recordTiming(s, ms)
      // A proposal already applied or discarded was settled on another device (#779): its reply is
      // in that device's thread, which syncs here. "Nothing I would change" would be wrong.
      const settled = last?.outcome === 'applied' || last?.outcome === 'dismissed' || last?.outcome === 'ready'
      const cls = lastError?.errorClass || (last?.outcome === 'failed' ? (last.errorClass || 'internal') : null)
      if (cls) {
        // The server's own line for the class rides along on `last` (api/coach/jobs.js): a
        // failure it sorts by cause says which cause, even in a build that has no translated
        // line for that class yet.
        said = { role: 'coach', kind: 'error', text: jobErrorText(cls, lastError?.detail, last?.message) }
      } else if (!pending && !settled) {
        said = {
          role: 'coach', kind: 'nochange', text: last?.reading
            ? last.reading
            : t('I looked through everything and there is nothing I would change right now. Keep it up, and ask me again after a few more sessions.')
        }
      }
    })
    if (said) say(said)
  }, [job, pending, loading, last?.id])

  // An answer to a question (an `ask` job) has nothing to decide: it goes into the thread as the
  // Coach's reply, once — `pid` names the job it answers, so a second render or a poll that still
  // shows it pending cannot write it twice — and the server is told it was read.
  useEffect(() => {
    if (!pending || pending.kind !== 'ask' || job) return
    // In server mode the answer is normally a response_item in the session: wait for the
    // session read before acknowledging the pending, or the thread could switch over without
    // the reply it was just told to forget.
    if (serverMode && sessionMsgs === null) return
    const answerEntry = {
      role: 'coach', kind: 'text', text: String(pending.answer || ''), pid: pending.id,
      ...(Array.isArray(pending.actions) && pending.actions.length ? { actions: pending.actions.slice(0, 6) } : {}),
      ...(Array.isArray(pending.sources) && pending.sources.length ? { sources: pending.sources.slice(0, 8) } : {})
    }
    // Server mode: the answer is already a response_item in the session file (the loop's
    // transcript, actions and sources included); only the state-chat modes write it here.
    // `answer_unwritten` means the server could not store that row: show the answer anyway.
    if (!serverChat) {
      update(s => {
        if ((s.coach?.chat || []).some(m => m.pid === pending.id)) return
        // What it offered to do and the pages it read ride on the line (components/CoachActions.jsx).
        appendChat(s, answerEntry)
      })
    } else if (pending.answer_unwritten) {
      setSessionMsgs(prev => [...(prev || []), { id: 'ans-' + pending.id, ...answerEntry, at: Date.now() }])
      appendSessionUiMessage(answerEntry).then(r => { if (r) reloadSession() }).catch(() => {})
    }
    resolvePending({ id: pending.id, accepted: ['ask'] }).catch(() => {}).finally(() => refresh())
  }, [pending?.id, !!job, sessionMsgs === null, serverChat])

  // A card decided here that the server still lists (its resolve was lost, say offline): the same
  // answer again, when the chat opens or the server's card changes. The id keeps a late one harmless.
  useEffect(() => {
    const decided = pending && (S.coach?.log || []).find(l => l.proposalId === pending.id)
    if (decided) resolvePending(decisionBody(decided)).catch(() => {}).finally(refresh)
  }, [pending?.id])

  // Automatic reviews agreed for a provider or host the server no longer uses are paused there
  // until this asks again (lib/coach-api.js recheckCadence).
  useEffect(() => { if (ready) recheckCadence().catch(() => {}) }, [ready])

  useEffect(() => { if (typeof endRef.current?.scrollIntoView === 'function') endRef.current.scrollIntoView({ block: 'end' }) },
    [serverChat ? (sessionMsgs?.length || 0) : (S.coach?.chat?.length || 0), !!job, !!pending])

  if (!ready) return null
  const coach = S.coach || emptyCoach()
  // Server mode renders the session's messages (readForUI on the server); demo/BYOK the state chat.
  const chat = serverChat ? (sessionMsgs || []) : (coach.chat || [])
  // Decided here but the server has not caught up yet: the card must not come back for a second tap.
  const live = pending && !(coach.log || []).some(l => l.proposalId === pending.id) ? pending : null
  const community = !!config?.coach?.community && !DEMO && !(MOBILE && coachMode === 'byok')

  const send = async () => {
    const msg = text.trim()
    if (!msg || busy) return
    setBusy(true)
    try {
      // A message about a proposed plan refines it. With no plan at all — the first attempt
      // failed, or nothing was ever built — the message asks for one; a review would only
      // answer that there is no workout to look at, which is how people got stuck. Anything else
      // is a question, answered in words (`ask`): "how long should I rest?" is not a request to
      // review the whole plan. A review is the chip and the menu's, as it always was.
      const refining = live?.kind === 'create' || !(S.routines || []).length
      if (refining) await refinePlan(msg)
      else await askCoach(msg)
      // Server mode: an ask turn's user line is written by the job itself (response_item); a
      // refine/create turn has none, so it goes down as a ui_message. Demo/BYOK keep the chat in state.
      if (refining) say({ role: 'user', kind: 'text', text: msg })
      else if (!serverChat) update(s => appendChat(s, { role: 'user', kind: 'text', text: msg }))
      setText('')
      setExpanded(false)
      refresh()
    } catch (e) {
      // A server that refuses the job says so in English, with its class beside it: the class
      // picks the translated line. One with no line here ('shared') keeps the server's words.
      // "Not now" on the data-sharing question is an answer, not a failure: the text stays put.
      if (!isDeclined(e)) toast(JOB_ERRORS[e.data?.code] || e.message || t('Could not ask the Coach'))
    }
    setBusy(false)
  }

  const ask = async (fn, line) => {
    setBusy(true)
    try {
      await fn()
      say({ role: 'user', kind: 'text', text: line })
      refresh()
    } catch (e) { if (!isDeclined(e)) toast(JOB_ERRORS[e.data?.code] || e.message || t('Could not ask the Coach')) }
    setBusy(false)
  }
  const askReview = () => ask(() => requestReview(''), t('Have a look at my training and tell me what you would change.'))
  const lastWorkout = (S.workouts || []).filter(w => w && w.d).at(-1) || null
  const askDebrief = () => ask(() => requestDebrief(lastWorkout?.id || null), lastWorkout?.name
    ? t('How did my {0} session go?', lastWorkout.name)
    : t('How did my last workout go?'))
  const askNewPlan = () => ask(() => requestPlan(coach.profile), t('Build me a fresh plan from my answers.'))
  const askImprove = r => ask(
    () => requestReview(t('Focus only on my routine “{0}”. Improve it: exercise choice, order, sets and reps, rep ranges, progression. Leave the other routines alone.', r.name)),
    t('Improve my routine “{0}”.', r.name))

  const pickRoutine = () => openSheet(close => <div className="chat-menu">
    <h3>{t('Improve which routine?')}</h3>
    <div className="sect-b">
      {(S.routines || []).map(r => <Row key={r.id} icon={glyphOf(r.emoji)} iconTint="var(--acc)" title={r.name} subtitle={tn('{0} exercise', '{0} exercises', (r.ex || []).length)} accessory="chevron" onClick={() => { close(); askImprove(r) }} />)}
      {!(S.routines || []).length && <div className="chat-empty">{t('You don’t have any routines yet. Ask the Coach for a plan first.')}</div>}
    </div>
    <div style={{ height: 10 }} />
  </div>)

  const showHistory = () => openSheet(close => <HistorySheet S={S} close={close} openSheet={openSheet} />)
  const showCohort = () => openSheet(() => <CohortSheet S={S} update={update} toast={toast} />)

  const idle = !job && !live
  const menu = () => openSheet(close => <div className="chat-menu">
    <h3>{t('Coach')}</h3>
    <div className="sect-b">
      {idle && <Row icon="sparkles" iconTint="var(--acc)" title={t('Ask for a review')} subtitle={t('What would the Coach change after your last sessions?')} accessory="chevron" onClick={() => { close(); askReview() }} />}
      {idle && !!lastWorkout && <Row icon="checkCircle" iconTint="var(--green)" title={t('Review my last workout')} subtitle={t('What went well, what to watch, what to do next time')} accessory="chevron" onClick={() => { close(); askDebrief() }} />}
      {idle && !!(S.routines || []).length && <Row icon="wrench" iconTint="var(--orange)" title={t('Improve a routine')} subtitle={t('Pick one; the Coach works on just that')} accessory="chevron" onClick={() => { close(); pickRoutine() }} />}
      {community && <Row icon="person" iconTint="var(--teal)" title={t('Compare with others here')} subtitle={t('Anonymous medians from this instance')} accessory="chevron" onClick={() => { close(); showCohort() }} />}
      <Row icon="history" iconTint="var(--blue)" title={t('Everything the Coach proposed')} subtitle={t('Plans, suggestions and debriefs, kept')} accessory="chevron" onClick={() => { close(); showHistory() }} />
      {idle && <Row icon="clipboard" iconTint="var(--indigo)" title={t('Start a new plan')} subtitle={t('A fresh plan from your answers; your workouts stay')} accessory="chevron" onClick={() => { close(); askNewPlan() }} />}
      <Row icon="pencil" iconTint="var(--indigo)" title={t('Edit my answers')} subtitle={t('Goal, days, equipment, limits')} accessory="chevron" onClick={() => closeThenNav(close, '/coach/intake?edit=1')} />
      <Row icon="clock" iconTint="var(--purple)" title={t('Automatic reviews')} subtitle={cadenceLabel(coach)} accessory="chevron" onClick={() => { close(); cadenceSheet(openSheet, update) }} />
      <Row icon="list" iconTint="var(--teal)" title={t('What the Coach sees')} subtitle={t('Choose what it may read, and whether it may search the web')} accessory="chevron" onClick={() => { close(); openSheet(() => <div className="chat-menu"><CoachSeesSection /></div>) }} />
      {!DEMO && <Row icon="shield" iconTint="var(--green)" title={t('AI data sharing')} subtitle={t('Who may see your training')} accessory="chevron" onClick={() => { close(); openSheet(() => <div className="chat-menu"><AiConsentSection /></div>) }} />}
      {canRevert(S) && <Row icon="reset" iconTint="var(--blue)" title={t('Undo the last Coach changes')} accessory="chevron" onClick={() => { close(); doRevert() }} />}
    </div>
    <div style={{ height: 10 }} />
  </div>)

  const doRevert = () => confirmSheet({
    title: t('Undo the last Coach changes?'),
    message: t('Your plan goes back to how it was before you accepted them. Workouts you have logged since are untouched.'),
    confirmText: t('Undo'),
    onConfirm: () => {
      let ok = false
      update(s => { ok = revertLast(s) })
      if (ok) say({ role: 'coach', kind: 'reverted', text: t('Done! Your plan is back to how it was before my last changes.') })
      toast(ok ? t('Plan restored') : t('Nothing to undo'))
    }
  })

  const status = job || pending?.kind === 'ask' ? t('thinking…') : live ? t('has a suggestion for you') : t('here when you need it')
  const placeholder = live?.kind === 'create'
    ? t('What should change?')
    : job ? t('Coach is thinking…') : t('Message the Coach…')

  return <div className="narrow chat">
    <div className="chat-hdr">
      <button className="iconbtn" data-back="/plan" onClick={() => nav('/plan')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div className="chat-av"><Icon name="sparkles" /></div>
      <div className="grow">
        <h1>{t('Coach')}</h1>
        <div className={'chat-st' + (job ? ' live' : '')}>{status}</div>
      </div>
      <button className="iconbtn" onClick={menu} aria-label={t('More')}><Icon name="more" /></button>
    </div>

    <div className="msgs">
      <Bubble role="coach">{t('Hi, I’m your Coach. I build your plan from your answers and adjust it from what you actually log. Nothing changes until you say so.')}</Bubble>

      {(chat || []).map(m => <Message key={m.id} m={m} S={S} profile={coach.profile} openSheet={openSheet} />)}

      {job && <Typing S={S} kind={job.kind} coachLocal={coachLocal} config={config} />}

      {live && !job && live.kind === 'adapt' && <div className="msg coach" style={{ maxWidth: '100%', width: '100%' }}>
        <AdaptProposal p={live} onDone={refresh} />
      </div>}
      {live && !job && live.kind !== 'ask' && live.kind !== 'adapt' && (live.kind === 'create'
        ? <PlanCard p={live} S={S} update={update} toast={toast} nav={nav} refresh={refresh} say={say} />
        : live.kind === 'debrief'
          ? <DebriefCard p={live} S={S} update={update} toast={toast} refresh={refresh} say={say} />
          : <ReviewCard p={live} S={S} update={update} toast={toast} refresh={refresh} say={say} />)}

      <div ref={endRef} />
    </div>

    <div className="composer">
      {idle && !busy && <div className="chips-row">
        <button className="qchip" onClick={askReview}><Icon name="sparkles" />{t('Review my training')}</button>
        {!!lastWorkout && <button className="qchip" onClick={askDebrief}><Icon name="checkCircle" />{t('Last workout')}</button>}
        {!!(S.routines || []).length && <button className="qchip" onClick={pickRoutine}><Icon name="wrench" />{t('Improve a routine')}</button>}
        {community && <button className="qchip" onClick={showCohort}><Icon name="person" />{t('Compare')}</button>}
      </div>}
      <div className={'composer-in' + (expanded ? ' tall' : '')}>
        <ChatInput value={text} onChange={setText} onSend={send} placeholder={placeholder} disabled={!!job}
          maxLength={maxMessageLen || 1000} expanded={expanded} setExpanded={setExpanded} />
        <button className="send" onClick={send} disabled={!text.trim() || busy || !!job} aria-label={t('Send')}><Icon name="arrowUp" /></button>
      </div>
      {cap?.limit > 0 && <div className="composer-cap">{t('{0} of {1} Coach runs used today', cap.used, cap.limit)}</div>}
    </div>
  </div>
}

/* ---------------------------------- bubbles ---------------------------------- */

function Bubble({ role, kind, at, children }) {
  const cls = kind === 'error' ? ' err' : ''
  return <div className={'msg ' + role}>
    <div className={'bub' + cls}>{children}</div>
    {at && <div className="msg-t">{fmtChatTimestamp(at)}</div>}
  </div>
}

function Message({ m, S, profile, openSheet }) {
  // The summary boundary: what the model still sees starts here; the summary text itself is
  // never shown (the server sends only the marker).
  if (m.kind === 'compacted') {
    return <div className="chat-sep">{t('Earlier messages were compressed.')}</div>
  }
  if (m.kind === 'intake') {
    const lines = profileLines(profile)
    return <Bubble role="user" at={m.at}>
      {t('Here is what I am working with:')}
      <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </Bubble>
  }
  if (m.kind === 'applied' || m.kind === 'dismissed' || m.kind === 'debrief') {
    const entry = m.ref ? logEntry(S, m.ref) : null
    return <div className="msg coach" style={entry ? { maxWidth: '100%', width: '100%' } : undefined}>
      {!!m.text && <div className="bub">{m.text}</div>}
      {entry && <Recap entry={entry} S={S} openSheet={openSheet} />}
      {m.at && <div className="msg-t">{fmtChatTimestamp(m.at)}</div>}
    </div>
  }
  if (m.kind === 'text' && m.role === 'coach' && (m.actions?.length || m.sources?.length)) {
    return <div className="msg coach" style={m.actions?.length ? { maxWidth: '100%', width: '100%' } : undefined}>
      <div className="bub">{m.text}</div>
      <ActionCards actions={m.actions} />
      <Sources list={m.sources} />
      {m.at && <div className="msg-t">{fmtChatTimestamp(m.at)}</div>}
    </div>
  }
  if (m.kind === 'reverted' || m.kind === 'nochange' || m.kind === 'error' || m.kind === 'text') {
    return <Bubble role={m.role} kind={m.kind} at={m.at}>{m.text}</Bubble>
  }
  return null
}

function Typing({ S, kind, coachLocal, config }) {
  const ms = estimateMs(S)
  // "Local" on either side: the phone's own OpenAI-compatible endpoint, or the server's —
  // /api/config names the provider, and a model on the owner's box is nothing like a cloud API.
  const local = (coachLocal?.mode === 'byok' && coachLocal?.provider === 'compatible') || config?.coach?.provider === 'compatible'
  let eta
  if (ms) {
    const min = Math.round(ms / 60000)
    eta = min < 1 ? t('Usually under a minute.') : t('Usually about {0} min.', min)
  } else {
    // Until a job has been measured, "a minute or two" is a cloud number — say nothing for a
    // local model rather than something wrong; the next line already warns it takes longer.
    eta = local ? '' : t('This usually takes a minute or two.')
  }
  const doing = kind === 'create' ? t('Building your plan…') : kind === 'debrief' ? t('Looking at that session…') : kind === 'ask' ? t('Thinking about your question…') : kind === 'adapt' ? t('Looking at your workout…') : t('Reading your training…')
  return <div className="msg coach">
    <div className="bub typing"><i /><i /><i /></div>
    <div className="typing-eta">
      {doing} {eta}
      {local ? ' ' + t('A local model can take longer.') : ''}
      {' ' + t('Feel free to leave, it keeps going.')}
    </div>
  </div>
}

/* ---------------------------------- the plan ---------------------------------- */

function PlanCard({ p, S, update, toast, nav, refresh, say }) {
  const b = p.bundle
  const [tab, setTab] = useState(0)
  const weekDays = useMemo(() => new Set(Object.keys(b.week || {}).map(Number)), [b])
  // Routines asked for in the chat ("make me 3 routines") come with no week. Switched on, an empty
  // week replaced yours with rest days, so there is nothing to switch then. A rotation still takes them.
  const inRotation = scheduleModeOf(S) === 'rotation'
  const canSchedule = inRotation || weekDays.size > 0
  const [schedule, setSchedule] = useState(canSchedule)
  const r = b.routines[Math.min(tab, b.routines.length - 1)]

  const accept = () => {
    try {
      let n = 0
      let entry = null
      update(s => {
        const res = applyCreatedPlan(s, p, { schedule: schedule && canSchedule })
        n = res?.routines?.length || b.routines.length
        entry = { role: 'coach', kind: 'applied', ref: res.logId, text: res.rotation
          ? t('Imported! {0} routines are in your plan and your rotation starts over with them. See you at the next session.', n)
          : schedule && canSchedule
          ? t('Imported! {0} routines are in your plan and your week is set. See you at the next session.', n)
          : t('Imported! {0} routines are in your plan. Your week is unchanged; schedule them whenever you like.', n) }
      })
      if (entry) say(entry)
      resolvePending({ id: p.id, accepted: ['plan'] }).catch(() => {}).finally(refresh)
      toast(t('Your plan is live'))
    } catch (e) { toast(e.message || t('That proposal can’t be read.')) }
  }
  const discard = () => confirmSheet({
    title: t('Discard this plan?'), message: t('Nothing is saved, and you can ask again anytime.'),
    confirmText: t('Discard'), danger: true,
    onConfirm: () => {
      let entry = null
      update(s => { const ref = recordDismissal(s, p); entry = { role: 'coach', kind: 'dismissed', ref, text: t('Discarded. Tell me what was off and I will build a different one.') } })
      if (entry) say(entry)
      resolvePending({ id: p.id, dismissed: true }).catch(() => {}).finally(refresh)
    }
  })

  return <div className="msg coach" style={{ maxWidth: '100%', width: '100%' }}>
    <div className="pcard">
      <div className="pcard-hd">
        <div className="pcard-eyebrow">{p.iteration > 1 ? t('Revision {0}', p.iteration) : t('Your plan')}</div>
        <h2 className="pcard-h">{b.name || t('Coach plan')}</h2>
        {!!b.summary && <p className="pcard-sum">{b.summary}</p>}
        {!!b.basedOn && <p className="pcard-sum" style={{ fontSize: 'var(--fs-footnote)' }}>{b.basedOn}</p>}
      </div>

      <WeekStrip days={weekDays} ws={weekStartOf(S)} />

      {b.routines.length > 1 && <div className="pcard-tabs">
        {b.routines.map((x, i) => <button key={x.id || i} className={'pcard-tab' + (i === tab ? ' on' : '')} onClick={() => setTab(i)}><Icon name={glyphOf(x.emoji)} />{x.name}</button>)}
      </div>}

      {r && <RoutineBlock r={r} unit={S.unit} speedUnit={speedUnitOf(S)} />}

      {canSchedule && <div className="pcard-row">
        {/* In rotation mode the plan goes into the loop, which is what Home reads (#778). */}
        {inRotation
          ? <span className="lrow-m"><span className="lrow-t">{t('Use this plan in your rotation')}</span><span className="lrow-s">{t('Replaces the sessions in your rotation and starts it over with the first one.')}</span></span>
          : <span className="lrow-m"><span className="lrow-t">{t('Use this weekly schedule')}</span><span className="lrow-s">{t('Replaces your current week. Days this plan leaves empty become rest days.')}</span></span>}
        <Switch checked={schedule} onChange={setSchedule} />
      </div>}
      <div className="pcard-note">{t('The Coach is not a doctor or a physiotherapist. If something hurts, ask a professional.')}</div>
      <div className="pcard-ft">
        <Button variant="primary" icon="download" onClick={accept}>{t('Import this plan')}</Button>
        <Button onClick={discard}>{t('Discard')}</Button>
      </div>
    </div>
    <div className="msg-t">{t('Not quite right? Say what to change below and I will revise the whole plan.')}</div>
  </div>
}

// In the order the week is set to start on (Settings), like the Plan's own week.
const WeekStrip = ({ days, ws }) => <div className="pcard-week">
  {weekOrder(ws).map(d => <div key={d} className={'pcard-wd' + (days.has(d) ? ' on' : '')}>{t(DAYS[d])}</div>)}
</div>

const RoutineBlock = ({ r, unit, speedUnit }) => <div className="pcard-rt">
  <div className="pcard-rt-h"><b><Icon name={glyphOf(r.emoji)} />{r.name}</b><span>{tn('{0} exercise', '{0} exercises', r.ex.length)}</span></div>
  {!!r.why && <div className="pcard-why">{r.why}</div>}
  {r.ex.map((e, i) => <div key={i} className="pcard-ex">
    <div className="pcard-ex-r"><span className={'pcard-ex-n' + typed(e.id)}>{exName(e.id)}</span><span className="pcard-ex-l">{exLine(e, unit, speedUnit)}</span></div>
    {!!e.why && <div className="pcard-ex-w">{e.why}</div>}
    {/* What the routine keeps (#1003): the cue shown under the exercise in every workout, and
        the backups a swap offers first. */}
    {!!e.note && <div className="pcard-ex-x"><Icon name="info" />{e.note}</div>}
    {Array.isArray(e.subs) && e.subs.length > 0 && <div className="pcard-ex-x"><Icon name="swap" />{t('Backups: {0}', e.subs.map(exName).join(', '))}</div>}
  </div>)}
</div>

/* ---------------------------------- a review ---------------------------------- */

function ReviewCard({ p, S, update, toast, refresh, say }) {
  const marked = useMemo(() => markStale(p, S), [p, S])
  const usable = applicable(marked)
  const [accepted, setAccepted] = useState(() => new Set(usable.map(c => c.id)))
  const toggle = id => setAccepted(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  const apply = () => {
    const ids = [...accepted].filter(id => usable.some(c => c.id === id))
    if (!ids.length) { discard(); return }
    try {
      let entry = null
      update(s => {
        const res = applyChangeSet(s, marked, ids)
        entry = { role: 'coach', kind: 'applied', ref: res.logId, text: tn('Applied {0} change to your plan.', 'Applied {0} changes to your plan.', ids.length) }
      })
      if (entry) say(entry)
      resolvePending({ id: p.id, accepted: ids, rejected: marked.changes.filter(c => !ids.includes(c.id)).map(c => c.id) }).catch(() => {}).finally(refresh)
      toast(tn('{0} change applied', '{0} changes applied', ids.length))
    } catch (e) { toast(e.message || t('Could not apply those changes')) }
  }
  const discard = () => confirmSheet({
    title: t('Dismiss these suggestions?'), message: t('Nothing changes, and the Coach will remember you turned these down.'),
    confirmText: t('Dismiss'), danger: true,
    onConfirm: () => {
      let entry = null
      update(s => { const ref = recordDismissal(s, marked); entry = { role: 'coach', kind: 'dismissed', ref, text: t('Got it. I won’t suggest these again without new evidence.') } })
      if (entry) say(entry)
      resolvePending({ id: p.id, dismissed: true }).catch(() => {}).finally(refresh)
    }
  })

  return <div className="msg coach" style={{ maxWidth: '100%', width: '100%' }}>
    <div className="pcard">
      <div className="pcard-hd">
        <div className="pcard-eyebrow">{t('Suggestions')}</div>
        <h2 className="pcard-h">{tn('{0} suggestion', '{0} suggestions', marked.changes.length)}</h2>
        {!!marked.summary && <p className="pcard-sum">{marked.summary}</p>}
        {!!marked.evidence?.sessions && <p className="pcard-sum" style={{ fontSize: 'var(--fs-footnote)' }}>
          {t('Based on your last {0} sessions', marked.evidence.sessions)}{marked.evidence.from ? ` · ${fmtDate(marked.evidence.from)} – ${fmtDate(marked.evidence.to)}` : ''}
        </p>}
        {marked.planMoved && <p className="pcard-sum" style={{ fontSize: 'var(--fs-footnote)', color: 'var(--yellow)' }}>
          {t('Your plan changed since the Coach looked at it. Suggestions that no longer match are greyed out. Ask for a fresh review to see them again.')}
        </p>}
      </div>

      <Insights S={S} window={marked.evidence} />

      {marked.changes.map(c => {
        const stale = c.status === 'stale'
        return <ChangeRow key={c.id} c={c} S={S} stale={stale}>
          {/* A machine the gym does not have (#923): one tap takes it off the gym's list and this suggestion with it. */}
          {!stale && (c.type === 'add-exercise' || c.type === 'swap-exercise') && <NotHereButton profile={activeProfile(S)} ex={EXIDX[c.after?.id]}
            onDone={() => { if (accepted.has(c.id)) toggle(c.id) }} />}
          {!stale && <Check checked={accepted.has(c.id)} onChange={() => toggle(c.id)} />}
        </ChangeRow>
      })}

      <Notes notes={marked.notes} />

      <div className="pcard-note">{t('The Coach is not a doctor or a physiotherapist. If something hurts, ask a professional.')}</div>
      <div className="pcard-ft">
        <Button variant="primary" icon="check" onClick={apply}>
          {accepted.size ? tn('Apply {0} change', 'Apply {0} changes', accepted.size) : t('Apply nothing')}
        </Button>
        <Button onClick={discard}>{t('Dismiss all')}</Button>
      </div>
    </div>
  </div>
}

function ChangeRow({ c, S, stale, badge, children }) {
  const vals = changeValues(c, S)
  return <div className={'pcard-chg' + (stale ? ' stale' : '') + (c.status === 'rejected' ? ' declined' : '')}>
    <div className="grow">
      <div className="pcard-chg-t">{changeTitle(c, S)}{c.routineName ? <span className="dim" style={{ fontWeight: 400 }}> · {c.routineName}</span> : null}</div>
      {vals && <div className="pcard-chg-v"><span className="tag">{vals.before}</span><Icon name="chevronRight" style={{ fontSize: 'var(--fs-caption)', color: 'var(--label-3)' }} /><span className="tag acc">{vals.after}</span></div>}
      <div className="pcard-chg-w">{c.why}</div>
      {/* What the change means at the gym, in the app's own words (lib/coach.js changeMeaning). */}
      {changeMeaning(c) && <div className="pcard-chg-m small dim">{changeMeaning(c)}</div>}
      {stale && <div className="pcard-chg-stale">{t('Doesn’t match your plan any more, so it can’t be applied.')}</div>}
    </div>
    {badge}
    {children}
  </div>
}

const Notes = ({ notes }) => !!notes?.length && <div className="pcard-notes">
  {notes.map((n, i) => <div key={i}><Icon name="lightbulb" />{n}</div>)}
</div>

/* ---------------------------------- insights ---------------------------------- */

const BP_LABEL = { back: 'Back muscles', cardio: 'Cardio', chest: 'Chest', 'lower arms': 'Forearms', 'lower legs': 'Calves', neck: 'Neck', shoulders: 'Shoulders', 'upper arms': 'Arms', 'upper legs': 'Legs', waist: 'Core', other: 'Other' }
const bpLabel = bp => t(BP_LABEL[bp] || bp)

/**
 * The numbers the Coach read, drawn: how much and how often, where the body weight went,
 * which lifts moved, which body parts got the work. Computed on the device for the window the
 * proposal names, so the picture under a suggestion is the evidence behind it, not decoration.
 */
function Insights({ S, window: win, compact }) {
  const ins = useMemo(() => insightsFor(S, win || {}), [S, win?.from, win?.to])
  if (!ins.sessions && !ins.bodyweight.points.length) return null
  const maxBp = ins.bodyParts[0]?.sets || 1
  const bw = ins.bodyweight
  return <div className="ins">
    <div className="ins-tiles">
      <Tile v={ins.sessions} l={t('Sessions')} />
      <Tile v={ins.minutes != null ? ins.minutes : '–'} l={t('Min / session')} />
      <Tile v={ins.volume ? kfmt(ins.volume) : '–'} l={t('Volume ({0})', S.unit)} />
      <Tile v={ins.sets} l={t('Sets')} />
    </div>

    {bw.points.length > 1 && <div className="ins-block">
      <div className="ins-h">
        <span>{t('Body weight')}</span>
        <span className={'ins-delta' + (bw.delta > 0 ? ' up' : bw.delta < 0 ? ' down' : '')}>
          {bw.delta > 0 ? '+' : ''}{fmtNum(bw.delta)} {S.unit}{bw.goal != null ? ` · ${t('goal')} ${fmtNum(bw.goal)}` : ''}
        </span>
      </div>
      <div className="chart"><LineChart points={bw.points} h={compact ? 96 : 120} unit={S.unit} goal={bw.goal} axes={!compact} ariaLabel={t('Body weight')} /></div>
    </div>}

    {!!ins.strength.length && <div className="ins-block">
      <div className="ins-h"><span>{t('Estimated 1RM')}</span><span className="dim">{t('first → last session')}</span></div>
      {ins.strength.map(x => <div key={x.id} className="ins-row">
        <span className={'ins-row-n' + typed(x.id)}>{x.name}</span>
        <span className="ins-row-v"><span className="tag">{fmtNum(x.first)}</span><Icon name="chevronRight" /><span className="tag acc">{fmtNum(x.last)}</span></span>
        <span className={'ins-delta' + (x.delta > 0 ? ' up' : x.delta < 0 ? ' down' : '')}>{x.delta > 0 ? '▲' : x.delta < 0 ? '▼' : '•'} {Math.abs(x.pct)}%</span>
      </div>)}
    </div>}

    {!!ins.bodyParts.length && !compact && <div className="ins-block">
      <div className="ins-h"><span>{t('Work sets by body part')}</span></div>
      {ins.bodyParts.slice(0, 6).map(b => <div key={b.bp} className="ins-bar">
        <span className="ins-bar-l">{bpLabel(b.bp)}</span>
        <span className="ins-bar-t"><i style={{ width: Math.max(4, Math.round(b.sets / maxBp * 100)) + '%' }} /></span>
        <span className="ins-bar-v">{b.sets}</span>
      </div>)}
    </div>}
  </div>
}
const Tile = ({ v, l }) => <div className="ins-tile"><div className="ins-tile-v">{v}</div><div className="ins-tile-l">{l}</div></div>
const kfmt = n => (n >= 10000 ? Math.round(n / 1000) + 'k' : fmtNum(n))

/* ---------------------------------- a debrief ---------------------------------- */

function DebriefBody({ p, S }) {
  const w = p.workout || {}
  const live = useMemo(() => sessionInsights(S, (S.workouts || []).find(x => x.id === w.id) || null), [S, w.id])
  const score = Number.isFinite(p.score) ? Math.max(1, Math.min(10, p.score)) : null
  return <>
    {score != null && <div className="deb-score">
      <div className="deb-ring" style={{ '--pct': score / 10 }}><span>{score}</span><small>/10</small></div>
      <div className="deb-score-t"><b>{scoreWord(score)}</b><span>{w.name || t('Workout')}{w.d ? ' · ' + fmtDate(w.d) : ''}</span></div>
    </div>}
    {live && <div className="ins">
      <div className="ins-tiles">
        <Tile v={live.now.sets} l={t('Sets')} />
        <Tile v={live.now.minutes != null ? live.now.minutes : '–'} l={t('Minutes')} />
        <Tile v={live.now.volume ? kfmt(live.now.volume) : '–'} l={t('Volume ({0})', S.unit)} />
        <Tile v={live.now.prs || '–'} l={t('PRs')} />
      </div>
      {live.then && <div className="ins-cmp">
        {t('vs. last {0} on {1}:', w.name || t('session'), fmtDate(live.prevDate))}{' '}
        <Delta v={live.now.volume - live.then.volume} unit={S.unit} label={t('volume')} />
        {live.now.minutes != null && live.then.minutes != null && <Delta v={live.now.minutes - live.then.minutes} unit="min" label={t('time')} />}
      </div>}
      {!!live.lifts.length && <div className="ins-block">
        <div className="ins-h"><span>{t('Best set, estimated 1RM')}</span></div>
        {live.lifts.slice(0, 6).map(x => <div key={x.id} className="ins-row">
          <span className={'ins-row-n' + typed(x.id)}>{x.name} <span className="dim">{isoRun(`${fmtNum(x.w)}×${x.r}`)}</span></span>
          <span className="ins-row-v"><span className="tag acc">{fmtNum(x.est)}</span></span>
          {x.prev != null && <span className={'ins-delta' + (x.est > x.prev ? ' up' : x.est < x.prev ? ' down' : '')}>{x.est > x.prev ? '▲' : x.est < x.prev ? '▼' : '•'} {fmtNum(Math.abs(x.est - x.prev))}</span>}
        </div>)}
      </div>}
    </div>}
    <DebriefList icon="checkCircle" tint="var(--green)" title={t('What went well')} items={p.highlights} />
    <DebriefList icon="warning" tint="var(--yellow)" title={t('Worth watching')} items={p.watch} />
    <DebriefList icon="arrowUp" tint="var(--acc)" title={t('Next time')} items={p.nextTime} />
  </>
}
const Delta = ({ v, unit, label }) => <span className={'ins-delta' + (v > 0 ? ' up' : v < 0 ? ' down' : '')}>{v > 0 ? '+' : ''}{fmtNum(v)} {unit} {label}</span>
const DebriefList = ({ icon, tint, title, items }) => !!items?.length && <div className="deb-list">
  <div className="deb-list-h" style={{ color: tint }}><Icon name={icon} />{title}</div>
  {items.map((x, i) => <div key={i} className="deb-item">{x}</div>)}
</div>
const scoreWord = s => s >= 9 ? t('Excellent session') : s >= 7 ? t('Good session') : s >= 5 ? t('Solid session') : t('Tough session')

function DebriefCard({ p, S, update, toast, refresh, say }) {
  const done = () => {
    let entry = null
    update(s => { const ref = recordDebrief(s, p); entry = { role: 'coach', kind: 'debrief', ref, text: '' } })
    if (entry) say?.(entry)
    resolvePending({ id: p.id, accepted: ['debrief'] }).catch(() => {}).finally(refresh)
    toast(t('Kept in your Coach history'))
  }
  return <div className="msg coach" style={{ maxWidth: '100%', width: '100%' }}>
    <div className="pcard">
      <div className="pcard-hd">
        <div className="pcard-eyebrow">{t('Workout debrief')}</div>
        <h2 className="pcard-h">{p.workout?.name || t('Your last workout')}</h2>
        {!!p.summary && <p className="pcard-sum">{p.summary}</p>}
      </div>
      <DebriefBody p={p} S={S} />
      <div className="pcard-ft">
        <Button variant="primary" icon="check" onClick={done}>{t('Got it')}</Button>
      </div>
    </div>
    <div className="msg-t">{t('Want changes to the plan from this? Ask for a review below.')}</div>
  </div>
}

/* ---------------------------------- what was decided ---------------------------------- */

/** A decided proposal, folded: one line of what it was and what you did, and a way back in. */
function Recap({ entry, S, openSheet }) {
  const open = () => openSheet(() => <ProposalDetail entry={entry} S={S} />)
  const decisions = entry.decisions || []
  const acc = decisions.filter(d => d.status === 'accepted').length
  const rej = decisions.length - acc
  const kind = entry.kind
  const eyebrow = kind === 'create' ? t('Plan') : kind === 'debrief' ? t('Workout debrief') : kind === 'adapt' ? t('For this workout') : t('Suggestions')
  const state = kind === 'debrief' ? null
    : entry.dismissed ? { cls: 'no', text: t('Declined') }
      : kind === 'create' ? { cls: 'yes', text: t('Imported') }
        : rej ? { cls: 'mix', text: t('{0} accepted · {1} declined', acc, rej) } : { cls: 'yes', text: t('{0} accepted', acc) }
  const title = kind === 'create' ? (entry.bundle?.name || t('Coach plan'))
    : kind === 'debrief' ? (entry.workout?.name || t('Workout')) + (entry.score != null ? ` · ${entry.score}/10` : '')
      : tn('{0} suggestion', '{0} suggestions', decisions.length)
  return <button className="recap" onClick={open}>
    <div className="recap-top">
      <span className="pcard-eyebrow">{eyebrow}</span>
      {state && <span className={'recap-state ' + state.cls}>{state.text}</span>}
    </div>
    <div className="recap-t">{title}</div>
    {!!entry.summary && <div className="recap-s">{entry.summary}</div>}
    {kind === 'review' && !!decisions.length && <div className="recap-chips">
      {decisions.slice(0, 4).map(d => <span key={d.id} className={'recap-chip ' + (d.status === 'accepted' ? 'yes' : 'no')}><Icon name={d.status === 'accepted' ? 'check' : 'xmark'} />{changeTitle(d, S)}</span>)}
      {decisions.length > 4 && <span className="recap-chip">+{decisions.length - 4}</span>}
    </div>}
    <div className="recap-more">{t('Show everything')}<Icon name="chevronRight" /></div>
  </button>
}

/** The whole proposal, as it was, read-only. */
function ProposalDetail({ entry, S }) {
  const [tab, setTab] = useState(0)
  const kind = entry.kind
  const b = entry.bundle
  const r = b?.routines?.[Math.min(tab, (b?.routines?.length || 1) - 1)]
  const weekDays = useMemo(() => new Set(Object.keys(b?.week || {}).map(Number)), [b])
  return <div className="pdetail">
    <div className="pcard-hd" style={{ paddingInline: 0 }}>
      <div className="pcard-eyebrow">{kind === 'create' ? t('Plan') : kind === 'debrief' ? t('Workout debrief') : kind === 'adapt' ? t('For this workout') : t('Suggestions')} · {fmtDate(isoOf(new Date(entry.at)))}</div>
      <h2 className="pcard-h">{kind === 'create' ? (b?.name || t('Coach plan')) : kind === 'debrief' ? (entry.workout?.name || t('Workout')) : tn('{0} suggestion', '{0} suggestions', entry.decisions?.length || 0)}</h2>
      {!!entry.summary && <p className="pcard-sum">{entry.summary}</p>}
      {entry.dismissed && <p className="pcard-sum" style={{ color: 'var(--red)' }}>{t('You declined this.')}</p>}
      {!!entry.evidence?.sessions && <p className="pcard-sum" style={{ fontSize: 'var(--fs-footnote)' }}>
        {t('Based on your last {0} sessions', entry.evidence.sessions)}{entry.evidence.from ? ` · ${fmtDate(entry.evidence.from)} – ${fmtDate(entry.evidence.to)}` : ''}
      </p>}
    </div>

    {kind === 'review' && <>
      <Insights S={S} window={entry.evidence} />
      {(entry.decisions || []).map(d => <ChangeRow key={d.id} c={d} S={S} stale={d.status === 'stale'}
        badge={<span className={'recap-state ' + (d.status === 'accepted' ? 'yes' : 'no')}>{d.status === 'accepted' ? t('Accepted') : d.status === 'stale' ? t('Expired') : t('Declined')}</span>} />)}
      <Notes notes={entry.notes} />
    </>}

    {kind === 'create' && b && <>
      <WeekStrip days={weekDays} ws={weekStartOf(S)} />
      {b.routines.length > 1 && <div className="pcard-tabs" style={{ paddingInline: 0 }}>
        {b.routines.map((x, i) => <button key={x.id || i} className={'pcard-tab' + (i === tab ? ' on' : '')} onClick={() => setTab(i)}><Icon name={glyphOf(x.emoji)} />{x.name}</button>)}
      </div>}
      {r && <RoutineBlock r={r} unit={S.unit} speedUnit={speedUnitOf(S)} />}
      <p className="pcard-sum" style={{ fontSize: 'var(--fs-footnote)' }}>{entry.rotation ? t('Your rotation was set to this plan.') : entry.scheduled ? t('Your week was set to this schedule.') : t('Imported without changing your week.')}</p>
    </>}
    {kind === 'create' && !b && <p className="pcard-sum">{t('This plan was imported before the app kept proposals; only its summary is left.')}</p>}

    {kind === 'adapt' && (entry.decisions || []).map(d => <div key={d.id} className="pcard-chg">
      <div className="grow">
        <div className="pcard-chg-t">{adaptTitle(d)}</div>
        <div className="pcard-chg-w">{d.why}</div>
      </div>
      <span className={'recap-state ' + (d.status === 'accepted' ? 'yes' : 'no')}>{d.status === 'accepted' ? t('Accepted') : t('Declined')}</span>
    </div>)}
    {kind === 'debrief' && <DebriefBody p={entry} S={S} />}
    {kind === 'revert' && <p className="pcard-sum">{t('Reverted the last Coach changes.')}</p>}
    <div style={{ height: 10 }} />
  </div>
}

/** Every proposal ever made, newest first. Nothing the Coach said is gone after a decision. */
function HistorySheet({ S, close, openSheet }) {
  const log = [...(S.coach?.log || [])].reverse()
  const icon = { create: ['clipboard', 'var(--indigo)'], review: ['sparkles', 'var(--acc)'], debrief: ['checkCircle', 'var(--green)'], revert: ['reset', 'var(--blue)'], adapt: ['dumbbell', 'var(--orange)'] }
  return <div className="chat-menu">
    <h3>{t('Everything the Coach proposed')}</h3>
    {!log.length && <div className="chat-empty">{t('Nothing yet. Every plan, suggestion and debrief will be kept here, whether you said yes or no.')}</div>}
    <div className="sect-b">
      {log.map(e => {
        const [ic, tint] = icon[e.kind] || ['sparkles', 'var(--acc)']
        const n = (e.decisions || []).length
        const acc = (e.decisions || []).filter(d => d.status === 'accepted').length
        const title = e.kind === 'create' ? (e.bundle?.name || t('Coach plan')) + (e.iteration > 1 ? ` · ${t('Revision {0}', e.iteration)}` : '')
          : e.kind === 'debrief' ? t('Debrief: {0}', e.workout?.name || t('Workout')) + (e.score != null ? ` · ${e.score}/10` : '')
            : e.kind === 'revert' ? t('Reverted the last Coach changes.')
              : tn('{0} suggestion', '{0} suggestions', n)
        const sub = fmtDate(isoOf(new Date(e.at))) + ' · ' + (e.kind === 'debrief' ? String(e.summary || '').slice(0, 60)
          : e.dismissed ? t('Declined') : e.kind === 'create' ? t('Imported') : e.kind === 'revert' ? '' : t('{0} accepted · {1} declined', acc, n - acc))
        return <Row key={e.id} icon={ic} iconTint={tint} title={title} subtitle={sub} accessory="chevron"
          onClick={() => { close(); openSheet(() => <ProposalDetail entry={e} S={S} />) }} />
      })}
    </div>
    <div style={{ height: 10 }} />
  </div>
}

/* ---------------------------------- the others here ---------------------------------- */

/**
 * How you sit against everyone else on this instance — medians only, at least three people
 * sharing, nothing that identifies anyone. The admin turns it on for the instance; each person
 * turns it on for themselves; a person who does not share sees nothing either.
 */
function CohortSheet({ S, update, toast }) {
  const [d, setD] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => cohortStats().then(setD).catch(e => { toast(e.message || t('Could not load')); setD({ ok: false }) })
  useEffect(() => { load() }, [])
  const share = async v => {
    setBusy(true)
    try { await setCohortShare(v); update(s => { (s.coach = s.coach || emptyCoach()).share = v }); await load() }
    catch (e) { toast(e.message || t('Could not save')) }
    setBusy(false)
  }
  const sharing = !!d?.sharing
  return <div className="chat-menu">
    <h3>{t('Compare with others here')}</h3>
    <Section footer={t('Only medians across everyone who shares, never a name, a body weight or a single session. Turning this off removes you from the numbers immediately.')}>
      <Row icon="person" iconTint="var(--teal)" title={t('Include me')} subtitle={sharing ? t('Your lifts count towards the medians') : t('Off. You see nothing and share nothing')}>
        <Switch checked={sharing} disabled={busy || !d} onChange={share} />
      </Row>
    </Section>
    {!d && <div className="chat-empty">{t('Loading…')}</div>}
    {d && sharing && !d.ok && <div className="chat-empty">{d.people != null
      ? t('Not enough people are sharing yet ({0} of {1} needed). Rope in your gym mates!', d.people, d.minPeople)
      : t('Not available right now.')}</div>}
    {d && sharing && d.ok && <div className="ins" style={{ padding: 0 }}>
      <div className="ins-tiles">
        <Tile v={d.people} l={t('People')} />
        <Tile v={fmtNum(d.sessionsPerWeek.you)} l={t('Your sessions / wk')} />
        <Tile v={fmtNum(d.sessionsPerWeek.median)} l={t('Median / wk')} />
        <Tile v={d.rankPct != null ? d.rankPct + '%' : '–'} l={t('Your strength rank')} />
      </div>
      {!!d.exercises.length && <div className="ins-block">
        <div className="ins-h"><span>{t('Estimated 1RM, you vs. median')}</span><span className="dim">{S.unit}</span></div>
        {d.exercises.map(x => {
          const max = Math.max(x.median, x.you || 0) || 1
          return <div key={x.id} className="cmp">
            <div className="cmp-h"><span>{x.name}</span><span className="dim">{x.people} {t('people')}</span></div>
            <div className="cmp-bar you"><i style={{ width: Math.round((x.you || 0) / max * 100) + '%' }} /><span>{t('You')} · {x.you != null ? fmtNum(x.you) : '–'}</span></div>
            <div className="cmp-bar"><i style={{ width: Math.round(x.median / max * 100) + '%' }} /><span>{t('Median')} · {fmtNum(x.median)}</span></div>
          </div>
        })}
      </div>}
      {!d.exercises.length && <div className="chat-empty">{t('No exercise is trained by three or more people yet.')}</div>}
    </div>}
    <div style={{ height: 10 }} />
  </div>
}

/* ---------------------------------- cadence ---------------------------------- */

const cadenceLabel = coach => {
  const c = coach.cadence && coach.cadence !== 'off' ? coach.cadence : null
  if (!c) return t('Off')
  if (c.weekly) return t('Weekly')
  return t('After every few workouts')
}

function cadenceSheet(openSheet, update) {
  openSheet(close => <CadenceSheet close={close} update={update} />)
}
function CadenceSheet({ update }) {
  const coach = useStore(s => s.S.coach) || emptyCoach()
  const cadence = coach.cadence && coach.cadence !== 'off' ? coach.cadence : null
  const mode = !cadence ? 'off' : cadence.weekly ? 'weekly' : 'every'
  // A phone with its own key runs them itself, and only while the app is open (lib/coach-schedule.js).
  const deviceMode = useStore(s => s.coachLocal?.mode)
  const onPhone = MOBILE && deviceMode === 'byok'
  // Automatic reviews send your training while nobody is looking, so switching them on is where
  // the data-sharing question is asked for them. "Not now" leaves them off.
  const setMode = async m => {
    let target
    if (m !== 'off') {
      try { target = await agreeCadence() } catch (e) { if (!isDeclined(e)) useUI.getState().toast(e.message || t('Could not ask the Coach')); return }
    }
    update(s => {
      const c = (s.coach = s.coach || emptyCoach())
      c.cadence = m === 'off' ? 'off' : m === 'weekly' ? { weekly: { day: 0, time: '18:00' } } : { everyWorkouts: 4 }
      if (target) c.cadenceFor = target
    })
  }
  const patch = fn => update(s => { const c = (s.coach = s.coach || emptyCoach()); fn(c) })
  return <>
    <h3>{t('Automatic reviews')}</h3>
    <Section footer={mode === 'off' ? t('Off. The Coach only looks when you ask.') : t('You are only notified when the Coach actually has something to suggest.')
      + (onPhone ? ' ' + t('On this phone the Coach can only look while the app is open: right after a workout, or the next time you open it.') : '')}>
      <SelectRow icon="clock" iconTint="var(--purple)" title={t('When')} value={mode} onChange={setMode}
        options={[
          { value: 'off', label: t('Off') },
          { value: 'weekly', label: t('Weekly'), subtitle: t('On a day and time you choose') },
          { value: 'every', label: t('After every few workouts'), subtitle: t('As soon as you have logged enough') }
        ]} />
      {mode === 'weekly' && <>
        <SelectRow icon="calendar" iconTint="var(--orange)" title={t('Day')} value={cadence.weekly.day}
          onChange={v => patch(c => { c.cadence = { weekly: { ...c.cadence.weekly, day: v } } })}
          options={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => ({ value: i, label: t(d) }))} />
        <Row icon="clock" iconTint="var(--purple)" title={t('Time')}>
          <input type="time" className="timef" value={cadence.weekly.time || '18:00'}
            onChange={e => patch(c => { c.cadence = { weekly: { ...c.cadence.weekly, time: e.target.value } } })} />
        </Row>
      </>}
      {mode === 'every' && <SelectRow icon="dumbbell" iconTint="var(--teal)" title={t('After how many workouts')}
        value={cadence.everyWorkouts || 4}
        onChange={v => patch(c => { c.cadence = { everyWorkouts: v } })}
        options={[3, 4, 5, 6, 8, 10].map(n => ({ value: n, label: tn('{0} workout', '{0} workouts', n) }))} />}
    </Section>
  </>
}
