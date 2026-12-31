// Settings → Zepp OS watch (signed in to a server): pairing an Amazfit or other Zepp OS watch, and
// the watches paired. The watch's Side Service lives in the Zepp app, so it reaches openGym through
// this server (lib/watch-relay.js, docs/ZEPP_OS.md): the code below goes into the openGym watch
// app's settings page in the Zepp app, with the server's address.
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Section, Row, Button, Switch } from '../components/ui.jsx'
import { relayLinks, relayPairCode, relayUnlink, relayChanged } from '../lib/watch-relay.js'
import { readWatchPrefs, writeWatchPrefs, onWatchPrefs } from '../lib/watch-settings.js'
import { remoteAuth } from '../lib/api.js'
import { appBase } from '../lib/app-base.js'
import { fmtAgo } from '../lib/format.ts'
import { copyText } from '../lib/clipboard.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { isOn } from '../lib/modules.js'
import { connectServer } from '../components/ServerSync.jsx'

// How to put the watch app on the watch while it is not in the Zepp App Store (docs/ZEPP_OS.md).
export const ZEPP_INSTALL_DOCS = 'https://github.com/DuarteSantos8/openGym/blob/main/docs/ZEPP_OS.md#installing-it'

/** The address the Zepp app's settings page wants: the paired server, else this page's own. */
const pairedServer = () => { try { return remoteAuth() } catch { return null } }
export function serverAddress (remote = pairedServer(), loc = typeof location !== 'undefined' ? location : null) {
  if (remote?.base) return String(remote.base).replace(/\/+$/, '')
  if (!loc) return ''
  return (loc.origin + appBase(loc)).replace(/\/+$/, '')
}

// Not in the Zepp App Store yet (Discord, jag86_ and might1338 looked for it): say so on the page,
// with the way it installs until then.
function StoreNote () {
  return <Section footer={t('openGym isn’t in the Zepp App Store yet. Until it is, the watch app goes on through the Zepp app’s developer mode. The guide walks you through it.')}>
    <Row icon="info" iconTint="var(--blue)" title={t('Install the watch app')} accessory="chevron"
      onClick={() => window.open(ZEPP_INSTALL_DOCS, '_blank', 'noopener,noreferrer')} />
  </Section>
}

/**
 * `signedIn`: whether this device talks to a server (default: the store's user). A phone on its own
 * (Discord, ravk_: the page was simply missing) gets told why a Zepp watch needs one, and a way to
 * connect, instead of no page at all.
 */
export default function ZeppSettingsPage ({ api = { relayLinks, relayPairCode, relayUnlink }, signedIn }) {
  const user = useStore(s => s.user)
  const watchMod = useStore(s => isOn(s.S, 'watch'))
  const online = signedIn ?? !!user
  const [links, setLinks] = useState(null)   // null while asking
  const [pair, setPair] = useState(null)     // { code, exp } on screen
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [prefs, setPrefs] = useState(() => readWatchPrefs('zepp'))
  const enabled = watchMod && prefs.enabled
  const set = patch => setPrefs(writeWatchPrefs(patch, 'zepp'))
  const fail = () => setErr(t('Couldn’t reach your server. Try again in a moment.'))

  const reload = () => api.relayLinks().then(l => { setLinks(l); setErr('') }).catch(() => { setLinks([]); fail() })
  useEffect(() => { if (online) reload() }, [online])
  useEffect(() => onWatchPrefs(() => setPrefs(readWatchPrefs('zepp'))), [])
  // While a code is on screen, the list is asked again now and then: the watch shows up in it
  // once the Zepp app redeems the code, and the code goes away then.
  useEffect(() => {
    if (!pair) return
    const tm = setInterval(() => {
      if (Date.now() > pair.exp) { setPair(null); return }
      api.relayLinks().then(l => {
        setLinks(prev => {
          if (prev && l.length > prev.length) { setPair(null); relayChanged() }
          return l
        })
      }).catch(() => {})
    }, 4000)
    return () => clearInterval(tm)
  }, [pair])

  const newCode = async () => {
    setBusy(true)
    try { setPair(await api.relayPairCode()); setErr('') } catch { fail() } finally { setBusy(false) }
  }
  const unlink = async id => {
    try { setLinks(await api.relayUnlink(id)) } catch { fail() }
  }
  const address = serverAddress()
  // The code and the address get typed into the Zepp app on the same phone, so both copy
  // (Discord, might1338: the code could not be copied).
  const copy = async text => { if (await copyText(text)) useUI.getState().toast(t('Copied')) }

  if (!online) return <>
    <Section footer={t('A Zepp OS watch reaches openGym through your own openGym server, since its side of the app runs inside the Zepp app and not here. Connect this phone to your server and the pairing code shows up right here.')}>
      <Row icon="cloud" iconTint="var(--indigo)" title={t('Connect to my server')} subtitle={t('Sync this device to your own self-hosted openGym instead.')} accessory="chevron"
        onClick={connectServer} />
    </Section>
    <StoreNote />
  </>

  return <>
    <Section footer={err || t('Amazfit and other Zepp OS watches talk to openGym through this server. Pair one and your workouts show up on your wrist.')}>
      <Row icon="watch" iconTint="var(--orange)" title={t('Pair a watch')} accessory="chevron" onClick={busy ? undefined : newCode} />
    </Section>
    {pair && <Section title={t('Pairing code')} footer={t('In the Zepp app, open the openGym watch app’s settings and type in this address and code. The code lasts ten minutes.')}>
      <Row icon="globe" iconTint="var(--blue)" title={t('Server address')} subtitle={<span className="zepp-copyable">{address}</span>}>
        <Button size="sm" variant="tinted" icon="copy" aria-label={t('Copy address')} title={t('Copy address')} onClick={() => copy(address)} />
      </Row>
      <Row icon="key" iconTint="var(--green)" title={t('Pairing code')}>
        <span className="lrow-v zepp-copyable" style={{ fontSize: 'var(--fs-title2)', fontWeight: 700, fontVariantNumeric: 'tabular-nums', letterSpacing: '0.04em' }} data-testid="zepp-code">{pair.code}</span>
        <Button size="sm" variant="tinted" icon="copy" aria-label={t('Copy code')} title={t('Copy code')} onClick={() => copy(pair.code)} />
      </Row>
    </Section>}
    {links && links.length > 0 && <Section title={t('Paired watches')}>
      {links.map(l => (
        <Row key={l.id} icon="watch" iconTint="var(--grey)" title={l.name}
          subtitle={l.seen && l.seen !== l.created ? t('Last heard from the watch: {0}', fmtAgo(l.seen)) : t('Not heard from yet')}>
          <Button size="sm" variant="tinted" onClick={() => unlink(l.id)}>{t('Unpair')}</Button>
        </Row>
      ))}
    </Section>}
    <Section>
      <Row icon="watch" iconTint="var(--grey)" title={t('Send workouts to the watch')}>
        <Switch checked={enabled} onChange={v => set({ enabled: v })} aria-label={t('Send workouts to the watch')} />
      </Row>
    </Section>
    {enabled && <>
      <Section title={t('On the watch')} footer={t('Fewer things, bigger numbers. Pick what helps you mid-set.')}>
        {[['hr', 'Heart rate', 'heart'], ['last', 'Last time', 'history'], ['next', 'Next exercise during the rest', 'list']].map(([k, title, icon]) => (
          <Row key={k} icon={icon} iconTint="var(--grey)" title={t(title)}>
            <Switch checked={!!prefs.show[k]} onChange={v => set({ show: { [k]: v } })} aria-label={t(title)} />
          </Row>
        ))}
      </Section>
      <Section>
        <Row icon="vibrate" iconTint="var(--indigo)" title={t('Tap the wrist when a rest is over')}>
          <Switch checked={prefs.restHaptics} onChange={v => set({ restHaptics: v })} aria-label={t('Tap the wrist when a rest is over')} />
        </Row>
      </Section>
    </>}
    <StoreNote />
  </>
}
