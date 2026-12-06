# openGym on a phone

openGym is one web app. It is the same page on a desktop browser, an Android phone, an iPhone and
an iPad, served by your own openGym server or a hosted one. There is no separate Android, iPhone or
watch app to install from a store any more. The native shells were removed so that every feature is
built, tested and shipped once, for every screen. [ADR 0016](next/adr/0016-universal-web-app.md)
records the decision.

## Putting it on the home screen

The app is an installable web app (a PWA: `frontend/public/manifest.json` and the service worker
`frontend/public/sw.js`). Once installed, it opens full screen with its own icon, like any other app.

| Device | How |
|---|---|
| **iPhone and iPad** (Safari) | Open your openGym address, tap **Share**, then **Add to Home Screen**. |
| **Android** (Chrome, Edge, Samsung Internet, Firefox) | Open your openGym address, then choose **Install app** or **Add to Home screen** in the browser menu. |
| **Desktop** (Chrome, Edge) | Click the install icon at the end of the address bar. |

Sign in once with your passkey or password. Your data lives on your server and syncs to every
device you sign in on, so a phone and a laptop show the same workouts. Where the server allows
guests, the browser can also keep a guest profile on that device only, without an account.

## What works the same on every screen

These work on every screen:

- logging, routines, plans and the rest timer;
- statistics, body weight, measurements and progress photos;
- the exercise library and its animations;
- backups to a file, CSV export and import, and the WebDAV backup;
- the Coach, where your server has it switched on;
- webhooks, Strava, the calendar feed, API tokens and MCP.

## What the phone apps did that the web does differently

| Was in the phone apps | On the web |
|---|---|
| A rest-over alarm with the screen locked (native notification) | Web Push from your server, where the browser allows it (iOS 16.4 or later needs the app on the home screen). The in-page timer, beep and vibration work as before. |
| Apple Health and Health Connect sync | Not available. Import an Apple Health export file instead ([DATA_IMPORTS.md](DATA_IMPORTS.md)). |
| Apple Watch, Wear OS, Garmin and Zepp OS watch apps | Not available. |
| Home-screen widgets, the Live Activity and the lock-screen card | Not available. The workout screen's strip shows what comes next. |
| The gym reminder based on your location | Not available. |
| The native barcode scanner (ML Kit) | The browser camera scanner, as on the desktop. |
| Alternative app icons | Not available: a web app's icon comes from its manifest. |
| A phone with no server (data only on the device) | Use guest mode in the browser (where the server allows guests), or a hosted instance. |

## Developing for phones

There is nothing extra to build. Run the web app as described in [CONTRIBUTING.md](../CONTRIBUTING.md).
Then open it on a phone on the same network, or use the browser's device emulation. The acceptance
suite runs the app in Chromium and WebKit (`npm run web-acceptance`), the engines behind Android and
iOS browsers.
