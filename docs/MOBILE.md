# The phone app (Android and iOS)

**Just want the app?** See [getting the app](#getting-the-app): the App Store (and the public
TestFlight beta) on an iPhone, the APK on Android. Then read
[how the phone app works](#how-the-phone-app-works) and
[connecting it to your server](#connecting-the-app-to-your-own-server). Everything from
[Prerequisites](#prerequisites) on is for building the app yourself.

## Getting the app

| | Where | Updates |
|---|---|---|
| **iPhone and iPad** | The [App Store](https://apps.apple.com/app/id6822275400). To test the next version early: the [public TestFlight beta](https://testflight.apple.com/join/RKATb61k) | the App Store or TestFlight |
| **Apple Watch** | Comes with the iPhone app | with the iPhone app |
| **Android, APK** | [GitHub release](https://github.com/DuarteSantos8/openGym/releases/latest) or [opengym.ch](https://opengym.ch). From v1.4.2 in three sizes: Standard (animations at 180 px), Plus (240 px) and HD (360 px, the biggest download) | the app itself, each size to its own kind |
| **Android, Google Play** | Coming: the account has to run a closed test first | Google Play, sharper animations as downloads |

The APK and the Google Play app are signed with the same key, so a phone can move from one to
the other, or between Standard, Plus and HD, without losing its data. How the store builds are made and
released is in [APP_STORES.md](APP_STORES.md).

## How the phone app works

openGym ships in two flavors from the same codebase:

| | **Self-hosted** (this repo's default) | **Mobile app** (`VITE_MOBILE=1`) |
|---|---|---|
| Runs | in any browser, against your own server | natively on iPhone / Android (Capacitor shell) |
| Accounts | passkey sign-in, one profile per person | none, the phone *is* the account |
| Data | synced to your server, readable on desktop | stays on the device (file in the app's private storage) |
| Reminders | Web Push from your server | native local notifications, no server involved |
| Exercise media | served by your server (`exercise-media/`) | packed into the app (`exercise-media/`) |

The mobile flavor never talks to a backend by default: no sign-in screen, no sync, no
telemetry. State is mirrored from `localStorage` into `opengym-state.json` in the app's
private data directory on every change (iOS is allowed to evict WebView storage under
pressure; the file mirror is the durable copy and is restored on launch). Backups go out
through the OS share sheet instead of a browser download.

### Connecting the app to your own server

On first launch the app asks how you want to use it. Alongside the fully local mode above,
you can instead **connect it to a self-hosted openGym server**: your data then lives there,
synced the same way the browser PWA does, instead of only on the phone. This is a mode of the
same app, not a different build or download.

Passkeys can't be used for this: the app's WebView runs at its own origin, which never
matches the real hostname WebAuthn needs. Instead you *pair* the device from a browser
that's already signed in: Settings → Account → **"Pair the mobile app"** first asks you to confirm
it's you (your passkey, or your password where password sign-in is on), then shows a one-time
code (valid 5 minutes, and a new one is a tap away once it runs out); enter your server's address and that code in the app (same first-launch screen,
or Settings → Account → **"Connect to my server"** later) to finish. Notes:

- Works offline too: the phone keeps its copy (and the file mirror) while connected, and
  changes made without a network go to the server as soon as it is reachable again.
- `https://` is best: it keeps the pairing code and the bearer token (the connection carries one
  instead of a cookie) off the network in plain text. A plain `http://` server on your home
  network works too since v1.3.11 (Android; #428): type the address with `http://` in front, for
  example `http://192.168.1.20:8080`. An address without a scheme is tried as `https://`, and when
  that gets nowhere on a home address, pairing tells you to add `http://`. The app also reminds
  you that http is not encrypted, so keep it to your own network. Your browser still needs a
  password to sign in there and make the code: passkeys only work over https (or `localhost`).
- Pairing says your server "refused the app's request (CORS)", or that "a login page or proxy
  rule replied instead of openGym", or fails with "Failed to fetch" on an older version, while
  the browser works? Something in front of openGym is answering the app instead: a reverse proxy
  handling the CORS preflight itself, adding a second `Access-Control-Allow-Origin`, or SSO /
  forward-auth on `/api/`. openGym answers the preflight and does its own sign-in; see
  [Phone app and CORS](SELF_HOSTING.md#phone-app-and-cors) for the fixes and a `curl` self-check.
- The token lasts `SESSION_DAYS` (90 by default, see `docs/SELF_HOSTING.md`) and renews
  itself: every time the app starts, a token past half its life is swapped for a fresh one.
  A phone that is used at all never runs out; one left unopened for longer than
  `SESSION_DAYS` has to be paired again.
- "Sign out everywhere" (Settings → Account, in the browser) revokes a paired app's access
  too: it's the same signed session token either way, just delivered over a header instead
  of a cookie. The phone has no passkey to sign back in with, so it has to be **paired
  again**; nothing on it is lost meanwhile (see below). See `/api/pair/create` and
  `/api/pair/redeem` in `api/server.js` for the exchange itself.
- Settings → Account → "Disconnect" first checks that your server has every change. If it has, the
  phone drops cleanly back to local mode. If not, it says how many changes are missing and
  offers **Try again**, **Export backup**, or **Disconnect anyway**, which keeps those
  changes on the phone and adds them back the next time it is paired with the same server
  and account.

### A server behind Cloudflare Access

If your server sits behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/)
(Zero Trust), the app can't do Access's interactive sign-in from inside its WebView. Use a
**service token** instead:

1. In Zero Trust → Access → Service Auth, create a service token and note its Client ID and
   Client Secret.
2. In the Access application for your openGym host, add a policy with the **Service Auth**
   action that includes that token.
3. In the application's **CORS settings**, enable **Bypass OPTIONS requests to origin**. The
   app runs on its own origin, so every request is preceded by a CORS preflight, and a
   preflight never carries the token. Without the bypass, Access refuses it and nothing
   gets through. The openGym API answers the preflight itself and allows both headers.
4. In the app, before connecting: first-launch screen → **Connection settings** (or the
   **Cloudflare Access** button in the Connect sheet), enter your server's address and the two
   values, then pair as usual. They can be changed later under Settings → **Server & sync** →
   **Cloudflare Access**.

The app then sends `CF-Access-Client-Id` and `CF-Access-Client-Secret` with every request to
the server address they were entered for (scheme, host and port), including the pairing itself,
and with nothing else: a pairing with any other address goes without them. Disconnecting from
the server removes them. Both are kept in the phone's secure storage (Android Keystore / iOS
Keychain), never in synced data or backups.

### A server that requires a client certificate (Android)

Android can present an installed client certificate to a reverse proxy that requires mutual TLS
(mTLS). You still sign in to openGym and pair the phone as usual. The certificate gets the app
through the proxy, and the pairing token gives it access to your openGym profile.

1. Get a client certificate and its private key from your server administrator as a password-protected
   `.p12` or `.pfx` file. In Android **Settings**, search for **Install a certificate**, choose
   **VPN & app user certificate**, and open the file. The menu name and path vary by device. If the
   server uses a private CA, install the trusted server CA separately under **CA certificate**.
2. In openGym, open **Connect to my server**, enter the HTTPS address including any non-default
   port, then tap **Client certificate (mTLS)** and **Select client certificate**. Pick the credential
   in Android's dialog, tap **Done**, and connect with your pairing code. If you skip selection,
   openGym opens the picker if the server requests a certificate and the health check cannot
   confirm a working connection. It waits for your choice before sending the pairing code.
3. Use **Settings → Account → Server & sync → Client certificate (mTLS)** to check, change or clear your
   selection. Tap **Sync now** to retry. Clearing the selection leaves the credential installed
   in Android. Disconnecting revokes openGym's authorization and removes the phone's copy of the
   paired profile, then opens a fresh local profile. If Android cannot remove a saved selection
   during disconnect, openGym blocks its use and retries removal before certificate use or pairing.
   Synced workouts stay on the server. Unsent changes
   saved by **Disconnect anyway** are kept aside until you reconnect to the same account and server.

**Select client certificate** and **Change client certificate** check the server over HTTPS
before opening Android's picker. The picker uses the key types and issuers the server currently
accepts, including after a CA rotation. If the check cannot get those requirements, you can retry
or tap **Choose without server filters**. Choose a certificate your server administrator accepts.
A canceled or unsuccessful replacement keeps your existing selection. If your server changes
its accepted certificates, use **Change client certificate** before pairing again. Changing
the selection applies to your current connection even if the new pairing code fails.
While checking a different address, openGym preserves the paired server's WebView connections.
For a different server that requires a client certificate, use a pairing code to connect.
A cached decision for that address may mean you need to use the fallback picker.

The app remembers Android's credential alias for the exact HTTPS hostname and port. The default
HTTPS port and an explicit `:443` are equivalent. A different hostname or port needs its own
selection. Android keeps the private key in its credential store. If the picker is empty, check
that you installed a client certificate with its private key in the same Android profile as
openGym. If the proxy rejects it, check expiration, the client CA and the server's own TLS
certificate. Replace the selection and retry. openGym clears WebView's client-certificate
preferences after a change. If an older WebView still uses the previous connection, force stop
openGym in Android Settings and reopen it to restart the network stack.

The WebView needs direct network access to the proxy, including on private networks, and the proxy
must let CORS preflights through to openGym. Protected API requests stay in the WebView. If a
WebView's local-network policy blocks the address, the native HTTP fallback cannot supply the
certificate. Android pairing and paired API requests refuse redirects. If the proxy asks for a
certificate but serves a public health response, choose a client certificate or tap **Continue**
to try pairing without one. The proxy can still require a certificate for redemption.
The same choice applies before signing in with an identity provider. After the browser
returns, Android can check the route again before redeeming the one-time code. A configured
client certificate keeps redemption in the WebView.
On a native HTTP route, a health check can follow same-origin 307 or 308 redirects to find the
server's mount path before sending the one-time redemption request.
If an existing Android pairing still points to a redirect, pair again using the final server
address. Export a backup first if you have unsynced edits. Choose the ZIP to include media.
Changes kept for the old address stay separate. To recover them, open **Server & sync**,
tap **Changes kept for** the old account and choose **Save as a backup file**. This JSON
file excludes media. Verify the destination account before using **Data & backup → Import
backup**. Choose **Merge them in** if offered to keep newer workouts. A replacement
overwrites the current profile.

To switch to a different account at the same address with a client certificate, disconnect
first, then select the certificate for the new account. Otherwise the server may consume
your code before openGym can identify the account and decline the switch.

Android media uploads report completion after transfer. The app budgets transfer time by file
size at 10 KiB/s, up to three hours, plus one minute for response headers. Proxy and server
timeouts can apply sooner.
Android's background missed-day and gym reminder checks reuse the paired server's selected
certificate and refuse redirects.
They use the phone's local data if the certificate is unavailable or the server cannot be reached.
The system browser manages its own certificate selection for OIDC and pairing-code creation.
If the proxy blocks browser-based sign-in on your phone, configure an accepted client certificate
in the browser. You can also get a code under **Settings → Account → Pair the mobile app** from a signed-in
browser that can already reach the instance. Use a code from the new instance when switching
to a different certificate-protected address while still paired.

See [Phone app and CORS](SELF_HOSTING.md#phone-app-and-cors) for proxy setup and the
[Android mTLS test procedure](dev/ANDROID_MTLS.md) for a disposable Nginx lab.

### Connection states

Settings → Account → **Server & sync** shows the server, the account, how things stand, when the phone
last held exactly what the server holds, how many changes are still waiting, and a **Sync
now** button that says how it went. Whenever the app is *not* connected, a line under the
status bar says so on every screen, and stays until the condition is gone:

| The line says | What it means | What to do |
|---|---|---|
| *Offline. Your changes are saved on this device…* | No answer at all: no network, the server is down, or it did not answer within 20 s (60 s for an upload). | Nothing, it syncs by itself once the server is reachable. **Try again** checks at once. |
| *Your server answered with an error (HTTP 502)…* | The server (or the proxy in front of it) answered with an error. The code is the one the server sent. | Check the server and its proxy logs; **Try again** once it is back. A 413 means the proxy's upload limit is too small (`client_max_body_size`). |
| *Your server's address answered with something other than openGym (HTTP 200)…* | Something else answered in the server's place, typically a proxy's sign-in page or a catch-all that serves the web app for `/api/*`. | Let `/api/*` through to the openGym API unchanged, including the `Authorization` header. |
| *Your server no longer accepts this phone…* | The server refused the phone's token (401): "sign out everywhere", the account disabled, a `data/secret` that was replaced, a token older than `SESSION_DAYS`, or a proxy with its own login that rejects `Authorization: Bearer`. | **Pair again**: in a signed-in browser open **Settings → Account → Pair the mobile app** and enter the new code. The address is already filled in. |
| *This phone is no longer paired with your server…* | A phone that an earlier version of the app unpaired by itself after its token was refused. The address is gone. | **Pair again**, typing the address. |
| *On this phone only, not connected to a server* | Local mode, chosen at first launch or after Disconnect. Said quietly. | Nothing, or **Connect** to pair with a server. |

Don't want the line? Settings → Look & Home → **Show connection status** turns it off (it is on
by default, and the setting travels with your profile). A phone kept local on purpose then shows
nothing at all. On a phone with a server, a problem (offline, an error, a refused phone, or
changes still waiting after a few seconds) puts a small orange dot on the **Home** tab and on
the Settings gear instead; Settings → Account → Server & sync says what it is.

In every one of these states the phone keeps its data and every change you make. Pairing
again with the **same account** merges what the phone kept with what the server has (new
workouts from both sides, the later edit of each routine, the newer copy's settings), and
nothing needs to be exported first. Pairing with a *different* account keeps the first
account's unsent changes aside on the phone until that account comes back.

Where the phone keeps things, in case you ever need them by hand:

- `opengym-state.json` in the app's private data directory: the durable copy of everything
  on the phone, written after every change (not reachable without a rooted phone or `adb`
  on a debug build). `opengym-state-owner.json` beside it says which account that copy
  belongs to: a paired phone only ever takes the file back for that account.
- `opengym-stash.json`, same directory: changes kept by "Disconnect anyway" or by another
  account pairing, waiting for their server and account.
- `Documents/openGym/opengym-backup-YYYY-MM-DD.json`: only with Settings → Data & backup → **Auto-backup on
  changes** switched on: a dated copy after every finished workout or edited routine, in a
  folder of its own under the phone's Documents folder, where a file manager or a sync app
  (Syncthing, a cloud folder) can reach it without taking the rest of Documents along. One
  file per day; each new copy deletes all but the newest 14 of these dated files in that
  folder. Nothing else is deleted, in that folder or anywhere: other files you keep there, and
  the copies versions before 1.3.9 wrote straight into `Documents/`, stay until you remove
  them yourself. Settings → Data & backup → **Import backup** reads any of them back, wherever it is.
  On Android, Settings → Data & backup → **Backup folder** (under Auto-backup) picks another folder with the
  system folder picker (a sync app's folder, an SD card) and the copies go there instead,
  pruned to the same 14. The choice belongs to this phone and does not sync. If the folder
  stops accepting copies (the permission revoked, the folder deleted), they go to
  `Documents/openGym` again and Settings says so until you choose the folder again or tap
  **Use default folder**.

### Photos and videos of your own exercises

An exercise you create can carry one photo, GIF or short video, and a link to a video or guide.
The file is prepared on the phone before it is kept anywhere: a photo is re-encoded (at most
1600 px, WebP or JPEG; the location and camera data a phone writes into a photo do not
survive), a GIF loses its comment and metadata blocks, and an MP4/MOV keeps its picture and
sound while its metadata and any GPS or sensor track are zeroed. The original file name is
never stored.

- **Where it lives:** `Library/opengym-media/` in the app's own storage (iOS's Library folder,
  Android's files directory), one file per photo or video named by its SHA-256, plus a small
  `index.json`. The state keeps only a reference of a few hundred bytes. A MOV is stored with
  an `.mp4` name so the WebView plays it.
- **Local mode:** that folder is the only copy. **Export with photos & videos (.zip)** in
  Settings → Data & backup writes a zip with the usual JSON backup and every file, through the share
  sheet; **Import backup** takes that zip back. The daily auto-backup stays JSON only.
- **Paired with a server:** files go up to the server (`PUT /api/media/{hash}`) and come down
  with the phone's token into the same folder, so they show offline too. A file that has not
  reached the server yet is owed like an unsynced change: **Disconnect** says so and keeps it.
  Big files wait for Wi-Fi unless you tap Settings → Data & backup → **Photos & videos**.
- **Backups:** Android's cloud backup leaves `opengym-media/` out
  (`res/xml/backup_rules.xml`, `res/xml/data_extraction_rules.xml`): Auto Backup drops an
  app's whole backup past 25 MB, and a few videos would take the state file down with them. A
  device-to-device transfer keeps it. iOS includes Library in iCloud and computer backups.
- **Permissions:** Android already has the camera (Capacitor's WebView answers the progress-photo
  camera's `getUserMedia` with it). iOS asks for the camera
  (`NSCameraUsageDescription`, now also for photos and videos of exercises, for filming a
  set and for the progress-photo camera) and, to record a video with sound from the picker, the microphone
  (`NSMicrophoneUsageDescription`).

### Filming a set

During a workout, **Film this set** in a set's menu (and **Film a set** under More in the
exercise's ⋯ menu) records a short video for that set, or picks one from the phone's videos. It
uses the same file input, ingest, folder and sync as the photos above; what is particular:

- **Recording:** a file input with `accept="video/*" capture="environment"`. iOS opens its camera
  in video mode; Android's WebView (Capacitor's `BridgeWebChromeClient`) sends
  `MediaStore.ACTION_VIDEO_CAPTURE` to the camera app, which needs the `<queries>` entry for that
  action in the manifest since Android 11 (without it the button opens the file picker). On
  Android the camera app may also keep its own copy in the gallery; that copy is the camera
  app's, not openGym's.
- **Length and size:** the server's `videoSec` and `videoMB` from `/api/config`, or 60 s and
  100 MB in local mode. A longer video is refused before it is kept. A big one is first made
  smaller on the device (lib/video-shrink.js, v1.4.5): it plays once, unseen, onto a canvas at
  most 1280 px on its long side, and the WebView's own MediaRecorder writes it again at a bitrate
  that fits the cap, without the sound, so it takes as long as the clip (the button counts up the
  percent). MP4 (H.264) where the WebView can write it (iOS, Chrome 126+ WebViews): any clip over
  12 MB. Where only WebM can be written, only a clip over the cap, since a WebM does not play
  everywhere. A clip that cannot be shrunk (no recorder, no length) is kept as filmed, and one
  still over the cap after shrinking is refused with a line saying a shorter clip will fit.
- **Where it lives:** on the set, `set.media = [ref]`, one per set and at most 24 per workout. In
  local mode only in `opengym-media/`. Paired, it goes up with the workout once it is saved,
  unless **Keep videos on this phone only** was on when it was filmed (the ref then says
  `local: true`): the sync never sends it, Settings counts it as kept on this phone, and other
  devices show "On the phone that filmed it". A sign-out still treats it as owed and keeps it
  aside with the stash, since it is the only copy.
- **Deleting:** a removed set, a deleted workout or Remove on the video takes the reference away;
  the file goes with the local clean-up (after its one-hour grace) and the server's GC, like any
  removed photo. A copied set does not take the video along.
- **Privacy:** never in a Coach request, an MCP answer (only a count), a share card, Wrapped, a
  PDF, a CSV or a plan file. The zip backup carries the files, as it does every photo.

Worth checking on a real device after changes here, since no test runs a WebView: a short
video autoplays muted in the Android WebView; a long video seeks from its `_capacitor_file_`
URL on both platforms; an iPhone photo arrives as JPEG and an iPhone video (HEVC or H.264 MOV)
plays; the zip export opens the share sheet.

### Health Connect (Android)

Settings → **Health Connect** writes finished workouts and weigh-ins to Health Connect, Android's
on-device store for health data, where other apps (Google Fit, Samsung Health, a smartwatch app…)
can read them. It is off until the user turns it on, and nothing is asked of Health Connect before
that.

- **What is written:** each finished workout as an exercise session: its start and end, its name
  as the title, the exercises and sets as "Copy as text" writes them as the notes, and a type
  (strength training as soon as one exercise is not cardio; walking, running, stationary bike,
  elliptical or stair machine for a cardio-only workout on a catalogue machine; "other" otherwise).
  Each weigh-in as a weight record, in kilograms, at its own time: a day from before (one weigh-in,
  no time) keeps the id `opengym-bw-<day>`, every other weigh-in is `opengym-bw-<day>-<id>`. Removing
  one weigh-in removes its record; removing a day removes all of them. A workout without a real start and end is left
  out rather than given made-up times. `src/lib/health-connect.js` works this out; its tests
  pin it.
  Since v1.4.5 each set of a strength session is an `ExerciseSegment` too (its move from
  `src/lib/health-segments.js`, else weightlifting, with its reps, ending at the set's tick); a
  segment Health Connect refuses leaves the session without segments rather than unwritten.
- **Permissions.** The manifest declares `WRITE_EXERCISE`, `WRITE_WEIGHT` and, since v1.4.3,
  `READ_HEART_RATE` and `READ_WEIGHT` (see "Reading back" below), and since v1.4.5 `READ_BODY_FAT`,
  `READ_LEAN_BODY_MASS`, `READ_BONE_MASS`, `READ_BODY_WATER_MASS` (#1014) and `READ_BASAL_METABOLIC_RATE` for the body-composition
  switch, shown under Body measurements and kept in `opengym-health.json` only (on the iPhone: body
  fat and lean body mass from Apple Health). Also since v1.4.5 `READ_SLEEP`, `READ_RESTING_HEART_RATE`,
  `READ_HEART_RATE_VARIABILITY` and `READ_STEPS` for the vitals switch (`readVitals`, lib/vitals.js:
  the Daily form card in Stats and the check-in's sleep), kept in `opengym-health.json` only; on the
  iPhone sleep analysis, resting heart rate, HRV (SDNN) and step count from Apple Health. Each is
  asked for only when its switch is turned on, after an explanation in the app.
  No background permission.
- **No duplicates.** Every record carries openGym's own id as its `clientRecordId`
  (`opengym-w-<workout id>`, `opengym-bw-<day>`), so writing it again replaces it. An edited workout
  or weigh-in is written again; a deleted one is removed from Health Connect.
- **This phone only.** Whether it is on, and a fingerprint of each record already written, live in
  `opengym-health.json` in the app's data directory, never in the synced state: it does not travel
  to a server, into a backup export, or to a second phone. It works the same in local mode and
  paired with a server, because the writing happens on the phone.
- **When it writes:** after each save (finishing a workout, a weigh-in, an edit), when the app comes
  back to the foreground, and once at launch. While it is off, a save costs nothing: the file is
  read once at launch and kept in memory.
- **Turning it off** asks whether to keep what openGym wrote in Health Connect, as the user's own
  data, or to remove exactly those records.
- **Where it shows:** Android 14 and later have Health Connect built in. On Android 9–13 it is an
  app of its own, and the card offers its store page until it is installed. Below Android 9 (the
  app supports Android 7) Health Connect does not exist and the card is not shown.
- **The library:** `androidx.health.connect:connect-client` 1.1.0 (the version is pinned in
  `android/variables.gradle`), called from Java (`HealthConnectPlugin.java`) through `runBlocking`
  on a worker thread, so the Android project stays Java-only. The library asks for minSdk 26;
  `tools:overrideLibrary` keeps the app at 24 (Android 7.0) and the plugin checks the version
  before touching it.
- **Privacy link.** Health Connect's "why does this app ask?" link opens the app through the two
  activity-aliases in the manifest; `MainActivity` then opens https://opengym.ch/privacy, the same
  policy the Play listing names (Play requires that).

Worth checking on a real device after changes here: turning it on shows Health Connect's own
permission screen; a finished workout appears in Health Connect within a few seconds; deleting it
in openGym removes it there; turning it off with "remove" leaves no openGym record behind.

#### Reading back: heart rate and weigh-ins (v1.4.3, #544, #127)

Two more switches in the same card (Android: Health Connect, iPhone: Apple Health), each off by
default, each independent of writing and of the other:

- **Heart rate from your watch.** For each workout finished in the last 24 hours, the heart-rate
  samples between its start and end (+5 min) are read: `HC.readHeartRate({ from, to })` →
  `{ samples: [[ms, bpm]] }`. `lib/heart-rate.js` `hrFromSamples` splits them over the sets: a set
  ends at its tick (`at`) and lasts as long as its reps (3 s each, 15-120 s), seconds or minutes
  take, never starting before the previous tick (the same estimate as the .fit export); its rest
  runs to the next set. A set gets `hr` / `restHr` (`{ avg, max }`, the Apple Watch fields) only
  when it has none yet, so the Apple Watch's live reading is never replaced. Sparse sources (median
  gap over 20 s, a band that saves once a minute) and workouts without ticks get only the session's
  reading, `w.hr = { avg, max, src: 'hc' | 'ah', n }`, replaced later only by a fuller read from
  the same hub (Garmin and Fitbit sync late) and never when `src` is `'watch'`. Re-read at most
  every 10 minutes (2 after coming back to the foreground) until the 24 hours are over.
- **Weigh-ins from other apps.** `HC.readWeights({ since })` → `{ records: [{ t, kg, id, origin,
  clientId }] }`: 30 days back the first time (what Health Connect gives without the history
  permission), afterwards from the newest seen minus two days. `lib/health-read.js` `mergeWeighIns`
  keeps every sample with its time as a weigh-in of its day (#859, `lib/weigh-ins.js`), under an id
  made from the hub's own record id, so two phones reading the same sample add it once. It skips
  openGym's own records (`clientRecordId` `opengym-*`, origin `ch.duartesantos.opengym*`), a sample
  at a minute the day already has a weigh-in for (typed in, or read before), one removed in openGym
  (the day's `gone`), and a whole day deleted in openGym after it was measured, and converts to lb
  for an lb profile. Imported weigh-ins carry `src` and are never written back (`healthRecords`
  leaves them out); typed ones stand beside them, and the daily-value setting picks the day's number.
- **Foreground only.** Reads run at launch, on resume and after saves, never in the background.
  No `READ_HEALTH_DATA_IN_BACKGROUND`, no `READ_HEALTH_DATA_HISTORY`; old workouts are not filled in.
- **Device-local state** in `opengym-health.json`: `readHr`, `readWeight`, `wCursor`, `seen` (what
  was imported, per hub sample), `hrTried` (when each recent workout was last read), `readError`.
- **iPhone:** `AppleHealthPlugin.swift` `readHeartRate` / `readWeights` through `HKSampleQuery`;
  the plain-value conversion is `WatchCore/Sources/WatchCore/HealthReadCore.swift` (compiled into
  the app, tested by `swift test`). Apple Health never says whether reading was allowed, so a
  refusal reads nothing. The usage string (`NSHealthShareUsageDescription`) says what is read.
- **Synced fields:** `set.hr`, `set.restHr`, `w.hr`, `bodyweight[].src` are plain optional fields;
  the server keeps them through every writer (`api/test/sync-hr.test.js`).
- **Emulator check:** Google's Health Connect Toolbox can insert heart-rate and weight records on an
  API 34+ emulator; see the v1.4.3 notes for the run.

#### Heart rate from AirPods on the iPhone (iOS 26, #818)

AirPods Pro 3 and Powerbeats Pro 2 measure the heart rate, but iOS turns their sensor on only while
an app on the iPhone runs a workout session, which third-party apps may do since iOS 26. So the
iPhone runs one, the same `HKWorkoutSession` + `HKLiveWorkoutBuilder` the Apple Watch app runs:

- **When:** the iPhone app on iOS 26 or later, the Apple Health switch on (no switch of its own), a
  live workout (not one logged afterwards, not the tour's practice), and no Apple Watch app taking
  it. "Taking it" means the watch sent a heart rate or any event for that workout while its Apple
  Health is on, or the watch app is reachable right now with Apple Health on. A watch that could
  take it gets 15 s after the start to show up (the phone opens the watch app then); if it takes
  the workout later anyway, the phone's session is dropped unsaved. One workout in Apple Health,
  never two. `lib/phone-workout.js` `phoneSessionPlan` decides, its tests pin it.
- **Per set:** the native side (`ios/App/App/PhoneWorkoutPlugin.swift`) keeps every reading with its
  own time (builder statistics, an anchored query, and a fresh `HKSampleQuery` whenever the page
  asks, for readings saved while the phone was locked). The page works out `set.hr` / `set.restHr`
  as the watch does: a set from the end of the rest before it (or the tick before it, when that rest
  was cut short) to its own tick, a rest from the tick until the rest timer ran out or the next set
  was ticked (`liveHrPatches`). They go through the same `patchSetIn` as the watch's `setHr`, and
  only into sets without a reading, so merge and display are unchanged. The page may sleep in
  between; the sets are worked out when it wakes.
- **Live readout:** a small "♥ 128" in the workout header while a reading is under a minute old.
- **Apple Health:** finishing saves the live workout (`finishWorkout`, sync id `opengym-w-<id>`,
  version 1, the workout's name as `OpenGymTitle`). `AppleHealthPlugin.saveSession` asks
  `PhoneWorkoutLedger` and skips its post-hoc write for it, as it does for the watch's copy (it waits
  up to 20 s for a save still in flight). Discarding drops it (`discardWorkout`), and so does
  removing it from Apple Health (`AppleHealthPlugin.remove` clears its ledger entry).
- **AirPods out:** readings stop, the session keeps going, they resume when the buds go back in.
- **Crash or kill:** iOS keeps the session and hands it back on the next launch
  (`UIScene.ConnectionOptions.shouldHandleActiveWorkoutRecovery` in `AppDelegate`,
  `recoverActiveWorkoutSession`); the page adopts it for its workout by the sync id it was started
  with, rest windows included (kept in `localStorage`).
- **Background mode:** `processing` in `UIBackgroundModes`, as in Apple's iPhone sample ("Building
  a workout app for iPhone and iPad", WWDC25 session 322). Not watchOS's `workout-processing`, which
  Apple lists for the watch only.
- **Permissions:** nothing new. The Apple Health switch already asks to save workouts and read the
  heart rate; the usage strings say AirPods too.
- **Below iOS 26** the plugin answers `{ supported: false }` and nothing runs.

Worth checking on a real iPhone on iOS 26 with AirPods Pro 3: buds in from the start; put in
mid-workout; taken out and put back; the screen locked across rests; with the watch app in use (one
workout in Apple Health, the watch's).

### Animation quality and the animation packs (store apps)

Settings → Workout → **Animation quality**, in the store apps only (the web and a self-hosted
server show nothing new): **Auto** (360 px on a phone, 720 px on a tablet), **Still only** (no
animation, just the still), **Built in** (the files inside the app), or 240, 360, 480, 720 or
1080 px. Plus **Download over Wi-Fi only** (on by default) and, per pack on the device, its size
and **Delete**.

- **Licence first.** The animations are licensed from Gym visual. The repository, the web build
  and every self-hosted server only ever have the 180 px files. Anything larger reaches people
  only inside the official store apps: built into the package, or as an **Apple-hosted asset pack**
  (Background Assets, iOS 26) or a **Play asset pack** (Play Asset Delivery) that the store
  delivers. Never from a server of
  ours, never at a URL anyone can fetch. No tool here opens a media file; packs are planned from
  file names alone.
- **The packs.** One per quality and figure: `anim-<px>-male`, `anim-<px>-female` for 240, 360,
  480, 720 and 1080, all on demand. A figure's pack holds every drawing that figure shows: per
  catalogue exercise its drawing for that figure, or its own when it is drawn once (those are in
  both packs). Inside a pack a drawing sits at `<packId>/<drawing id>.webp`, so the male and the
  female pack of a quality (which share every drawing made once), or two qualities, never claim
  the same path in the one tree Background Assets reads all packs as.
  `node scripts/media/make-pack-manifests.mjs <out>` writes, per pack, the ids and the manifest
  `xcrun ba-package` takes (`fileSource` `<px>/<id>.webp`, relative to a source root with one
  folder per quality), plus a summary. `--layout clip` writes `clip/<id>.webp` instead.
- **What shows** (`src/lib/anim-quality.js`, `clipSources`): the chosen quality's pack for the
  figure shown if it is installed, else the next smaller installed pack of that figure, else the
  built-in file, then the still. Never a blank, and never the other figure's drawing. Custom
  exercises keep their own media (`components/CustomMedia.jsx`) and never go through any of this.
- **Downloads.** Choosing a quality whose pack is not there starts its download for the figure
  shown, and the built-in animations show meanwhile; switching the figure (Look & Home → Exercise
  drawings) fetches the other figure's pack of that quality. Auto does the same, over Wi-Fi.
- **This device only.** The choice is kept in the WebView's localStorage (`gym_anim_v1`), never in
  the synced profile: packs are downloaded per device, and a phone and an iPad want different
  sizes. Switching quality or figure never writes the profile; `src/lib/anim-data-safety.test.js`
  holds that, and that every exercise a profile refers to keeps a picture at every quality.
- **iOS:** `AnimationPacksPlugin.swift` (`AssetPackManager`: status, download with progress,
  remove, the folder of a pack's files). Before iOS 26 it answers "unavailable" and the setting
  offers only Still only and Built in. Apple-hosted packs need the downloader extension
  `ios/App/AnimationPacksDownloader` (a `StoreDownloaderExtension`), added and embedded by
  `ios/ci/add-asset-downloader.rb` (run once and commit the project; CI runs it until then), the
  Info.plist keys `BAAppGroupID`, `BAHasManagedAssetPacks`, `BAUsesAppleHosting`, and the App
  Group `group.ch.opengym.app` on the app and the extension. `scripts/ios/finish-ipa.sh` signs the
  extension with its own profile (`EXT_PROFILE`).
- **Android:** in the `play` flavour the same interface goes through Play Asset Delivery (status,
  download with progress, Wi-Fi only with Play's own prompt for mobile data, remove) for the packs
  its `assets/anim-packs.json` lists, and serves their files to the page at
  `https://localhost/_opengym_pack/<packId>/<drawing>.webp`, never a file path. Nothing downloads
  unasked there: at the first start on an unmetered network with the pack's size plus 1 GB free
  (the plugin's `network()`), a one-time sheet offers the quality Auto picks, with Later; a pick in
  Settings is a yes too (`lib/anim-packs.js` offerFor, needsConsent). The pack modules
  are generated on the release machine by `scripts/android/make-asset-packs.mjs` and never
  committed. The `sideload` flavour (the APKs) answers "unavailable" and only ever has its
  built-in animations: 180 px in the Standard APK, 240 px in Plus, 360 px in HD. Each APK's updater
  stays with its own kind (`pickApk` in `lib/update.js`, told by `VITE_APK_VARIANT`).

App Store Connect, once: the App Group `group.ch.opengym.app`; the bundle id
`ch.opengym.app.AnimationPacksDownloader` (an app extension); the App Groups capability on
`ch.opengym.app` and on the extension, both with that group; an App Store provisioning profile
for each; then the ten packs uploaded as Apple-hosted background assets for the app.

Worth checking on a device: picking 720 px starts a download that shows its progress; the
animation sharpens once it is done; Delete frees the space and the animation falls back; on
cellular with Wi-Fi only on, it waits; Still only shows stills everywhere a workout shows media.

### Gym reminder (#614)

Settings → Reminders → **Gym reminder**, in the phone app only (the web build has no such page:
a browser cannot watch where you are with the page closed). Off by default. The gyms are plain
Settings rows (name, address, radius; "Off" on one that is switched off), the last row adds one.
Adding is search first, like a maps app (`views/GymReminder.jsx` `GymFindPage`): the app's search
field, "Current location" as the first row, results as you type (after a 350 ms pause, newest
question wins) with distance, a kind hint and the address. A pick opens the editor
(`GymEditPage`): a small map card with the pin fixed in the middle and the map moving under it,
the radius as a circle, a "show where I am" button; then Name, an on/off switch, the radius as
Small 75 m / Medium 120 m / Large 200 m (a saved gym with another radius keeps it as a fourth
choice), the notification text, Save, "Open in Apple Maps / Google Maps" and Remove.

- **iPhone search: Apple Maps.** `ios/App/App/GymMapPickerPlugin.swift` answers `complete`
  (two MKLocalSearchCompleters, one filtered to fitness centres, those first), `resolve` (one
  MKLocalSearch for the row picked) and `reverse` (CLGeocoder, the address of a spot). It keeps
  nothing and needs no API key. A build without these calls (1.4.4 build 45 had a full-screen
  picker instead) answers `UNIMPLEMENTED`, and `lib/gym-places.js` uses OpenStreetMap from then on.
- **Android search (and the iPhone fallback): OpenStreetMap data.** The type-ahead asks Photon
  (`photon.komoot.io`, built for search-as-you-type; fair use): at least two letters, at most one
  request every 500 ms, answers cached for the session, repeats in flight not sent again, a
  User-Agent naming the app, biased to where you are, gyms ranked first, `lang` only where Photon
  has it (en, de, fr). If Photon fails, Nominatim answers within its policy (one request a second,
  cached). The address of a moved pin is Photon's reverse lookup, once per spot.
- **The map, both phones:** Leaflet (`components/GymMap.jsx`) with standard OSM tiles and
  attribution (tile usage policy), darkened by a CSS filter in dark mode (no second provider:
  CARTO's dark basemaps need an API key now). "Open in Google Maps" / "Open in Apple Maps" open
  plain links, no key, no SDK.

Each gym has a radius (100 m by default, 50 to 500), an optional text and an `off` flag (kept on
the list, not watched: both native sides skip it when they arm the regions). Up to 20 gyms (iOS watches at
most 20 regions per app). Walking into one posts "Gym spotted. Ready for your workout? 💪"; a tap
opens the Start screen (or the running workout).

- **Equipment here (#808).** With equipment profiles set up, the editor has an "Equipment here"
  row: a profile (each one is a gym with its own plates, dumbbells, bars and machine stacks,
  `lib/gym-inventory.js`) or "Don't switch". Kept on the place as `equip` (native storage only,
  like the rest). A tap on the arrival notification, a check-in sticker, or a workout started
  while the phone is inside that place's radius makes it the active gym, with a toast "Using Home
  gym equipment" (`lib/gym-auto.js`). Only when location is already allowed: nothing here asks for
  it. A session with a set done already is not switched from here; the workout header's gym chip
  does that, after a question.

- **No nagging** (`src/lib/gym-reminder.js` `skipReason`, the same rule in
  `GymReminderRules.java` and `ios/App/GymReminderCore`): at most once a day, not after a workout
  logged today, not on a day note that excuses today, not while a session started in the last
  12 hours runs, and only inside the optional time window (an overnight one wraps). The phone
  decides when the gym is entered, from what the page last told it (`GymReminder.status`, sent
  after every save of the profile and on every return to the app).
- **Trained on another device?** A workout logged on the web or another phone that this phone has
  not synced yet: before posting, a paired phone asks its server (`GET /api/nudge-check`, the same
  few bytes the missed-day check uses) whether today is done, bounded to **3 seconds** (Android:
  a future with a timeout around `HttpURLConnection`, so a hanging DNS lookup cannot stretch it;
  iOS: an ephemeral `URLSession` with 3 s timeouts plus a hard stop). "Done" keeps it quiet and is
  remembered for the rest of the day. No server (local only), offline, an error or no answer in
  time: the phone's own status decides, as before. The page hands over the server and its headers
  with `GymReminder.server` (`lib/gym-reminder.js` `pushGymServer`); Android keeps them encrypted
  with the app's Keystore key (`NudgeCheck.seal`), iOS in the Keychain (this device only).
- **Locations stay on the phone.** The gyms live only in the native side's own storage: Android
  `shared_prefs/opengym_gym_reminder.xml`, left out of cloud backup and device transfer
  (`res/xml/*_rules.xml`); iOS `Application Support/gym-reminder.json`, excluded from backups. The
  WebView's storage keeps only an on/off flag (it is part of phone backups), the synced profile
  and backup files never see any of it.
- **Android:** the platform's proximity alerts (`LocationManager.addProximityAlert`), no Google
  Play Services, so the APK and F-Droid builds have it too. Location while in use is asked when
  you add a gym from where you stand; "Allow all the time" (`ACCESS_BACKGROUND_LOCATION`) only
  after the in-app explainer, and from Android 11 on that is the system's settings page.
  `GymReminderReceiver` gets the alert, `GymReminderBootReceiver` registers the alerts again after
  a restart or an app update. An alert added while you are already inside reports an entry at once;
  entries in the first 90 s after arming are ignored. How soon an entry is noticed is the system's
  call: Android's geofencing service asks for a fix only every 30 min for a background app
  (`location_background_throttle_proximity_alert_interval_ms`) and otherwise piggybacks on fixes
  other apps cause. On a phone with Google Play Services those come often; on a phone without
  (and indoors, where GPS may not get a fix at all) the nudge could come half an hour late.
- **Approach check (Android):** every gym also gets a wide proximity alert, the approach zone
  (800 m, or 5× the radius for big ones; `GymReminderRules.approachOf`). Entering it starts
  `GymScanService`, a location foreground service. While every gym is more than 400 m away it asks
  for cheap fixes (fused at balanced power every 30 s; below Android 12 the network provider), and
  for GPS-grade ones every 15 s only closer in (back to cheap past 500 m; #1477). It stops at the
  first of: inside a gym (then the usual no-nag rule and the server check decide), beyond every
  approach zone + 250 m, today settled meanwhile, **5 minutes without coming 75 m closer** (unless
  within 200 m of a gym's edge, the car park), or **15 minutes**. At most **3 checks a day**, none
  once today is settled (fired, trained, excused, outside the window), so a normal day costs one
  check of a few minutes, and a phone that sits inside an approach zone at home or at work spends
  about 5 minutes of cheap location per check instead of 15 of GPS.
  Its notification is a silent one on its own channel (`gym-reminder-check`, IMPORTANCE_MIN) and
  goes away with the check (Android holds a new foreground-service notification back for up to
  10 s, so a check that ends quickly may never show one). Catch: Android 12+ lets a background app start a foreground service
  only with an exemption, and a proximity alert is not one (checked on the emulator:
  `ForegroundServiceStartNotAllowedException`). It works with openGym's battery use on
  **Unrestricted** (started directly) or with "Alarms & reminders" allowed (an exact alarm half a
  second later starts it); the gym page shows this as "Quick arrival check" and leads to the app's
  settings. Without either, the gym's own alert still fires on the system's schedule. Trade-offs
  considered: the Play Services Geofencing API would give ~2 min latency on the `play` flavour
  without any of this (and its transitions do exempt a service start), but adds a Google
  dependency and a second code path; a periodic location poll would cost battery all day for one
  arrival. Google Play: the `play` flavour now also declares a `location` foreground service type,
  which needs the foreground-service declaration in the Play Console next to the background
  location one (same feature, same video).
- **iOS:** region monitoring (`CLLocationManager`, `GymReminderPlugin.swift`). Needs **Always**
  location and Precise Location; no background location mode is declared (region monitoring does
  not need one). iOS relaunches the app in the background on arrival; `AppDelegate` makes
  `GymReminderCenter` the location delegate at launch so the event lands. On an iPhone with an
  Apple Watch the notification shows on the watch as usual.

Testing on the Android emulator: `scripts/android/gym-reminder-emulator.sh <debug apk>` saves a
gym, moves the phone far away and then inside the radius, and checks the notification, the tap
(lands on `#/workout`) and the no-nag rules. `adb emu geo fix` alone is not enough there: it feeds
the GPS provider, while proximity alerts are fed by the fused provider, so the script replaces that
with a shell test provider (`cmd location providers ...`). Android polls proximity alerts at most
every 30 min on its own (`location_background_throttle_proximity_alert_interval_ms`), faster
whenever other apps get fixes; the script lowers it to 15 s. On a real phone that means the nudge
usually comes within minutes, at worst about half an hour after you walk in.

`scripts/android/gym-reminder-approach-emulator.sh <debug apk>` (EXEMPT=battery|alarm|none) proves
the approach check with the throttle left at Android's default: the app is closed, the phone
waits in the approach zone, the check starts (its location request shows in `dumpsys location`),
then the phone walks in at 1.4 m/s and the time from crossing the radius to the notification is
measured; then the server check against a fake paired server on the host (trained elsewhere:
quiet; a black-holed server: posts after the 3 s bound; no server: posts).

### Routine links: "Share with a friend" (v1.4.4)

A routine (Plan → a routine → **Share with a friend**) or a past workout (History → the workout →
Workout options → **Share with a friend**, sent as the routine Save as routine would make) goes out
as `https://opengym.ch/r#<payload>` through the share sheet (`components/RoutineShare.jsx`,
`src/lib/routine-link.js`). The payload is `1.d.<base64url>`: link format 1, a plan file holding
that one routine (same `opengym_plan` version, read by the same `parsePlan`/`mergePlan` as an
imported file), deflate-raw through `CompressionStream` (`j` = plain JSON where there is none).
It sits in the URL **fragment**, which browsers never send, so opengym.ch only serves the page. The
sender's weights ride along only with **Include my weights**, their name only with **Your name**
(both off by default). Over 2000 characters the share falls back to a plan file of that routine.

Opening one shows a preview with **Add to my routines**: always a new routine, never over one
already there ("Push Day (from Alex)", "Push Day 2" when the name is taken), custom exercises
created like a plan file's. A newer link format than the app reads asks for an update.

| Where | Link | |
| --- | --- | --- |
| Website | `https://opengym.ch/r#P` | `website/r/index.html` (served at /r/): the routine by name and sets, Open in openGym, Get the app, Open in the web app (your server or the demo) |
| Android | same link | VIEW filter on `MainActivity` (https, opengym.ch, path `/r` and `/r/`, `autoVerify`), so it opens the app directly once opengym.ch serves `/.well-known/assetlinks.json` with the app's signing certificates (Play and sideload). Until then Android may show the page or ask |
| App | `opengym://r#P` | the website's Open in openGym; the `opengym` scheme is already registered (CFBundleURLTypes, the VIEW filter for `opengym:`). Read through `@capacitor/app`'s `appUrlOpen` and `getLaunchUrl` (`useRoutineLinks`, waits until the app is set up) |
| Web app | `<server>/#/r/P` | read before the router sends the unknown route to /home, then the address goes back to `#/plan` |

iPhone: without associated domains the https link opens the page in Safari, one more tap to the
app. Adding `applinks:opengym.ch` (see the NFC notes below) would cover `/r*` too.

### Library routines and Plan → Scan a QR code (v1.4.5)

A whole routine from the library (docs/ROUTINES_LIBRARY.md) opens the app like a Spotify link:
`https://opengym.ch/routines/<slug>/`, tapped or scanned with the phone camera, starts openGym,
which fetches `/routines/plans/<slug>.opengym-plan.json` natively (`nativeFetch`, so no CORS in the
apps), reads it with `parsePlan` and shows the Plan import sheet with **From <author>** (the plan
file's `from`, or the index entry for older files). Offline, a missing routine or a broken file:
a sheet with **Open in browser**, which opens `.../<slug>/index.html`, a path neither phone
claims, so it cannot bounce back into the app (`src/lib/library-link.js`,
`components/LibraryLink.jsx`). A link into the instance's own library (the Coach's
`coach.routinesUrl`) is read the same way when something hands it to the app.

| Where | Claimed | |
| --- | --- | --- |
| iPhone | `website/.well-known/apple-app-site-association` | `/routines/*`, after excludes for `/routines/`, `index.html`, `submit/*`, `api/*`, `media/*`, `plans/*`, `assets/*`, `covers/*`, `*.json`, `*.xml` and `*/index.html` (first match wins). Must be served as `application/json` at `https://opengym.ch/.well-known/apple-app-site-association`; Apple's CDN caches it, so a change can take a day to reach phones |
| Android | `pathPattern="/routines/.*/"`, `autoVerify` | the glob's `.*` stops at the next `/`, so one segment plus the slash. An intent filter has no "except": `/routines/submit/` arrives in the app, which opens `/routines/submit/index.html` in the browser |

**Plan → Scan a QR code** (`components/ScanCode.jsx`) reuses the gym check-in scanner: ML Kit in
the Play/sideload and iPhone apps, `CameraScan.jsx` with jsQR (or the browser's
`BarcodeDetector`) on the web and in the F-Droid build, which has no ML Kit (`webScanner()`).
What it read goes where a tap would (`src/lib/scan-route.js`): `opengym.ch/r#…` to the routine
preview, a library page to the import sheet, a sticker link (`opengym.ch/nfc?…`, `opengym://…`)
to the sticker's action, anything else is shown back in a toast ("That's not an openGym code").
`src/lib/app-links.test.js` matches the manifest's filters (a port of Android's simple glob) and
the AASA components against the paths the app handles.

### NFC stickers (v1.4.4)

Settings → Look & Home → **Set up an NFC sticker** writes a blank NTAG sticker (NTAG213 or bigger;
the link is under 110 bytes) with one NDEF URI record. Two kinds, chosen in the sheet
(`components/Nfc.jsx`); what a sticker says and does is `src/lib/nfc-tags.js`:

| Sticker | Link | A tap |
| --- | --- | --- |
| Start | `https://opengym.ch/nfc?do=start` | starts today's planned session through the usual Start (weigh-in first, if on); a running workout opens instead, never a second one; nothing planned: the Start screen |
| Check in | `https://opengym.ch/nfc?do=checkin&card=<id>` | the membership code screen (`#/checkin`) on that card; offered only when a code is saved |
| Machine | `https://opengym.ch/nfc?ex=<exercise id>` | during a workout: jumps to the exercise (`active.cur`), or asks before adding it after the current one; outside: the exercise's details. An exercise the profile lacks: a short toast |

The same tap within 4 s, or any tap within 1.2 s of the last, is dropped (`tagDebouncer`). A link
that opens the app before it is set up (cold start, sign-in) waits until it is (`useNfcTagLinks`).
`opengym://nfc?...`, `opengym://checkin`, `opengym://start` and `opengym://exercise/<id>` are read
too. Machine stickers come from an exercise's details → **Write NFC sticker for this exercise**.

- **Why an https link:** that is what a phone reads with the app closed. Android routes it to the
  app by the `NDEF_DISCOVERED` filter on `MainActivity` (scheme https, host opengym.ch, path
  `/nfc`), no App Links verification needed; `NfcTagsPlugin.java` passes it on as its `open`
  event (kept until the page listens). iOS background tag reading (iPhone XS and newer) only routes
  web links and universal links, never custom schemes. The app has **no associated domains yet**,
  so on an iPhone the tap shows a banner that opens `opengym.ch/nfc` in Safari, and that page
  (`website/nfc/index.html`, served at /nfc) hands the query to the app as `opengym://nfc?...` (CFBundleURLTypes in
  Info.plist, delivered through `@capacitor/app`'s `appUrlOpen`). A phone without openGym lands on
  the same page. To make it one tap on iPhone later: enable Associated Domains on the app id, add
  `applinks:opengym.ch` to `App.entitlements`, and serve `/.well-known/apple-app-site-association`
  for `/nfc*` on opengym.ch.
- **Writing, Android:** `NfcAdapter.enableReaderMode` while the sheet waits (so the system's tag
  dispatch stays out of it), `Ndef.writeNdefMessage`, or `NdefFormatable.format` for an
  unformatted sticker. `android.permission.NFC` (normal, no prompt) and
  `uses-feature android.hardware.nfc required=false`, so phones without NFC still install it.
- **Writing, iOS:** `NfcTagsPlugin.swift`, an `NFCNDEFReaderSession` with Core NFC's own sheet
  (`queryNDEFStatus`, `writeNDEF`). Needs the **NFC Tag Reading** capability on the app id
  (`com.apple.developer.nfc.readersession.formats` = `TAG`; App Store Connect refuses `NDEF`
  there, `scripts/ios/finish-ipa.sh` drops it from the profile's entitlements) and
  `NFCReaderUsageDescription` in Info.plist. There is no permission prompt: the system sheet is
  the consent, so the app shows no explainer before it.
- **Web:** Web NFC (`NDEFReader`), which only Chrome on Android has. It writes, and reads while
  the page is open once the site has the NFC permission (asked at the first write). Every other
  browser, and phones without NFC, never see the NFC rows (`nfcSupport()`).
- **Not a card cloner.** No host card emulation, no reading of other tags' contents beyond our own
  link, nothing that copies or imitates a gym's access card. The membership code stays the QR or
  barcode the check-in screen draws.

### Siri, Shortcuts and Google Assistant (v1.4.4)

Nothing to switch on: the phrases and shortcuts are there once the app is installed. Settings →
Look & Home → **Siri & Shortcuts** (Android: **Assistant & shortcuts**) lists them
(`components/VoiceShortcuts.jsx`). The app side is `src/lib/voice.js`.

**iPhone, iOS 16 and up** (`ios/App/App/VoiceIntents.swift`, App Intents; the deployment target
stays 15.5 and everything is `@available(iOS 16.0, *)`). One `AppShortcutsProvider`, so the four
show up in Siri, Spotlight and the Shortcuts app with no setup:

| Phrase | Intent | What happens |
| --- | --- | --- |
| "Start my workout in openGym" | `StartWorkoutIntent` (opens the app) | hands `opengym://start?today=1` to Capacitor like any link: today's plan through the widget's Start path (`lib/widget-links.js`, weigh-in step included), the running workout if there is one, Home on a rest day |
| "Log my weight in openGym" | `LogWeightIntent` (stays closed) | asks for the number, in the profile's unit from the widget snapshot, 20 to 700 kg or 44 to 1500 lb; writes `{ id, w, unit, at, d }` to `voice.pendingWeighIns` in the App Group's defaults and says "Logged 78.2 kg" |
| "What's my workout today in openGym" | `TodayWorkoutIntent` (stays closed) | answers from `widget.json` (the widget snapshot, `lib/widgets.js`): the running workout, today's plan, done, or the rest day and what's next |
| "How's my streak in openGym" | `StreakIntent` (stays closed) | the week streak and whether this week counts yet, from the same snapshot |

Before the app has written a snapshot (never opened) the closed ones say "Open openGym once, then
ask me again" and log nothing: without the profile's unit a number means nothing.

The page brings pending weigh-ins in when it starts and whenever it comes back to the foreground,
once the store is ready (`startVoice`, through the `VoiceBridge` plugin: `pending()`, `clear({ ids })`).
`importPendingWeighIns` converts to the profile's unit, keeps the day the phone was on when Siri
logged it (`d`, so 23:30 stays that evening wherever the phone is now; a day not yet reached here
becomes today), lets a newer weigh-in of that day win, drops anything that is not a body weight,
and remembers the ids it brought in (`og_voice_seen`) so one the phone failed to clear never comes
twice. It goes through the store's `update` like the weigh-in sheet, so it syncs and reaches
Health like any other weigh-in. A toast says "78.2 kg logged by Siri".

Words: `ios/App/App/<lang>.lproj/AppShortcuts.strings` (the phrases, each keeping
`${applicationName}`) and `Localizable.strings` (titles and answers), in every language the
widgets have plus Swedish, written by `node frontend/ios/ci/voice-strings.mjs`. They are real
localized resources of the App target (variant groups in `project.pbxproj`, `knownRegions`). The
same phrases appear in Settings from `src/locales`; `src/lib/voice-strings.test.js` keeps the
Swift source, the generated files and the page's packs in step.

**Android** (`res/xml/shortcuts.xml`, labels in `values*/voice_strings.xml` from the same script).
Touch and hold the icon: **Start workout** (`opengym://start?today=1`), **Log weight**
(`opengym://weigh-in`) and **Stats** (`opengym://stats`), plain VIEW intents the app already
follows. The file is declared with `android.app.shortcuts` on every launcher alias in
`AndroidManifest.xml` (the launcher reads the enabled one); **a new app icon alias needs that
meta-data too** (the test checks). The same file holds Google Assistant App Actions:
`actions.intent.START_EXERCISE` opens today's plan, and the custom
`custom.actions.intent.LOG_WEIGHT` (English query patterns in `values/voice_actions.xml`) opens
`opengym://weigh-in?w=<number>`: the weigh-in sheet with the number in, saved by a tap. Assistant
never logs anything by itself. App Actions only reach users after the app is published on Play
with them; until then the long-press shortcuts are what Android users get.

## Prerequisites

- Node 22 (the Capacitor 8 CLI needs it)
- **Android:** Android Studio (bundles the SDK, API 36). Java 21 for Gradle.
- **iOS:** a Mac with Xcode 26 and CocoaPods (`brew install cocoapods`). A free Apple ID
  is enough to run the app on your own iPhone (see below); paid membership is only needed
  for App Store and TestFlight distribution ([APP_STORES.md](APP_STORES.md)).

## Build & run

```sh
cd frontend
npm install
npm run build:mobile        # VITE_MOBILE build + `cap sync` into android/ and ios/

npx cap open android        # opens Android Studio → run on emulator or device
npx cap open ios            # opens Xcode (Mac only) → set your signing team, then run
```

`npm run build:mobile` builds the app, puts the 180 px exercise media from `catalogue/media` next
to it (`scripts/catalogue/stage-media.mjs`) and copies the result into both native projects. Re-run
it after every web-code change before building natively.

> **Heads-up:** after `build:mobile`, `frontend/dist` contains the *mobile* bundle.
> Run a plain `npm run build` again before deploying `dist` to a server.

## App icons & splash screens

`frontend/resources/icon.svg` is the 1024×1024 source (the app's dumbbell glyph on the
app background). Generate all platform assets from it on a machine with the tooling:

```sh
cd frontend
npx @capacitor/assets@3.0.5 generate --iconBackgroundColor '#0c0e12' --splashBackgroundColor '#0c0e12'
```

The generator is not a dependency of the app (it pulls in an old Capacitor CLI and sharp),
so `npx` fetches it for that one run.

(If the generator won't take the SVG directly, export it to `resources/icon.png` at
1024×1024 first; any image tool can do it.)

The alternate icons people can pick in Settings → Look & Home → App icon are not made by that
generator. `node scripts/app-icons.mjs` draws them from the list in
`src/lib/app-icon-variants.js` and the glyph in `resources/icon.svg`, with no dependencies: the
SVG per icon in `resources/icons/`, an `AppIcon-<Name>` set (1024 px, opaque) per icon in the iOS
asset catalog, the Android launcher, round and adaptive layers per density, and the previews in
`public/app-icons/`. An icon with `art` (Halloween) is a hand-made SVG in `resources/icons/`
instead, which the script renders; it may use only rect, circle, line, polyline, polygon and one
two-stop radialGradient. `--check` says whether the committed files still match. A new icon also
needs its activity-alias in `AndroidManifest.xml`, its name in `AppIcons.java` and
`AppIconPlugin.swift`, and its set in `ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES`;
`scripts/app-icons.test.mjs` fails until all of them agree.

## Distributing your own build

The signed APK stays the way to get openGym on Android without a store, and it updates itself.
The [App Store app](https://apps.apple.com/app/id6822275400) and the
Google Play build come from the same code; how they are built and uploaded is in
[APP_STORES.md](APP_STORES.md).

### Android: sideload the APK

Every release has three signed APKs on [the GitHub release](https://github.com/DuarteSantos8/openGym/releases),
each with its `.sha256` beside it, and [opengym.ch](https://opengym.ch) links to all three:

- **`openGym-X.Y.Z.apk` (Standard):** the exercise animations built in at 180 px, about 315 MB.
- **`openGym-Plus-X.Y.Z.apk` (Plus):** the same app with 240 px animations, about 424 MB.
- **`openGym-HD-X.Y.Z.apk` (HD):** the same app with 360 px animations, about 760 MB.

Same app id, same key: install one over another and the data stays. The in-app updater keeps
each on its own kind. Android asks you to allow installs from the browser the first time; that's
standard for any app from outside Google Play. Check the `.sha256` if you got the file from
anywhere else.

The release APKs are built and signed on the release machine (`scripts/android/build-release.sh`,
[APP_STORES.md](APP_STORES.md)), not in CI, because the animations inside them are larger than
the 180 px the licence allows in a repository or a CI run. GitLab CI on the mirror can still build
a test APK with the repo's 180 px media (`build:apk`, a manual job on `main` and merge requests,
never on a tag); its releases link to GitHub's.

The release APK carries native code for ARM only (`arm64-v8a`, `armeabi-v7a`), which is every
phone; the x86 builds of the barcode scanner's library would add about 12 MB for emulators
alone. A debug build (`./gradlew assembleDebug`) keeps all four, so it still runs on an x86_64
emulator.

To build and sign your own:

```sh
cd frontend && npm run build:mobile
cd android && ./gradlew assembleSideloadRelease    # → app/build/outputs/apk/sideload/release/app-sideload-release-unsigned.apk

# one-time: create a keystore. KEEP IT: updates must be signed with the same key,
# or Android refuses to install the new version over the old one.
keytool -genkeypair -keystore my.keystore -alias opengym -keyalg RSA -validity 10950

# align + sign (zipalign/apksigner ship with the Android SDK build-tools)
zipalign -f -p 4 app-sideload-release-unsigned.apk aligned.apk
apksigner sign --ks my.keystore --ks-key-alias opengym --out openGym.apk aligned.apk
```

### iPhone: build it yourself

The [App Store app](https://apps.apple.com/app/id6822275400) is the easy way. If you want your own build, for example of a fork:

- **Xcode free signing:** open `ios/` in Xcode with a free Apple ID as the team and run it
  onto your own iPhone. Apple expires the signature after 7 days; re-run from Xcode to renew.
- **AltStore / Sideloadly:** automate that 7-day re-signing.
- **Self-host + PWA:** open your instance in Safari → Share → *Add to Home Screen*. Full-screen
  app, no expiry, plus sync and passkeys.

Every pull request that touches the iOS shell is compiled on a Mac by the `iOS` GitHub workflow
(`.github/workflows/ios.yml`), which also starts it in the simulator. Its unsigned IPA has no
web assets; `scripts/ios/finish-ipa.sh` adds them and signs it on the release machine.

### Release notes for maintainers

- Bump `versionName`/`versionCode` in `android/app/build.gradle` per release, and
  `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION` in the iOS project; keep them in step with
  `frontend/package.json`. `versionCode` must strictly increase or updates won't install over an
  existing APK. `scripts/android/build-release.sh` refuses to build when `package.json` and
  `build.gradle` disagree. The full release list is in [APP_STORES.md](APP_STORES.md).
- Don't push a version tag you don't mean to release: the published release is what builds the
  images (`docker-publish.yml`).
- **License:** openGym is AGPL-3.0, which by itself sits badly with app-store terms of
  service. `NOTICE.md` carries an app-store exception (an additional permission under
  AGPL §7) granted by the copyright holder, and the [CLA](../CLA.md) covers contributions.
- The app requests notification permission when the workout-day reminder is switched on,
  and again at the first rest if it is still unanswered. On Android it declares
  `SCHEDULE_EXACT_ALARM` so the reminder fires to the minute where the user allows exact
  alarms (Android 14 no longer grants it at install). The opt-in missed-workout nudge is
  scheduled the same way, beside the reminder: one notification on the evening (20:00–21:30) of
  each upcoming planned day, at most 3 past the last workout, rescheduled whenever a workout is
  logged. A workout logged on another device (the web, a second phone) reaches these only when
  the app syncs, so a paired phone also runs a **background check** before them
  (`lib/nudge-check.js`, the native `NudgeCheck` plugin): it asks the server
  `GET /api/nudge-check?date=…` (a few bytes: was the day trained or excused, would the server
  still nudge it) and takes back that day's reminder and nudge when the answer says so. Offline,
  an error or no answer leaves everything as it was, and the app resyncs in full whenever it is
  opened. On Android a `JobScheduler` job runs in the half hour before the notification, with a
  network if there is one. On iOS it is a `BGAppRefreshTask` asked for an hour before, and
  **iOS decides when it actually runs**: it learns from how often the app is opened, holds back
  in Low Power Mode, and never runs it after the app was swiped away from the app switcher or
  with Background App Refresh off, so there the check is a good chance, not a promise. The
  pairing token it needs is kept in the Keychain (iOS) or encrypted with a Keystore key (Android).
  The rest countdown does not depend on
  it: a foreground service (`specialUse`) keeps the countdown in the notification and holds a
  wake lock until the end, so the end of a rest sounds on time with the screen locked; the
  rest-over alarm is only its fallback.
- **The running workout as one notification (Android, #760).** While a workout runs, the shade
  holds one ongoing card: the exercise, the set and its target, the time since the start and how
  many sets are done, with Log set and Next exercise. It is the iPhone's Live Activity on the same
  page code (`lib/live-activity.js`, the `LiveActivity` plugin name), drawn by
  `WorkoutNotification.java`. Log set works with the app closed: `WorkoutCardReceiver` moves the
  card on (`WorkoutCard.java`, the same moves as `LiveActivityTick` in Swift), queues the tap for
  the page and starts the rest after the set with the page's last rest settings. During a rest the
  rest countdown takes the card's place under the same notification id, with the set after it on
  top, so there is never a card and a countdown at once; the rest-over alert stays separate. On
  Android 16 the card and its rest are a Live Update (promoted ongoing, `POST_PROMOTED_NOTIFICATIONS`,
  a normal permission) with a progress bar; older phones get a plain ongoing notification. Nothing
  is posted without notification permission. Finishing or discarding the workout takes it away.
