import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import { SeasonDeco } from '../components/Seasonal.jsx'
import Icon from '../components/Icon.jsx'
import weight from './weight.webp'

// A single render of First Rep's procedural buildWeight, with no live canvas on Home.
export default function TrainingHeader({ name, date, history, done, planned, trouble }) {
  const nav = useNavigate()
  return <div className="hdr iv-hero">
    <SeasonDeco spot="header-bats" />
    <div className="iv-headline">
      <div className="iv-date">{date}</div>
      <h1>{name ? t('Hi {0}', name) : t('Today')}</h1>
      {history && <button className="iv-week-link" onClick={() => nav('/history')}>
        <Icon name="history" />
        <span>{t('This week')} <b>{done}{planned ? ' / ' + planned : ''}</b></span>
        <Icon name="chevronRight" />
      </button>}
    </div>
    <img src={weight} className="iv-weight" width="900" height="580" alt="" draggable="false" />
    <button className="iconbtn" data-tour="settings-gear" onClick={() => nav('/settings')}
      aria-label={trouble ? t('Settings') + ', ' + t('Connection problem') : t('Settings')}>
      <Icon name="gear" />{trouble && <span className="tab-dot" aria-hidden="true" />}
    </button>
  </div>
}
