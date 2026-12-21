// The boot entry's shell. A first-run visitor gets the first-rep screen from here, before the
// app's code has been fetched (IV07); the app then renders the sign-in panel into that same
// screen. Anyone else goes straight to the app, behind the boot screen, as before.
import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import FirstRep from './FirstRep.jsx'
import PanelWait from './PanelWait.jsx'
import { EntranceContext, wantsFirstRep } from './entrance.js'
import { DEMO } from '../lib/demo.js'
import { hideBoot } from '../lib/boot.js'
import { t } from '../lib/i18n.js'

// Catches a failed lazy load of App.jsx or startup.js so the visitor gets a reload control
// instead of a blank screen or a stuck boot splash.
class BootBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err) { hideBoot(); console.error('openGym boot error:', err) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="narrow" role="alert" style={{ padding: this.props.inline ? '24px 16px' : '18vh 16px 0', textAlign: 'center' }}>
        <div style={{ fontWeight: 600, marginBottom: 12 }}>{t('Something went wrong')}</div>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          {t('Reload openGym')}
        </button>
      </div>
    )
  }
}

// The app and the start-up work that needs its store, both from the on-demand chunks, so that
// neither is in what the first paint waits for.
export const loadApp = () => Promise.all([import('../App.jsx'), import('../startup.js')])
  .then(([app, startup]) => { startup.start(); return app })

const wants = () => {
  try {
    return wantsFirstRep({
      demo: DEMO,
      location: window.location,
      matchMedia: query => window.matchMedia(query),
      storage: window.localStorage,
    })
  } catch { return false }
}

export default function Shell({ load = loadApp, loadScene }) {
  const App = useMemo(() => lazy(load), [load])
  const [hero, setHero] = useState(wants)
  // Wait to fetch the app until the hero's font and 3D scene are in, or the visitor asks for
  // sign-in sooner (skip, lift, scroll, or fallback). Fetching both together put ~750 kB of app
  // chunks ahead of the 19 kB hero font and 162 kB scene on a slow mobile link.
  const [wantApp, setWantApp] = useState(() => !hero)
  const needApp = useCallback(() => setWantApp(true), [])
  // The app asked for its normal mount after it had already booted (see `release`).
  const [skipBoot, setSkipBoot] = useState(false)
  const entrance = useMemo(() => ({
    owned: hero,
    release: () => { setSkipBoot(true); setHero(false) },
  }), [hero])
  useEffect(() => { if (hero) hideBoot() }, [hero])
  useEffect(() => {
    if (!hero || wantApp) return
    const onScroll = () => { if (window.scrollY > 40) setWantApp(true) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [hero, wantApp])

  const app = <EntranceContext.Provider value={entrance}><App skipBoot={skipBoot} /></EntranceContext.Provider>
  if (!hero) return <BootBoundary><Suspense fallback={null}>{app}</Suspense></BootBoundary>

  // The frame the app itself puts around the entrance (App.jsx: #app.rep-entry and its first
  // Page), drawn here so that the screen the entry paints is the one the app would have drawn.
  // No .vfade on this first cold screen: #boot already fades away to reveal it, and starting at
  // opacity: 0 makes Chrome skip h1.rep-title on first paint.
  const path = window.location.hash.replace(/^#/, '').split('?')[0] || '/'
  return (
    <div id="app" className="rep-entry">
      <div className="page" data-path={path} role="main">
        <div className="page-in">
          <FirstRep onReady={needApp} loadScene={loadScene}>
            {wantApp ? <BootBoundary inline><Suspense fallback={<PanelWait />}>{app}</Suspense></BootBoundary> : <PanelWait />}
          </FirstRep>
        </div>
      </div>
    </div>
  )
}
