// "Your week" / "Your month" (lib/recap.js): the Home card, and the sheet behind it with the
// numbers, Share as image (components/ShareCard.jsx) and Save as PDF (the performance report for
// that stretch, lib/report-print.js).
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { fmtNum, fmtVol, fmtDateRange } from '../lib/format.ts'
import { recapDue, recapOf } from '../lib/recap.js'
import { recapCardImage } from '../lib/recap-card.js'
import { printReport } from '../lib/report-print.js'
import ShareCardSheet from './ShareCard.jsx'
import Icon from './Icon.jsx'
import CardHead from './CardHead.jsx'
import { Button } from './ui.jsx'
import { openMonthStory } from '../lib/wrapped-ui.js'
import { isOn } from '../lib/modules.js'

const titleOf = r => (r.kind === 'month' ? t('Your month') : t('Your week'))
const datesOf = r => fmtDateRange(r.from, r.to, true)

// From ten tonnes up nobody misses the decimals, and "106,091.3 kg" did not fit its tile.
const volOf = r => (r.volume >= 10000 ? Math.round(r.volume) : r.volume)

/** The four headline tiles, translated, for the sheet and the picture. */
function tilesOf(r, unit) {
  return [
    { label: tn('workout', 'workouts', r.workouts), value: fmtNum(r.workouts) },
    { label: t('Volume'), value: fmtVol(volOf(r), unit), num: fmtNum(volOf(r)), unit },
    { label: tn('new best', 'new bests', r.prs), value: fmtNum(r.prs) },
    { label: tn('week in a row', 'weeks in a row', r.streak), value: fmtNum(r.streak) },
  ]
}
const topOf = r => (r.top ? t('Most work: {0}, {1} sets', t(r.top.name), fmtNum(r.top.sets)) : null)

/** One line for the Home card: "4 workouts · 12,300 kg · 2 new bests". */
function lineOf(r, unit) {
  return [tn('{0} workout', '{0} workouts', r.workouts), fmtVol(volOf(r), unit), r.prs ? tn('{0} new best', '{0} new bests', r.prs) : null].filter(Boolean).join(' · ')
}

/** Home: the recap due today, or nothing. */
export function RecapHomeCard({ S }) {
  const update = useStore(s => s.update)
  const r = recapDue(S)
  if (!r) return null
  const dismiss = () => update(s => { s.recapSeen = r.key })
  // The card is not a button: its text is (CardHead open), and the × sits beside it (card dismiss pass).
  return <div className="card tap-host recap-card" data-recap={r.kind}>
    <CardHead icon="chart" tint="var(--purple)" eyebrow={datesOf(r)} title={titleOf(r)} sub={lineOf(r, S.unit)}
      open={{ onClick: () => recapSheet(r), haspopup: 'dialog' }}
      action={<button type="button" className="iconbtn" aria-label={t('Put it away')} onClick={dismiss}><Icon name="xmark" /></button>} />
  </div>
}

function RecapSheet({ period, close }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const r = recapOf(S, period)
  const tiles = tilesOf(r, S.unit)
  const words = { title: titleOf(r), dates: datesOf(r), tiles, top: topOf(r) }
  const shareImage = () => useUI.getState().openSheet(c => <ShareCardSheet title={titleOf(r)} close={c} toast={m => useUI.getState().toast(m)}
    name={`opengym-${r.kind}-${r.from}.png`} shareTitle={titleOf(r)} render={pref => recapCardImage(words, pref)} />)
  const pdf = () => printReport(S, { range: 'custom', from: r.from, to: r.to, owner: user?.name || '' })
  return <>
    <div className="lbl2">{datesOf(r)}</div>
    <h3 style={{ marginTop: 2 }}>{titleOf(r)}</h3>
    <div className="recap-tiles">
      {tiles.map(tile => <div key={tile.label} className="recap-tile"><div className={'recap-v' + (tile.unit && tile.num.length > 6 ? ' long' : '')}>{tile.unit ? <bdi dir="ltr">{tile.num} <span className="recap-u">{tile.unit}</span></bdi> : tile.value}</div><div className="small muted">{tile.label}</div></div>)}
    </div>
    {r.top && <div className="small muted recap-most"><Icon name="figureStrength" /><span>{topOf(r)}</span></div>}
    {/* The month as stories (v1.4.5, lib/month-story.js), on the year's engine. */}
    {r.kind === 'month' && isOn(S, 'motivation') && <>
      <Button variant="primary" icon="sparkles" onClick={() => { close(); openMonthStory(r.from.slice(0, 7)) }}>{t('Play your month')}</Button>
      <div style={{ height: 8 }} />
    </>}
    <Button variant={r.kind === 'month' ? 'plain' : 'primary'} icon="share" onClick={shareImage}>{t('Share as image')}</Button>
    <div style={{ height: 8 }} />
    <Button icon="note" onClick={pdf}>{t('Save as PDF')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Done')}</Button>
  </>
}
export const recapSheet = period => useUI.getState().openSheet(close => <RecapSheet period={period} close={close} />)
