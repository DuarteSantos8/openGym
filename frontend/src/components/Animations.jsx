// Settings → Workout → Animation quality, and the hooks that put the chosen quality on screen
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
import { subscribe, getState, installedBases, deviceInfo, refresh, ensureWanted, writePrefs, download, remove, downloadBytes, diagnose, offeredQualities, targetPack, ALL_PACKS, offerFor, networkInfo } from '../lib/anim-packs.js'
import { Section, Row, Switch, Button, Segmented } from './ui.jsx'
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
 * Store apps (Google Play and App Store): the one-time offer of sharper animations (anim-packs.js
 * offerFor), once the app is set up and no workout is running, on Wi-Fi with room to spare. Asked
 * once: Later is an answer too, and Settings → Workout → Animation quality is where to change it
 * afterwards.
 */
export function useAnimOffer(ready) {
  const figure = useStore(s => figureOf(s.S))
  const asked = useRef(false)
  useEffect(() => {
    if (!MOBILE || !ready || asked.current) return
    let alive = true
    const t0 = setTimeout(async () => {
      try {
        const ch = await getChannel()
        if (ch !== 'play' && ch !== 'appstore') return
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
        useUI.getState().openSheet(close => <AnimOfferSheet id={id} channel={ch} close={close} />)
      } catch { /* no offer then; Settings has it */ }
    }, 4000)
    return () => { alive = false; clearTimeout(t0) }
  }, [ready, figure])
}

export function AnimOfferSheet({ id, channel = 'play', close }) {
  const storeFigure = useStore(s => figureOf(s.S))
  const update = useStore(s => s.update)
  const [fig, setFigState] = useState(() => parsePackId(id)?.figure || storeFigure)
  const setFig = f => { setFigState(f); update(s => { s.exFigure = f }) }
  const px = parsePackId(id)?.px
  const activeId = px ? packId(px, fig) : id
  const bytes = downloadBytes(activeId)
  const appStore = channel === 'appstore'
  const yes = () => { writePrefs({ offer: 'accepted' }); download(activeId); close() }
  const later = () => { writePrefs({ offer: 'later' }); close() }
  return <>
    <h3>{t('Crisper exercise demos')}</h3>
    <p className="small anim-offer-lead">{t('See every movement clearly while you train. Pick your preferred figure for a one-time Wi-Fi download.')}</p>
    <div className="anim-compare">
      <div className="anim-compare-col">
        <span className="anim-compare-tag">{t('Built-in')}</span>
        <strong className="anim-compare-px">{t('{0} px', BUILTIN_PX)}</strong>
        <span className="anim-compare-meta">{t('0 MB extra')}</span>
      </div>
      <div className="anim-compare-col hi">
        <span className="anim-compare-tag">{t('Sharper')}</span>
        <strong className="anim-compare-px">{t('{0} px', px)}</strong>
        <span className="anim-compare-meta">{bytes ? '~' + sizeText(bytes) : (appStore ? t('App Store') : t('Google Play'))}</span>
      </div>
    </div>
    <div className="anim-figure-row">
      <span className="anim-figure-lbl">{t('Figure')}</span>
      <Segmented
        className="seg-inline"
        options={[{ value: 'male', label: t('Male') }, { value: 'female', label: t('Female') }]}
        value={fig}
        onChange={setFig}
      />
    </div>
    <p className="small muted anim-offer-meta">{bytes
      ? (appStore
          ? t('~{0} · App Store · Wi-Fi only', sizeText(bytes))
          : t('~{0} · Google Play · Wi-Fi only', sizeText(bytes)))
      : (appStore
          ? t('App Store · Wi-Fi only')
          : t('Google Play · Wi-Fi only'))}</p>
    <Button variant="primary" icon="download" onClick={yes}>{bytes ? t('Download sharper demos (~{0})', sizeText(bytes)) : t('Download sharper demos')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={later}>{t('Keep built-in demos')}</Button>
    <p className="small dim anim-offer-foot">{t('Change figure, quality, or free up space anytime in Settings.')}</p>
  </>
}

// "Auto (360 px)", "Still images only", "Built in (180 px)", "720 px".
export function choiceLabel(choice, packs = getState(), figure = 'male') {
  if (choice === 'still') return t('Still images only')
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
  const update = useStore(s => s.update)
  const { choice, wifiOnly } = packs.prefs
  // A pick here is a yes to downloading on a store build too (anim-packs.js needsConsent).
  const pick = c => { writePrefs({ choice: c, offer: 'accepted' }); ensureWanted(figure) }
  const removePack = id => {
    if (targetPack(choice, figure, deviceInfo(), packs) === id) writePrefs({ choice: 'builtin' })
    return remove(id)
  }
  const retry = id => () => download(id)
  const qualities = packs.available ? offeredQualities(figure, packs) : []
  const ready = Object.entries(packs.packs).filter(([, p]) => p.state === 'ready')
  const taps = useRef(0)
  const [details, setDetails] = useState(false)
  const tapTitle = () => { taps.current += 1; if (taps.current >= 5) setDetails(true) }
  // The APK from GitHub or opengym.ch never gets packs: only a store delivers them (the licence,
  // lib/anim-quality.js). "Not on this device yet" read there as a wait for nothing (#863).
  const [channel, setChannel] = useState(null)
  useEffect(() => { getChannel().then(setChannel, () => {}) }, [])
  const ios = platformNow() === 'ios'
  return <>
    <h3 onClick={tapTitle}>{t('Animation quality')}</h3>
    <div className="card anim-setup">
      <Segmented
        options={[{ value: 'male', label: t('Male') }, { value: 'female', label: t('Female') }]}
        value={figure}
        onChange={v => update(s => { s.exFigure = v })}
      />
      {ready.length > 0 && <>
        <div className="anim-setup-sep" />
        {ready.map(([id, p]) => {
          const [, px, fig] = /^anim-(\d+)-(male|female)$/.exec(id) || []
          return <div key={id} className="anim-setup-pack">
            <div className="anim-setup-info">
              <span className="anim-setup-title">{t('{0} px', px) + ' · ' + (fig === 'female' ? t('Female') : t('Male'))}</span>
              <span className="small muted anim-setup-size">{p.bytes > 0 ? sizeText(p.bytes) : '…'}</span>
            </div>
            <Button size="sm" variant="danger" onClick={() => removePack(id)}>{t('Remove')}</Button>
          </div>
        })}
        <p className="small dim anim-setup-note">{t('Switching quality or figure automatically removes unused packs.')}</p>
      </>}
    </div>
    <Section title={t('Recommended')} footer={!packs.available
      ? (channel === 'sideload'
          ? t('Sharper animations come only through the app stores. This APK keeps the ones built into it.')
          : t('Sharper animations aren’t available on this device yet. The built-in ones work everywhere.'))
      : undefined}>
      {packs.available && <Row title={choiceLabel('auto', packs, figure)} subtitle={ios ? t('Best fit for this iPhone') : t('Best fit for this phone')} accessory={choice === 'auto' ? 'check' : 'none'} onClick={() => pick('auto')} />}
      <Row title={choiceLabel('builtin', packs, figure)} subtitle={ios ? t('Already on your iPhone') : t('Already on your phone')} accessory={choice === 'builtin' || (!packs.available && choice !== 'still') ? 'check' : 'none'} onClick={() => pick('builtin')} />
      <Row title={t('Still images only')} subtitle={t('No motion. Saves battery and space.')} accessory={choice === 'still' ? 'check' : 'none'} onClick={() => pick('still')} />
    </Section>
    {packs.available && qualities.length > 0 && <Section title={t('All sizes')}>
      {qualities.map(px => {
        const id = packId(px, figure)
        const p = packs.packs[id]
        const failed = p?.state === 'failed' || p?.state === 'needs-wifi'
        return <Row key={px} title={t('{0} px', px)} subtitle={packLine(p, id)} accessory={choice === px ? 'check' : 'none'}
          onClick={failed && choice === px ? retry(id) : () => pick(px)} />
      })}
    </Section>}
    {packs.available && <Section>
      <Row icon="cloud" iconTint="var(--blue)" title={t('Download over Wi-Fi only')}>
        <Switch checked={wifiOnly} onChange={v => writePrefs({ wifiOnly: v })} />
      </Row>
    </Section>}
    {/* iOS pauses every animated image when Settings › Accessibility › Motion › Auto-Play Animated
        Images is off, in apps too, and the app cannot tell. Discord 11-09: that was the whole bug. */}
    {ios && choice !== 'still' &&
      <p className="small dim ios-anim-hint">{t('Animations standing still? iOS can pause them: in Settings, under Accessibility › Motion, turn on Auto-Play Animated Images.')}</p>}
    {packs.available && (packs.testflight || details) && <PackDetails figure={figure} />}
    <Button variant="ghost" className="dim" onClick={close}>{t('Done')}</Button>
  </>
}
