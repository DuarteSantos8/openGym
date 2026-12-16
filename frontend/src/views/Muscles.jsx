import { useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { MUSCLES } from '../lib/muscles.js'
import { t } from '../lib/i18n.js'
import MuscleExplorer from '../components/MuscleExplorer.jsx'
import { ExploreMap } from '../components/AnatomyViewer.jsx'
import './addons.css'
import { exerciseDetailSheet, addToRoutineSheet } from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import { sessionBuilderSheet } from '../components/SessionBuilder.jsx'

// `?m=<muscle>` opens on that muscle (Stats' untrained muscles, #553), and back goes where it came from.
// `?m=a,b,c` (Today's body picker) opens on several, matching any of them.
export default function Muscles() {
  const nav = useNavigate()
  const loc = useLocation()
  const [params] = useSearchParams()
  const picked = (params.get('m') || '').split(',').filter(x => MUSCLES.includes(x))
  const initial = picked.length > 1 ? picked : picked[0] || null
  const from = loc.state?.from
  const start3d = params.get('view') === '3d'
  const back = from === '/stats' ? '/stats' : from === '/home' ? '/home' : from === '/addons' ? '/addons' : '/library'
  const backLabel = { '/stats': t('Progress'), '/home': t('Today'), '/addons': t('More ways to train'), '/library': t('Library') }
  return <div className="iv-muscles">
    <div className="hdr"><button className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={backLabel[back]}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Explore muscles')}</h1><div className="sub">{t('Choose a muscle to see exercises that train it, or build a session from it.')}</div></div></div>

    <MuscleExplorer key={picked.join(',') + start3d} initial={initial} initialMatch={picked.length > 1 ? 'any' : 'all'}
      renderMap={props => <ExploreMap {...props} start3d={start3d} />}
      onDetail={exerciseDetailSheet} onPlan={addToRoutineSheet} onBuild={sessionBuilderSheet} />
  </div>
}
