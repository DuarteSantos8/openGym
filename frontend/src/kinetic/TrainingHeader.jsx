import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import BodyMap from '../components/BodyMap.jsx'
import Icon from '../components/Icon.jsx'
import { SeasonDeco } from '../components/Seasonal.jsx'
import { t } from '../lib/i18n.js'
import { levelsOf, loadOfRoutine, sessionLevels, sessionLoad } from '../lib/muscles.js'

// Letters the title must fit on one line: its longest word, and never fewer than a third of the
// whole name, so a long name gets smaller instead of filling the screen. kinetic/iron.css divides
// the width of the hero by it.
export const titleFit = title => {
  const words = String(title).trim().split(/\s+/)
  return Math.max(4, ...words.map(w => [...w].length), Math.ceil([...String(title).trim()].length / 3))
}

export default function TrainingHeader({ name, title, routines = [], active, body, date, history, done, planned, trouble }) {
  const nav = useNavigate()
  // A running session shows its own muscles, hot where sets are done; otherwise what today trains.
  const entries = active?.entries
  const levels = useMemo(() => entries ? sessionLevels(sessionLoad(entries))
    : levelsOf(loadOfRoutine({ ex: routines.flatMap(r => r?.ex || []) })), [entries, routines])
  const trains = Object.values(levels).some(v => v > 0)
  const heading = title || t('Today')
  return <div className={'hdr iv-hero' + (trains ? ' has-map' : '')} style={{ '--iv-fit': titleFit(heading) }}>
    <SeasonDeco spot="header-bats" />
    <div className="iv-headline">
      {/* The greeting stays a heading: signing in lands on "Hi Sam" (e2e/cloud tests), and screen
          reader users hear who they are before what the day holds. The hero title below is the
          page's other level-one heading; the line is decorative date text without a name. */}
      <div className="iv-date" role={name ? 'heading' : undefined} aria-level={name ? 1 : undefined}>
        {name ? t('Hi {0}', name) + ' · ' + date : date}
      </div>
      <h1>{heading}</h1>
      {history && <button className="iv-week-link" onClick={() => nav('/history')}>
        <Icon name="history" />
        <span>{t('This week')} <b>{done}{planned ? ' / ' + planned : ''}</b></span>
        <Icon name="chevronRight" />
      </button>}
    </div>
    {/* The exercises name it in words, so the picture stays quiet. */}
    {trains && <div className="iv-hero-map" aria-hidden="true"><BodyMap levels={levels} body={body} decorative /></div>}
    <button className="iconbtn" data-tour="settings-gear" onClick={() => nav('/settings')}
      aria-label={trouble ? t('Settings') + ', ' + t('Connection problem') : t('Settings')}>
      <Icon name="gear" />{trouble && <span className="tab-dot" aria-hidden="true" />}
    </button>
  </div>
}
