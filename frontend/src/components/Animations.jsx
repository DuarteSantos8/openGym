// Settings → Workout → Fine-tuning → Animation quality, and the hooks that put the chosen quality on screen
// (store apps only; the web and a self-hosted server show nothing new and keep their 180 px
// files). The rules are lib/anim-quality.js, the packs and the per-device choice lib/anim-packs.js.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { MOBILE } from '../lib/mobile.js'
import { getChannel } from '../lib/channel.js'
import { platformNow } from '../lib/platform-now.js'
import { gifSrc, figureOf } from '../lib/exercises.ts'
import { fmtMB } from '../lib/media-limits.js'
import { BUILTIN_PX, packId, parsePackId, wantedQuality, clipSources } from '../lib/anim-quality.js'
import { subscribe, getState, installedBases, deviceInfo, refresh, ensureWanted, writePrefs, download, remove, downloadBytes, diagnose, offeredQualities, targetPack, ALL_PACKS, offerFor, networkInfo, removeByHand, unusedPacks } from '../lib/anim-packs.js'
import { Section, Row, Switch, Button } from './ui.jsx'
import { useUI } from '../store/useUI.js'
import { tourState } from '../lib/tour.js'

const MB = 1024 * 1024
export const useAnimPacks = () => useSyncExternalStore(subscribe, getState, getState)

/**
 * Where a built-in exercise's animation comes from, best first (lib/anim-quality.js clipSources):
 * `{ still, sources }`. Off the store apps, always the built-in file.
 */
export function useAnimSources(ex, figure) {
  const packs = useAnimPacks()
  const builtin = ex?.gif ? gifSrc(ex, figure) : null
  if (!MOBILE) return { still: false, sources: builtin ? [builtin] : [] }
  const choice = packs.available ? packs.prefs.choice : (packs.prefs.choice === 'still' ? 'still' : 'builtin')
  return clipSources({ ex, figure, choice, device: deviceInfo(), installed: installedBases(packs), builtin })
}

/** Shell: what the device has, once, and the pack the choice wants for the figure shown. */
export function useAnimPacksBoot() {
  const figure = useStore(s => figureOf(s.S))
  useEffect(() => { if (MOBILE) refresh().then(() => ensureWanted(figure)).catch(() => {}) }, [])
  useEffect(() => { if (MOBILE && getState().checked) ensureWanted(figure) }, [figure])
}

/**
 * Google Play and the App Store: the one-time offer of sharper animations (anim-packs.js offerFor), once the app is
 * set up and no workout is running, on Wi-Fi with room to spare. Asked once: Later is an answer
 * too, and Settings → Workout → Fine-tuning → Animation quality is where to change it afterwards.
 */
export function useAnimOffer(ready) {
  const figure = useStore(s => figureOf(s.S))
  const asked = useRef(false)
  useEffect(() => {
    if (!MOBILE || !ready || asked.current) return
    let alive = true
    const t0 = setTimeout(async () => {
      try {
        const store = await getChannel()
        if (store !== 'play' && store !== 'appstore') return
        const s = getState().checked ? getState() : await refresh()
        if (!s.available || !alive) return
        const id = offerFor(figure, await networkInfo())
        if (!id || !alive || asked.current) return
        // Not under the first-run question or a running tour: it waits for that to go.
        while (alive && tourState()) await new Promise(r => setTimeout(r, 1000))
        if (!alive || asked.current) return
        asked.current = true
        // Asked is asked: a sheet swiped away counts as Later, Download overwrites it.
        writePrefs({ offer: 'later' })
        useUI.getState().openSheet(close => <AnimOfferSheet id={id} store={store} close={close} />)
      } catch { /* no offer then; Settings has it */ }
    }, 4000)
    return () => { alive = false; clearTimeout(t0) }
  }, [ready, figure])
}

// What the offer says about the download: how big, from where, and that it waits for Wi-Fi.
function offerText(bytes, store) {
  if (store === 'appstore') return bytes
    ? t('A one-time download of about {0} from the App Store, over Wi-Fi. It stays on this device.', sizeText(bytes))
    : t('A one-time download from the App Store, over Wi-Fi. It stays on this device.')
  return bytes
    ? t('A one-time download of about {0} from Google Play, over Wi-Fi. It stays on this phone.', sizeText(bytes))
    : t('A one-time download from Google Play, over Wi-Fi. It stays on this phone.')
}

export function AnimOfferSheet({ id, store = 'play', close }) {
  const packs = useAnimPacks()   // the store's own size may arrive while the sheet is open
  const px = parsePackId(id)?.px
  const bytes = downloadBytes(id, packs)
  const yes = () => { writePrefs({ offer: 'accepted' }); download(id); close() }
  const later = () => { writePrefs({ offer: 'later' }); close() }
  return <>
    <h3>{t('Sharper animations?')}</h3>
    <p className="small" style={{ marginTop: 0 }}>{t('Your exercises can move at {0} px instead of {1} px, crisp on this screen.', px, BUILTIN_PX)}</p>
    <p className="small muted">{offerText(bytes, store)}</p>
    <Button variant="primary" icon="download" onClick={yes}>{t('Download')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={later}>{t('Later')}</Button>
    <p className="small dim" style={{ marginBottom: 0 }}>{t('Changed your mind? Settings has it, any time.')}</p>
  </>
}

// "Auto (360 px)", "Still only", "Built in (180 px)", "720 px".
export function choiceLabel(choice, packs = getState(), figure = 'male') {
  if (choice === 'still') return t('Still only')
  if (choice === 'builtin' || !packs.available) return t('Built in ({0} px)', BUILTIN_PX)
  if (choice === 'auto') {
    // A build that names its packs (Android) may not have the size Auto wants: the one it gets.
    const target = packs.offered ? targetPack('auto', figure, deviceInfo(), packs) : null
    const q = packs.offered ? (target ? parsePackId(target).px : 'builtin') : wantedQuality('auto', deviceInfo())
    return t('Auto ({0})', q === 'builtin' ? t('{0} px', BUILTIN_PX) : t('{0} px', q))
  }
  return t('{0} px', choice)
}

export function AnimationQualityRow() {
  const packs = useAnimPacks()
  const figure = useStore(s => figureOf(s.S))
  if (!MOBILE) return null
  return <Row icon="image" iconTint="var(--indigo)" title={t('Animation quality')} value={choiceLabel(packs.prefs.choice, packs, figure)} accessory="chevron"
    onClick={() => useUI.getState().openSheet(close => <AnimationQualitySheet close={close} />)} />
}

// One pack's line under its quality: downloaded and how big on this device, on its way, waiting
// for Wi-Fi, or what it would take to download ("~750 MB").
const sizeText = bytes => t('{0} MB', fmtMB(Math.max(0.1, bytes / MB)))
function packLine(p, id) {
  if (!p || p.state === 'none' || !p.state) {
    const dl = downloadBytes(id)
    return dl ? t('Not downloaded') + ' · ~' + sizeText(dl) : t('Not downloaded')
  }
  if (p.state === 'ready') {
    const dl = downloadBytes(id)
    return t('Downloaded · {0}', p.bytes > 0 ? sizeText(p.bytes) : dl ? '~' + sizeText(dl) : '…')
  }
  if (p.state === 'downloading') return t('Downloading… {0}%', Math.round((p.progress || 0) * 100))
  if (p.state === 'needs-wifi') return t('Waiting for Wi-Fi')
  return t('Download failed. Tap to try again.')
}

// TestFlight builds (or the title tapped five times): what the native side knows about each pack
// and whether its sample drawing loads, for a screenshot when a download does not show. Not
// translated on purpose: it is for the person fixing it.
function PackDetails({ figure }) {
  const [rows, setRows] = useState(null)
  const run = async () => {
    setRows([])
    const ids = (getState().offered || ALL_PACKS).filter(id => id.endsWith('-' + figure))
    const out = []
    for (const id of ids) { out.push(await diagnose(id)); setRows([...out]) }
  }
  return <Section title="Details">
    <Row icon="info" title="Check the packs" subtitle="State, where they are read from, a sample drawing" accessory="chevron" onClick={run} />
    {rows && <pre className="small dim" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'text', padding: '8px 12px', margin: 0 }}>
      {rows.length ? rows.map(r => JSON.stringify(r, null, 1)).join('\n\n') : '…'}
    </pre>}
  </Section>
}

export function AnimationQualitySheet({ close }) {
  const packs = useAnimPacks()
  const figure = useStore(s => figureOf(s.S))
  const { choice, wifiOnly } = packs.prefs
  // A pick here is a yes to downloading too (anim-packs.js needsConsent).
  const pick = c => { writePrefs({ choice: c, offer: 'accepted' }); ensureWanted(figure) }
  const retry = id => () => download(id)
  const qualities = packs.available ? offeredQualities(figure, packs) : []
  const ready = Object.entries(packs.packs).filter(([, p]) => p.state === 'ready')
  const unused = unusedPacks(figure, deviceInfo(), packs)
  const unusedBytes = unused.reduce((n, id) => n + (packs.packs[id]?.bytes || 0), 0)
  // Auto downloads as well, so its row says how much before the tap, like the sizes below it.
  const autoId = packs.available ? targetPack('auto', figure, deviceInfo(), packs) : null
  const autoLine = autoId && packs.packs[autoId]?.state !== 'ready' ? packLine(packs.packs[autoId], autoId) : null
  const taps = useRef(0)
  const [details, setDetails] = useState(false)
  const tapTitle = () => { taps.current += 1; if (taps.current >= 5) setDetails(true) }
  // The APK from GitHub or opengym.ch never gets packs: only a store delivers them (the licence,
  // lib/anim-quality.js). "Not on this device yet" read there as a wait for nothing (#863).
  const [channel, setChannel] = useState(null)
  useEffect(() => { getChannel().then(setChannel, () => {}) }, [])
  return <>
    <h3 onClick={tapTitle}>{t('Animation quality')}</h3>
    <Section footer={packs.available
      ? t('Sharper animations download once per figure. Until they’re here you see the built-in ones, so nothing ever goes blank.')
      : channel === 'sideload'
        ? t('Sharper animations come only through the app stores. This APK keeps the ones built into it.')
        : t('Sharper animations aren’t available on this device yet. The built-in ones work everywhere.')}>
      {packs.available && <Row title={choiceLabel('auto', packs, figure)} subtitle={<>{t('A good size for this screen.')}{autoLine && <><br />{autoLine}</>}</>} accessory={choice === 'auto' ? 'check' : 'none'} onClick={() => pick('auto')} />}
      <Row title={t('Still only')} subtitle={t('No animation, just the picture. Easy on battery.')} accessory={choice === 'still' ? 'check' : 'none'} onClick={() => pick('still')} />
      <Row title={choiceLabel('builtin', packs, figure)} accessory={choice === 'builtin' || (!packs.available && choice !== 'still') ? 'check' : 'none'} onClick={() => pick('builtin')} />
      {qualities.map(px => {
        const id = packId(px, figure)
        const p = packs.packs[id]
        const failed = p?.state === 'failed' || p?.state === 'needs-wifi'
        return <Row key={px} title={t('{0} px', px)} subtitle={packLine(p, id)} accessory={choice === px ? 'check' : 'none'}
          onClick={failed && choice === px ? retry(id) : () => pick(px)} />
      })}
    </Section>
    {/* iOS pauses every animated image when Settings › Accessibility › Motion › Auto-Play Animated
        Images is off, in apps too, and the app cannot tell. Discord 11-09: that was the whole bug. */}
    {platformNow() === 'ios' && choice !== 'still' &&
      <p className="small dim ios-anim-hint">{t('Animations standing still? iOS can pause them: in Settings, under Accessibility › Motion, turn on Auto-Play Animated Images.')}</p>}
    {packs.available && <Section>
      <Row icon="cloud" iconTint="var(--blue)" title={t('Download over Wi-Fi only')}>
        <Switch checked={wifiOnly} onChange={v => writePrefs({ wifiOnly: v })} />
      </Row>
    </Section>}
    {ready.length > 0 && <Section title={t('On this device')}>
      {ready.map(([id, p]) => {
        const [, px, fig] = /^anim-(\d+)-(male|female)$/.exec(id) || []
        return <Row key={id} title={t('{0} px', px) + ' · ' + (fig === 'female' ? t('Female') : t('Male'))}
          subtitle={(p.bytes > 0 ? sizeText(p.bytes) : '…') + (unused.includes(id) ? ' · ' + t('Not in use') : '')}>
          <Button size="sm" variant="danger" onClick={() => removeByHand(id, figure)}>{t('Delete')}</Button>
        </Row>
      })}
      {/* Packs of an earlier size or the other figure stay until this is tapped (#2203). */}
      {unused.length > 1 && <Row icon="trash" iconTint="var(--red)" danger title={t('Delete animations not in use')}
        subtitle={unusedBytes > 0 ? t('Frees {0}', sizeText(unusedBytes)) : undefined}
        onClick={async () => { for (const id of unused) await remove(id) }} />}
    </Section>}
    {packs.available && (packs.testflight || details) && <PackDetails figure={figure} />}
    <Button variant="ghost" className="dim" onClick={close}>{t('Done')}</Button>
  </>
}
