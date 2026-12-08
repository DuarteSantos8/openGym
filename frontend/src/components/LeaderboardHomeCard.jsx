// Home's leaderboard card (docs/LEADERBOARD.md): where you stand this week by workouts and how far
// the next person is, one tap from the board. Only for a profile on the board, with the module on
// and the server running it; it fetches this week's board once per visit of Home.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t, tn } from '../lib/i18n.js'
import { isOn } from '../lib/modules.js'
import { getBoard, leaderboardOn, standingOf } from '../lib/leaderboard.ts'
import CardHead from './CardHead.jsx'
import Icon from './Icon.jsx'

/** The line under the title: the gap to the one ahead, else the lead over the one behind. */
export function standingLine(st) {
  if (!st) return ''
  if (st.ahead) return tn('{0} workout behind {1}', '{0} workouts behind {1}', st.ahead.by, st.ahead.name)
  if (st.behind) return tn('{0} workout ahead of {1}', '{0} workouts ahead of {1}', st.behind.by, st.behind.name)
  return st.of > 1 ? t('Level with everyone') : t('Just you so far. Invite a friend.')
}

export default function LeaderboardHomeCard({ S }) {
  const nav = useNavigate()
  const config = useStore(s => s.config)
  const show = isOn(S, 'leaderboard') && leaderboardOn(config) && config?.leaderboard?.joined === true
  const [st, setSt] = useState(null)
  useEffect(() => {
    if (!show) return
    let live = true
    getBoard('week').then(b => { if (live && b.joined) setSt(standingOf(b.rows)) })
      .catch(e => console.warn('leaderboard home card', e?.message))
    return () => { live = false }
  }, [show])
  if (!show || !st) return null
  return <div className="card tap-host lb-home">
    <CardHead icon="trophy" tint="var(--yellow)" eyebrow={t('Leaderboard')} title={t('#{0} of {1} this week', st.rank || st.of, st.of)}
      open={{ onClick: () => nav('/leaderboard') }} action={<Icon name="chevronRight" className="chev" />} />
    <div className="sub">{standingLine(st)}</div>
  </div>
}
