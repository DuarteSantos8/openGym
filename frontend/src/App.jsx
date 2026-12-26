import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DEMO } from './lib/demo.js'
import { useDailyWebdav } from './lib/use-daily-webdav.js'
import { offlineBuild } from './lib/build-caps.js'
import { hideBoot } from './lib/boot.js'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { setWeightDecimals, isoOf } from './lib/format.ts'
import { withWatchForm } from './lib/daily-form.js'
import { accentValue, applyAccent } from './lib/accent.js'
import { seasonAccent } from './lib/seasonal.js'
import { setLang, useLang, baseLang, t } from './lib/i18n.js'
import { effectiveLang } from './lib/default-lang.js'
import { setPlayOnSilent, setVibrate, setAlarmBuzzer, setNativeBuzzer } from './lib/sound.js'
import { setKnownBands } from './lib/bands.js'
import { buzzAsAlarm } from './lib/rest-alert.js'
import { setNav, notePath, keyBefore, navToWorkout, nav } from './lib/nav.js'
import { onGymReminderOpen, readGymConfig, readGymLeft, onGymLeft } from './lib/gym-reminder.js'
import { startForgotten, keepGoing } from './lib/forgotten-phone.js'
import { openForgottenPrompt } from './components/ForgottenPrompt.jsx'
import { autoGymHere } from './lib/gym-auto.js'
import { workoutVolume, pickedExerciseConfig } from './lib/history.ts'
import { setSystemAccent, setSystemBarsLight } from './lib/system-bars.js'
import { applyProfileSteps, profileStep } from './lib/weight-step.js'
import { stepPlaces } from './lib/progression.ts'
import { applyOrientation } from './lib/orientation.js'
import { initBackButton } from './lib/back.js'
import { installEdgeSwipeBack, BACK_PREVIEW_EVENT } from './lib/edge-swipe-back.js'
import { pageMotion } from './lib/page-motion.js'
import { startWatchSync, bindWatchAppActions, patchSetIn, patchWorkoutHrIn, watchStatus, watchClaimed, onWatchClaim, markDiscarded, notePhoneOpen, ensureWatchSet } from './lib/watch-sync.ts'
import { buildSessionEntry } from './lib/session-start.js'
import { EXIDX } from './lib/exercises.ts'
import { readWatchPrefs, readWatchStatus } from './lib/watch-settings.js'
import { startWatchRelay } from './lib/watch-relay.js'
import { startPhoneWorkout, setSessionDeadline } from './lib/phone-workout.js'
import { stampWorkout } from './lib/sync-merge.ts'
import { logWeighIn } from './lib/bodyweight.js'
import { startWidgetSync } from './lib/widgets.js'
import { startWidgetActions } from './lib/widget-logger.js'
import { startWidgetLinks } from './lib/widget-links.js'
import { startVoice, todayRoutineIds } from './lib/voice.js'
import { startLiveActivitySync, requestLiveFinish } from './lib/live-activity.js'
import { syncPrefs } from './lib/device-prefs-sync.js'
import CircuitPlayer from './components/CircuitPlayer.jsx'
import { useCircuit, wireCircuit, restoreCircuit } from './store/useCircuit.js'
import { useWakeLock, wantsWakeLock } from './lib/wakelock.js'
import { useQuiet } from './lib/wakelock-quiet.js'
import { installViewportGuard } from './lib/viewport-guard.js'
import { installChipDrag } from './lib/hchips.js'
import { syncPushSubscription } from './lib/push.js'
import { MOBILE, nativePlatform } from './lib/mobile.js'
import { isOn } from './lib/modules.js'
import { useTour } from './lib/tour.js'
import { useTourOffer } from './lib/tour-offer.js'
import { exitWorkoutEdit, beginWorkout, bwSheet, finishWorkoutNow, confirmSheet } from './sheets.jsx'
import { BrandMark } from './components/BrandLogo.jsx'
import TabBar from './components/TabBar.jsx'
import { startOrPreview, startPickerSheet } from './components/StartSheets.jsx'
import ScrollTopButton from './components/ScrollTopButton.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import Modals from './components/Modals.jsx'
import Toast from './components/Toast.jsx'
import SyncBanner from './components/SyncBanner.jsx'
import RestTimer from './components/RestTimer.jsx'
import TimerFlash from './components/TimerFlash.jsx'
import { SeasonalLayer } from './components/Seasonal.jsx'
import { WrappedLayer } from './components/WrappedEntry.jsx'
import { openDeviceLinkRedeem } from './components/Passkeys.jsx'
import { useAnimPacksBoot, useAnimOffer } from './components/Animations.jsx'
import { useNfcTagLinks } from './components/Nfc.jsx'
import { useRoutineLinks } from './components/RoutineShare.jsx'
import Login from './views/Login.jsx'
import MobileOnboarding from './views/MobileOnboarding.jsx'
import PermissionSteps from './views/PermissionSteps.jsx'
import Home from './views/Home.jsx'
import { tintCss } from './lib/streak-icons.js'
import Plan from './views/Plan.jsx'
import Workout from './views/Workout.jsx'
import { lazyView as lazyViewOf } from './components/LazyView.jsx'

// Screens most sessions never open (the Coach, the admin dashboard, photos, measurements, the
// balance check) are their own chunks rather than part of the code every start parses: ~200 KB
// of the main bundle. They are fetched once the app is idle after the start (the service worker
// and the phone build hold them locally anyway), so by the time one is opened it renders at once,
// in the same frame, as before; only a tap within the first moments can see one empty frame.
// (components/LazyView.jsx: the same element tree before and after, so nothing remounts.)
const views = []
const lazyView = load => lazyViewOf(load, views)
const Admin = lazyView(() => import('./views/Admin.jsx'))
const CoachChat = lazyView(() => import('./views/CoachChat.jsx'))
const Connect = lazyView(() => import('./views/Connect.jsx'))
const Measurements = lazyView(() => import('./views/Measurements.jsx'))
const CoachIntake = lazyView(() => import('./views/CoachIntake.jsx'))
const CoachSetup = lazyView(() => import('./views/CoachSetup.jsx'))
const Assistants = lazyView(() => import('./views/Assistants.jsx'))
const StructuralBalance = lazyView(() => import('./views/StructuralBalance.jsx'))
const Tools = lazyView(() => import('./views/Tools.jsx'))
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
const Library = lazyView(() => import('./views/Library.jsx'))
const Muscles = lazyView(() => import('./views/Muscles.jsx'))
// The community library of the server (views/Community.jsx): only with LIBRARY=on and the module on.
const Community = lazyView(() => import('./views/Community.jsx'))
const SettingsRoute = lazyView(() => import('./views/Settings.jsx').then(m => ({ default: m.SettingsRoute })))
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
  if (MOBILE) { setSystemBarsLight(de.dataset.theme === 'light'); setSystemAccent(accent) }
}

function Shell() {
  const navigate = useNavigate()
  const loc = useLocation()
  const navType = useNavigationType()
  const { S, user, ready } = useStore()
  // iOS: whether timer sounds get past the ring/silent switch (Settings → Sounds). Page-level,
  // so it is applied here on load and on change rather than at each beep.
  useEffect(() => { setPlayOnSilent(!!S.soundOnSilent) }, [S.soundOnSilent])
  // The band names the set lines read (lib/bands.js), in step before this render's set lines.
  setKnownBands(S.bands)
  // Settings → Vibrate, the same way: one page-level switch rather than a check at each buzz.
  useEffect(() => { setVibrate(S.vibrate !== false) }, [S.vibrate])
  // Display and voice, kept in the profile so every device signed in
  // shares them (lib/device-prefs-sync.js): a profile from another device is applied here.
  useEffect(() => { syncPrefs(useStore.getState().S, useStore.getState().update) }, [S.prefs])
  // Android app: "Vibrate when the phone is on silent" sends the end-of-rest buzz through the
  // native side as an alarm (#375). buzzAsAlarm answers false off Android, so iOS buzzes as before.
  useEffect(() => { setAlarmBuzzer(MOBILE && S.vibrate !== false && S.vibrateOnSilent ? buzzAsAlarm : null) }, [S.vibrate, S.vibrateOnSilent])
  // iPhone app: the page cannot buzz (no navigator.vibrate), its native side can.
  useEffect(() => { if (MOBILE) nativePlatform().then(p => { if (p === 'ios') setNativeBuzzer(buzzAsAlarm) }) }, [])
  // Store apps: which animation packs this device has, and the one the chosen quality wants for
  // the figure shown (components/Animations.jsx). Nothing on the web.
  useAnimPacksBoot()
  // Backup to WebDAV (#582): this device's daily copy, when one is set up (lib/webdav-run.js).
  useDailyWebdav(ready && !DEMO && !offlineBuild())
  // A circuit's clock that was running before a reload carries on from where it is now.
  useEffect(() => { if (!ready) return; wireCircuit(); restoreCircuit() }, [ready])
  // Back from "Sign in with OpenRouter" on the admin card (lib/openrouter-signin.js): the code in
  // the address is traded for the key, which becomes the instance's OpenRouter key. Admin only,
  // English like the rest of the admin card.
  useEffect(() => {
    if (!user?.admin || MOBILE) return
    import('./lib/openrouter-signin.js').then(async m => {
      if (!m.isWebReturn()) return
      const { api } = await import('./lib/api.js')
      const r = await m.finishWebSignIn({
        save: async key => {
          await api('/api/admin/coach/connect', { method: 'POST', body: JSON.stringify({ provider: 'openrouter', type: 'apikey', token: key, account: 'OpenRouter sign-in' }) })
          await api('/api/admin/coach/config', { method: 'POST', body: JSON.stringify({ provider: 'openrouter' }) })
        }
      }).catch(e => ({ ok: false, error: e.message }))
      useUI.getState().toast(r.ok ? 'Signed in with OpenRouter. The Coach uses it now.' : 'OpenRouter sign-in failed: ' + r.error)
      navigate('/admin', { replace: true })
    }).catch(() => {})
  }, [user?.admin])
  const isGuest = useStore(s => s.isGuest())
  const needsMobileOnboarding = useStore(s => s.needsMobileOnboarding)
  const permSteps = useStore(s => s.permSteps)
  const langV = useLang()   // re-renders the whole shell when the language (pack) changes
  useEffect(() => { setNav(navigate) }, [navigate])
  // Android: Settings → Screen orientation (#821), this device's own choice.
  useEffect(() => { if (MOBILE) applyOrientation() }, [])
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
  // with nobody having to visit Settings. Web only — the APK has no service worker.
  useEffect(() => {
    if (MOBILE || !user || !ready) return
    syncPushSubscription().catch(() => {})
  }, [user?.id, ready])
  // Opened from a device-link QR code (#95): once boot knows who is here, the sheet that redeems
  // it opens by itself — over the sign-in screen, or over the app for a guest or a signed-in
  // browser. Once per visit; closed, the code stays for the sign-in screen's own button.
  const linkCode = useStore(s => s.linkCode)
  const linkOffered = useRef(false)
  useEffect(() => {
    if (!ready || !linkCode || linkOffered.current) return
    linkOffered.current = true
    openDeviceLinkRedeem()
  }, [ready, linkCode])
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
  // ...but not for ever: a workout left quiet for 15 min lets the screen lock (lib/wakelock-quiet.js)
  const resting = useUI(u => !!(u.timer && !u.timer.ready && !u.timer.paused) || !!(u.work && !u.work.paused))
  // a circuit clock counts too: an interval step can run 60 min untouched, and our release is global
  const circuitOn = useCircuit(c => !!c.run && !c.run.ended && c.run.paused == null)
  const quiet = useQuiet(S.active, resting || circuitOn)
  useWakeLock(wantsWakeLock(S) && !quiet)
  // A running workout has the whole screen (v1.3.11): no tab bar, and the rest bar docks to the
  // bottom edge in its place. Its header's ⌄ goes back to the app, where the tab bar's Resume
  // brings it back. Finishing stays in the workout's own header and list, not in a bottom button
  // (owner, 2026-10-14: the bottom Complete / Finish button of #563 is gone again).
  const inWorkout = loc.pathname === '/workout' && !!S.active
  useEffect(() => {
    document.body.classList.toggle('no-tabbar', inWorkout)
    return () => document.body.classList.remove('no-tabbar')
  }, [inWorkout])
  // The chat owns the bottom of the screen as well: its composer sits where the tabs would be.
  // The first-launch card has no tabs either: they changed the route behind it.
  const noTabs = inWorkout || loc.pathname === '/coach' || needsMobileOnboarding || permSteps

  const authed = user || isGuest
  // The first setup is through (sign-in or "Use on this device", and the phone's permission
  // steps): "Want a 1-minute tour?" once, on a profile with nothing logged yet, or "Finish the
  // tour?" once after one was closed halfway (lib/tour.js). In the first idle moment after the
  // screen settles (lib/tour-offer.js): never over a sheet, a dialog or a workout, never right
  // after a tap, and only once the copy is the account's own.
  const tour = useTour()
  const setupDone = authed && ready && !needsMobileOnboarding && !permSteps
  // Google Play: the one-time offer of sharper animations, once set up and not mid-workout.
  useAnimOffer(setupDone && !inWorkout)
  // A tapped NFC sticker (components/Nfc.jsx): one that opened the app waits for the setup.
  useNfcTagLinks(setupDone)
  // A friend's routine link (components/RoutineShare.jsx): the same wait for the setup.
  useRoutineLinks(setupDone)
  useTourOffer(setupDone, loadTour)
  // The boot screen in index.html covers the start; it goes once there is something to show.
  useEffect(() => { if (ready || authed) hideBoot() }, [ready, authed])
  if (!ready && !authed) return (
    <div id="app">
      <div style={{ paddingTop: '44vh', display: 'flex', justifyContent: 'center' }}>
        <BrandMark height={28} />
      </div>
    </div>
  )

  const view = l => (!authed ? <Login /> : needsMobileOnboarding ? <MobileOnboarding /> : permSteps ? <PermissionSteps /> : (
    <Routes location={l}>
      <Route path="/home" element={<Home />} />
      {/* A module switched off (Settings → Modules, lib/modules.js) takes its screens with it: the
          route falls through to the catch-all redirect below. The data stays where it is. */}
      {isOn(S, 'checkin') && <Route path="/checkin" element={<CheckIn />} />}
      <Route path="/plan" element={<Plan />} />
      <Route path="/plan/r/:id" element={<RoutineEdit />} />
      <Route path="/plan/programmes" element={<Programmes />} />
      <Route path="/plan/prog/:id" element={<ProgrammeEdit />} />
      <Route path="/workout" element={<Workout />} />
      <Route path="/stats" element={<Stats />} />
      <Route path="/history" element={<History />} />
      <Route path="/library" element={<Library />} />
      <Route path="/muscles" element={<Muscles />} />
      {isOn(S, 'community') && <Route path="/community" element={<Community />} />}
      <Route path="/structural-balance" element={<StructuralBalance />} />
      <Route path="/tools" element={<Tools />} />
      <Route path="/journal" element={<Journal />} />
      {isOn(S, 'body') && <Route path="/progress-photos" element={<ProgressPhotos />} />}
      {isOn(S, 'body') && <Route path="/measurements" element={<Measurements />} />}
      {/* The MCP connector's consent screen (api/oauth.js): an assistant sent the browser here. */}
      <Route path="/connect/:id" element={<Connect />} />
      {/* Use your subscription: openGym as a connector in Claude, ChatGPT or Gemini (sub-connect-146). */}
      <Route path="/assistants" element={<Assistants />} />
      <Route path="/settings" element={<SettingsRoute />} />
      <Route path="/settings/:page" element={<SettingsRoute />} />
      {/* The Coach screens gate themselves on the instance config; the routes exist whenever the
          AI Coach module is on, so a deep link from a notification lands somewhere sane rather
          than on the catch-all. With the module off, Home is the sane place. */}
      {isOn(S, 'coach') && <Route path="/coach" element={<CoachChat />} />}
      {isOn(S, 'coach') && <Route path="/coach/intake" element={<CoachIntake />} />}
      {isOn(S, 'coach') && <Route path="/coach/proposal" element={<Navigate to="/coach" replace />} />}
      {isOn(S, 'coach') && <Route path="/coach/setup" element={<CoachSetup />} />}
      {/* Until boot has asked /api/me, the cached user may be from before an admin grant (or there is
          none yet): a reload on /admin waits for the answer instead of bouncing to Home. */}
      <Route path="/admin" element={user?.admin ? <Admin /> : ready ? <Navigate to="/home" replace /> : null} />
      {/* The dashboard decides for itself once the config is in, so a deep link survives the boot. */}
      {user && <Route path="/trainer" element={<Trainer />} />}
      {user && <Route path="/trainer/m/:id" element={<Trainer />} />}
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  ))
  const showPreview = !!preview && preview !== loc.pathname && authed && !needsMobileOnboarding && !permSteps

  return (
    <>
      {/* One page per route, keyed on it: a view that throws is contained, and switching tabs
          re-mounts the boundary, so the tab bar is always a way out. While an edge swipe back
          is under way the page it goes back to sits underneath (Page `under`), and as the swipe
          lands it simply stays: same key, same parent, so React keeps it instead of mounting
          the route again. */}
      <div id="app">
        <Page key={loc.pathname} loc={loc} render={view} motion={pageMotion(pathRef.current, loc.pathname, navType)} />
        {showPreview && <Page key={preview} loc={previewLoc(preview)} render={view} under scrollY={scrollPositions.get(preview) || 0} />}
      </div>
      {/* Outside #app: the view's fade-in animates a transform, and a fixed element inside it
          would ride along with the page for the length of it. Decides for itself when to show —
          including on the sign-in screen, when the server has just ended the session. */}
      <SyncBanner />
      {!noTabs && <TabBar onStart={startOrPreview} onPick={startPickerSheet} />}
      {!noTabs && authed && <ScrollTopButton off={loc.pathname === '/workout'} path={loc.pathname} />}
      <RestTimer />
      {/* A circuit's clock, the whole screen (lib/circuit.js): opened from its card in the workout. */}
      <CircuitPlayer />
      <Modals />
      <Toast />
      <TimerFlash />
      {tour && authed && <Suspense fallback={null}><Tour /></Suspense>}
      {/* Seasonal decoration (lib/seasonal.js): nothing, and nothing loaded, out of season. Never
          over a running workout or the first-launch screens. */}
      {authed && !needsMobileOnboarding && !permSteps && <SeasonalLayer hidden={inWorkout || loc.pathname === '/workout'} />}
      {/* Your year in openGym (components/WrappedEntry.jsx): nothing loaded until it is opened. */}
      {authed && isOn(S, 'motivation') && <WrappedLayer ready={setupDone} />}
    </>
  )
}

// The location the page underneath renders with: the entry it will be, when history knows it.
const previewLoc = pathname => ({ pathname, search: '', hash: '', state: null, key: keyBefore(pathname) || 'back-preview' })

/* One route's page. `under`: the page an edge swipe back is about to return to, drawn beneath
   the current one (index.css .page.under): fixed, at the scroll position it was left at, inert
   and hidden from assistive tech, so nothing in it can be tapped, focused or read out while it
   only shows. When the swipe lands it becomes the page in place (same element, same state, no
   second mount, no fade): the styles the gesture painted on it go, and App puts the window back
   at that scroll position in the same frame. */
function Page({ loc, render, under = false, scrollY = 0, motion = 'fade' }) {
  const ref = useRef(null)
  const wasUnder = useRef(under)
  const arrival = useRef(motion)
  const promoted = wasUnder.current && !under
  useLayoutEffect(() => {
    if (under || !wasUnder.current) return
    const el = ref.current
    if (el) { el.style.transform = ''; el.style.transition = ''; el.style.visibility = '' }
  }, [under])
  return <div ref={ref} className={'page' + (under ? ' under' : wasUnder.current ? '' : arrival.current === 'push' ? ' vpush' : arrival.current === 'pop' ? ' vpop' : ' vfade')}
    data-path={loc.pathname} data-promoted={promoted ? '' : undefined}
    aria-hidden={under || undefined} inert={under || undefined}>
    <div className="page-in" style={under && scrollY ? { transform: `translateY(${-scrollY}px)` } : undefined}>
      <ErrorBoundary>{render(loc)}</ErrorBoundary>
    </div>
  </div>
}

/** What a widget, shortcut, Siri or NFC link may do. Starts go through the preview-aware start. */
export const widgetLinkDeps = () => ({ getS: () => useStore.getState().S, nav, navToWorkout, start: startOrPreview, bwSheet, todayIds: todayRoutineIds, finishSheet: requestLiveFinish })

export default function App() {
  const boot = useStore(s => s.boot)
  const ready = useStore(s => s.ready)
  useEffect(() => { boot() }, [boot])
  useEffect(() => { prefetchViews() }, [])
  // Android system back — sheet, then page, then press-again-to-exit (see lib/back.js)
  useEffect(() => {
    let stop = null, gone = false
    initBackButton().then(fn => { if (gone) fn(); else stop = fn })
    return () => { gone = true; stop?.() }
  }, [])
  // iOS: swipe from the left edge for the page's own back button (lib/edge-swipe-back.js)
  useEffect(() => installEdgeSwipeBack(), [])
  // iPhone app with an Apple Watch, Android with Wear OS: the running workout goes to the watch,
  // its ticks come back (lib/watch-sync.js). A Zepp OS watch the same way over the user's own
  // server (lib/watch-relay.js), from the web app too. Without a paired watch, nothing is sent.
  useEffect(() => {
    let stop = null, gone = false, stopRelay = null
    if (MOBILE) startWatchSync({ useStore, useUI }).then(fn => { if (gone) fn(); else stop = fn })
    startWatchRelay({ useStore, useUI }).then(fn => { if (gone) fn(); else stopRelay = fn }).catch(() => {})
    // A session started on the watch starts here as the phone's Start does, with the watch's id
    // and start time, and no weigh-in question (the lifter is at the watch, not here).
    const unbind = bindWatchAppActions({
      start: (ids, { bw = null, ...opts } = {}) => beginWorkout(ids, bw, opts),
      // The watch's weigh-in: logged as the phone's check-in logs one (today's replaces today's).
      weighIn: ({ w, at }) => useStore.getState().update(s => { logWeighIn(s, w, at) }),
      // The watch's daily check-in (#1535): stored on its day as the phone's own, unless that day has one.
      dailyForm: ({ form, at }) => {
        const d = isoOf(new Date(at))
        if (withWatchForm(useStore.getState().S.dayForm, d, form)) useStore.getState().update(s => { s.dayForm = withWatchForm(s.dayForm, d, form) || s.dayForm })
      },
      // The watch removed its copies of deleted workouts from Apple Health: the phone's removal
      // runs again, finds them gone and stops retrying them.
      healthDeleted: () => { import('./lib/health-sync.js').then(m => m.syncHealth(useStore.getState().S)).catch(() => {}) },
      patchSet: (where, fields, opts = {}) => useStore.getState().update(s => {
        patchSetIn(s, where, fields, stampWorkout, { ...opts, recount: w => { w.vol = workoutVolume(w) } })
      }),
      // Session heart rate and 5-second averaged samples from the watch (#1370): kept on the workout
      // and cached in this phone's health file so Health Connect gets a HeartRateRecord beside it.
      workoutHr: ({ wid, hr, samples, n }) => {
        const findWorkout = s => (wid && s?.active && s.active.editingWorkoutId == null && s.active.id === wid)
          ? s.active
          : (wid && Array.isArray(s?.workouts) ? s.workouts.find(w => w && w.id === wid) || null : null)
        const prevW = findWorkout(useStore.getState().S)
        if (!prevW) return
        const prevWatchAvg = prevW.hr?.src === 'watch' && Number.isFinite(Number(prevW.hr.avg)) ? Number(prevW.hr.avg) : null
        const prevWatchMax = prevW.hr?.src === 'watch' && Number.isFinite(Number(prevW.hr.max)) ? Number(prevW.hr.max) : null
        if (hr || samples?.length) useStore.getState().update(s => { patchWorkoutHrIn(s, wid, hr, stampWorkout, samples) })
        if (MOBILE && samples?.length) {
          return import('./lib/health-sync.js').then(async m => {
            if (!findWorkout(useStore.getState().S)) return false
            const h0 = typeof m.loadHealth === 'function' ? await m.loadHealth() : null
            const priorEntry = h0?.hrSamples?.[wid]?.src === 'watch' ? h0.hrSamples[wid] : null
            const priorAvg = Number.isFinite(Number(priorEntry?.avg)) ? Number(priorEntry.avg) : prevWatchAvg
            const priorMax = Number.isFinite(Number(priorEntry?.max)) ? Number(priorEntry.max) : prevWatchMax
            const prior = priorEntry?.samples?.length
              ? {
                samples: priorEntry.samples,
                n: priorEntry.n,
                ...(priorAvg != null ? { avg: priorAvg } : {}),
                ...(priorMax != null ? { max: priorMax } : {}),
              }
              : null
            if (!findWorkout(useStore.getState().S)) return false
            const wrote = await m.recordWorkoutHrSamples(wid, samples, {
              src: 'watch', n, hr,
              S: () => useStore.getState().S,
              accept: () => Boolean(findWorkout(useStore.getState().S)),
            })
            if (prior && findWorkout(useStore.getState().S)) {
              useStore.getState().update(s => { patchWorkoutHrIn(s, wid, hr, stampWorkout, samples, prior) })
            }
            return wrote
          })
        }
      },
      // A set from the watch for a row the running workout does not have (the exercise taken out
      // here meanwhile, a routine changed since the watch last heard): the workout gets the row with
      // the set in it, the exercise built as adding it by hand builds it. Not for an exercise this phone does not know.
      ensureSet: (where, fields) => {
        let ok = false
        useStore.getState().update(s => {
          ok = ensureWatchSet(s, where, exId => (EXIDX[exId] ? buildSessionEntry(s, exId, pickedExerciseConfig(exId, undefined, s), null, null) : null), fields)
        })
        return ok
      },
      // A set the watch's set menu added or took out (lib/watch-sync.js addWatchSet, removeWatchSet).
      edit: fn => { let ok = false; useStore.getState().update(s => { ok = !!fn(s) }); return ok },
      // "Keep going" on a watch's "Still training?": the phone stops asking too (lib/forgotten-phone.js).
      stillHere: at => keepGoing(at),
      // Ticks from the watch are the workout screen's to apply: it opens, and drains the queue.
      openWorkout: () => { if (!String(window.location.hash || '').startsWith('#/workout')) navToWorkout() },
    })
    return () => { gone = true; stop?.(); stopRelay?.(); unbind() }
  }, [])
  // Settings → Workout → Forgotten workouts (lib/forgotten-phone.js): "Still training?" after a
  // quiet spell, "Looks like you left the gym" from the gym reminder, and the finish nobody answered.
  useEffect(() => {
    if (!ready) return
    return startForgotten({
      useStore, useUI,
      finish: opts => finishWorkoutNow(opts),
      // Discard from the card asks once more, as the workout screen's Discard does.
      discard: () => confirmSheet({
        title: t('Discard workout?'), message: t('The sets you logged in this session will be lost.'), confirmText: t('Discard'), danger: true,
        onConfirm: () => {
          const wid = useStore.getState().S.active?.id
          markDiscarded(wid)
          useStore.getState().update(s => { s.active = null })
          if (MOBILE && wid) import('./lib/health-sync.js').then(m => m.dropWorkoutHrSamples(wid, { S: () => useStore.getState().S })).catch(() => {})
          useUI.getState().stopRest(); useUI.getState().stopWork()
          nav('/home')
        },
      }),
      openPrompt: openForgottenPrompt(useUI),
      gymOn: () => readGymConfig().on,
      // Keep going here counts as the phone used in the workout: the watches' clocks start again too.
      noteUse: (wid, at) => notePhoneOpen(wid, at),
      readLeft: readGymLeft,
      onLeft: onGymLeft,
      sessionDeadline: setSessionDeadline,
    })
  }, [ready])
  // iPhone app on iOS 26+: the phone's own workout session when no Apple Watch app takes the
  // workout, so AirPods that measure the heart rate fill each set's, as the watch does (#818,
  // lib/phone-workout.js). Nothing on the web, on Android or on an older iOS.
  useEffect(() => {
    if (!MOBILE) return
    let stop = null, gone = false
    startPhoneWorkout({
      useStore, useUI,
      apply: patches => useStore.getState().update(s => {
        for (const { where, fields } of patches) patchSetIn(s, where, fields, stampWorkout, { recount: w => { w.vol = workoutVolume(w) } })
      }),
      watch: { status: watchStatus, claimed: watchClaimed, onClaim: onWatchClaim, prefs: readWatchPrefs, reported: readWatchStatus },
    }).then(fn => { if (gone) fn(); else stop = fn }).catch(() => {})
    return () => { gone = true; stop?.() }
  }, [])
  // Phone app: the Home Screen and Lock Screen widgets (lib/widgets.js, iPhone and Android) and
  // the workout's Live Activity (lib/live-activity.js, iPhone). Nothing at all on the web.
  useEffect(() => {
    if (!MOBILE) return
    const stops = [], gone = { v: false }
    const keep = fn => { if (gone.v) fn(); else stops.push(fn) }
    startWidgetSync({ useStore }).then(keep).catch(() => {})
    // Sets logged from the widget while the app was away (lib/widget-logger.js).
    startWidgetActions({ useStore }).then(keep).catch(() => {})
    startLiveActivitySync({ useStore, useUI, useCircuit }).then(keep).catch(() => {})
    return () => { gone.v = true; stops.forEach(fn => fn()) }
  }, [])
  // Phone app: a tap on a widget opens the screen it is about (lib/widget-links.js).
  useEffect(() => {
    if (!MOBILE) return
    let stop = null, gone = false
    startWidgetLinks(widgetLinkDeps())
      .then(fn => { if (gone) fn(); else stop = fn }).catch(() => {})
    return () => { gone = true; stop?.() }
  }, [])
  // iPhone app: weigh-ins Siri logged while the app was closed (lib/voice.js), brought in once.
  useEffect(() => {
    if (!MOBILE) return
    let stop = null, gone = false
    startVoice({ useStore, toast: msg => useUI.getState().toast(msg) })
      .then(fn => { if (gone) fn(); else stop = fn }).catch(() => {})
    return () => { gone = true; stop?.() }
  }, [])
  // Phone app: a tap on the gym reminder (lib/gym-reminder.js) opens the Start screen, or the
  // workout already running. Nothing on the web. A place linked to an equipment profile makes that
  // gym the active one on the way (lib/gym-auto.js, #808).
  useEffect(() => {
    if (!MOBILE) return
    return onGymReminderOpen(() => {
      if (!String(window.location.hash || '').startsWith('#/workout')) navToWorkout()
      autoGymHere()
    })
  }, [])
  return <HashRouter><Shell /></HashRouter>
}
