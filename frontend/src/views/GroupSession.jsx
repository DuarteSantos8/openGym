// Group / coached workout session screen.
// Setup: pick today's routine (or any routine) and participants on the app (prioritizing
// people who have the same routine today), with an optional switch to include yourself.
// Live: coach/host logs each participant's weight & reps/time with automatic per-set turn
// rotation (plus one-tap manual switching), and saves everyone's workouts to their own accounts.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useGroupSession } from '../store/useGroupSession.js'
import { api } from '../lib/api.js'
import { effectiveRoutines, effectiveRoutineIds, bestWeightForEntry } from '../lib/history.js'
import { EXIDX, beatsWeight } from '../lib/exercises.js'
import { todayISO, fmtNum, fmtVol, exCount } from '../lib/format.js'
import { t, tn, exerciseNameFor, dateLocale } from '../lib/i18n.js'
import { beep, vibrate } from '../lib/sound.js'
import { refillAfter } from '../lib/rotation.js'
import {
  createGroupSession,
  participantProgress,
  sessionProgress,
  buildGroupLogPayload,
  buildSelfCompletedWorkout,
} from '../lib/group-session.js'
import { confirmSheet, exercisePicker } from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import Elapsed from '../components/Elapsed.jsx'
import { Button, Check, NumberField, Switch } from '../components/ui.jsx'

const TODAY_KEY = '__today'

function GroupSummarySheet({ results, unit, hasFailures, close, onDone }) {
  return <div style={{ padding: '4px 0' }}>
    <div style={{ textAlign: 'center', marginBottom: 14 }}>
      <div style={{ fontSize: 34, color: hasFailures ? 'var(--orange)' : 'var(--green)', marginBottom: 6 }}>
        <Icon name={hasFailures ? 'warning' : 'checkCircle'} />
      </div>
      <h3>{hasFailures ? t('Could not save group session') : t('Group session saved')}</h3>
      {!hasFailures && <div className="muted small">{t('Each participant now has today’s workout in their own history.')}</div>}
    </div>
    <div className="list" style={{ marginBottom: 16 }}>
      {results.map(r => (
        <div key={r.userId} className="item">
          <span className="lrow-i" style={{ background: r.saved ? 'color-mix(in srgb,var(--green) 16%,transparent)' : 'var(--surface-3)', color: r.saved ? 'var(--green)' : 'var(--label-2)' }}>
            <Icon name={r.saved ? 'check' : 'xmark'} />
          </span>
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="tt">{r.name || r.userId}</div>
            <div className="ss">
              {r.saved
                ? `${tn('{0} set', '{0} sets', r.setsDone || 0)}${r.vol > 0 ? ' · ' + fmtVol(r.vol, unit) : ''}${r.prs?.length ? ' · ' + tn('{0} PR', '{0} PRs', r.prs.length) : ''}`
                : r.skipped
                  ? t('No sets logged')
                  : (r.error || t('Could not save'))}
            </div>
          </div>
          {r.saved && <span className="tag" style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}>{t('Saved')}</span>}
        </div>
      ))}
    </div>
    <Button variant="primary" onClick={() => { close(); onDone() }}>{t('Done')}</Button>
  </div>
}

function GroupSetup() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const startSession = useGroupSession(s => s.startSession)
  const toast = useUI(s => s.toast)

  const today = todayISO()
  const todayIds = effectiveRoutineIds(S, today)
  const todayRoutines = effectiveRoutines(S, today)

  const [routineKey, setRoutineKey] = useState(todayRoutines.length ? TODAY_KEY : (S.routines[0]?.id || ''))
  const [includeSelf, setIncludeSelf] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [people, setPeople] = useState([])
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [touchedSelection, setTouchedSelection] = useState(false)

  const chosenRoutines = useMemo(() => {
    if (routineKey === TODAY_KEY) return todayRoutines
    const one = S.routines.find(r => r.id === routineKey)
    return one ? [one] : []
  }, [routineKey, todayRoutines, S.routines])

  const chosenName = chosenRoutines.map(r => r.name).join(' + ')
  const chosenExIds = useMemo(
    () => chosenRoutines.flatMap(r => (Array.isArray(r.ex) ? r.ex.map(e => e.id).filter(Boolean) : [])),
    [chosenRoutines]
  )
  const exKey = chosenExIds.join(',')

  const reqSeq = useRef(0)

  const loadParticipants = async () => {
    if (!user) return
    const seq = ++reqSeq.current
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ date: today })
      if (chosenName) qs.set('routineName', chosenName)
      if (exKey) qs.set('exerciseIds', exKey)
      const data = await api('/api/group/participants?' + qs.toString())
      if (seq !== reqSeq.current) return
      const list = Array.isArray(data?.participants) ? data.participants : []
      setPeople(list)
      if (!touchedSelection) {
        // Pre-select other users who have the same routine today
        const matched = list.filter(p => !p.isSelf && p.sameRoutine).map(p => p.id)
        setSelectedIds(new Set(matched))
      }
    } catch (e) {
      if (seq !== reqSeq.current) return
      setError(e?.message || t('Could not load participants'))
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    loadParticipants()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, today, chosenName, exKey])

  const togglePerson = id => {
    setTouchedSelection(true)
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selfPerson = people.find(p => p.isSelf) || (user ? { id: user.id, name: user.name, isSelf: true, unit: S.unit || 'kg', defaults: {} } : null)
  const others = people.filter(p => !p.isSelf)
  const sameRoutinePeople = others.filter(p => p.sameRoutine)
  const otherPeople = others.filter(p => !p.sameRoutine)

  const activeParticipants = [
    ...(includeSelf && selfPerson ? [selfPerson] : []),
    ...others.filter(p => selectedIds.has(p.id)),
  ]

  const onStart = () => {
    if (!activeParticipants.length) {
      toast(t('Select at least one participant to start.'))
      return
    }
    const session = createGroupSession({
      ownerId: user?.id || null,
      date: today,
      routines: chosenRoutines,
      routineName: chosenName || t('Group session'),
      unit: S.unit || 'kg',
      participants: activeParticipants,
    })
    startSession(session)
  }

  const renderPersonRow = p => {
    const checked = selectedIds.has(p.id)
    const rLabel = p.todayRoutines?.length ? p.todayRoutines.map(r => r.name).join(' + ') : t('Rest day')
    return (
      <div key={p.id} className="item" onClick={() => togglePerson(p.id)} style={{ cursor: 'pointer' }}>
        <span className="lrow-i" style={{ background: checked ? 'var(--acc)' : 'var(--surface-3)', color: checked ? 'var(--on-acc)' : 'var(--label-2)' }}>
          <Icon name={checked ? 'check' : 'person'} />
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="tt">{p.name}</div>
          <div className="ss">
            {rLabel}
            {p.doneToday ? ' · ' + t('Done') : ''}
          </div>
        </div>
        {p.sameRoutine && (
          <span className="tag" style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}>
            {t('Same routine')}
          </span>
        )}
      </div>
    )
  }

  return <div className="narrow">
    <div className="hdr">
      <button className="iconbtn" data-back="/home" onClick={() => nav('/home')} aria-label={t('Back')}>
        <Icon name="chevronLeft" />
      </button>
      <div className="grow">
        <h1>{t('Group session')}</h1>
        <div className="sub">{new Date().toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      </div>
    </div>

    {!user ? (
      <div className="card">
        <div className="empty">{t('Sign in to a server to run a group session with other people.')}</div>
      </div>
    ) : (
      <>
        <div className="card">
          <div className="lbl2" style={{ marginBottom: 8 }}>{t('Routine for this session')}</div>
          <div className="chips" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 }}>
            {todayRoutines.length > 0 && (
              <button
                type="button"
                className={'chip' + (routineKey === TODAY_KEY ? ' on' : '')}
                onClick={() => { setTouchedSelection(false); setRoutineKey(TODAY_KEY) }}
              >
                {t('Today')}: {todayRoutines.map(r => r.name).join(' + ')}
              </button>
            )}
            {S.routines.filter(r => !todayIds.includes(r.id) || todayRoutines.length > 1).map(r => (
              <button
                key={r.id}
                type="button"
                className={'chip' + (routineKey === r.id ? ' on' : '')}
                onClick={() => { setTouchedSelection(false); setRoutineKey(r.id) }}
              >
                {r.name}
              </button>
            ))}
            <button
              type="button"
              className={'chip' + (routineKey === '' ? ' on' : '')}
              onClick={() => { setTouchedSelection(false); setRoutineKey('') }}
            >
              {t('Freestyle')}
            </button>
          </div>
          {chosenRoutines.length > 0 && (
            <div className="small dim" style={{ marginTop: 8 }}>
              {exCount(chosenExIds.length)}
            </div>
          )}

          <div className="row between" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--sep)', gap: 12 }}>
            <div>
              <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Include myself')}</div>
              <div className="small dim">{t('Turn off to only coach and log for your students.')}</div>
            </div>
            <Switch checked={includeSelf} onChange={setIncludeSelf} aria-label={t('Include myself')} />
          </div>
        </div>

        {loading && <div className="card"><div className="empty">{t('Loading participants…')}</div></div>}

        {error && (
          <div className="card">
            <div className="empty">{error}</div>
            <div style={{ marginTop: 10 }}><Button size="sm" onClick={loadParticipants}>{t('Retry')}</Button></div>
          </div>
        )}

        {!loading && !error && (
          <>
            {sameRoutinePeople.length > 0 && (
              <>
                <h4 className="sec">{t('Same routine today')}</h4>
                <div className="list">{sameRoutinePeople.map(renderPersonRow)}</div>
              </>
            )}

            {otherPeople.length > 0 && (
              <>
                <h4 className="sec">{t('Other people in the app')}</h4>
                <div className="list">{otherPeople.map(renderPersonRow)}</div>
              </>
            )}

            {others.length === 0 && (
              <div className="card">
                <div className="empty">{t('No other accounts found on this server yet.')}</div>
              </div>
            )}
          </>
        )}

        <div style={{ height: 14 }} />
        <Button
          variant="primary"
          icon="play"
          disabled={loading || !!error || !activeParticipants.length}
          onClick={onStart}
        >
          {t('Start group session ({0})', activeParticipants.length)}
        </Button>
      </>
    )}
  </div>
}

function GroupLive() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)

  const session = useGroupSession(s => s.session)
  const saving = useGroupSession(s => s.saving)
  const setSaving = useGroupSession(s => s.setSaving)
  const selectExercise = useGroupSession(s => s.selectExercise)
  const selectTurn = useGroupSession(s => s.selectTurn)
  const setAutoAdvance = useGroupSession(s => s.setAutoAdvance)
  const toggleSet = useGroupSession(s => s.toggleSet)
  const setField = useGroupSession(s => s.setField)
  const addSet = useGroupSession(s => s.addSet)
  const removeSet = useGroupSession(s => s.removeSet)
  const addExercise = useGroupSession(s => s.addExercise)
  const clearSession = useGroupSession(s => s.clearSession)
  const clearSessionIf = useGroupSession(s => s.clearSessionIf)

  const exIdx = Math.min(session.exIdx, Math.max(0, session.exercises.length - 1))
  const turnIdx = Math.min(session.turnIdx, Math.max(0, session.participants.length - 1))
  const ex = session.exercises[exIdx] || null
  const activeParticipant = session.participants[turnIdx] || null
  const activeEntry = activeParticipant?.entries?.[exIdx] || null
  const prog = sessionProgress(session)

  const onToggleSet = setIdx => {
    const advanced = toggleSet(turnIdx, exIdx, setIdx)
    beep(S.sound !== false, 780, 0.08)
    vibrate(15)
    if (advanced) {
      if (advanced.allDone) {
        toast(t('All sets completed! Ready to finish.'))
      } else if (advanced.exChanged) {
        const nextEx = session.exercises[advanced.exIdx]
        const exTitle = nextEx ? exerciseNameFor(EXIDX[nextEx.id] || { id: nextEx.id, n: nextEx.id }) : ''
        toast(t('Next: {0} ({1})', advanced.participantName, exTitle))
      } else if (advanced.turnIdx !== turnIdx) {
        toast(t('Next turn: {0}', advanced.participantName))
      }
    }
  }

  const onAddExercise = () => {
    if (saving) return
    exercisePicker(picked => {
      if (!picked?.id) return
      addExercise({ id: picked.id, sets: 3, reps: 10, weight: 0 })
    })
  }

  const doFinish = async () => {
    if (useGroupSession.getState().saving) return
    const snapshot = useGroupSession.getState().session
    if (!snapshot) return
    setSaving(true)
    const now = Date.now()
    const summaryResults = []

    try {
      // 1. Save other participants to the server
      const payload = buildGroupLogPayload(snapshot, { includeSelf: false, now })
      if (payload.participants.length > 0) {
        const resp = await api('/api/group/log', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        if (Array.isArray(resp?.results)) summaryResults.push(...resp.results)
      } else {
        for (const p of snapshot.participants.filter(x => !x.isSelf)) {
          summaryResults.push({ userId: p.userId, name: p.name, saved: false, skipped: true, setsDone: 0 })
        }
      }

      // 2. If host participated, save into host's own Zustand store (idempotent by workout.id)
      const selfPart = snapshot.participants.find(p => p.isSelf)
      let displayUnit = snapshot.unit
      if (selfPart) {
        const liveS = useStore.getState().S
        const built = buildSelfCompletedWorkout(snapshot, liveS, now)
        if (built) {
          const { workout, prs, unit } = built
          displayUnit = unit
          update(s => {
            if (s.workouts.some(x => x.id === workout.id)) return
            workout.entries.forEach(e => {
              const mx = bestWeightForEntry(e)
              if (mx > 0 && beatsWeight(e.id, mx, (s.exWeights[e.id] || {}).w || 0)) {
                s.exWeights[e.id] = { w: mx, d: workout.d }
              }
            })
            s.workouts.push(workout)
            refillAfter(s, workout)
          })
          useStore.getState().autoBackupNow()
          summaryResults.unshift({
            userId: selfPart.userId,
            name: selfPart.name,
            saved: true,
            setsDone: participantProgress(selfPart).done,
            vol: workout.vol || 0,
            prs,
          })
        } else {
          summaryResults.unshift({ userId: selfPart.userId, name: selfPart.name, saved: false, skipped: true, setsDone: 0 })
        }
      }

      const hasFailures = summaryResults.some(r => !r.saved && !r.skipped)
      if (!hasFailures) {
        clearSessionIf(snapshot.id)
        beep(S.sound !== false, 880, 0.15)
        beep(S.sound !== false, 1100, 0.15, 0.18)
      } else {
        setSaving(false)
      }
      openSheet(
        close => <GroupSummarySheet results={summaryResults} unit={displayUnit} hasFailures={hasFailures} close={close} onDone={() => { if (!hasFailures) nav('/home') }} />,
        { kind: 'center', locked: true, wide: true }
      )
    } catch (e) {
      toast(e?.message || t('Could not save group session'))
      setSaving(false)
    }
  }

  const onFinishClick = () => {
    if (!prog.done) {
      confirmSheet({
        title: t('Nothing logged yet'),
        message: t('No sets have been checked off yet. Finish anyway?'),
        confirmText: t('Finish anyway'),
        onConfirm: doFinish,
      })
      return
    }
    if (prog.done < prog.total) {
      confirmSheet({
        title: t('Finish group session?'),
        message: tn('{0} set still unchecked across the group. Save and finish now?', '{0} sets still unchecked across the group. Save and finish now?', prog.total - prog.done),
        confirmText: t('Finish and save'),
        onConfirm: doFinish,
      })
      return
    }
    doFinish()
  }

  const onDiscardClick = () => {
    confirmSheet({
      title: t('Discard group session?'),
      message: t('Everything logged in this group session will be lost.'),
      confirmText: t('Discard'),
      danger: true,
      onConfirm: () => { clearSession(); nav('/home') },
    })
  }

  const exMeta = ex ? (EXIDX[ex.id] || { id: ex.id, n: ex.id }) : null
  const exName = exMeta ? exerciseNameFor(exMeta) : ''
  const stepW = ex?.inc || (session.unit === 'lb' ? 5 : 2.5)

  return <div className="narrow" style={{ paddingBottom: 40 }}>
    <div className="hdr" style={{ alignItems: 'center', gap: 8 }}>
      <button className="iconbtn" onClick={() => nav('/home')} aria-label={t('Home')}>
        <Icon name="chevronLeft" />
      </button>
      <div className="grow" style={{ minWidth: 0 }}>
        <h1 style={{ fontSize: 'var(--fs-title3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {session.routineName}
        </h1>
        <div className="sub">
          <Elapsed start={session.start} /> · {prog.done}/{prog.total} {t('sets')}
        </div>
      </div>
      <button className="iconbtn" onClick={onDiscardClick} aria-label={t('Discard')} disabled={saving}>
        <Icon name="trash" />
      </button>
      <Button size="sm" variant="primary" icon="flag" disabled={saving} onClick={onFinishClick}>
        {saving ? t('Saving…') : t('Finish')}
      </Button>
    </div>

    {/* Exercise selector strip */}
    <div className="chips" style={{ display: 'flex', gap: 6, overflowX: 'auto', marginBottom: 10, paddingBottom: 2 }}>
      {session.exercises.map((item, i) => {
        const meta = EXIDX[item.id] || { id: item.id, n: item.id }
        const allDoneEx = session.participants.every(p => {
          const sets = p.entries?.[i]?.sets || []
          return sets.length > 0 && sets.every(s => s.done)
        })
        return (
          <button
            key={item.id + '-' + i}
            type="button"
            className={'chip' + (i === exIdx ? ' on' : '')}
            onClick={() => selectExercise(i)}
            style={allDoneEx && i !== exIdx ? { borderColor: 'var(--green)', color: 'var(--green)' } : undefined}
          >
            {allDoneEx && <Icon name="check" style={{ marginInlineEnd: 4, fontSize: '0.85em' }} />}
            {exerciseNameFor(meta)}
          </button>
        )
      })}
      <button type="button" className="chip" onClick={onAddExercise}>
        <Icon name="plus" style={{ marginInlineEnd: 4, fontSize: '0.85em' }} />
        {t('Add exercise')}
      </button>
    </div>

    {/* Participant turn switcher */}
    <div className="card" style={{ borderColor: 'var(--acc)' }}>
      <div className="row between" style={{ marginBottom: 10, gap: 8 }}>
        <div>
          <div className="lbl2">{t('Current turn')}</div>
          <div className="ttl" style={{ fontSize: 'var(--fs-title3)', color: 'var(--acc)' }}>
            {activeParticipant?.name || '—'}
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className="small dim">{t('Auto-next')}</span>
          <Switch checked={!!session.autoAdvance} onChange={setAutoAdvance} aria-label={t('Auto-next')} />
        </div>
      </div>
      <div className="chips" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
        {session.participants.map((p, pi) => {
          const sets = p.entries?.[exIdx]?.sets || []
          const doneEx = sets.filter(s => s.done).length
          const completeEx = sets.length > 0 && doneEx === sets.length
          const isCurrent = pi === turnIdx
          return (
            <button
              key={p.userId}
              type="button"
              className={'chip' + (isCurrent ? ' on' : '')}
              onClick={() => selectTurn(pi)}
              style={!isCurrent && completeEx ? { borderColor: 'var(--green)', color: 'var(--green)' } : undefined}
            >
              {completeEx && <Icon name="check" style={{ marginInlineEnd: 4, fontSize: '0.85em' }} />}
              <span>{p.name}</span>
              <span style={{ opacity: 0.75, marginInlineStart: 5 }}>{doneEx}/{sets.length}</span>
            </button>
          )
        })}
      </div>
    </div>

    {/* Active exercise sets for the active participant */}
    {!ex ? (
      <div className="card">
        <div className="empty">
          {t('No exercises in this session yet.')}
          <div style={{ marginTop: 10 }}>
            <Button size="sm" variant="primary" icon="plus" onClick={onAddExercise}>{t('Add exercise')}</Button>
          </div>
        </div>
      </div>
    ) : (
      <div className="card">
        <div className="row between" style={{ marginBottom: 10, gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div className="ttl">{exName}</div>
            <div className="small dim">
              {activeParticipant.name} · {ex.mode === 'time' ? t('Timed') : `${ex.targetSets} × ${ex.targetReps}`}
            </div>
          </div>
          <span className="tag acc">{activeParticipant.name}</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '28px 1fr 1fr 44px', gap: 8, alignItems: 'center', marginBottom: 6 }}>
          <span className="small dim" style={{ textAlign: 'center' }}>#</span>
          <span className="small dim">{ex.mode === 'cardio' ? t('min') : session.unit}</span>
          <span className="small dim">{ex.mode === 'cardio' ? 'km' : ex.mode === 'time' ? t('sec') : t('reps')}</span>
          <span />
        </div>

        {(activeEntry?.sets || []).map((s, si) => (
          <div
            key={si}
            style={{
              display: 'grid',
              gridTemplateColumns: '28px 1fr 1fr 44px',
              gap: 8,
              alignItems: 'center',
              padding: '6px 0',
              borderTop: si ? '1px solid var(--sep)' : 'none',
              opacity: s.done ? 0.85 : 1,
            }}
          >
            <span className="small dim" style={{ textAlign: 'center', fontWeight: 600 }}>{si + 1}</span>
            {ex.mode === 'cardio' ? (
              <>
                <NumberField
                  value={s.min}
                  decimal
                  disabled={saving}
                  aria-label={`${t('min')} ${si + 1}`}
                  onChange={v => setField(turnIdx, exIdx, si, 'min', v)}
                />
                <NumberField
                  value={s.km}
                  decimal
                  disabled={saving}
                  aria-label={`km ${si + 1}`}
                  onChange={v => setField(turnIdx, exIdx, si, 'km', v)}
                />
              </>
            ) : (
              <>
                <NumberField
                  value={s.w}
                  step={stepW}
                  decimal
                  disabled={saving}
                  aria-label={`${t('Weight')} ${si + 1}`}
                  onChange={v => setField(turnIdx, exIdx, si, 'w', v)}
                />
                {ex.mode === 'time' ? (
                  <NumberField
                    value={s.sec}
                    decimal={false}
                    disabled={saving}
                    aria-label={`${t('Seconds')} ${si + 1}`}
                    onChange={v => setField(turnIdx, exIdx, si, 'sec', v)}
                  />
                ) : (
                  <NumberField
                    value={s.r}
                    decimal={false}
                    disabled={saving}
                    aria-label={`${t('Reps')} ${si + 1}`}
                    onChange={v => setField(turnIdx, exIdx, si, 'r', v)}
                  />
                )}
              </>
            )}
            <Check
              checked={!!s.done}
              disabled={saving}
              onChange={() => onToggleSet(si)}
              aria-label={`${activeParticipant.name} ${t('Set')} ${si + 1}`}
            />
          </div>
        ))}

        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <Button size="sm" variant="tinted" icon="plus" disabled={saving} onClick={() => addSet(turnIdx, exIdx)}>
            {t('Add set')}
          </Button>
          {(activeEntry?.sets?.length || 0) > 1 && (
            <Button size="sm" variant="ghost" className="dim" icon="minus" disabled={saving} onClick={() => removeSet(turnIdx, exIdx, activeEntry.sets.length - 1)}>
              {t('Remove set')}
            </Button>
          )}
        </div>
      </div>
    )}

    {/* Group overview for current exercise */}
    {ex && session.participants.length > 1 && (
      <>
        <h4 className="sec">{t('Group progress on this exercise')}</h4>
        <div className="list">
          {session.participants.map((p, pi) => {
            const sets = p.entries?.[exIdx]?.sets || []
            const doneSets = sets.filter(s => s.done)
            const summary = doneSets.length
              ? doneSets.map(s => ex.mode === 'cardio' ? `${s.min} min${s.km > 0 ? ' · ' + s.km + ' km' : ''}` : ex.mode === 'time' ? `${s.sec}s` : `${fmtNum(s.w)} ${session.unit} × ${s.r}`).join(' · ')
              : t('Waiting for turn')
            return (
              <div
                key={p.userId}
                className="item"
                onClick={() => selectTurn(pi)}
                style={{ cursor: 'pointer', ...(pi === turnIdx ? { borderColor: 'var(--acc)' } : {}) }}
              >
                <span className="lrow-i" style={{ background: pi === turnIdx ? 'var(--acc)' : 'var(--surface-3)', color: pi === turnIdx ? 'var(--on-acc)' : 'var(--label-2)' }}>
                  <Icon name={doneSets.length === sets.length && sets.length > 0 ? 'check' : 'person'} />
                </span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="tt">{p.name}{pi === turnIdx ? ' · ' + t('up now') : ''}</div>
                  <div className="ss" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{summary}</div>
                </div>
                <span className="small dim">{doneSets.length}/{sets.length}</span>
              </div>
            )
          })}
        </div>
      </>
    )}
  </div>
}

export default function GroupSession() {
  const userId = useStore(s => s.user?.id || null)
  const session = useGroupSession(s => s.session)
  const syncOwner = useGroupSession(s => s.syncOwner)
  useEffect(() => { syncOwner(userId) }, [userId, syncOwner])
  return session ? <GroupLive /> : <GroupSetup />
}
