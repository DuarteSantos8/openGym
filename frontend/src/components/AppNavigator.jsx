import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { arrangeFeatures, featureShelf, navigationDestinations, navigationSettingsContext } from '../lib/app-navigation.js'
import { webauthnOK, IS_ANDROID, IS_APPLE } from '../lib/api.js'
import { pushSupported } from '../lib/push.js'
import { wakeLockSupported } from '../lib/wakelock.js'
import { playOnSilentSupported, vibrateSupported } from '../lib/sound.js'
import { nfcSupport } from '../lib/nfc.js'
import { onSheetEntry } from '../lib/nav.js'
import { t, tn } from '../lib/i18n.js'
import { useTour } from '../lib/tour.js'
import Icon from './Icon.jsx'
import EmptyState from './EmptyState.jsx'
import ErrorState from './ErrorState.jsx'
import { afterScrollRestore } from './Modals.jsx'
import { SearchField } from './ui.jsx'
import { savedShortcuts, shortcutFor, shortcutState } from '../kinetic/directions.js'
import { featureArt } from '../kinetic/categories.js'
import { StationTile } from '../kinetic/Station.jsx'
import './AppNavigator.css'

let librarySearchSequence = 0
const nextLibrarySearchId = () => `${Date.now()}-${++librarySearchSequence}`
const fold = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const blocksNavigation = path => path === '/workout' || /^\/coach(?:\/|$)/.test(path)
const editing = target => !!target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')
const standalone = () => {
  try { return !!(window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true) } catch { return false }
}

function NavigatorSheet({ close, onNavigate, overview }) {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const sync = useStore(s => s.sync)
  // Keep the ordering fixed while the sheet is open, including when starring a result.
  const [shelf] = useState(() => featureShelf(user))
  const [saved, setSaved] = useState(shelf.saved)
  const [recent, setRecent] = useState(shelf.recent)
  const toggle = id => {
    const next = saved.includes(id) ? saved.filter(x => x !== id) : [id, ...saved]
    shelf.save(next)
    setSaved(next)
  }
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState(null)
  const [matchHelp, setMatchHelp] = useState(null)
  const [helpFailed, setHelpFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const field = useRef(null)
  const destinations = useMemo(() => navigationDestinations({ S, user, config }), [S, user, config])
  // Learn content and the Settings search index stay off the initial-load path. A failed chunk
  // still leaves every destination and the full Settings search reachable in this sheet.
  useEffect(() => {
    let live = true
    setHelpFailed(false)
    Promise.all([
      import('../lib/app-help.js'), import('./PasswordAuth.jsx'), import('../lib/set-records.js'),
      // The same support check as Settings' useNfcSupported: no permission prompt or tag read.
      nfcSupport().then(result => !!result?.supported, () => false),
    ]).then(([help, auth, records, nfc]) => {
      if (live) setMatchHelp(() => (question, snapshot) => help.helpMatches(question, navigationSettingsContext(snapshot, {
        pwOn: auth.passwordOn(snapshot.config), recordHints: records.recordHintsOn(snapshot.S),
        wakeOK: wakeLockSupported(), webauthn: webauthnOK(), pushOK: pushSupported(),
        playOnSilent: playOnSilentSupported(), canVibrate: vibrateSupported(), nfc,
        installTip: !standalone(), androidWeb: IS_ANDROID, desktopWeb: !IS_ANDROID && !IS_APPLE,
      })))
    }, () => { if (live) setHelpFailed(true) })
    return () => { live = false }
  }, [attempt])
  useEffect(() => {
    // Give Modals its opening commit to remember the trigger before moving focus into search.
    if (overview) return
    const frame = requestAnimationFrame(() => {
      // A keyboard user may have already moved from the dialog to a result.
      const input = field.current
      if (input?.closest('[role="dialog"]') === document.activeElement) input.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [overview])
  const words = fold(query).trim().split(/\s+/).filter(Boolean)
  const exact = words.join(' ')
  const rank = item => [item.title, item.alias].some(label => fold(label) === exact) ? 0 : 1
  const direct = shortcutFor(query, destinations)
  const browsing = overview && !words.length
  const categories = [...new Set(destinations.map(item => item.group))]
  // Both Train tabs are direct choices, just as on Home. Rebuild from permitted
  // destinations on each open, including for people with a reduced module set.
  const matches = browsing ? destinations.filter(item => !category || item.group === category)
    .flatMap(item => item.id === 'plan' ? savedShortcuts(destinations, ['open-routines', 'open-schedule']) : item)
    : words.length ? destinations.filter(item => {
    const text = fold([item.title, item.description, item.keywords].join(' '))
    return words.every(word => text.includes(word))
  }).sort((a, b) => rank(a) - rank(b)) : arrangeFeatures([...destinations, ...savedShortcuts(destinations, [...saved, ...recent])], shelf.saved, recent)
  if (direct) {
    const duplicate = matches.findIndex(item => item.id === direct.parent)
    if (duplicate >= 0) matches.splice(duplicate, 1)
    matches.unshift(direct)
  }
  const help = words.length && matchHelp
    ? matchHelp(query, { S, user, config, sync })
      .filter(hit => /^\/settings(?:\/|$)/.test(hit.route) || /^\/learn(?:\?|$)/.test(hit.route)
        // A destination's deeper page answers a question the tile does not: "log my weight"
        // names no destination, and the help entry is the only way to the body-weight section.
        // The tile still wins when the search matched it, so the answer is never shown twice.
        || destinations.some(item => item.route === hit.route && item.route.includes('?')))
      .filter(hit => !matches.some(item => item.route === hit.route && item.title === hit.title))
    : []
  const groups = [...new Set(matches.map(item => item.group))]
  const go = hit => {
    if (destinations.some(item => item.id === (hit.parent || hit.id) && item.route === hit.route)) shelf.visit(hit.id)
    onNavigate(hit.action ? { ...hit, state: shortcutState(hit.action) } : hit, close)
  }
  // Arrow keys move inside the actual results. Tab and Shift+Tab keep their normal order.
  const move = event => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const fieldEl = field.current
    const options = [...event.currentTarget.querySelectorAll('.app-nav-result')]
    const index = options.indexOf(event.target)
    if (!options.length || (event.target !== fieldEl && index < 0)) return
    if (event.key === 'Enter' && index < 0 && words.length) {
      event.preventDefault()
      options[0].click()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = index < 0 && step < 0 ? options.length - 1 : index + step
      ;(options[next] || fieldEl).focus()
    }
  }
  const result = item => <button type="button" key={item.id || item.route + item.title} className="app-nav-result"
    data-navigation-route={item.route} onClick={() => go(item)}>
    <span className="app-nav-icon" aria-hidden="true"><Icon name={item.icon || 'info'} /></span>
    <span className="app-nav-copy"><span className="app-nav-title">{item.title}</span><span className="app-nav-desc">{item.description || item.steps?.join(' › ')}</span></span>
    <Icon name="chevronRight" className="app-nav-chevron" />
  </button>

  const feature = item => {
    const pinned = saved.includes(item.id)
    return <div className="iv-nav-entry" key={item.id}>
      {browsing ? <StationTile name={featureArt[item.id]} label={item.title} className="app-nav-result"
        data-navigation-route={item.route} onClick={() => go(item)} /> : result(item)}
      <button type="button" className="iconbtn" data-nav-star={item.id} aria-pressed={pinned}
        aria-label={t('Favourites') + ' · ' + item.title} onClick={() => toggle(item.id)}>
        <Icon name={pinned ? 'starFill' : 'star'} />
      </button>
    </div>
  }

  return <div className="app-navigator" onKeyDown={move} data-nodrag>
    <div className="app-nav-heading"><h2>{overview ? t('Overview') : t('Search')}</h2><button type="button" className="iconbtn" onClick={close} aria-label={t('Close')}><Icon name="xmark" /></button></div>
    <SearchField ref={field} type="search" aria-label={t('Search')} placeholder={t('Search…')} value={query}
      onChange={event => setQuery(event.target.value)} onClear={() => setQuery('')} maxLength={160} autoComplete="off" />
    {browsing && <div className="iv-category-tabs" role="group" aria-label={t('Overview')}>
      {[null, ...categories].map(group => <button type="button" key={group || 'all'} className="chip nocap"
        aria-pressed={category === group} onClick={() => setCategory(group)}>{group || t('All')}</button>)}
    </div>}
    <p className="app-nav-status" role="status" aria-live="polite" aria-atomic="true">{words.length && !matchHelp && !helpFailed ? t('Searching…') : tn('{0} result', '{0} results', matches.length + help.length)}</p>
    <div className={'app-nav-results' + (browsing ? ' iv-directory' : '')}>
      {groups.map(group => <section className="app-nav-group" key={group} aria-label={group}>
        <div className="iv-nav-section">
          <h3>{group}</h3>
          {!words.length && group === t('Recent') && <button className="iconbtn" type="button" aria-label={t('Clear') + ' · ' + group}
            onClick={() => { shelf.clear(); setRecent([]); field.current?.focus() }}><Icon name="xmark" /></button>}
        </div>
        <div className={browsing ? "app-nav-grid iv-stations" : "app-nav-grid"}>{matches.filter(item => item.group === group).map(feature)}</div>
      </section>)}
      {help.length > 0 && <section className="app-nav-group" aria-label={t('App help')}><h3>{t('App help')}</h3><div className="app-nav-grid">{help.map(result)}</div></section>}
      {words.length > 0 && helpFailed && <ErrorState title={t('Could not load')} text={t('App help')} retryLabel={t('Retry')} onRetry={() => setAttempt(n => n + 1)} />}
      {words.length > 0 && matchHelp && !matches.length && !help.length && <EmptyState icon="magnifier" title={t('No match')} text={t('No matching help found.')}>
        <button type="button" className="btn" onClick={() => setQuery('')}>{t('Clear')}</button>
      </EmptyState>}
    </div>
    {words.length > 0 && <div className="app-nav-next" aria-label={t('Search')}>
      <button type="button" className="btn" data-navigation-route="/library" onClick={() => go({ route: '/library', state: { librarySearch: { query: query.trim(), id: nextLibrarySearchId() } } })}><Icon name="dumbbell" />{t('Library')}</button>
      <button type="button" className="btn" data-navigation-route="/settings" onClick={() => go({ route: '/settings' })}><Icon name="gear" />{t('Search settings')}</button>
    </div>}
  </div>
}

export default function AppNavigator({ show = true, measureOnly = false }) {
  const nav = useNavigate()
  const loc = useLocation()
  const tour = useTour()
  const active = useStore(s => !!s.S.active)
  const user = useStore(s => s.user)
  const session = user?.id || (user?.guest ? 'guest' : 'local')
  const ownSheet = useRef(null)
  const navigationWait = useRef(null)
  const allowed = show && !measureOnly && !tour && !blocksNavigation(loc.pathname)
  const dismiss = useCallback(() => {
    navigationWait.current?.(); navigationWait.current = null
    ownSheet.current?.close(); ownSheet.current = null
  }, [])
  useEffect(() => dismiss, [dismiss, allowed, session, loc.pathname, loc.search])
  const navigateTo = useCallback((hit, close) => {
    if (hit.id === 'kinelab') {
      window.location.assign(hit.route)
      return
    }
    const same = hit.route === loc.pathname + loc.search
    if (same && !hit.state) { close(); return }
    const replace = onSheetEntry()
    // After a same-page sheet closes, a different Plan view needs its own Back entry.
    const keepPlan = same && hit.state?.planView
    const go = () => nav(hit.route, { ...(replace && !keepPlan ? { replace: true } : {}), ...(hit.state ? { state: hit.state } : {}) })
    if (same && replace) {
      // Closing a sheet at the same URL rewinds its history entry. Apply the Settings highlight
      // after that restoration, otherwise the rewind would replace the newly selected row.
      flushSync(close)
      navigationWait.current = afterScrollRestore(go)
    } else { close(); go() }
  }, [nav, loc.pathname, loc.search])
  const open = useCallback((overview = false) => {
    if (!allowed || useUI.getState().sheets.length) return
    ownSheet.current = useUI.getState().openSheet(close => <NavigatorSheet close={close} onNavigate={navigateTo} overview={overview} />)
  }, [allowed, navigateTo])
  useEffect(() => {
    if (!allowed) return
    const onKey = event => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' ||
        active || editing(event.target) || editing(document.activeElement) || useUI.getState().sheets.length) return
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [allowed, active, open])
  if (!show || (!allowed && !measureOnly)) return null
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')
  return <div className="iv-navigation">
    <button type="button" className="app-nav-trigger iv-overview" data-app-overview aria-label={t('Overview')}
      aria-haspopup={measureOnly ? undefined : 'dialog'} aria-hidden={measureOnly || undefined}
      tabIndex={measureOnly ? -1 : undefined} onClick={measureOnly ? undefined : () => open(true)}>
      <Icon name="grid" /><span>{t('Overview')}</span>
    </button>
    <button type="button" className="app-nav-trigger" data-app-navigator aria-haspopup={measureOnly ? undefined : 'dialog'}
    aria-hidden={measureOnly || undefined} tabIndex={measureOnly ? -1 : undefined}
    aria-keyshortcuts={active || measureOnly ? undefined : 'Control+k Meta+k'} onClick={measureOnly ? undefined : () => open()}>
    <Icon name="magnifier" /><span>{t('Search')}</span>{!active && <kbd aria-hidden="true">{mac ? '⌘ K' : 'Ctrl K'}</kbd>}
    </button>
  </div>
}
