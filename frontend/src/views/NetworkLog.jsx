// Settings → About & updates → Network log (phone app): what this copy of openGym sent where since
// it started (lib/net-log.js). A phone kept on its own should read "0 requests this session", and
// anyone can check that here instead of taking our word for it. openGym Offline adds why it can
// only ever be 0: Android does not give it the internet permission.
import { useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { t, tn, dateLocale } from '../lib/i18n.js'
import { netLog, subscribeNetLog, hostsOf, clearNetLog, formatNetLog } from '../lib/net-log.js'
import { useOfflineBuild } from '../lib/use-offline-build.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { Button, Section, Row } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'

// netLog() hands out the same object until something is logged, so the snapshot is stable.
let snap = null
let snapTotal = -1
const read = () => {
  const l = netLog()
  if (!snap || l.total !== snapTotal || l.entries !== snap.entries) { snap = { ...l }; snapTotal = l.total }
  return snap
}

const clock = at => {
  try { return new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(at)) } catch { return '' }
}

const durOf = ms => {
  if (ms == null) return null
  const digits = ms >= 10000 ? 0 : 1
  try {
    return t('{0} s', new Intl.NumberFormat(dateLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(ms / 1000))
  } catch {
    return t('{0} s', (ms / 1000).toFixed(digits))
  }
}

async function copyText(str) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(str); return true }
  } catch { /* fallback below */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = str; ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch { return false }
}

// How it went out, in words a person reads.
const SCRIPTED = new Set(['fetch', 'xhr', 'eventsource', 'websocket', 'beacon'])
const SHOWN = new Set(['img', 'iframe', 'video', 'audio', 'image'])
const viaLabel = v => SCRIPTED.has(v) ? t('From the app') : v === 'native' ? t('From the phone itself')
  : SHOWN.has(v) ? t('Something it showed') : t('Something the page loaded')

export function NetworkLogRow() {
  const log = useSyncExternalStore(subscribeNetLog, read, read)
  const nav = useNavigate()
  return <Row icon="shield" iconTint="var(--green)" title={t('Network log')}
    subtitle={t('Who this app talked to since you opened it.')}
    value={String(log.total)} accessory="chevron" onClick={() => nav('/settings/network')} />
}

export default function NetworkLogPage() {
  const log = useSyncExternalStore(subscribeNetLog, read, read)
  const offline = useOfflineBuild()
  const server = useStore(s => s.sync?.server || null)
  const paired = useStore(s => !!s.user)
  const toast = useUI(s => s.toast)
  const [hostFilter, setHostFilter] = useState(null)
  const hosts = hostsOf(log.entries)
  const activeFilter = hostFilter && hosts.some(h => h.host === hostFilter) ? hostFilter : null
  const filtered = activeFilter ? log.entries.filter(e => e.host === activeFilter) : log.entries
  const recent = filtered.slice(-50).reverse()
  const since = log.since ? clock(log.since) : null
  const lead = log.total === 0
    ? (offline ? t('And it stays that way: openGym Offline has no internet permission, so Android blocks anything it might try.')
      : paired ? t('Nothing yet. Your server hears from this phone when there is something to sync.')
        : t('Not a single byte left this phone. Your training is nobody’s business but yours.'))
    : paired && server ? t('Mostly your own server, {0}, when there was something to sync.', hostOf(server))
      : t('Everything this app asked the internet for, newest first. The address only, never what was in it.')

  const onCopy = async () => {
    const ok = await copyText(formatNetLog(recent))
    toast(ok ? t('Copied') : t('Could not copy'))
  }
  const onClear = () => {
    setHostFilter(null)
    clearNetLog()
  }

  return <>
    <div className="netlog-hero" role="status" aria-live="polite">
      <span className="netlog-ico"><Icon name="shield" /></span>
      <div className="netlog-n">{tn('{0} request this session', '{0} requests this session', log.total)}</div>
      <p className="netlog-lead">{lead}</p>
    </div>
    {hosts.length > 0 && <Section title={t('Who')} footer={t('Tap a host to filter the list below.')}>
      {hosts.map(h => <Row key={h.host} icon="globe" iconTint={activeFilter === h.host ? 'var(--acc)' : 'var(--blue)'}
        title={<span translate="no">{h.host}</span>}
        subtitle={t('Last at {0}', clock(h.last))}
        value={activeFilter === h.host ? `${h.count} · ${t('Filtered')}` : String(h.count)}
        onClick={() => setHostFilter(cur => cur === h.host ? null : h.host)} />)}
    </Section>}
    {log.entries.length > 0 && <Section title={t('Latest')} footer={log.total > log.entries.length ? t('Showing the last {0}. The count above has them all.', log.entries.length) : null}>
      <div style={{ display: 'flex', gap: 8, padding: '8px 12px 4px', flexWrap: 'wrap', alignItems: 'center' }}>
        <Button size="sm" variant="tinted" onClick={onCopy}>{t('Copy')}</Button>
        <Button size="sm" variant="ghost" onClick={onClear}>{t('Clear')}</Button>
        {activeFilter && <Button size="sm" variant="tinted" onClick={() => setHostFilter(null)}>{t('All hosts')}</Button>}
      </div>
      {recent.map((e, i) => {
        const failed = e.ok === false || (e.status != null && e.status >= 400)
        const dur = durOf(e.ms)
        const outcome = e.error
          ? (dur ? `${t('Failed')} · ${dur} · ${e.error}` : `${t('Failed')} · ${e.error}`)
          : e.status != null
            ? (dur ? `${e.status} · ${dur}` : String(e.status))
            : e.pending
              ? t('In flight…')
              : e.ok === false
                ? (dur ? `${t('Failed')} · ${dur}` : t('Failed'))
                : dur
        return <Row key={e.id || (log.total - i)} className="netlog-row"
          title={<span className="netlog-url" translate="no">{e.method} {e.host}{e.path}</span>}
          subtitle={<>{clock(e.at)}{outcome ? <> · <span style={failed ? { color: 'var(--red)' } : undefined}>{outcome}</span></> : null} · {viaLabel(e.via)}</>} />
      })}
    </Section>}
    <p className="sect-f">{since ? t('Counting since {0}, when the app started. Closing the app resets it; the log never leaves the phone.', since) : t('Closing the app resets the count; the log never leaves the phone.')}</p>
  </>
}

function hostOf(url) {
  try { return new URL(url).host } catch { return String(url) }
}
