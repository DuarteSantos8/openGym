// Mobile build only: how the Coach should run on this phone.
//
// Two modes plus a completion beat:
//   - Mode A (when Coach is off, or when changing setup): a calm 3-step wizard
//     (1) Server vs Own key vs AI app -> (2) Pick AI provider (or Magic Paste) ->
//     (3) Tailored connect screen with inline "Connected!" state and privacy summary.
//   - Celebration screen: full-screen AI glow confirming Coach is active, with one-tap
//     model switching and "Start chatting with Coach".
//   - Mode B (once active): a quiet management hub with active hero card, instant
//     model switching, Connection & key sheet, Limits sheet, unified Privacy sheet,
//     safe "Change setup" reconfiguration, and confirmed "Turn off & reset".
//
// Static-import invariant: only providers.js and categories.js come from api/coach/core/
// so nothing AI-shaped loads until the user connects or adjusts models.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { MOBILE } from '../lib/mobile.js'
import { vibrate } from '../lib/sound.js'
import { CATEGORY_TEXT } from '../lib/coach.js'
import { getApiKey, setApiKey, clearApiKey } from '../lib/coach-secrets.js'
import { coachLimits, clampCoachLimit, COACH_LIMITS } from '../lib/coach-device.js'
import { HTTP_PROVIDERS, HTTP_PROVIDER_IDS, baseUrlFor, validateBaseUrl, phoneMayCall, providerOfKey, priceTier } from '../../../api/coach/core/providers.js'
import { DATA_CATEGORIES } from '../../../api/coach/core/categories.js'
import { ConnectSheet } from './MobileOnboarding.jsx'
import { AiConsentSection } from '../components/CoachConsentSheet.jsx'
import Icon from '../components/Icon.jsx'
import { Section, Row, Button, TextField, SearchField } from '../components/ui.jsx'

// Literal t() calls so check-source-strings sees every line.
const STEPS = () => [t('Loading the exercise catalogue…'), t('Checking the endpoint…'), t('Ready')]

const CARDS = [
  { id: 'gemini', provider: 'gemini', icon: 'star', tint: 'var(--blue)', badge: () => t('Free tier'), line: () => t('Fast, with a free tier') },
  { id: 'openrouter', provider: 'openrouter', icon: 'sparkles', tint: 'var(--indigo)', line: () => t('Many AIs, one sign-in') },
  { id: 'anthropic', provider: 'anthropic', icon: 'bolt', tint: 'var(--orange)', line: () => t('Claude models') },
  { id: 'openai', provider: 'openai', icon: 'globe', tint: 'var(--green)', line: () => t('GPT models') },
  { id: 'local', provider: 'compatible', icon: 'house', tint: 'var(--teal)', wide: true, title: () => t('On my home Wi-Fi'), line: () => t('Ollama, LM Studio or llama.cpp') }
]

const TIER = { free: () => t('free'), low: () => '$', mid: () => '$$', high: () => '$$$' }
const tierOf = (m, prices) => { const k = priceTier(m, prices && prices[m]); return k ? TIER[k]() : '' }

const CATEGORY_ICON = {
  plan: { icon: 'calendar', tint: 'var(--indigo)' },
  training: { icon: 'dumbbell', tint: 'var(--green)' },
  bodyweight: { icon: 'scale', tint: 'var(--teal)' },
  profile: { icon: 'person', tint: 'var(--blue)' },
  prefs: { icon: 'gear', tint: 'var(--orange)' },
}

const isCleartext = url => /^http:\/\//i.test(String(url || '').trim())
const cleartextRefused = () => t('Plain http:// only works for an address on your home network, like 192.168.x.x, a .local name or a Tailscale 100.x address. Anything on the internet needs https://.')
const hostOf = url => { try { return new URL(url).host } catch { return '' } }
const cardFor = id => (id === 'compatible' ? 'local' : CARDS.some(c => c.id === id) ? id : null)
const secondaryProviderIds = () => HTTP_PROVIDER_IDS.filter(id => !CARDS.some(c => c.provider === id && c.id !== 'local'))
const originOf = e => {
  const r = e?.currentTarget?.getBoundingClientRect?.()
  return r && r.width ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
}
const CELEBRATION_MOTES = [
  { ang: '-145deg', dist: '96px', delay: '620ms' },
  { ang: '-98deg', dist: '108px', delay: '720ms' },
  { ang: '-46deg', dist: '92px', delay: '670ms' },
  { ang: '-8deg', dist: '104px', delay: '790ms' },
  { ang: '36deg', dist: '98px', delay: '700ms' },
  { ang: '88deg', dist: '90px', delay: '840ms' },
  { ang: '142deg', dist: '102px', delay: '760ms' },
  { ang: '176deg', dist: '86px', delay: '900ms' },
]

export default function CoachSetup() {
  const nav = useNavigate()
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const coachLocal = useStore(s => s.coachLocal)
  const setCoachLocal = useStore(s => s.setCoachLocal)
  const refreshConfig = useStore(s => s.refreshConfig)
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)

  const [reconfiguring, setReconfiguring] = useState(false)
  const [wizStep, setWizStep] = useState(1) // 1: path, 2: provider, 3: connect
  const [celebrating, setCelebrating] = useState(null)

  const [provider, setProvider] = useState(coachLocal?.provider || 'gemini')
  const [card, setCard] = useState(cardFor(coachLocal?.provider || 'gemini'))
  const [bases, setBases] = useState(() => coachLocal?.provider ? { [coachLocal.provider]: coachLocal.baseUrl } : {})
  const baseUrl = bases[provider] || ''
  const setBaseUrl = value => setBases(previous => ({ ...previous, [provider]: value }))
  const [model, setModel] = useState(coachLocal?.model || '')
  const [key, setKey] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [models, setModels] = useState(null)
  const [prices, setPrices] = useState(null)
  const [found, setFound] = useState(null) // null idle, [] none, [...] servers
  const [orSession, setOrSession] = useState(null)
  const [orCode, setOrCode] = useState('')
  const [testStep, setTestStep] = useState(-1) // -1 idle, 0..2 running/done
  const [busy, setBusy] = useState(false)
  const [switching, setSwitching] = useState(false)
  const hapticTimer = useRef(null)
  const celTitle = useRef(null)
  // Model-switch results are dropped when the screen is gone or the saved connection moved on.
  const alive = useRef(true)
  const live = useRef(coachLocal)
  live.current = coachLocal

  useEffect(() => { if (!MOBILE) nav('/settings', { replace: true }) }, [])
  useEffect(() => { getApiKey().then(k => setHasKey(!!k)) }, [])
  useEffect(() => { if (user) refreshConfig() }, [user])
  useEffect(() => () => clearTimeout(hapticTimer.current), [])
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { if (celebrating) celTitle.current?.focus() }, [celebrating])

  const triggerUnlockHaptics = () => {
    vibrate(14)
    clearTimeout(hapticTimer.current)
    hapticTimer.current = setTimeout(() => vibrate([18, 55, 34]), 620)
  }

  const isConfigured = coachLocal?.mode === 'server' || coachLocal?.mode === 'byok'
  const meta = HTTP_PROVIDERS[provider] || {}
  const host = hostOf(baseUrlFor(provider, { providerOptions: { [provider]: { baseUrl } } }))
  const serverHasCoach = !!(user && config?.coach?.enabled)
  const activeProvider = coachLocal?.mode === 'byok' ? HTTP_PROVIDERS[coachLocal.provider] : null
  const activeModel = coachLocal?.mode === 'byok' ? (coachLocal.model || activeProvider?.defaultModel || t('Default')) : ''
  const activeHost = coachLocal?.mode === 'byok'
    ? hostOf(baseUrlFor(coachLocal.provider, { providerOptions: { [coachLocal.provider]: { baseUrl: coachLocal.baseUrl || '' } } }))
    : ''
  const limits = coachLimits(coachLocal)

  const selectProvider = next => {
    setProvider(next)
    setBases(b => ({ ...b, [next]: coachLocal?.provider === next ? (coachLocal?.baseUrl || '') : '' }))
    setModels(null)
    setPrices(null)
    setTestStep(-1)
    setFound(null)
    setOrSession(null)
    setOrCode('')
    setModel(coachLocal?.provider === next ? (coachLocal?.model || '') : '')
  }

  const openModelSheet = (list, priceMap, selected, pMeta, onPick) => {
    openSheet(close => <ModelPickerSheet models={list} prices={priceMap} selected={selected} providerMeta={pMeta} onPick={onPick} close={close} />)
  }

  const useServer = async e => {
    const origin = originOf(e)
    if (!user) return openSheet(close => <ConnectSheet close={close} />)
    if (!serverHasCoach) {
      toast(t('Not enabled on your server. Ask its admin, or use another option below.'))
      return
    }
    setBusy(true)
    try {
      await setCoachLocal({ mode: 'server' })
      triggerUnlockHaptics()
      setCelebrating({ mode: 'server', providerLabel: t('openGym server'), model: t('Managed by your server'), baseUrl: null, origin })
    } catch (e) {
      toast(e?.message || t('Could not connect'))
    } finally { setBusy(false) }
  }

  // Lazy load Coach runtime + verify key/URL + list available models.
  const prepare = async (typed, opts = {}) => {
    const fresh = typeof typed === 'string' ? typed : key
    const p = opts.provider || provider
    const pMeta = HTTP_PROVIDERS[p] || {}
    const pBase = opts.baseUrl !== undefined ? opts.baseUrl : (opts.provider && opts.provider !== provider ? '' : baseUrl)
    const v = validateBaseUrl(pMeta.baseUrl || pMeta.regionalBases ? pBase : '')
    if (!v.ok) { toast(v.error); return null }
    if (pMeta.baseUrl && !pMeta.defaultBase && !v.value) { toast(t('Enter the endpoint URL')); return null }
    if (v.value && !phoneMayCall(v.value)) { toast(cleartextRefused()); return null }

    setBusy(true)
    setTestStep(0)
    try {
      const k = fresh.trim() || await getApiKey()
      if (!pMeta.keyOptional && !k) { setTestStep(-1); toast(t('Enter your API key')); return null }
      const local = await import('../lib/coach-local.js')
      setTestStep(1)
      const r = await local.localModels({ provider: p, baseUrl: v.value }, k)
      if (!r.ok) { setTestStep(-1); toast(t('Could not reach the provider: {0}', r.error)); return null }
      setModels(r.models)
      setPrices(r.prices || null)
      setTestStep(2)

      const curModel = opts.model !== undefined ? opts.model : model
      let nextModel = curModel && r.models.includes(curModel) ? curModel : ''
      if (!nextModel && pMeta.defaultModel && r.models.includes(pMeta.defaultModel)) nextModel = pMeta.defaultModel
      if (!nextModel && r.models.length) nextModel = r.models[0]
      if (nextModel !== model || opts.model !== undefined) setModel(nextModel)

      return { models: r.models, prices: r.prices || null, model: nextModel, baseUrl: v.value, provider: p, meta: pMeta }
    } catch (e) {
      setTestStep(-1)
      toast(e?.message || t('Could not connect'))
      return null
    } finally { setBusy(false) }
  }

  const save = async e => {
    const origin = originOf(e)
    const v = validateBaseUrl(meta.baseUrl || meta.regionalBases ? baseUrl : '')
    if (!v.ok) return toast(v.error)
    if (meta.baseUrl && !meta.defaultBase && !v.value) return toast(t('Enter the endpoint URL'))
    const chosen = model || meta.defaultModel || (models && models[0])
    if (!chosen) return toast(t('Pick a model'))
    if (v.value && !phoneMayCall(v.value)) return toast(cleartextRefused())
    setBusy(true)
    try {
      // Save mode & model first, then write the secret to platform storage (#42).
      await setCoachLocal({ mode: 'byok', provider, model: chosen, baseUrl: v.value })
      if (key.trim()) { await setApiKey(key.trim()); setHasKey(true); setKey('') }
      triggerUnlockHaptics()
      setCelebrating({ mode: 'byok', provider, providerLabel: meta.label, model: chosen, baseUrl: v.value, origin })
    } catch (e) {
      toast(e?.message || t('Could not connect'))
    } finally { setBusy(false) }
  }

  const onKey = v => {
    const before = key
    setKey(v)
    const other = providerOfKey(v)
    // A regional preset is an explicit destination. A key prefix alone cannot override it.
    if (!meta.regionalBases && other && other !== provider && HTTP_PROVIDERS[other]) {
      selectProvider(other)
      setCard(cardFor(other))
      setKey(v)
      toast(t('Detected {0} key', HTTP_PROVIDERS[other].label))
      if (v.trim().length >= 30 && !busy) prepare(v, { provider: other, baseUrl: '', model: '' })
      return
    }
    if (other === provider && v.trim().length >= 30 && v.length - before.length > 20 && !busy) prepare(v)
  }

  const pasteKey = async () => {
    let v = ''
    try { v = (await navigator.clipboard?.readText?.()) || '' } catch { /* permission refused */ }
    if (!v.trim()) return toast(t('Nothing to paste. Copy the key first, then try again.'))
    onKey(v.trim())
  }

  const magicPaste = async () => {
    let v = ''
    try { v = (await navigator.clipboard?.readText?.()) || '' } catch { /* permission refused */ }
    const trimmed = v.trim()
    if (!trimmed) return toast(t('Nothing to paste. Copy the key first, then try again.'))
    const detected = providerOfKey(trimmed)
    if (!detected || !HTTP_PROVIDERS[detected]) {
      toast(t('Could not match that key. Pick a provider below, then paste it there.'))
      return
    }
    selectProvider(detected)
    setCard(cardFor(detected))
    setKey(trimmed)
    setWizStep(3)
    toast(t('Detected {0} key', HTTP_PROVIDERS[detected].label))
    await prepare(trimmed, { provider: detected, baseUrl: '', model: '' })
  }

  const pickCard = c => {
    selectProvider(c.provider)
    setCard(c.id)
    setWizStep(3)
  }

  const pickSecondaryProvider = id => {
    selectProvider(id)
    setCard(id === 'compatible' ? 'compatible' : null)
    setWizStep(3)
  }

  // OpenRouter PKCE flow
  const gotOpenRouterKey = async k => {
    // Only a draft until Save: Cancel in Change setup must not replace the active provider's key.
    setKey(k); setOrSession(null); setOrCode('')
    toast(t('Signed in with OpenRouter'))
    await prepare(k)
  }
  const signInOpenRouter = async () => {
    setBusy(true)
    const m = await import('../lib/openrouter-signin.js')
    const sess = await m.phoneSession()
    setOrSession(sess)
    try { await gotOpenRouterKey(await m.phoneSignIn({ session: sess })) }
    catch (e) { if (e?.code !== 'cancelled') toast(t('The OpenRouter sign-in did not work: {0}', e.message)) }
    finally { setBusy(false) }
  }
  const redeemOpenRouter = async () => {
    if (!orSession) return
    setBusy(true)
    try { await gotOpenRouterKey(await orSession.redeem(orCode)) }
    catch (e) { toast(e?.code === 'nocode' ? t('That doesn’t look like a code from OpenRouter.') : t('The OpenRouter sign-in did not work: {0}', e.message)) }
    finally { setBusy(false) }
  }
  const pasteInstead = async () => {
    const sess = orSession || await (await import('../lib/openrouter-signin.js')).phoneSession()
    setOrSession(sess)
    window.open(sess.headlessUrl, '_blank', 'noopener')
  }

  // Home Wi-Fi server discovery
  const findLocal = async () => {
    setBusy(true); setFound(null)
    try {
      const { candidatesFor, discoverLocal } = await import('../../../api/coach/core/local-discovery.js')
      const { loadRemote } = await import('../lib/remote.js')
      const remote = await loadRemote().catch(() => null)
      const hosts = [hostOf(remote?.url || '').replace(/:\d+$/, ''), 'localhost', 'ollama.local', 'lmstudio.local'].filter(Boolean)
      const local = await import('../lib/coach-local.js')
      setFound(await discoverLocal(candidatesFor(hosts), { fetch: local.guardedFetch }))
    } catch { setFound([]) }
    finally { setBusy(false) }
  }
  const useFound = f => {
    setBaseUrl(f.base)
    setModels(f.models)
    setPrices(null)
    setTestStep(2)
    if (f.models[0]) setModel(f.models[0])
  }

  const turnOff = async close => {
    await clearApiKey()
    setHasKey(false)
    await setCoachLocal({ mode: 'off' })
    const local = await import('../lib/coach-local.js').catch(() => null)
    if (local) await local.localForget()
    if (close) close()
    setReconfiguring(false)
    setCelebrating(null)
    toast(t('The Coach is off'))
  }

  // Mode B Hub actions
  const openPrivacySheet = ({ includeConsent = false, targetHost, targetLabel, targetMode } = {}) => {
    openSheet(close => (
      <PrivacySheet
        includeConsent={includeConsent}
        providerLabel={targetLabel || activeProvider?.label || meta.label}
        host={targetHost ?? activeHost ?? host}
        mode={targetMode || coachLocal?.mode}
        close={close}
      />
    ))
  }

  const openConnectionSheet = () => {
    openSheet(close => (
      <ConnectionKeySheet
        coachLocal={coachLocal}
        hasKey={hasKey}
        setCoachLocal={setCoachLocal}
        onKeySaved={() => setHasKey(true)}
        toast={toast}
        close={close}
      />
    ))
  }

  const openLimitsSheet = () => {
    openSheet(close => (
      <LimitsSheet
        initialLimits={coachLimits(coachLocal)}
        onSave={next => setCoachLocal({ limits: next })}
        close={close}
      />
    ))
  }

  const openTurnOffConfirm = () => {
    openSheet(close => (
      <TurnOffConfirmSheet
        mode={coachLocal?.mode}
        onConfirm={() => turnOff(close)}
        close={close}
      />
    ))
  }

  const changeModel = async () => {
    const p = coachLocal?.provider || provider
    const b = coachLocal?.baseUrl || ''
    const m = coachLocal?.model || ''
    setSwitching(true)
    try {
      const res = await prepare('', { provider: p, baseUrl: b, model: m })
      // Still the same saved connection, on this screen? Otherwise a late result would undo a newer choice.
      const current = () => alive.current && live.current?.mode === 'byok' && (live.current.provider || p) === p && (live.current.baseUrl || '') === b
      if (!current()) return
      if (!res) {
        openConnectionSheet()
        return
      }
      openModelSheet(res.models, res.prices, res.model, res.meta, async picked => {
        if (!current()) return
        setModel(picked)
        try {
          await setCoachLocal({ model: picked })
          toast(t('Switched to {0}.', picked))
        } catch (e) {
          toast(e?.message || t('Could not connect'))
        }
      })
    } finally { setSwitching(false) }
  }

  const startReconfigure = () => {
    setReconfiguring(true)
    setWizStep(1)
    setKey('')
    setModels(null)
    setTestStep(-1)
  }

  // Mode B: Dedicated Configured Hub
  if (isConfigured && !reconfiguring && !celebrating) {
    const isServer = coachLocal.mode === 'server'
    const dailyLabel = limits.daily ? String(limits.daily) : t('Unlimited')
    return (
      <div className="narrow">
        <div className="hdr">
          <button className="iconbtn" data-back="/settings" onClick={() => nav('/settings')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
          <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('AI Coach')}</h1></div>
        </div>

        <div className="cs-hub-hero">
          <div className="cs-hub-top">
            <span className="cs-hub-state">
              <span className="cs-hub-dot" aria-hidden="true" />
              {isServer ? t('Active · Server') : t('Active · On phone')}
            </span>
            <span className="cs-hub-prov">{isServer ? t('openGym server') : (activeProvider?.label || coachLocal.provider)}</span>
          </div>
          <div className="cs-hub-model" translate={isServer ? undefined : 'no'}>
            {isServer ? t('Managed by your server') : activeModel}
          </div>
          <div className="cs-hub-sub">
            {isServer
              ? t('Connected to {0}', t('openGym server'))
              : (activeHost ? t('Connected to {0}', activeHost) : t('Your key stays safely on this phone.'))}
          </div>
          <div className="cs-hub-act">
            {!isServer && (
              <Button size="sm" variant="primary" icon="swap" disabled={busy || switching} onClick={changeModel}>
                {switching ? t('Loading…') : t('Change model')}
              </Button>
            )}
            <Button size="sm" variant="tinted" icon="chat" onClick={() => nav('/coach')}>
              {t('Open Coach')}
            </Button>
          </div>
        </div>

        <Section title={t('Settings')}>
          {!isServer && (
            <Row
              icon="key"
              iconTint="var(--orange)"
              title={t('Connection & key')}
              subtitle={(activeProvider?.label || coachLocal.provider) + (activeHost ? ' · ' + activeHost : '')}
              accessory="chevron"
              onClick={openConnectionSheet}
            />
          )}
          {!isServer && (
            <Row
              icon="slider"
              iconTint="var(--blue)"
              title={t('Limits')}
              subtitle={t('{0} daily · {1} tokens', dailyLabel, limits.maxOutputTokens)}
              accessory="chevron"
              onClick={openLimitsSheet}
            />
          )}
          <Row
            icon="shield"
            iconTint="var(--acc)"
            title={t('Privacy & data sharing')}
            subtitle={t('See what leaves this phone and manage consent')}
            accessory="chevron"
            onClick={() => openPrivacySheet({ includeConsent: true })}
          />
        </Section>

        <Section title={t('Setup')}>
          <Row
            icon="reset"
            iconTint="var(--indigo)"
            title={t('Change setup')}
            subtitle={t('Switch provider, server, or AI app plan')}
            accessory="chevron"
            onClick={startReconfigure}
          />
          <Row
            icon="signOut"
            iconTint="var(--red)"
            title={isServer ? t('Turn off on this phone') : t('Turn off & reset')}
            subtitle={isServer ? t('Disconnects server Coach on this phone') : t('Removes saved key and turns Coach off')}
            danger
            onClick={openTurnOffConfirm}
          />
        </Section>
      </div>
    )
  }

  // Mode A: Guided 3-Step Setup Wizard
  const stepBack = () => {
    if (wizStep > 1) return setWizStep(s => s - 1)
    if (reconfiguring) return setReconfiguring(false)
    nav('/settings')
  }

  const serverSubtitle = user
    ? (serverHasCoach
        ? t('Connected to {0}', t('openGym server'))
        : (config == null ? t('Checking your server…') : t('Not enabled on your server. Ask its admin, or use another option below.')))
    : t('Pair with your self-hosted server to use its AI.')

  const serverBadge = user
    ? (serverHasCoach ? { text: t('Ready'), ok: true } : config == null ? { text: t('Checking…') } : { text: t('Off on server') })
    : { text: t('Pair server') }

  const canSwitchCelebration = !!(celebrating && celebrating.mode === 'byok' && Array.isArray(models) && models.length > 1)
  const originStyle = celebrating ? {
    '--ox': celebrating.origin ? `${celebrating.origin.x}px` : '50%',
    '--oy': celebrating.origin ? `${celebrating.origin.y}px` : '78%',
  } : undefined

  return (
    <>
      <div className={'narrow' + (celebrating ? ' cs-recede' : '')} aria-hidden={!!celebrating} inert={!!celebrating}>
      <div className="hdr">
        <button className="iconbtn" data-back={wizStep === 1 && !reconfiguring ? '/settings' : undefined} onClick={stepBack} aria-label={t('Back')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>
            {wizStep === 1 && t('How should the Coach run?')}
            {wizStep === 2 && t('Pick your AI')}
            {wizStep === 3 && (card === 'local' ? t('Connect on home Wi-Fi') : t('Connect {0}', meta.label || ''))}
          </h1>
        </div>
        {reconfiguring && (
          <Button size="xs" variant="ghost" onClick={() => setReconfiguring(false)}>{t('Cancel')}</Button>
        )}
      </div>

      <div className="csw-prog" aria-label={t('Step {0} of 3', wizStep)}>
        <div className="csw-segs" aria-hidden="true">
          {[1, 2, 3].map(n => (
            <span key={n} className={'csw-seg' + (n < wizStep ? ' done' : n === wizStep ? ' on' : '')} />
          ))}
        </div>
        <span className="csw-step-lbl">{t('Step {0} of 3', wizStep)}</span>
      </div>

      {wizStep === 1 && (
        <div key="step1" className="csw-stage">
          <p className="csw-lead">{t('Pick where your AI runs. Custom Coach voice lines work with every option.')}</p>
          <div className="csw-paths">
            <button type="button" className={'csw-path' + (coachLocal?.mode === 'server' ? ' on' : '')} disabled={busy} onClick={useServer}>
              <span className="csw-path-i" style={{ color: 'var(--indigo)' }} aria-hidden="true"><Icon name="rocket" /></span>
              <span className="csw-path-b">
                <span className="csw-path-top">
                  <span className="csw-path-t">{t('My openGym server')}</span>
                  <span className={'csw-badge' + (serverBadge.ok ? ' ok' : '')}>{serverBadge.text}</span>
                </span>
                <span className="csw-path-s">{serverSubtitle}</span>
              </span>
              <span className="csw-path-ch" aria-hidden="true"><Icon name="chevronRight" /></span>
            </button>

            <button type="button" className={'csw-path' + (coachLocal?.mode === 'byok' ? ' on' : '')} disabled={busy} onClick={() => setWizStep(2)}>
              <span className="csw-path-i" style={{ color: 'var(--orange)' }} aria-hidden="true"><Icon name="key" /></span>
              <span className="csw-path-b">
                <span className="csw-path-top">
                  <span className="csw-path-t">{t('Bring my own AI key')}</span>
                  <span className="csw-badge acc">{t('Private')}</span>
                </span>
                <span className="csw-path-s">{t('Connect Gemini, OpenRouter, Claude, ChatGPT or Ollama on your Wi-Fi.')}</span>
              </span>
              <span className="csw-path-ch" aria-hidden="true"><Icon name="chevronRight" /></span>
            </button>

            <button type="button" className="csw-path" disabled={busy} onClick={() => nav('/assistants')}>
              <span className="csw-path-i" style={{ color: 'var(--blue)' }} aria-hidden="true"><Icon name="chat" /></span>
              <span className="csw-path-b">
                <span className="csw-path-top">
                  <span className="csw-path-t">{t('Use your AI app')}</span>
                  <span className="csw-badge">{t('No key needed')}</span>
                </span>
                <span className="csw-path-s">{t('Use your Claude, ChatGPT or Gemini plan with openGym’s connector.')}</span>
              </span>
              <span className="csw-path-ch" aria-hidden="true"><Icon name="chevronRight" /></span>
            </button>
          </div>
        </div>
      )}

      {wizStep === 2 && (
        <div key="step2" className="csw-stage">
          <p className="csw-lead">{t('Choose an AI service, or paste a key and we will detect it for you.')}</p>

          <div className="csw-paste">
            <span className="csw-paste-i" aria-hidden="true"><Icon name="clipboard" /></span>
            <span className="csw-paste-b">
              <b>{t('Already have a key?')}</b>
              <span>{t('Detects Gemini, Claude, OpenAI or OpenRouter')}</span>
            </span>
            <button type="button" className="csw-paste-btn" disabled={busy} onClick={magicPaste}>{t('Paste')}</button>
          </div>

          <div className="cs-cards">
            {CARDS.map(c => (
              <button
                key={c.id}
                type="button"
                className={'cs-card' + (c.wide ? ' wide' : '') + (card === c.id ? ' on' : '')}
                disabled={busy}
                aria-pressed={card === c.id}
                onClick={() => pickCard(c)}
              >
                {c.wide ? (
                  <>
                    <span className="cs-card-i" style={{ color: c.tint }} aria-hidden="true"><Icon name={c.icon} /></span>
                    <span className="cs-card-b">
                      <span className="cs-card-t">{c.title()}</span>
                      <span className="cs-card-s">{c.line()}</span>
                    </span>
                    <span className="csw-path-ch" aria-hidden="true"><Icon name="chevronRight" /></span>
                  </>
                ) : (
                  <>
                    <div className="cs-card-top">
                      <span className="cs-card-i" style={{ color: c.tint }} aria-hidden="true"><Icon name={c.icon} /></span>
                      {c.badge && <span className="csw-badge ok">{c.badge()}</span>}
                    </div>
                    <span className="cs-card-b">
                      <span className="cs-card-t">{HTTP_PROVIDERS[c.provider].label}</span>
                      <span className="cs-card-s">{c.line()}</span>
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="csw-more-row"
            disabled={busy}
            onClick={() => openSheet(close => (
              <MoreProvidersSheet
                selected={!card ? provider : (card === 'compatible' ? 'compatible' : null)}
                onPick={id => { pickSecondaryProvider(id); close() }}
                close={close}
              />
            ))}
          >
            <span>
              <b>{t('More providers')}</b>
              <span>{t('MiniMax or custom OpenAI-compatible URL')}</span>
            </span>
            <span className="csw-path-ch" aria-hidden="true"><Icon name="chevronRight" /></span>
          </button>
        </div>
      )}

      {wizStep === 3 && (
        <div key="step3" className="csw-stage">
          <div className="csw-prov-bar">
            <span className="csw-prov-bar-l">
              <span className="csw-badge acc">{card === 'local' ? t('Home Wi-Fi') : (meta.label || provider)}</span>
              {host && <span className="muted small" translate="no">{host}</span>}
            </span>
            <button type="button" className="csw-link-btn" onClick={() => setWizStep(2)}>{t('Change')}</button>
          </div>

          {card === 'local' && (
            <Section title={t('Find on your network')} footer={t('Looks for Ollama, LM Studio and llama.cpp on your server or home Wi-Fi.')}>
              <Row
                icon="magnifier"
                iconTint="var(--teal)"
                title={busy && testStep < 0 ? t('Scanning…') : t('Scan home network')}
                accessory="chevron"
                onClick={busy ? undefined : findLocal}
              />
              {found && !found.length && (
                <div className="muted small" style={{ padding: '4px 12px 10px' }}>
                  {t('Nothing answered. Enter your server address below, like http://192.168.1.20:11434.')}
                </div>
              )}
              {(found || []).map(f => (
                <Row
                  key={f.base}
                  icon="check"
                  iconTint="var(--green)"
                  title={f.kind}
                  subtitle={f.base + ' · ' + tn('{0} model', '{0} models', f.models.length)}
                  accessory="chevron"
                  onClick={() => useFound(f)}
                />
              ))}
            </Section>
          )}

          {meta.regionalBases && (
            <Section title={t('Endpoint')}>
              <div className="row" style={{ flexWrap: 'wrap', gap: 7, padding: '8px 12px' }}>
                {[meta.defaultBase, ...meta.regionalBases].map(url => (
                  <button key={url} type="button" className={'chip' + (url === (baseUrl || meta.defaultBase) ? ' on' : '')}
                    aria-pressed={url === (baseUrl || meta.defaultBase)} disabled={busy} onClick={() => {
                      setBaseUrl(url === meta.defaultBase ? '' : url); setModels(null); setPrices(null); setTestStep(-1)
                    }}>{hostOf(url)}</button>
                ))}
              </div>
            </Section>
          )}

          {meta.baseUrl && (
            <Section
              title={t('Endpoint')}
              footer={isCleartext(baseUrl) && !phoneMayCall(baseUrl)
                ? <span style={{ color: 'var(--red)' }}>{cleartextRefused()}</span>
                : t('Plain http only on your home network')}
            >
              <div style={{ padding: '8px 12px' }}>
                <TextField
                  value={baseUrl}
                  placeholder="https://ollama.example.com"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  onChange={e => { setBaseUrl(e.target.value); if (testStep === 2) { setModels(null); setTestStep(-1) } }}
                />
              </div>
            </Section>
          )}

          {meta.signIn === 'pkce' && (
            <Section title={t('Sign in')} footer={t('Creates a key just for this phone using your OpenRouter balance. Revoke it there anytime.')}>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', padding: '8px 12px' }}>
                <Button variant="primary" icon="person" disabled={busy} onClick={signInOpenRouter}>{t('Sign in with OpenRouter')}</Button>
                <Button variant="tinted" disabled={busy} onClick={pasteInstead}>{t('Paste a code instead')}</Button>
              </div>
              {orSession && (
                <div className="row" style={{ gap: 8, padding: '0 12px 10px' }}>
                  <div style={{ flex: 1 }}>
                    <TextField value={orCode} placeholder={t('Code from OpenRouter')} autoCapitalize="none" autoCorrect="off" onChange={e => setOrCode(e.target.value)} />
                  </div>
                  <Button disabled={busy || !orCode.trim()} onClick={redeemOpenRouter}>{t('Use code')}</Button>
                </div>
              )}
            </Section>
          )}

          {provider === 'anthropic' && (
            <button type="button" className="csw-tip" style={{ width: '100%', font: 'inherit', textAlign: 'start', cursor: 'pointer' }} onClick={() => window.open('https://platform.claude.com/settings/keys', '_blank', 'noopener')}>
              <Icon name="lightbulb" />
              <div>
                <b>{t('Have Claude Max? Use your monthly API credits')}</b>
                <span>{t('Works with Max, Ultra and Team. Link Console under Billing on claude.ai.')}</span>
              </div>
            </button>
          )}

          <Section
            title={meta.signIn === 'pkce' ? t('Or paste a key') : t('API key')}
            footer={meta.keyOptional
              ? t('Optional for Ollama or LM Studio on your network.')
              : t('Saved safely on this phone. Only sent to the AI provider.')}
          >
            <div style={{ padding: '8px 12px' }}>
              <TextField
                value={key}
                type="password"
                placeholder={hasKey && coachLocal?.provider === provider ? '••••••••  ' + t('(saved)') : (meta.keyPlaceholder || 'sk-…')}
                autoCapitalize="none"
                autoCorrect="off"
                onChange={e => { if (testStep === 2) { setModels(null); setTestStep(-1) } onKey(e.target.value) }}
              />
            </div>
            {provider === 'gemini' && (
              <ol className="cs-steps">
                <li>{t('Open Google AI Studio and sign in.')}</li>
                <li>{t('Tap Create API key and copy it.')}</li>
                <li>{t('Come back and paste it here. We test it automatically.')}</li>
              </ol>
            )}
            <Row icon="clipboard" iconTint="var(--acc)" title={t('Paste key from clipboard')} accessory="none" onClick={busy ? undefined : pasteKey} />
            {meta.keyUrl && (
              <Row
                icon="link"
                iconTint="var(--grey)"
                title={provider === 'gemini' ? t('Open Google AI Studio') : t('Get a key from {0}', meta.label)}
                subtitle={hostOf(meta.keyUrl)}
                accessory="chevron"
                onClick={() => window.open(meta.keyUrl, '_blank', 'noopener')}
              />
            )}
          </Section>

          {testStep >= 0 && testStep < 2 && (
            <div className="card" style={{ marginBottom: 12 }}>
              {STEPS().map((s, i) => (
                <div key={s} className="row" style={{ gap: 8, padding: '3px 0', opacity: i > testStep ? .4 : 1 }}>
                  <span style={{ color: i < testStep ? 'var(--green)' : i === testStep ? 'var(--acc)' : 'var(--dim)' }}>
                    <Icon name={i < testStep ? 'check' : 'hourglass'} />
                  </span>
                  <span className="small">{s}</span>
                </div>
              ))}
            </div>
          )}

          {models && testStep === 2 && (
            <div className="csw-ready" role="status">
              <span className="csw-ready-i" aria-hidden="true"><Icon name="checkCircle" /></span>
              <span className="csw-ready-b">
                <b>{tn('Connected · {0} model ready', 'Connected · {0} models ready', models.length)}</b>
                <span className="csw-ready-m" translate="no">{model || t('Pick a model')}</span>
              </span>
              <button
                type="button"
                className="csw-ready-ch"
                onClick={() => openModelSheet(models, prices, model, meta, picked => setModel(picked))}
              >
                {t('Change')}
              </button>
            </div>
          )}

          <button
            type="button"
            className="csw-priv-row"
            onClick={() => openPrivacySheet({ includeConsent: false, targetHost: host, targetLabel: meta.label, targetMode: 'byok' })}
          >
            <span className="csw-priv-row-l">
              <Icon name="shield" />
              <span>{t('What goes to {0}: 5 data types', host || meta.label || t('this AI'))}</span>
            </span>
            <span className="csw-priv-row-r">
              {t('View')}
              <Icon name="chevronRight" />
            </span>
          </button>

          <div className="csw-actions">
            {!models || testStep !== 2
              ? <Button variant="primary" icon="sparkles" disabled={busy} onClick={() => prepare()}>{busy ? t('Connecting…') : t('Test & connect')}</Button>
              : <Button variant="primary" icon="check" disabled={busy} onClick={save}>{reconfiguring ? t('Save & switch') : t('Start using Coach')}</Button>}
            {models && testStep === 2 && (
              <div className="csw-sublink">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => prepare()}>{t('Test connection again')}</Button>
              </div>
            )}
          </div>
        </div>
      )}
      </div>

      {celebrating && (
        <>
          <div className="cs-cel-wave" style={originStyle} aria-hidden="true" />
          <div className="cs-cel" style={originStyle}>
            <div className="cs-cel-rim" aria-hidden="true" />
            <div className="cs-cel-inner" aria-hidden="true" />
            <div className="cs-cel-flash" aria-hidden="true" />
            <div className="cs-cel-aura" aria-hidden="true" />
            <div className="cs-cel-body">
              <div className="cs-cel-orb" aria-hidden="true">
                <div className="cs-cel-ripple1" />
                <div className="cs-cel-ripple2" />
                <div className="cs-cel-motes">
                  {CELEBRATION_MOTES.map((m, i) => (
                    <span
                      key={i}
                      className="cs-cel-mote"
                      style={{ '--ang': m.ang, '--dist': m.dist, '--delay': m.delay }}
                    />
                  ))}
                </div>
                <div className="cs-cel-ring2" />
                <div className="cs-cel-ring1" />
                <div className="cs-cel-core">
                  <div className="cs-cel-core-in"><Icon name="sparkles" /></div>
                </div>
              </div>
              <div className="cs-cel-eyebrow">{t('All set')}</div>
              <h1 className="cs-cel-title" ref={celTitle} tabIndex={-1}>{t('AI Coach is enabled')}</h1>
              <p className="cs-cel-sub">
                {celebrating.mode === 'server'
                  ? t('Connected to {0}', t('openGym server'))
                  : t('Connected to {0}', celebrating.providerLabel)}
              </p>
              <div className="cs-cel-pill">
                <span className="cs-cel-pill-m" translate="no">{celebrating.model || celebrating.providerLabel}</span>
                {canSwitchCelebration && (
                  <button
                    type="button"
                    className="cs-cel-pill-sw"
                    onClick={() => openModelSheet(models, prices, celebrating.model, HTTP_PROVIDERS[celebrating.provider], async picked => {
                      await setCoachLocal({
                        mode: 'byok',
                        provider: celebrating.provider,
                        model: picked,
                        baseUrl: celebrating.baseUrl
                      })
                      setCelebrating(c => ({ ...c, model: picked }))
                      toast(t('Switched to {0}.', picked))
                    })}
                  >
                    {t('Switch')}
                  </button>
                )}
              </div>
              <div className="cs-cel-actions">
                <Button variant="primary" icon="chat" onClick={() => nav('/coach')}>{t('Start chatting with Coach')}</Button>
                <Button variant="tinted" onClick={() => { clearTimeout(hapticTimer.current); setCelebrating(null); setReconfiguring(false); nav('/settings') }}>{t('Back to Settings')}</Button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  )
}

function MoreProvidersSheet({ selected, onPick }) {
  const ids = secondaryProviderIds()
  return (
    <>
      <h3>{t('More providers')}</h3>
      <div className="sect-b">
        {ids.map(id => {
          const m = HTTP_PROVIDERS[id]
          return (
            <button key={id} type="button" className="lrow tap" onClick={() => onPick(id)}>
              <span className="lrow-m">
                <span className="lrow-t">{m.label}</span>
                <span className="lrow-s">{id === 'compatible' ? t('Custom OpenAI-compatible server URL') : t('Own API key')}</span>
              </span>
              {selected === id && <Icon name="check" className="lrow-k" />}
            </button>
          )
        })}
      </div>
      <div style={{ height: 8 }} />
    </>
  )
}

function PrivacySheet({ includeConsent, providerLabel, host, mode, close }) {
  const footer = mode === 'server'
    ? t('Runs through your paired openGym server.')
    : t('Sent straight to {0} with your key. No one else sees it.', host || providerLabel || t('this AI'))
  return (
    <>
      <h3>{t('Privacy & data sharing')}</h3>
      {includeConsent && <AiConsentSection />}
      <Section title={t('What leaves this phone')} footer={footer}>
        <div className="cs-priv-list">
          {DATA_CATEGORIES.map(k => {
            const [title, sub] = CATEGORY_TEXT[k]?.() || [k, '']
            const ic = CATEGORY_ICON[k] || { icon: 'list', tint: 'var(--label-2)' }
            return (
              <div key={k} className="cs-priv-item">
                <span className="cs-priv-i" style={{ color: ic.tint }} aria-hidden="true"><Icon name={ic.icon} /></span>
                <div className="cs-priv-b">
                  <b>{title}</b>
                  {sub && <div className="dim">{sub}</div>}
                </div>
              </div>
            )
          })}
        </div>
      </Section>
      <div className="cs-sheet-actions">
        <Button variant="tinted" onClick={close}>{t('Done')}</Button>
      </div>
    </>
  )
}

function ConnectionKeySheet({ coachLocal, hasKey, setCoachLocal, onKeySaved, toast, close }) {
  const provider = coachLocal?.provider || 'gemini'
  const pMeta = HTTP_PROVIDERS[provider] || {}
  const [baseUrl, setBaseUrl] = useState(coachLocal?.baseUrl || '')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const pasteInto = async () => {
    let v = ''
    try { v = (await navigator.clipboard?.readText?.()) || '' } catch { /* refused */ }
    if (!v.trim()) return toast(t('Nothing to paste. Copy the key first, then try again.'))
    setKey(v.trim())
  }

  const submit = async () => {
    const v = validateBaseUrl(pMeta.baseUrl || pMeta.regionalBases ? baseUrl : '')
    if (!v.ok) return toast(v.error)
    if (pMeta.baseUrl && !pMeta.defaultBase && !v.value) return toast(t('Enter the endpoint URL'))
    if (v.value && !phoneMayCall(v.value)) return toast(cleartextRefused())

    setBusy(true)
    try {
      const k = key.trim() || await getApiKey()
      if (!pMeta.keyOptional && !k) { toast(t('Enter your API key')); return }
      const local = await import('../lib/coach-local.js')
      const r = await local.localModels({ provider, baseUrl: v.value }, k)
      if (!alive.current) return // dismissed while the endpoint answered
      if (!r.ok) { toast(t('Could not reach the provider: {0}', r.error)); return }
      if (!r.models.length) { toast(t('Could not reach the provider: {0}', t('no models listed'))); return }

      const nextModel = (coachLocal?.model && r.models.includes(coachLocal.model))
        ? coachLocal.model
        : (pMeta.defaultModel && r.models.includes(pMeta.defaultModel) ? pMeta.defaultModel : r.models[0])

      await setCoachLocal({ mode: 'byok', provider, model: nextModel, baseUrl: v.value })
      if (key.trim()) { await setApiKey(key.trim()); onKeySaved(); setKey('') }
      toast(t('Connection updated'))
      close()
    } catch (e) {
      toast(e?.message || t('Could not connect'))
    } finally { setBusy(false) }
  }

  return (
    <>
      <h3>{t('Connection & key')}</h3>
      <div className="muted small" style={{ padding: '0 16px 10px' }}>
        {t('Updating credentials for {0}.', pMeta.label || provider)}
      </div>

      {pMeta.regionalBases && (
        <Section title={t('Endpoint')}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 7, padding: '8px 12px' }}>
            {[pMeta.defaultBase, ...pMeta.regionalBases].map(url => (
              <button key={url} type="button" className={'chip' + (url === (baseUrl || pMeta.defaultBase) ? ' on' : '')}
                aria-pressed={url === (baseUrl || pMeta.defaultBase)} disabled={busy}
                onClick={() => setBaseUrl(url === pMeta.defaultBase ? '' : url)}>{hostOf(url)}</button>
            ))}
          </div>
        </Section>
      )}

      {pMeta.baseUrl && (
        <Section
          title={t('Endpoint')}
          footer={isCleartext(baseUrl) && !phoneMayCall(baseUrl)
            ? <span style={{ color: 'var(--red)' }}>{cleartextRefused()}</span>
            : t('Plain http only on your home network')}
        >
          <div style={{ padding: '8px 12px' }}>
            <TextField
              value={baseUrl}
              placeholder="https://ollama.example.com"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              onChange={e => setBaseUrl(e.target.value)}
            />
          </div>
        </Section>
      )}

      <Section title={t('API key')} footer={t('Saved safely on this phone. Leave blank to keep your saved key.')}>
        <div style={{ padding: '8px 12px' }}>
          <TextField
            value={key}
            type="password"
            placeholder={hasKey ? '••••••••  ' + t('(saved)') : (pMeta.keyPlaceholder || 'sk-…')}
            autoCapitalize="none"
            autoCorrect="off"
            onChange={e => setKey(e.target.value)}
          />
        </div>
        <Row icon="clipboard" iconTint="var(--acc)" title={t('Paste key from clipboard')} accessory="none" onClick={busy ? undefined : pasteInto} />
      </Section>

      <div className="cs-sheet-actions">
        <Button variant="primary" icon="check" disabled={busy} onClick={submit}>{busy ? t('Connecting…') : t('Test & save')}</Button>
        <Button variant="tinted" disabled={busy} onClick={close}>{t('Cancel')}</Button>
      </div>
    </>
  )
}

function LimitsSheet({ initialLimits, onSave, close }) {
  const [draft, setDraft] = useState(initialLimits)

  const edit = (k, raw) => setDraft(l => ({ ...l, [k]: raw }))
  const commit = k => {
    const clamped = clampCoachLimit(k, draft[k])
    const next = { ...draft, [k]: clamped }
    setDraft(next)
    onSave(next)
  }
  const finish = () => {
    const next = {
      maxOutputTokens: clampCoachLimit('maxOutputTokens', draft.maxOutputTokens),
      daily: clampCoachLimit('daily', draft.daily),
      maxMessageLen: clampCoachLimit('maxMessageLen', draft.maxMessageLen),
    }
    onSave(next)
    close()
  }

  return (
    <>
      <h3>{t('Limits')}</h3>
      <Section footer={t('Saved only on this phone to keep replies crisp and prevent runaway spend.')}>
        <LimitRow
          label={t('Max output tokens')}
          hint={t('Max length of one reply. Raise this if plans get cut short.')}
          value={draft.maxOutputTokens}
          min={COACH_LIMITS.maxOutputTokens.min}
          max={COACH_LIMITS.maxOutputTokens.max}
          onChange={v => edit('maxOutputTokens', v)}
          onCommit={() => commit('maxOutputTokens')}
        />
        <LimitRow
          label={t('Daily runs')}
          hint={t('Max AI requests per day. 0 means unlimited.')}
          value={draft.daily}
          min={COACH_LIMITS.daily.min}
          max={COACH_LIMITS.daily.max}
          onChange={v => edit('daily', v)}
          onCommit={() => commit('daily')}
        />
        <LimitRow
          label={t('Max message length')}
          hint={t('Max characters you can send per message.')}
          value={draft.maxMessageLen}
          min={COACH_LIMITS.maxMessageLen.min}
          max={COACH_LIMITS.maxMessageLen.max}
          onChange={v => edit('maxMessageLen', v)}
          onCommit={() => commit('maxMessageLen')}
        />
      </Section>
      <div className="cs-sheet-actions">
        <Button variant="primary" onClick={finish}>{t('Done')}</Button>
      </div>
    </>
  )
}

function TurnOffConfirmSheet({ mode, onConfirm, close }) {
  const isServer = mode === 'server'
  return (
    <>
      <h3>{isServer ? t('Turn off on this phone?') : t('Turn off & reset?')}</h3>
      <div className="muted" style={{ padding: '4px 16px 16px', lineHeight: 1.45 }}>
        {isServer
          ? t('AI Coach will stop running on this phone. Your server settings will not change.')
          : t('Removes your saved API key from this phone and turns AI Coach off. You can set it up again anytime.')}
      </div>
      <div className="cs-sheet-actions">
        <Button variant="danger" icon="signOut" onClick={onConfirm}>{isServer ? t('Turn off on this phone') : t('Turn off & reset')}</Button>
        <Button variant="tinted" onClick={close}>{t('Keep active')}</Button>
      </div>
    </>
  )
}

function ModelPickerSheet({ models, prices, selected, providerMeta, onPick, close }) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const list = needle ? models.filter(m => m.toLowerCase().includes(needle)) : models
  const def = providerMeta?.defaultModel
  return (
    <>
      <h3>{t('Pick a model')}</h3>
      {models.length > 8 && (
        <div className="picker-search">
          <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={t('Search…')} />
        </div>
      )}
      {list.length === 0 ? (
        <div className="empty"><div className="ico"><Icon name="magnifier" /></div>{t('Nothing matches that. Try fewer words.')}</div>
      ) : (
        <div className="sect-b cs-mlist">
          {list.map(m => {
            const rawTier = priceTier(m, prices && prices[m])
            const tier = rawTier ? TIER[rawTier]() : ''
            const isDef = def === m
            const isOn = selected === m
            return (
              <button key={m} type="button" className="lrow tap" onClick={() => { onPick(m); close() }}>
                <span className="lrow-m">
                  <span className="lrow-t" translate="no">{m}</span>
                  {isDef && <span className="lrow-s">{t('Default')}</span>}
                </span>
                {tier && <span className={'cs-tier' + (rawTier === 'free' ? ' free' : '')}>{tier}</span>}
                {isOn && <Icon name="check" className="lrow-k" />}
              </button>
            )
          })}
        </div>
      )}
      <div style={{ height: 8 }} />
    </>
  )
}

// Numeric dial for LimitsSheet: free typing, clamped on blur.
function LimitRow({ label, hint, value, min, max, onChange, onCommit }) {
  return (
    <div className="row between" style={{ gap: 12, padding: '10px 12px', alignItems: 'flex-start' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 500 }}>{label}</div>
        <div className="muted small">{hint}</div>
      </div>
      <div style={{ width: 118, flex: 'none' }}>
        <TextField type="number" inputMode="numeric" min={min} max={max} value={value} onChange={e => onChange(e.target.value)} onBlur={onCommit} />
      </div>
    </div>
  )
}
