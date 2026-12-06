# ADR 0016 — One universal web app, no native shells

**Status:** Accepted by the owner on 2026-12-05. Implemented on branch `iv/universal`.

## Decision

Ironvane ships as one web app for every screen: desktop, Android, iPhone and iPad. The Capacitor
shells for Android and iOS are removed, together with the Apple Watch, Wear OS and Garmin
Connect IQ apps and every code path that only ran inside them. Features that only a native shell
could provide are dropped. Where the web has its own way to do the same job, the web way stays.
Native features may come back later, one by one, each as its own decision.

The owner's words: "remove the android or iphone connector this is a full web app compatible with
android and ios as far as screen, functionality or some features connections but goal is
universal web application". Asked to choose, the owner picked web fallbacks over keeping native
code, and a separate stacked pull request with its own full gate.

## What goes, and what replaces it

| Removed | Web replacement, if any |
|---|---|
| Android and iOS shells (`android/`, `ios/`, `capacitor.config.json`, the `VITE_MOBILE` build) | The PWA: `manifest.json`, `sw.js`, Add to Home Screen |
| Phone pairing with a server, OIDC app sign-in, Cloudflare Access service tokens on the phone | Normal web sign-in on the server's own origin |
| The file mirror of the state and the on-device "no server" mode | Server sync; guest mode in the browser |
| Native rest-over alarm, its notification buttons, and vibrate-on-silent | Web Push from the server; the in-page timer, beep and vibration |
| Apple Health and Health Connect read and write | Apple Health export file import |
| Apple Watch, Wear OS, Garmin and Zepp OS watch apps, Settings → Zepp OS watch and the Watch module | None |
| Widgets, Live Activity, lock-screen card | The workout strip in the page |
| Gym reminder by location, NFC tag auto check-in | Web NFC where the browser has it |
| ML Kit barcode scanner | The browser camera scanner |
| Alternative app icons, in-app APK updater, F-Droid and "openGym Offline" flavours | None |
| Bring-your-own-key Coach on the phone | The server's Coach |

## Why

- One build and one test matrix (Chromium and WebKit) cover every device.
- No store review, signing keys or per-platform release work.
- The native paths were the largest source of code that the web acceptance suite could not
  exercise.

## Consequences

- Users of the native apps lose the features in the table above. The release notes say so.
- Server endpoints used only by the phone and watch apps were removed on 2026-12-06: `/api/pair/*`,
  `/api/oidc/app/redeem` with the OIDC app mode, and the watch relay `/api/watch/*`
  (`api/watch-relay.js`). A Bearer session an earlier pairing gave out still works until it
  expires or the profile signs out everywhere; an installed native app cannot pair again.
- `lib/watch-sync.js`, `lib/watch-settings.js`, `lib/watch-sim.js` and `lib/garmin-snapshot.js`
  were removed on 2026-12-06 with their tests. Nothing in the app started the watch protocol, and
  the rest and set helpers beside it were only reached through it. `lib/anim-packs.js`
  (store-delivered animation packs) and its Settings row, which rendered nothing on the web, were
  removed the same day.
