# Web scope inventory (IV-W1, Phase A2)

IronVane ships as ONE universal browser web app. Native packaging (Capacitor Android/iOS, the
watch apps, widgets, APK/IPA, store publication) is out of the web release gate. The native
source stays; nothing here removes it. Line numbers are against `iv/w1` (base `ca5e35595`).

## 1. Shared web functionality (runs in the browser as-is)

- The whole React app shell: `frontend/src/App.jsx` routing (App.jsx:340-390), `views/`, `sheets.jsx`,
  `components/`, the Zustand store persisted to `localStorage` (`store/useStore.js`), synced to the
  api when signed in (`lib/api.js`).
- The training domain in `lib/`: progression, 1RM, finish-workout, recovery, warmup-ramp,
  coach-adapt, workout-model, sync-merge. Pure helpers with tests beside them; used by web, phones
  and the api alike.
- Auth and sync: WebAuthn passkeys, the 409/merge sync protocol, web push reminders
  (`lib/push.js`; the phone's own scheduled notifications are the native twin, `lib/mobile.js:243`).
- Charts, the 3D mannequin, MediaPipe pose checks, maps, QR (`echarts`, `three`,
  `@mediapipe/tasks-vision`, `leaflet`, `lean-qr`, `jsqr`): served in the web bundle.
- Zepp OS watch relay: a watch reaches the user's own server, so it pairs from the browser too
  (`lib/watch-relay.js`; `App.jsx:573` starts it unconditionally, unlike the native
  `startWatchSync` at App.jsx:572).
- Voice settings and spoken cues: browser speech synthesis and `MediaRecorder`
  (`components/VoiceSettings.jsx` `canRecord`), NFC stickers via Web NFC on Chrome Android
  (`components/Nfc.jsx` `useNfcSupported`), camera capture via `getUserMedia`.
- PWA install, guest mode, demo build (`VITE_DEMO`), the Pages demo deployment
  (`.github/workflows/pages.yml`).

## 2. Browser-compatible functionality (native twins, web branch is real)

- Every `@capacitor/*` import in `src/` is dynamic and behind `MOBILE`
  (`lib/mobile.js:1-25`: "MOBILE is replaced at build time... the Capacitor plugins are only ever
  imported behind it"), so none lands in the web bundle. `MOBILE` itself is
  `import.meta.env.VITE_MOBILE === '1'` (`lib/mobile.js:20`).
- Share/export: the phone uses the native share sheet, the browser downloads the file
  (`sheets.jsx:3461,3473` plan/programme export; `sheets.jsx:4020` `saveFitFile` for .fit files).
- Rest alerts and reminders: web notifications + web push in the browser, native local
  notifications on the phones (`lib/rest-alert.js`, `lib/mobile.js:243-298`).
- Build channel: `getChannel()` answers `'web'` in a browser (`lib/channel.js:24,28`); the
  in-app updater row becomes "Get the Android app" (`views/Settings.jsx`, About page).
- Live widget (Lock Screen/Dynamic Island) is phone-only hardware, but its settings page works
  from the browser: it previews and configures what the phone shows
  (`components/LiveWidgetSettings.jsx:263-335`, web lede at the `!phone` branch).
- Integrations directory: the Apple Health / Health Connect cards stay visible in a browser,
  marked "Not available on this device" with no connect action (`lib/integrations.js:132`).
- Vibration/`navigator.vibrate`, wake lock, `playOnSilent` (WebKit-only): capability-gated per
  browser API, not per build.

## 3. Native-only implementations (never offered to a browser)

- `lib/mobile.js` file persistence (`nativeSave`/`nativeLoad`), auto-backup and the backup
  folder picker (lines 59-530); `lib/watch-sync.js` (Apple Watch/Wear OS/Garmin link);
  `lib/widgets.js` + `widget-logger.js` + `widget-links.js` (home-screen widgets);
  `lib/health-sync.js` (Apple Health/Health Connect); `lib/anim-quality.js`/`anim-packs.js`
  (downloadable store animation packs; `components/Animations.jsx:105` returns null off mobile);
  `lib/channel.js` build flavours; `lib/live-activity.js`; `lib/gym-reminder.js` (geofence);
  `lib/update.js` (sideload APK installer); `lib/scan.js` ML Kit scanner; `lib/system-bars.js`,
  `lib/orientation.js`, `lib/device-auth.js`, `lib/app-icon.js`.
- The shells themselves: `frontend/android/` (incl. `wear/`), `frontend/ios/` (watch apps,
  widgets, animation-pack downloader), `frontend/garmin/` (Monkey C), `watch-zepp/`,
  `fastlane/`, `frontend/capacitor.config.json`.
- Settings pages that exist only on the phones (`views/settings-pages.js:82` `WATCH_PAGES`,
  `pageVisible` rules at 96-121): `coach` (phone Coach setup, :96), `network` (:98), `watches`
  (:106), `watch` (:108), `wear` (:110), `garmin` (:112), `gym`/`gym-find`/`gym-edit` (:118),
  `apple-health` (:120), `health-connect` (:121). `App.jsx:340-390` has no native-only route;
  everything lives under `/settings/:page` behind `SettingsRoute`'s `pageVisible` redirect
  (`views/Settings.jsx`, SettingsRoute).
- First-start permission steps and mobile onboarding: `lib/onboarding-perms.js:57`
  (`if (!mobile) return []`), `views/PermissionSteps.jsx`, `MobileOnboarding`.
- Build/publish scripts: `build:mobile` (VITE_MOBILE build + `cap sync` + mobile bundle check,
  `frontend/package.json:13`), `check-mobile-bundle.mjs`, `check-app-media.mjs`,
  `check:native-localizations` (`frontend/package.json:19`; it validates Android `res/` XML and
  iOS `InfoPlist.strings`, `frontend/scripts/check-native-localizations.mjs:8-16`). Note
  `npm test` chains it (`frontend/package.json:15`), which is why CI's frontend job runs
  `npx vitest run` directly (`.github/workflows/test.yml:195`).

## 4. Shared code needing an adapter

- `lib/mobile.js` is the adapter seam itself: every export checks `MOBILE` or catches a failed
  dynamic `@capacitor/*` import, so the web build folds it away (header comment, lines 1-25).
- `views/Settings.jsx` rows follow one pattern: `MOBILE ? native control : web control or
  nothing` (e.g. About page's updater row, Data page's `Auto-backup on changes` at
  `{MOBILE && <Row .../>}`, Workout page's `Animation quality`). The Settings root and pages are
  driven by `pageVisible` (section 3), so the same JSX serves web and phones.
- `components/LiveWidgetSettings.jsx` branches on `os = MOBILE ? platformNow() : null`
  (:268): the phone gets the status/try section, the browser the preview-and-configure lede.
- `lib/integrations.js:132` `cardState` is the adapter for the health-store cards.
- Print (`lib/print-doc.js`), share (`sheets.jsx`), scan (`lib/scan.js`: WebView camera when no
  ML Kit), buzz (`lib/rest-alert.js` `buzzAsAlarm` off Android): one entry point, two branches.
- Duplicated-by-design pairs (`lib/sync-merge.js`/`api/sync-stamps.js`, `lib/nudge.js`/`api/nudge.js`,
  `lib/queue.js`/`api/queue.js`, `lib/glyphs.js`/`api/coach/core/glyphs.js`) are web infrastructure
  used by every client; change both sides together.

## 5. Obsolete release workflows for the web gate

- `.github/workflows/test.yml` `android` job (:639-690): Gradle JVM tests, sideload/Play/F-Droid/
  Offline APK flavours, Wear OS. Native-only.
- `.github/workflows/ios.yml` (gate/simulator/ui-tests/device-archive): the iPhone app. Native-only.
- `frontend/package.json` `build:mobile` (:13) and `check:native-localizations` (:19, chained by
  `npm test` :15): native packaging and native localization. The web gate must run
  `npx vitest run`, not `npm test`.
- `frontend/scripts/check-mobile-bundle.mjs`, `check-app-media.mjs`: the mobile flavour's own
  guards (referenced by the android path filter, test.yml:137).
- The Garmin Monkey C check (`node garmin/check.mjs`, test.yml:221-222) lives in the frontend CI
  job but checks only the Connect IQ app; it is not a web gate item.
- Local web gate (`scripts/web-acceptance.sh`): checks from test.yml's `frontend` (:172, including
  build, season clock, locales, bundle syntax and fatigue probe), `e2e` (:294, with media staging
  and the self-hosted and Cloud Chromium/WebKit projects by default), `api` (:341, including the
  Coach core plain-Node import check), `mcp` (:396, including `check:node-loadable`), and `catalogue`
  (:445), plus the dependency audit from `audit.yml` (:46-47, requires npm registry access).
  The local gate enforces a bundle budget; CI only reports bundle size (test.yml:208-210).
- CI-only deployment-adjacent web checks, not run by the local script: `ui-layout` (test.yml:253)
  and `images` (test.yml:496). Release packaging (APK/IPA, store submission, `docs/APP_STORES.md`)
  happens on the release machine, never in CI.
