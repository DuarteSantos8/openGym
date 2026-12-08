// What I share on the friends' leaderboard and what it tells me (views/Leaderboard.jsx): body
// weight change, strength ratio, exercises kept off the board, the three notifications, and
// leaving. Every switch saves at once (POST /api/leaderboard/settings).
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exName } from '../lib/trainer-api.js'
import { saveSettings } from '../lib/leaderboard.ts'
import { Section, Row, Switch, Button } from './ui.jsx'

// The lifts offered for hiding: the ones you trained most, plus any already hidden.
const HIDE_LIST_MAX = 40

/** Exercise ids from a profile's log, the most trained first. */
export function trainedLifts(S, hidden = []) {
  const n = new Map()
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    for (const e of Array.isArray(w?.entries) ? w.entries : []) if (e?.id) n.set(String(e.id), (n.get(String(e.id)) || 0) + 1)
  }
  const top = [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, HIDE_LIST_MAX).map(([id]) => id)
  return [...new Set([...hidden, ...top])]
}

export default function LeaderboardSettings({ board, onSaved, onLeave, busy }) {
  const S = useStore(s => s.S)
  const toast = useUI(s => s.toast)
  const [saving, setSaving] = useState(false)
  const [showHide, setShowHide] = useState(false)
  const hidden = board.hide || []
  const lifts = useMemo(() => trainedLifts(S, hidden), [S, hidden])
  const save = patch => {
    setSaving(true)
    saveSettings(patch).then(onSaved).catch(() => toast(t('Something went wrong'))).finally(() => setSaving(false))
  }
  const off = busy || saving
  const toggleHide = id => save({ hide: hidden.includes(id) ? hidden.filter(x => x !== id) : [...hidden, id] })

  return <>
    <Section title={t('What you share')} footer={t('The strength ratio is your squat, bench and deadlift together over your body weight. With your lifts on the board, others could work out your weight from it.')}>
      <Row icon="scale" iconTint="var(--teal)" title={t('Show my body weight change')} subtitle={t('Only the change shows, never your weight itself.')}>
        <Switch checked={!!board.weight} disabled={off} onChange={v => save({ weight: v })} />
      </Row>
      <Row icon="chart" iconTint="var(--indigo)" title={t('Show my strength ratio')}>
        <Switch checked={!!board.ratio} disabled={off} onChange={v => save({ ratio: v })} />
      </Row>
      <Row icon="shield" iconTint="var(--gray)" title={t('Exercises kept off the board')} subtitle={hidden.length ? t('{0} hidden', hidden.length) : t('None')}
        onClick={() => setShowHide(v => !v)} accessory="chevron" />
    </Section>
    {showHide && <Section footer={t('A hidden exercise still counts in your workouts and volume, but its lift, its records and its progress stay off the board.')}>
      {lifts.length ? lifts.map(id => <Row key={id} title={exName(id, S.customEx)}>
        <Switch aria-label={t('Hide {0}', exName(id, S.customEx))} checked={hidden.includes(id)} disabled={off} onChange={() => toggleHide(id)} />
      </Row>) : <Row title={t('Nothing logged yet')} />}
    </Section>}
    <Section title={t('Notifications')}>
      <Row icon="bell" iconTint="var(--red)" title={t('Someone passes you')} subtitle={t('In this week\'s workouts')}>
        <Switch checked={board.push?.passed !== false} disabled={off} onChange={v => save({ push: { passed: v } })} />
      </Row>
      <Row icon="calendar" iconTint="var(--blue)" title={t('Weekly summary')} subtitle={t('Monday morning: where you ended last week')}>
        <Switch checked={board.push?.weekly !== false} disabled={off} onChange={v => save({ push: { weekly: v } })} />
      </Row>
      <Row icon="heart" iconTint="var(--pink)" title={t('Kudos on your records')}>
        <Switch checked={board.push?.kudos !== false} disabled={off} onChange={v => save({ push: { kudos: v } })} />
      </Row>
    </Section>
    <p className="lb-leave"><Button variant="ghost" disabled={off} onClick={onLeave}>{t('Leave the leaderboard')}</Button></p>
  </>
}
