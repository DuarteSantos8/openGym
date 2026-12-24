import { Suspense, lazy, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DEMO } from './lib/demo.js'
import { useDailyWebdav } from './lib/use-daily-webdav.js'
import { useActivityInbox } from './lib/use-activity-inbox.js'
import { inboxOn } from './lib/activity-inbox.js'
import { hideBoot } from './lib/boot.js'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { keepConnect, takeConnect } from './lib/connect-resume.js'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { setWeightDecimals } from './lib/format.js'
import { accentValue, applyAccent } from './lib/accent.js'
import { seasonAccent } from './lib/seasonal.js'
import { setLang, useLang, baseLang } from './lib/i18n.js'
import { effectiveLang } from './lib/default-lang.js'
import { setPlayOnSilent, setVibrate } from './lib/sound.js'
import { setKnownBands } from './lib/bands.js'
import { setNav, notePath, keyBefore } from './lib/nav.js'
import { applyProfileSteps, profileStep } from './lib/weight-step.js'
import { stepPlaces } from './lib/progression.js'
import { initBackButton } from './lib/back.js'
import { installEdgeSwipeBack, BACK_PREVIEW_EVENT } from './lib/edge-swipe-back.js'
import { pageMotion } from './lib/page-motion.js'
import CircuitPlayer from './components/CircuitPlayer.jsx'
import { wireCircuit, restoreCircuit } from './store/useCircuit.js'
import { useWakeLock, wantsWakeLock } from './lib/wakelock.js'
import { installViewportGuard } from './lib/viewport-guard.js'
import { installChipDrag } from './lib/hchips.js'
import { syncPushSubscription } from './lib/push.js'
import { isOn } from './lib/modules.js'
import { useTour } from './lib/tour.js'
import { useTourOffer } from './lib/tour-offer.js'
import { exitWorkoutEdit } from './sheets.jsx'
import BrandLogo, { BrandMark } from './components/BrandLogo.jsx'
import TabBar from './components/TabBar.jsx'
import { pageArt } from './kinetic/categories.js'
import AppNavigator from './components/AppNavigator.jsx'
import RouteLoading from './components/RouteLoading.jsx'
import { startOrPreview, startPickerSheet } from './components/StartSheets.jsx'
import ScrollTopButton from './components/ScrollTopButton.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import Modals from './components/Modals.jsx'
import Toast from './components/Toast.jsx'
import SyncBanner from './components/SyncBanner.jsx'
import RestTimer from './components/RestTimer.jsx'
import RitualHost from './kinetic/RitualHost.jsx'
import TimerFlash from './components/TimerFlash.jsx'
import { SeasonalLayer } from './components/Seasonal.jsx'
import { WrappedLayer } from './components/WrappedEntry.jsx'
import { openDeviceLinkRedeem } from './components/Passkeys.jsx'
import { useNfcTagLinks } from './components/Nfc.jsx'
import { useRoutineLinks } from './components/RoutineShare.jsx'
import Login from './views/Login.jsx'
import { AgeQuestion, AgePage, YoungAccountNotice } from './components/AgeQuestion.jsx'
import { effectiveBand } from './lib/age-policy.js'
import { persistStorage } from './lib/backup-nudge.js'
import FirstRep from './first-rep/FirstRep.jsx'
import PanelWait from './first-rep/PanelWait.jsx'
import { EntranceContext } from './first-rep/entrance.js'
import MissedMove from './components/MissedMove.jsx'
import Home from './views/Home.jsx'
import { tintCss } from './lib/streak-icons.js'
import Plan from './views/Plan.jsx'
import ForgeEnable from './views/ForgeEnable.jsx'
import Workout from './views/Workout.jsx'
import { lookOf } from './lib/look.js'
import { oidcArrival, clearOidcArrival, oidcLabel } from './lib/oidc.js'
import { lazyView as makeLazyView } from './lib/lazy-view.jsx'

// Screens most sessions never open (the admin dashboard, photos, measurements, the
// balance check) are their own chunks rather than part of the code every start parses: ~200 KB
// of the main bundle. The app preloads them when idle so a view whose chunk has arrived can
// render in the same frame. A view opened before that uses Suspense without remounting later.
const views = []
const lazyView = load => makeLazyView(load, views)
const Admin = lazyView(() => Promise.all([import('./views/Admin.jsx'), import('./admin.css')]).then(([view]) => view))
const Connect = lazyView(() => import('./views/Connect.jsx'))
const Measurements = lazyView(() => import('./views/Measurements.jsx'))
const Nutrition = lazyView(() => import('./views/Nutrition.jsx'))
const Assistants = lazyView(() => import('./views/Assistants.jsx'))
const StructuralBalance = lazyView(() => import('./views/StructuralBalance.jsx'))
const Tools = lazyView(() => import('./views/Tools.jsx'))
// Find my plan and Learn (EP22, EP24): the beginner's way in. Fetched like every other screen past Home.
const Onboarding = lazyView(() => import('./views/Onboarding.jsx'))
const Learn = lazyView(() => import('./views/Learn.jsx'))
// The Cloud edition's account screen (ADR 0008, 0013). The comparison is with the build's own
// constant, written out here, so a default build drops this import and never has the file:
// scripts/check-bundle-budget.mjs holds it to that.
const CLOUD = import.meta.env.VITE_EDITION === 'cloud'
const CloudAccount = CLOUD ? lazyView(() => import('./views/cloud/Account.jsx')) : null
// Its legal pages, only in a build that puts them out (lib/cloud/legal.js).
const CloudLegal = CLOUD && import.meta.env.VITE_LEGAL_EFFECTIVE ? lazyView(() => import('./views/cloud/Legal.jsx')) : null
const Journal = lazyView(() => import('./views/Journal.jsx'))
const ProgressPhotos = lazyView(() => import('./views/ProgressPhotos.jsx'))
// The trainer dashboard (docs/TRAINERS.md): only for sessions that train someone or lead a gym.
const Trainer = lazyView(() => import('./views/Trainer.jsx'))
// The tabs and screens past Home (Stats, History, the Library, Settings, ...) as well: a start
// only needs Home, and these are fetched right behind it the same way.
const CheckIn = lazyView(() => import('./views/CheckIn.jsx'))
const RoutineEdit = lazyView(() => import('./views/RoutineEdit.jsx'))
const Programmes = lazyView(() => import('./views/Programmes.jsx'))
const ProgrammeEdit = lazyView(() => import('./views/Programmes.jsx').then(m => ({ default: m.ProgrammeEdit })))
const Stats = lazyView(() => import('./views/Stats.jsx'))
const History = lazyView(() => import('./views/History.jsx'))
// The sessions two devices logged differently, and which of the two to keep (views/Replacements.jsx).
const Replacements = lazyView(() => import('./views/Replacements.jsx'))
const Library = lazyView(() => import('./views/Library.jsx'))
const Muscles = lazyView(() => import('./views/Muscles.jsx'))
// The community library of the server (views/Community.jsx): only with LIBRARY=on and the module on.
const Community = lazyView(() => import('./views/Community.jsx'))
const SettingsRoute = lazyView(() => import('./views/Settings.jsx').then(m => ({ default: m.SettingsRoute })))
// Large optional add-on libraries are not prefetched with the core application.
const Forge = lazy(() => import('./views/Forge.jsx'))
const Addons = lazy(() => import('./views/Addons.jsx'))
// The app tour's overlay (components/Tour.jsx): fetched when it opens, never before.
const loadTour = () => import('./components/Tour.jsx')
const Tour = lazy(loadTour)
let viewsPrefetched = false
const prefetchViews = () => {
  if (viewsPrefetched) return
  viewsPrefetched = true
  const run = () => { for (const f of views) f().catch(() => {}) }
  if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(run, { timeout: 4000 })
  else setTimeout(run, 1500)
}

// last known scrollY per route, so back-navigation can put the page where it was
const scrollPositions = new Map()

bindUI(useUI)   // lets the shared controls open sheets without importing the store at module scope

// theme === 'system' follows the OS/browser preference instead of a fixed choice.
const resolveTheme = theme => theme === 'light' || theme === 'dark'
  ? theme
  : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

function applyPrefs(theme, accent) {
  const de = document.documentElement
  de.dataset.theme = resolveTheme(theme)
  applyAccent(de, accent, de.dataset.theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = de.dataset.theme === 'light' ? '#f2f2f7' : '#000000'
}

function Shell() {
  const navigate = useNavigate()
  const loc = useLocation()
  // Boot consumes the callback query and Login clears its one-shot message.
  // Keep that first arrival direct across both changes.
  const [hasProviderReturn] = useState(() => {
    const query = new URLSearchParams(window.location.search)
    return !!oidcArrival() || query.has('oidc-error') || query.has('oidc')
  })
  const navType = useNavigationType()
  const { S, user, ready } = useStore()
  // iOS: whether timer sounds get past the ring/silent switch (Settings → Sounds). Page-level,
  // so it is applied here on load and on change rather than at each beep.
  // Cloud edition: the app hears who is signed in to the hosted account, so that no screen calls
  // them a guest (lib/account-badge.js). Nothing of this is in a default build.
  useEffect(() => {
    if (!CLOUD) return
    let stop = null, stopLink = null, gone = false
    import('./lib/cloud/account-watch.js').then(m => { if (!gone) stop = m.watchAccount() }, () => {})
    // A profile open on the app's own server ends with the account it was opened through
    // (lib/cloud/link-watch.js).
    import('./lib/cloud/link-watch.js').then(m => { if (!gone) stopLink = m.watchLink({ store: useStore }) }, () => {})
    return () => { gone = true; stop?.(); stopLink?.() }
  }, [])
  useEffect(() => { setPlayOnSilent(!!S.soundOnSilent) }, [S.soundOnSilent])
  // The band names the set lines read (lib/bands.js), in step before this render's set lines.
  setKnownBands(S.bands)
  // Settings → Vibrate, the same way: one page-level switch rather than a check at each buzz.
  useEffect(() => { setVibrate(S.vibrate !== false) }, [S.vibrate])
  // Backup to WebDAV (#582): this device's daily copy, when one is set up (lib/webdav-run.js).
  useDailyWebdav(ready && !DEMO)
  // The upload address (R14): files another app sent to the server come in while signed in.
  const serverConfig = useStore(s => s.config)
  useActivityInbox(ready && inboxOn(serverConfig, user, DEMO))
  // A circuit's clock that was running before a reload carries on from where it is now.
  useEffect(() => { if (!ready) return; wireCircuit(); restoreCircuit() }, [ready])
  const isGuest = useStore(s => s.isGuest())
  // The age band (lib/age-policy.js): the account's while signed in, this device's otherwise.
  const ageDevice = useStore(s => s.ageDevice)
  const ageBand = effectiveBand({ state: S.ageBand, device: ageDevice, signedIn: !!user })
  // "Under 13" picked in Settings → Account → Age range: this session stops at that screen until
  // another answer is given (lib/age-policy.js STOP_KEY). Nothing about it is stored in the profile.
  const ageStop = useUI(s => s.ageStop)
  const langV = useLang()   // re-renders the whole shell when the language (pack) changes
  useEffect(() => { setNav(navigate) }, [navigate])
  const lastEditPath = useRef(loc.pathname)
  // Any in-app route exit, browser back included, returns to the persisted draft and asks for a
  // save decision. Reload needs no prompt because the draft itself is already in local storage.
  useEffect(() => {
    const previous = lastEditPath.current
    lastEditPath.current = loc.pathname
    // The live store, not this render's S: a save that just closed the editor may not have
    // reached this render yet, and asking again would offer to delete the workout it saved.
    if (previous !== '/workout' || !useStore.getState().S.active?.editingWorkoutId || loc.pathname === '/workout') return
    const destination = loc.pathname + loc.search
    navigate('/workout', { replace: true })
    exitWorkoutEdit(() => navigate(destination, { replace: true }))
  }, [loc.pathname, loc.search, S.active?.editingWorkoutId, navigate])
  // A preset key, or the user's own colour as '#rrggbb' (lib/accent.js), already checked. A
  // seasonal theme's colours stand in for it while that theme shows, and only when chosen
  // (Settings → Look & Home → Seasonal themes); the saved accent itself is never touched.
  const accent = seasonAccent(S) || accentValue(S)
  useEffect(() => { applyPrefs(S.theme, accent) }, [S.theme, accent])
  // Settings → Icons: openGym's own or the emoji (components/Glyph.jsx, index.css .glyph).
  useEffect(() => { document.documentElement.dataset.icons = S.icons === 'emoji' ? 'emoji' : 'opengym' }, [S.icons])
  // Settings → Look: Glass (the default), Bold or Refined (lib/look.js, index.css [data-look]).
  useEffect(() => { document.documentElement.dataset.look = lookOf(S) }, [S.look])
  // Settings → Icons → your own streak flame and freeze: the tints around them come from their
  // colour (lib/streak-icons.js tintCss), one <style> per page, emptied on Reset to default.
  const ownTints = tintCss({ flameIcon: S.flameIcon, freezeIcon: S.freezeIcon })
  useEffect(() => {
    let el = document.getElementById('streak-icon-tints')
    if (!ownTints) { el?.remove(); return }
    if (!el) { el = document.createElement('style'); el.id = 'streak-icon-tints'; document.head.appendChild(el) }
    el.textContent = ownTints
  }, [ownTints])
  // Sounds of one's own (lib/user-sounds.js) are wanted at the end of a rest, maybe with no
  // network and the screen off: their files come down to this device as soon as they are known,
  // not when they are first played. A missing one plays the chime meanwhile.
  useEffect(() => {
    if (!ready || !Array.isArray(S.sounds) || !S.sounds.length) return
    import('./lib/user-sounds-files.js').then(m => m.ensureSoundFiles(S)).catch(() => {})
  }, [ready, S.sounds])
  // 'system' needs to react live if the OS theme flips while the app is open, not just on
  // the next mount — a fixed 'dark'/'light' choice never re-fires this since matchMedia
  // isn't consulted for those.
  useEffect(() => {
    if (S.theme !== 'system' || !window.matchMedia) return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyPrefs(S.theme, accent)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [S.theme, accent])
  // A profile that never picked a language follows the instance default or the browser (#303) —
  // worked out here, on this device, and never written into the synced state (lib/default-lang.js).
  const config = useStore(s => s.config)
  const lang = effectiveLang(S, config)
  useEffect(() => { setLang(lang, S.enParens?.[baseLang(lang)] ?? true, S.enOnly?.[baseLang(lang)] === true) }, [lang, S.enParens, S.enOnly])
  // Same shape as the language: a module-level display setting, pushed when it changes (#139).
  // The profile's weight step (Settings → Weight step, lib/weight-step.js) stands in for each lift's
  // default step. Set while the shell renders, before the screens under it work out a step, and
  // cheap enough to repeat. A step that needs two places (0.25) shows weights with two as well, or
  // 52.25 would read 52.3.
  applyProfileSteps(S)
  const ownStep = profileStep(S)
  useEffect(() => { setWeightDecimals(ownStep && stepPlaces(ownStep) >= 2 ? 2 : S.wdec) }, [S.wdec, ownStep])
  useEffect(() => { document.documentElement.lang = lang }, [langV, lang])
  // Forward navigation starts at the top; going back lands where you left off.
  // The position is recorded from scroll events rather than read at route
  // change, because by then a shorter page may already have clamped it.
  const pathRef = useRef(null)
  // iOS leaves the page displaced after the keyboard goes away (see lib/viewport-guard.js).
  useEffect(() => installViewportGuard(), [])
  // Click-drag a horizontal chip strip to scroll it sideways (lib/hchips.js) — on a desktop
  // browser there's otherwise no way to reach the filters past the edge.
  useEffect(() => installChipDrag(), [])
  // Once per signed-in boot, hand the server this browser's push subscription again (see
  // lib/push.js): a subscription the instance lost is back before the next reminder is due,
  // with nobody having to visit Settings.
  useEffect(() => {
    if (!user || !ready) return
    syncPushSubscription().catch(() => {})
  }, [user?.id, ready])
  // Opened from a device-link QR code (#95): once boot knows who is here, the sheet that redeems
  // it opens by itself — over the sign-in screen, or over the app for a guest or a signed-in
  // browser. Once per visit; closed, the code stays for the sign-in screen's own button.
  const linkCode = useStore(s => s.linkCode)
  const linkOffered = useRef(false)
  useEffect(() => {
    // Accounts start at 16: on a device that answered 13 to 15 the code is not offered.
    if (!ready || !linkCode || linkOffered.current || ageBand === 'young' || ageStop) return
    linkOffered.current = true
    openDeviceLinkRedeem()
  }, [ready, linkCode, ageBand, ageStop])
  useEffect(() => {
    const onScroll = () => {
      // Modals pins the body while a sheet is open; scrollY is 0 then, not a position.
      if (document.body.style.position === 'fixed') return
      scrollPositions.set(pathRef.current, window.scrollY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  // The edge swipe back (lib/edge-swipe-back.js) asks for the page it goes back to underneath
  // while the finger moves (`preview`), and says where it is going as it lets go (`returning`):
  // that page comes back where it was scrolled to.
  const [preview, setPreview] = useState(null)
  const returning = useRef(null)
  useEffect(() => {
    const on = e => {
      const d = e.detail || {}
      if ('commit' in d) returning.current = d.commit
      else setPreview(d.path || null)
    }
    window.addEventListener(BACK_PREVIEW_EVENT, on)
    return () => window.removeEventListener(BACK_PREVIEW_EVENT, on)
  }, [])
  // A tap on the page's own back button lands the same way. Its push used to open the page at the
  // top, so Stats scrolled down, then Structural balance and back, started over, while the swipe,
  // which presses this very button, came back to where it was. Capture phase, so this is known
  // before the button's own handler navigates.
  useEffect(() => {
    const onClick = e => {
      const to = e.target.closest?.('#app > .page:not(.under) [data-back]')?.getAttribute('data-back')
      if (to) returning.current = to
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
  const shell = useContext(EntranceContext)
  const owned = !!shell?.owned
  // Any navigation ends a preview: promoted (it is the page now) or not needed any more.
  useEffect(() => { setPreview(null) }, [loc.pathname])
  useLayoutEffect(() => {
    const first = pathRef.current === null
    const samePath = pathRef.current === loc.pathname
    pathRef.current = loc.pathname
    notePath(loc.pathname, loc.key)
    if (returning.current && returning.current === loc.pathname && !first) {
      returning.current = null
      const y = scrollPositions.get(loc.pathname) || 0
      // Promoted from the preview it is laid out already: back at y in this same frame. A page
      // mounted fresh (no preview) needs its layout pass first, as a POP does.
      if (document.querySelector('#app > .page[data-promoted]')) { window.scrollTo(0, y); return }
      const frame = window.requestAnimationFrame(() => window.scrollTo(0, y))
      return () => window.cancelAnimationFrame(frame)
    }
    returning.current = null
    // When mounted behind the entry-owned FirstRep screen, preserve any scroll the visitor
    // already made while the app bundle loaded (e.g. scrolling down toward sign-in).
    if (first && owned) return
    // A fresh load arrives as a POP with nothing remembered. It goes to the top like any new
    // route — now, not a frame later: that frame landed on top of a scroll a view made on mount
    // (the superset card centring its row, views/Workout.jsx), and a smooth scroll cut off by a
    // scrollTo is simply gone.
    // Remembered as the top too. When the window is at the top already no scroll event comes, and
    // a back to this page would land where an earlier visit had left it.
    if (navType !== 'POP' || first) { window.scrollTo(0, 0); scrollPositions.set(loc.pathname, 0); return }
    // A POP that stays on the route we are on is not a back-navigation: it is the history
    // entry a sheet pushed (Modals.jsx, #63) being unwound as the sheet closes. Nothing new
    // mounted, Modals puts the page back where it was itself, and a view that scrolled on
    // purpose because the sheet closed — the workout list going to the current exercise after
    // ⋯ → Layout → List (#224) — must not be dragged back to a position recorded before that
    // scroll's event had even been dispatched.
    if (samePath) return
    const y = scrollPositions.get(loc.pathname) || 0
    // the restored view needs a layout pass before it is tall enough to scroll to y
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, y))
    return () => window.cancelAnimationFrame(frame)
  }, [loc.pathname, navType])
  // bound to the workout, not to the route — checking Stats mid-session keeps the screen on
  useWakeLock(wantsWakeLock(S))
  // A running workout has the whole screen (v1.3.11): no tab bar, and the rest bar docks to the
  // bottom edge in its place. Its header's ⌄ goes back to the app, where the tab bar's Resume
  // brings it back. Finishing stays in the workout's own header and list, not in a bottom button
  // (owner, 2026-10-14: the bottom Complete / Finish button of #563 is gone again).
  const inWorkout = loc.pathname === '/workout' && !!S.active
  useEffect(() => {
    document.body.classList.toggle('no-tabbar', inWorkout)
    return () => document.body.classList.remove('no-tabbar')
  }, [inWorkout])
  // The first-launch card has no tabs either: they changed the route behind it.
  const noTabs = inWorkout

  const authed = user || isGuest
  // In the Cloud edition the account screen is reachable before this app has a session of its
  // own: it is where a link in an email lands, and where the hosted sign-in server sends someone
  // to approve signing in here (ADR 0013), which by definition happens before they are in.
  // Deep links, sign-in callbacks, the demo and restored sessions keep their normal route.
  const entrance = !authed && !DEMO && !loc.search && ['/', '/home'].includes(loc.pathname) && !hasProviderReturn
  // The entry drew the first-rep screen before any of this was known (IV07). That screen stays
  // the one screen only while this really is an entrance; anything else asks the entry for the
  // normal mount instead.
  useEffect(() => {
    if (owned && (authed || (ready && !entrance))) shell.release()
  }, [owned, authed, ready, entrance, shell])
  // The age question before the app goes on (lib/age-policy.js, components/AgeQuestion.jsx): once
  // for a profile that has no band. Signed in, that is the account's own band only: a device
  // answer never stands in for an account, so an account from before the rule is asked here even
  // where this device answered for someone else. Not in the demo, which has no accounts and only
  // example data. Signed in with a band of 13 to 15 (an account from before the rule, or a band
  // changed since), the app explains that accounts start at 16 instead, and keeps only Account
  // settings open for backup, sign-out and deletion. Neither takes the screen from the
  // workout in progress itself (/workout while S.active): there they wait until it is finished,
  // discarded or left. Every other route stays gated while a workout runs, so a running workout
  // is no way around them.
  const [ageAgain, setAgeAgain] = useState(false)
  // An account just made on the first screen: its band is on the way (startAgeCarry), not asked.
  const ageCarry = useStore(s => s.ageCarry)
  const carrying = !!user && ageCarry?.uid === user.id
  const ageWait = !ready || DEMO
  const ageAsk = !!authed && !ageWait && !carrying && (!ageBand || ageAgain)
  // Not while that band is on the way either: a guest copy pushed into the new account may say
  // 13 to 15 until the answer given for the account lands.
  const youngAccount = !!user && !ageWait && !carrying && ageBand === 'young'
  // Under 13 (see ageStop): every route, the running workout's too, and the Cloud account screen.
  // The workout is not lost: it stays in S.active for whoever answers next. Only another answer
  // lifts it, never a swipe or Back, and the old band is not used meanwhile.
  const ageStopped = !!authed && ageStop
  // Even on the permitted account-exit screen, the normal app chrome and setup stay gated.
  // Only the running workout's own screen is exempt.
  const ageGate = ageStopped || (!inWorkout && (ageAsk || youngAccount))
  // Signed in, the answer is the account's alone. A guest answering here answers for the guest
  // profile loaded, deliberately, so it goes to the device and that profile. (Only the first
  // screen's "Not you, or picked the wrong age?" leaves the profile alone, see views/Login.jsx.)
  const ageAnswer = band => { setAgeAgain(false); useStore.getState().setAgeBand(band, { device: !user }) }
  const stopAnswer = band => { useUI.getState().setAgeStop(false); ageAnswer(band) }
  // Ask the browser once to keep this site's storage, so the training on this device is not the
  // first thing cleared when space runs low. Never awaited (lib/backup-nudge.js).
  useEffect(() => { if (ready && authed && !DEMO) persistStorage() }, [ready, !!authed])
  const inApp = !!authed
  useLayoutEffect(() => {
    if (!inApp) return
    // Keep the signed-in surfaces out of the First Rep entry bundle.
    document.body.classList.add('iv-kinetic')
    import('./kinetic/skin.js').catch(() => {}) // base components remain usable offline
    return () => document.body.classList.remove('iv-kinetic')
  }, [inApp])
  // An assistant's consent link opened signed out (lib/connect-resume.js): kept while the sign-in
  // screens are up, and gone back to once, when there is a profile to answer it with. That is a
  // signed-in profile, not "Continue without account": the server answers a consent request only
  // for a session, so a guest's visit leaves the link kept for a sign-in that may still follow.
  useEffect(() => {
    if (!user) { keepConnect(loc.pathname); return }
    const to = takeConnect()
    if (to && to !== loc.pathname) navigate(to, { replace: true })
  }, [user, loc.pathname, navigate])
  // The first setup is through (sign-in or "Use on this device", and the phone's permission
  // steps): "Want a 1-minute tour?" once, on a profile with nothing logged yet, or "Finish the
  // tour?" once after one was closed halfway (lib/tour.js). In the first idle moment after the
  // screen settles (lib/tour-offer.js): never over a sheet, a dialog or a workout, never right
  // after a tap, and only once the copy is the account's own.
  const tour = useTour()
  const setupDone = authed && ready && !ageAsk && !youngAccount && !ageStopped
  // A tapped NFC sticker (components/Nfc.jsx): one that opened the app waits for the setup.
  useNfcTagLinks(setupDone)
  // A friend's routine link (components/RoutineShare.jsx): the same wait for the setup.
  useRoutineLinks(setupDone)
  const tourPending = useTourOffer(setupDone, loadTour)
  // Web route warming must not compete with first-run onboarding for the
  // startup idle slot. Direct navigation still imports its route on demand.
  useEffect(() => {
    // Connectivity hints can be false even when local assets are reachable.
    // The warm-up already treats each individual request as best-effort.
    if (setupDone && !tourPending && !tour) prefetchViews()
  }, [setupDone, tourPending, tour])
  // The boot screen in index.html covers the start; it goes once there is something to show.
  useEffect(() => { if (ready || authed) hideBoot() }, [ready, authed])
  // The entry's screen was revealed while its panel still held only the placeholder, so the
  // focus the panel was given moves on to the sign-in form's first control once that is drawn.
  useEffect(() => {
    if (!owned || !ready || authed) return
    const panel = document.querySelector('.first-rep .rep-auth')
    if (!panel || document.activeElement !== panel) return
    const first = panel.querySelector('button:not(:disabled), a[href], input:not(:disabled)') || panel
    first.focus({ preventScroll: true })
    if (first.getBoundingClientRect().bottom > window.innerHeight) first.scrollIntoView({ block: 'center' })
  }, [owned, ready, authed])
  if (!ready && !authed) return owned ? <PanelWait /> : (
    <div id="app">
      <div style={{ paddingTop: '44vh', display: 'flex', justifyContent: 'center' }}>
        <BrandMark height={28} />
      </div>
    </div>
  )

  // The legal pages come before every gate: they are for reading before anything is answered.
  const view = l => (CloudLegal && l.pathname.startsWith('/legal/') ? <CloudLegal page={l.pathname.slice(7)} /> : ageStopped ? <AgePage><AgeQuestion key="stopped" stopped onAnswer={stopAnswer} /></AgePage>
    : CloudAccount && l.pathname === '/account' ? <CloudAccount /> : !authed ? (entrance && !owned ? <FirstRep><Login /></FirstRep> : <Login />) : ageAsk && !(l.pathname === '/workout' && S.active)
    ? <AgePage><AgeQuestion onAnswer={ageAnswer} onUnder13={() => useUI.getState().setAgeStop(true)} onBack={ageAgain ? () => setAgeAgain(false) : undefined} /></AgePage>
    : youngAccount && l.pathname !== '/settings/account' && !(l.pathname === '/workout' && S.active) ? <AgePage><YoungAccountNotice onReask={() => setAgeAgain(true)} /></AgePage> : (
    <Routes location={l}>
      <Route path="/home" element={<Home />} />
      {/* A module switched off (Settings → Modules, lib/modules.js) takes its screens with it: the
          route falls through to the catch-all redirect below. The data stays where it is. */}
      {isOn(S, 'checkin') && <Route path="/checkin" element={<CheckIn />} />}
      {isOn(S, 'forge') && <Route path="/forge" element={<Suspense fallback={<RouteLoading />}><Forge /></Suspense>} />}
      {/* The public tour page (public/forge/index.html) is outside the app and cannot switch a
          module on: its "Enter Forge" link lands here, where the switch is written through the
          module rule and the explorer opens. A profile that does not come through here keeps
          the Forge off, and /forge on its own still falls through to Home. */}
      <Route path="/forge/enable" element={<ForgeEnable />} />
      <Route path="/plan" element={<Plan entryState={l.state} />} />
      <Route path="/plan/r/:id" element={<RoutineEdit planView={l.state?.planView} />} />
      <Route path="/plan/programmes" element={<Programmes />} />
      <Route path="/plan/prog/:id" element={<ProgrammeEdit />} />
      <Route path="/workout" element={<Workout />} />
      <Route path="/stats" element={<Stats entryKey={l.key} />} />
      <Route path="/history" element={<History />} />
      <Route path="/replacements" element={<Replacements />} />
      <Route path="/library" element={<Library searchRequest={l.state?.librarySearch} />} />
      <Route path="/muscles" element={<Muscles />} />
      {isOn(S, 'community') && <Route path="/community" element={<Community />} />}
      <Route path="/structural-balance" element={<StructuralBalance />} />
      <Route path="/tools" element={<Tools />} />
      <Route path="/start" element={<Onboarding />} />
      <Route path="/learn" element={<Learn />} />
      <Route path="/journal" element={<Journal />} />
      {isOn(S, 'body') && <Route path="/progress-photos" element={<ProgressPhotos />} />}
      {isOn(S, 'body') && <Route path="/measurements" element={<Measurements />} />}
      {isOn(S, 'nutrition') && <Route path="/nutrition" element={<Nutrition />} />}
      <Route path="/addons" element={<Suspense fallback={<RouteLoading />}><Addons /></Suspense>} />
      {/* The MCP connector's consent screen (api/oauth.js): an assistant sent the browser here. */}
      <Route path="/connect/:id" element={<Connect />} />
      {/* Use your subscription: openGym as a connector in Claude, ChatGPT or Gemini (sub-connect-146). */}
      <Route path="/assistants" element={<Assistants />} />
      <Route path="/settings" element={<SettingsRoute />} />
      <Route path="/app-help" element={<SettingsRoute appHelp />} />
      <Route path="/settings/:page" element={<SettingsRoute />} />
      {/* Until boot has asked /api/me, the cached user may be from before an admin grant (or there is
          none yet): a reload on /admin waits for the answer instead of bouncing to Home. */}
      <Route path="/admin" element={user?.admin ? <Admin /> : ready ? <Navigate to="/home" replace /> : null} />
      {/* The dashboard decides for itself once the config is in, so a deep link survives the boot. */}
      {user && <Route path="/trainer" element={<Trainer />} />}
      {user && <Route path="/trainer/m/:id" element={<Trainer />} />}
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  ))
  const showPreview = !!preview && preview !== loc.pathname && authed && !ageAsk && !youngAccount && !ageStopped
  const hasToolbar = path => authed && !ageGate && !tour &&
    !(path === '/workout' && S.active) && path !== '/start' && !path.startsWith('/connect/')

  // Everything outside #app. In the entry's screen the app draws no #app of its own, so these
  // go to the document root, where they are when the app mounts itself.
  const layers = (
    <>
      {/* Outside #app: the view's fade-in animates a transform, and a fixed element inside it
          would ride along with the page for the length of it. Decides for itself when to show —
          including on the sign-in screen, when the server has just ended the session. */}
      <SyncBanner />
      {!noTabs && !ageGate && <TabBar onStart={startOrPreview} onPick={startPickerSheet} />}
      {!noTabs && !ageGate && authed && <ScrollTopButton off={loc.pathname === '/workout'} path={loc.pathname} />}
      <RestTimer />
      {/* A circuit's clock, the whole screen (lib/circuit.js): opened from its card in the workout. */}
      <CircuitPlayer />
      <Modals />
      <RitualHost />
      <Toast />
      <TimerFlash />
      {tour && authed && !ageGate && <Suspense fallback={null}><Tour /></Suspense>}
      {/* Seasonal decoration (lib/seasonal.js): nothing, and nothing loaded, out of season. Never
          over a running workout or the first-launch screens. */}
      {authed && !(loc.pathname === '/tools' && new URLSearchParams(loc.search).has('repbuddy')) && <SeasonalLayer hidden={inWorkout || loc.pathname === '/workout'} />}
      {/* Your year in openGym (components/WrappedEntry.jsx): nothing loaded until it is opened. */}
      {authed && isOn(S, 'motivation') && <WrappedLayer ready={setupDone} />}
    </>
  )
  return owned ? <>{view(loc)}{createPortal(layers, document.getElementById('root'))}</> : (
    <>
      {/* One page per route, keyed on it: a view that throws is contained, and switching tabs
          re-mounts the boundary, so the tab bar is always a way out. While an edge swipe back
          is under way the page it goes back to sits underneath (Page `under`), and as the swipe
          lands it simply stays: same key, same parent, so React keeps it instead of mounting
          the route again. */}
      <div id="app" className={entrance ? 'rep-entry' : undefined}>
        {(hasToolbar(loc.pathname) || (showPreview && hasToolbar(preview))) && <AppToolbar measureOnly={!hasToolbar(loc.pathname)} />}
        <Page key={loc.pathname} loc={loc} render={view} toolbar={hasToolbar(loc.pathname)} motion={pageMotion(pathRef.current, loc.pathname, navType)} />
        {showPreview && <Page key={preview} loc={previewLoc(preview)} render={view} under toolbar={hasToolbar(preview)} scrollY={scrollPositions.get(preview) || 0} />}
      </div>
      {layers}
    </>
  )
}

// The location the page underneath renders with: the entry it will be, when history knows it.
const previewLoc = pathname => ({ pathname, search: '', hash: '', state: null, key: keyBefore(pathname) || 'back-preview' })

/* Keep the fixed back-preview at the same document origin as the page it becomes. The toolbar
   can grow with text size or translation, and its margin changes at workspace breakpoints. */
function AppToolbar({ measureOnly = false }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    const app = el?.parentElement
    if (!app) return
    const measure = () => {
      const css = getComputedStyle(el)
      const space = el.getBoundingClientRect().height + (parseFloat(css.marginTop) || 0) + (parseFloat(css.marginBottom) || 0)
      document.body.style.setProperty('--iv-toolbar-space', `${space}px`)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      document.body.style.removeProperty('--iv-toolbar-space')
    }
  }, [measureOnly])
  return <div ref={ref} className={'iv-app-toolbar' + (measureOnly ? ' is-measuring' : '')} inert={measureOnly || undefined} aria-hidden={measureOnly || undefined}>
    <BrandLogo size={18} className="iv-toolbar-brand" /><AppNavigator measureOnly={measureOnly} />
  </div>
}

/* One route's page. `under`: the page an edge swipe back is about to return to, drawn beneath
   the current one (index.css .page.under): fixed, at the scroll position it was left at, inert
   and hidden from assistive tech, so nothing in it can be tapped, focused or read out while it
   only shows. When the swipe lands it becomes the page in place (same element, same state, no
   second mount, no fade): the styles the gesture painted on it go, and App puts the window back
   at that scroll position in the same frame. */
function Page({ loc, render, under = false, toolbar = false, scrollY = 0, motion = 'fade' }) {
  const ref = useRef(null)
  const wasUnder = useRef(under)
  const arrival = useRef(motion)
  const promoted = wasUnder.current && !under
  const art = toolbar && pageArt(loc.pathname)
  useLayoutEffect(() => {
    if (under || !wasUnder.current) return
    const el = ref.current
    if (el) { el.style.transform = ''; el.style.transition = ''; el.style.visibility = '' }
  }, [under])
  return <div ref={ref} className={'page' + (under ? ' under' : wasUnder.current ? '' : arrival.current === 'push' ? ' vpush' : arrival.current === 'pop' ? ' vpop' : ' vfade')}
    data-page-art={art || undefined} style={art ? { '--page-art': 'url("' + new URL('./station/' + art + '.webp', document.baseURI).href + '")' } : undefined}
    data-path={loc.pathname} data-promoted={promoted ? '' : undefined} data-toolbar={under && toolbar ? '' : undefined}
    role={under ? undefined : 'main'} aria-hidden={under || undefined} inert={under || undefined}>
    <div className="page-in" style={under && scrollY ? { transform: `translateY(${-scrollY}px)` } : undefined}>
      <ErrorBoundary>{render(loc)}</ErrorBoundary>
    </div>
  </div>
}

// `skipBoot`: the entry mounted this a second time after a boot that already ran (it drew the
// first-rep screen, then found the visitor was not at the entrance after all).
export default function App({ skipBoot = false }) {
  const boot = useStore(s => s.boot)
  const ready = useStore(s => s.ready)
  useEffect(() => { if (!skipBoot) boot() }, [boot, skipBoot])
  // Cloud edition: back from the server's sign-in with a refusal, as someone who stays in the
  // app on this device's profile. The sign-in screen that says why is not shown to them, so it
  // is said here (lib/cloud/link-watch.js).
  useEffect(() => {
    if (!CLOUD || !ready) return
    import('./lib/cloud/link-watch.js').then(m => {
      const st = useStore.getState()
      m.tellLinkFailure({ arrival: oidcArrival(), guest: st.isGuest(), label: oidcLabel(st.config), toast: msg => useUI.getState().toast(msg), clear: clearOidcArrival })
    }, () => {})
  }, [ready])
  // Android system back — sheet, then page, then press-again-to-exit (see lib/back.js)
  useEffect(() => {
    let stop = null, gone = false
    initBackButton().then(fn => { if (gone) fn(); else stop = fn })
    return () => { gone = true; stop?.() }
  }, [])
  // iOS: swipe from the left edge for the page's own back button (lib/edge-swipe-back.js)
  useEffect(() => installEdgeSwipeBack(), [])
  const [seen] = useState(() => window.location.hash)
  return <HashRouter><Shell /><MissedMove seen={seen} /></HashRouter>
}
