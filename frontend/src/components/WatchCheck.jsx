// "Check the connection", the same on every watch page: one row that opens a short list of what the
// phone knows about the link (lib/watch-check.ts), the one next step, and "Copy details" for a bug
// report. The page hands in `load`, its own look at the watch: { link, status?, enabled, todo,
// routines? }, with `todo` the page's next step in its own words ('' when there is none).
import { useCallback, useEffect, useRef, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtAgo } from '../lib/format.ts'
import { copyText } from '../lib/clipboard.js'
import { environmentOf } from '../lib/bug-report.js'
import { MOBILE } from '../lib/mobile.js'
import { watchSteps, watchNext, watchDetails } from '../lib/watch-check.ts'
import Icon from './Icon.jsx'
import { Button, Section, Row } from './ui.jsx'

const LOOK_MS = 4000

const title = (id, kind) => ({
  companion: { garmin: () => t('Garmin Connect on this phone'), zepp: () => t('Your server answers') }[kind]?.() || t('This phone can talk to Wear OS'),
  paired: t('Watch paired'),
  app: t('openGym on the watch'),
  reach: t('In reach right now'),
  heard: t('Last message from the watch'),
  // Only Garmin tells the phone that the watch took it. The others say it is on its way, no more.
  sent: kind === 'garmin' ? t('Last workout state delivered') : kind === 'zepp' ? t('Last workout state left on your server') : t('Last workout state sent'),
}[id])

// Every state has its own glyph as well as its word: never colour alone.
const GLYPH = { ok: 'check', no: 'warning', unknown: 'help' }
const word = s => s.id === 'heard' || s.id === 'sent'
  ? s.failed ? t('The last try failed') : s.at ? fmtAgo(s.at) : s.state === 'no' ? t('Nothing yet') : t('Not known')
  : { ok: t('Yes'), no: t('No'), unknown: t('Not known') }[s.state]
const under = s => s.ms != null ? t('It answered a test message.')
  : s.id === 'reach' && s.failed ? t('No answer')
  : s.id === 'sent' && s.failed && s.at ? t('Last one that arrived: {0}', fmtAgo(s.at)) : null

export function WatchCheckSheet ({ kind, load, ping, channel }) {
  const [seen, setSeen] = useState(null)   // { ...load(), ping }
  const [busy, setBusy] = useState(false)
  const on = useRef(true)
  const echo = useRef(null)
  // The test message goes out when the sheet opens and with "Check again", not with every look.
  const look = useCallback(async test => {
    if (test) setBusy(true)
    try {
      const r = await load()
      if (test) echo.current = ping && r?.link?.reachable ? await ping().catch(() => null) : null
      if (on.current) setSeen({ ...r, ping: r?.link?.reachable ? echo.current : null })
    } catch { /* the last look stays */ } finally { if (test && on.current) setBusy(false) }
  }, [load, ping])
  useEffect(() => {
    on.current = true
    look(true)
    const tm = setInterval(() => { if (document.visibilityState === 'visible') look(false) }, LOOK_MS)
    return () => { on.current = false; clearInterval(tm) }
  }, [look])

  const input = { kind, link: seen?.link || null, status: seen?.status, ping: seen?.ping }
  const enabled = seen?.enabled !== false
  const steps = watchSteps(input)
  const next = watchNext(steps, { enabled, todo: seen?.todo })
  const copy = async () => {
    const from = channel ? await channel().catch(() => '') : ''
    const text = watchDetails(input, { version: __APP_VERSION__, environment: environmentOf(navigator.userAgent, { app: MOBILE }), channel: from, enabled, routines: seen?.routines })
    useUI.getState().toast(await copyText(text) ? t('Copied') : t('Something went wrong. Try again.'))
  }
  const say = {
    enable: () => t('Turn on “Send workouts to the watch” first. Until then the watch hears nothing.'),
    todo: () => seen.todo, open: () => t('Open openGym on the watch once.'),
    fine: () => t('Everything looks fine from here. Still stuck? Copy the details into a bug report.'),
  }[next]
  return <>
    <h3>{t('Check the connection')}</h3>
    {!steps.length ? <div className="card muted" style={{ textAlign: 'center' }} role="status">{t('Checking…')}</div> : <>
      <Section>
        {steps.map(s => <div className="dev-item" key={s.id} data-step={s.id} data-state={s.state}>
          <Row title={title(s.id, kind)} subtitle={under(s)}>
            <span className={'dev-state' + (s.state === 'ok' ? ' ok' : s.state === 'no' ? ' warn' : '')}><Icon name={GLYPH[s.state]} />{word(s)}</span>
          </Row>
        </div>)}
      </Section>
      {say && <p className="wcheck-next" role="status">{next !== 'fine' && <b>{t('Next step')}</b>}{say()}</p>}
    </>}
    <div className="wcheck-btns">
      <Button icon="copy" onClick={copy} disabled={!steps.length}>{t('Copy details')}</Button>
      <Button variant="tinted" onClick={() => look(true)} disabled={busy}>{busy ? t('Checking…') : t('Check again')}</Button>
    </div>
    <p className="wcheck-foot">{t('The details hold versions, states and times. No names, no address, nothing from your workouts.')}</p>
  </>
}

/** Under a page whose switches do not sync (#2037): nobody should wonder why the other phone looks different. */
export const DeviceOnly = () => <p className="sect-f device-only">{t('These settings stay on this device. Using openGym on another one too? Set them there as well.')}</p>

/** The row on the page. `ping`: a test message to the watch, where the link has one. */
export default function WatchCheck ({ kind, load, ping, channel }) {
  return <Section>
    <Row icon="link" iconTint="var(--blue)" title={t('Check the connection')} subtitle={t('Step by step, with details to copy for a bug report')} accessory="chevron"
      onClick={() => useUI.getState().openSheet(() => <WatchCheckSheet kind={kind} load={load} ping={ping} channel={channel} />)} />
  </Section>
}
