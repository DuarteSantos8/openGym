import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { listActivity, activityInfo } from '../lib/api-tokens.js'
import { Section, Row } from './ui.jsx'
import Icon from './Icon.jsx'

/* What the profile's tokens did lately (api/token-activity.js, GET /api/tokens/activity): made,
   ended, changed (which categories, through which MCP tool, which settings) and refused, newest
   first, a page at a time. Read with a session only, so this is the one place it can be seen.
   `id` keeps one token's lines (its detail sheet, its row on "Use your subscription"); without it
   they are every token's, each naming whose it is. `collapsible` is a row that opens the lines
   under it, in the list the caller already has, and asks the server only once it is opened.
   `title` is the heading of the section it makes (null for none, when a sheet has its own). */

const ICON = { create: 'plus', revoke: 'xmark', write: 'pencil', refused: 'warning' }
const TINT = { create: 'var(--green)', revoke: 'var(--grey)', write: 'var(--acc)', refused: 'var(--orange)' }

export default function TokenActivity({ id, title, collapsible = false }) {
  const [open, setOpen] = useState(false)
  if (collapsible) return <>
    <button type="button" className="lrow tap" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <span className="lrow-i" style={{ '--tint': 'var(--grey)' }}><Icon name="history" /></span>
      <span className="lrow-m"><span className="lrow-t">{t('Recent activity')}</span></span>
      <Icon name={open ? 'chevronUp' : 'chevronDown'} className="lrow-c" />
    </button>
    {open && <ActivityRows id={id} />}
  </>
  return <Section title={title === undefined ? t('Recent activity') : title}><ActivityRows id={id} /></Section>
}

// Lines that are not lines are left out: the server's log is not trusted to be well-formed.
const linesOf = d => (Array.isArray(d?.entries) ? d.entries : []).filter((e, i, all) =>
  e && typeof e === 'object' && typeof e.id === 'string' && typeof e.ev === 'string' && all.findIndex(o => o?.id === e.id) === i)
// Where the next page starts: the server's cursor, or the time its page ended at (older servers).
const cursorOf = d => d?.next ?? d?.nextBefore ?? null

function ActivityRows({ id }) {
  const [phase, setPhase] = useState('loading')   // loading, ready, failed
  const [lines, setLines] = useState([])
  const [next, setNext] = useState(null)          // where the next page starts; null at the end
  const [paging, setPaging] = useState('idle')    // idle, loading, failed
  const run = useRef(0)                           // a newer request, or leaving, drops an older answer

  const first = useCallback(() => {
    const mine = ++run.current
    setPhase('loading'); setLines([]); setNext(null); setPaging('idle')
    listActivity(id).then(d => {
      if (run.current !== mine) return
      setLines(linesOf(d)); setNext(cursorOf(d)); setPhase('ready')
    }).catch(() => { if (run.current === mine) setPhase('failed') })
  }, [id])
  useEffect(() => { first(); return () => { run.current++ } }, [first])

  const more = () => {
    const mine = ++run.current
    setPaging('loading')
    listActivity(id, { before: next }).then(d => {
      if (run.current !== mine) return
      // A cursor may repeat the line it ended on (api/token-activity.js list): shown once.
      setLines(cur => [...cur, ...linesOf(d).filter(e => !cur.some(o => o.id === e.id))])
      setNext(cursorOf(d)); setPaging('idle')
    }).catch(() => { if (run.current === mine) setPaging('failed') })
  }

  const failed = retry => <Row icon="warning" iconTint="var(--orange)" title={t('Could not reach your server')} subtitle={t('Tap to try again')} onClick={retry} />
  if (phase === 'loading') return <Row title={t('Loading…')} />
  if (phase === 'failed') return failed(first)
  if (!lines.length) return <Row title={t('Nothing yet.')} />
  return <>
    {lines.map(e => <Line key={e.id} e={e} named={!id} />)}
    {next != null && (paging === 'loading' ? <Row icon="chevronDown" iconTint="var(--grey)" title={t('Loading…')} />
      : paging === 'failed' ? failed(more)
        : <Row icon="chevronDown" iconTint="var(--grey)" title={t('Show more')} onClick={more} />)}
  </>
}

// "14 Dec · 21:03 · update_settings · Rest timer, Theme +2": when, (whose, in the list of every
// token), the MCP tool, then the keys it touched or what a new token was allowed.
function Line({ e, named }) {
  const i = activityInfo(e)
  const detail = i.scopes || (i.keys.length ? i.keys.join(', ') + (i.more ? ' +' + i.more : '') : '')
  const parts = [i.time, named && i.who, i.tool && <span key="tool" translate="no">{i.tool}</span>, detail].filter(Boolean)
  return <Row icon={ICON[e.ev] || 'history'} iconTint={TINT[e.ev] || 'var(--grey)'} title={i.title}
    subtitle={parts.length ? parts.flatMap((p, n) => (n ? [' · ', p] : [p])) : undefined} value={i.count ? '×' + i.count : undefined} />
}
