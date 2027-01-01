// 1:1 friend challenges: list, accept/decline, live scoreboard, cancel, and create sheet (docs/FRIENDS.md).
import { useRef, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum, fmtDate, todayISO } from '../lib/format.ts'
import { exName } from '../lib/trainer-api.js'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import {
  createFriendChallenge, answerFriendChallenge, cancelFriendChallenge, friendError,
} from '../lib/friends-api.ts'
import { Section, SelectRow, Button, TextField } from './ui.jsx'

const addDaysISO = (iso, days) => {
  const d = new Date(Date.parse(iso + 'T12:00:00Z') + days * 86400000)
  return d.toISOString().slice(0, 10)
}

function metricLabel(ch) {
  if (ch.metric === 'sessions') return t('Most workouts')
  if (ch.metric === 'volume') return t('Most volume')
  return t('Best est. 1RM: {0}', exName(ch.exId, ch.customEx))
}

function scoreUnit(ch) {
  if (ch.metric === 'sessions') return ''
  return ' ' + (ch.unit || 'kg')
}

export function NewChallengeSheet({ friend, commonLifts = [], customEx = [], close, done }) {
  const toast = useUI(s => s.toast)
  const [metric, setMetric] = useState('sessions')
  const [exId, setExId] = useState(commonLifts[0]?.id || '')
  const [days, setDays] = useState(7)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const titleRef = useRef(null)
  const onTitleFocus = useSheetKeyboard(titleRef, true, { reveal: true })
  const canE1rm = commonLifts.length > 0
  const activeExId = canE1rm ? (commonLifts.some(l => l.id === exId) ? exId : commonLifts[0].id) : ''

  const submit = () => {
    setBusy(true)
    const startDate = todayISO()
    const endDate = addDaysISO(startDate, days - 1)
    createFriendChallenge({
      friendId: friend.id,
      metric,
      exId: metric === 'e1rm' ? activeExId : null,
      title: title.trim() || undefined,
      startDate,
      endDate,
    })
      .then(() => { close(); toast(t('Challenge sent to {0}', friend.name)); done?.() })
      .catch(e => { setBusy(false); toast(friendError(e)) })
  }

  return <div className="kb-lift">
    <h3>{t('Challenge {0}', friend.name)}</h3>
    <Section footer={metric === 'e1rm' && !canE1rm ? t('No shared exercises logged in the last 6 months yet.') : null}>
      <SelectRow
        title={t('Goal')}
        value={metric}
        onChange={setMetric}
        options={[
          { value: 'sessions', label: t('Most workouts') },
          { value: 'volume', label: t('Most volume') },
          { value: 'e1rm', label: t('Best estimated 1RM') },
        ]}
      />
      {metric === 'e1rm' && canE1rm && (
        <SelectRow
          title={t('Exercise')}
          value={activeExId}
          onChange={setExId}
          options={commonLifts.map(l => ({ value: l.id, label: exName(l.id, customEx) }))}
        />
      )}
      <SelectRow
        title={t('Duration')}
        value={String(days)}
        onChange={v => setDays(Number(v))}
        options={[
          { value: '7', label: t('7 days') },
          { value: '14', label: t('14 days') },
          { value: '30', label: t('30 days') },
        ]}
      />
    </Section>
    <div style={{ margin: '0 0 12px' }}>
      <TextField
        ref={titleRef}
        onFocus={onTitleFocus}
        value={title}
        onChange={e => setTitle(e.target.value)}
        placeholder={t('Optional title')}
        aria-label={t('Challenge title')}
      />
    </div>
    <Button variant="primary" disabled={busy || (metric === 'e1rm' && !activeExId)} onClick={submit}>{t('Send challenge')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={close} disabled={busy}>{t('Cancel')}</Button>
  </div>
}

export default function FriendChallenges({ challenges = [], onChanged, title = null }) {
  const toast = useUI(s => s.toast)
  const [busyId, setBusyId] = useState(null)
  if (!challenges.length) return null

  const staleChallengeError = e => {
    const code = e?.data?.code
    return code === 'challenge-expired' || code === 'no-challenge' || code === 'not-found' || code === 'scope-required' || e?.status === 404 || e?.status === 410
  }

  const answer = (ch, accept) => {
    if (busyId) return
    setBusyId(ch.id)
    answerFriendChallenge(ch.id, accept)
      .then(() => { toast(accept ? t('Challenge accepted') : t('Challenge declined')); onChanged?.() })
      .catch(e => {
        toast(friendError(e))
        if (staleChallengeError(e)) onChanged?.()
      })
      .finally(() => setBusyId(null))
  }

  const cancel = ch => {
    if (busyId) return
    const dismissing = ch.finished || ch.status === 'ended'
    setBusyId(ch.id)
    cancelFriendChallenge(ch.id)
      .then(() => { toast(dismissing ? t('Challenge dismissed') : t('Challenge ended')); onChanged?.() })
      .catch(e => {
        toast(friendError(e))
        if (staleChallengeError(e)) onChanged?.()
      })
      .finally(() => setBusyId(null))
  }

  return <Section title={title || t('Challenges')}>
    {challenges.map(ch => {
      const unit = scoreUnit(ch)
      const label = ch.title || metricLabel(ch)
      const range = `${fmtDate(ch.startDate, true)} – ${fmtDate(ch.endDate, true)}`
      const busy = busyId === ch.id
      return <div key={ch.id} className="fr-ch">
        <div className="fr-ch-h">
          <span className="fr-ch-t">{label}</span>
          <span className="fr-ch-s">{ch.peer.name} · {range}</span>
        </div>
        {ch.status === 'pending' ? (
          <div className="fr-ch-a">
            {ch.isSender ? <>
              <span className="muted small">{t('Waiting for an answer')}</span>
              <Button size="xs" variant="plain" className="dim" disabled={busy} onClick={() => cancel(ch)}>{t('Cancel')}</Button>
            </> : <>
              <Button size="xs" variant="tinted" disabled={busy} onClick={() => answer(ch, true)}>{t('Accept')}</Button>
              <Button size="xs" variant="plain" className="dim" disabled={busy} onClick={() => answer(ch, false)}>{t('Decline')}</Button>
            </>}
          </div>
        ) : (
          <div className="fr-ch-score">
            <span className={ch.leader === 'me' ? 'win' : ''}>{t('You')}: {fmtNum(ch.myScore)}{unit}</span>
            <span className={ch.leader === 'peer' ? 'win' : ''}>{ch.peer.name}: {fmtNum(ch.peerScore)}{unit}</span>
            {ch.status === 'ended' && (
              <span className="tr-pill info">{t('Ended')}</span>
            )}
            {ch.finished && ch.status !== 'ended' && (
              <span className="tr-pill good">{ch.leader === 'me' ? t('You won') : ch.leader === 'peer' ? t('{0} won', ch.peer.name) : t('Tie')}</span>
            )}
            {(ch.status === 'active' && !ch.finished) && (
              <Button size="xs" variant="plain" className="dim" disabled={busy} onClick={() => cancel(ch)}>{t('End')}</Button>
            )}
            {(ch.finished || ch.status === 'ended') && (
              <Button size="xs" variant="plain" className="dim" disabled={busy} onClick={() => cancel(ch)}>{t('Dismiss')}</Button>
            )}
          </div>
        )}
      </div>
    })}
  </Section>
}
