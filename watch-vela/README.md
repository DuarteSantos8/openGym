# openGym for Xiaomi Watch S4 (Xiaomi Vela OS)

A community-built **Xiaomi Vela OS** Quick App (`.rpk`) for **Xiaomi Watch S4** (`M2425W1`, 466×466 round AMOLED) that connects directly to self-hosted [openGym](https://github.com/DuarteSantos8/openGym) servers with **zero changes to the openGym server or phone app**.

- **Prebuilt `.rpk` download:** [GitHub Releases](https://github.com/yundaxu/opengym-watch-vela/releases)
- **中文安装与配对教程（AstroBox）：** [docs/ASTROBOX_GUIDE.md](./docs/ASTROBOX_GUIDE.md)

## Verified Hardware

Verified on real hardware:
- **Device:** Xiaomi Watch S4 (`M2425W1`, China ROM `3.201.79`)
- **Sideload tool:** AstroBox
- **Connectivity:** Bluetooth phone network proxy via Mi Fitness (**no watch WLAN required**; `@system.fetch` routes HTTPS requests through the paired phone)

## How It Works

This client mirrors `watch-zepp`'s server-relay architecture over Watch S4's native `@system.fetch`:

1. On your openGym web/phone app, go to **Settings → Watch → Zepp OS watch → Pair watch** to generate a 12-character code (`XXXX-XXXX-XXXX`, 10-minute TTL).
2. On the watch, enter your self-hosted HTTPS domain (`https://...`) and the 12-character pairing code via the round-screen keyboards.
3. The watch exchanges the code via `POST /api/watch/redeem` for an `ogw_` token, then syncs via `POST /api/watch/box` with `Authorization: Bearer ogw_...` (every 12s while active, plus immediately on user actions).

## Features

- **Shareable `.rpk`:** No hardcoded server domain; pair directly on the watch.
- **Full Workout Loop:** Start today's or other routines from the watch (`wid` prefixed with `watch-`), or seamlessly continue an active phone workout.
- **Set Controls:** Adjust weight and reps, handle warm-up sets, per-side (`L`/`R`) sets, superset rotation, timed holds (with automatic keep-awake), and cardio notices.
- **Rest Timer & Effort Rating:** Countdown with `-15s` / `+15s` / `Skip`, 10-second light nudge and end buzz, plus quick **RIR / RPE** rating during rest.
- **Overview & Edit Sets:** Switch between exercises, jump to unfinished sets, and edit already-logged sets (synced via newer `at` timestamp).
- **Workout Summary:** Duration, working sets, total volume, and PRs.
- **Offline Outbox:** Persists `start`, `setDone`, `setHr`, `finish`, and `discard` events locally and retries until `accepted`.
- **Keep-Screen-On Toggle:** Forces keep-awake during active timed holds, plus an optional toggle for full workouts/rest.
- **Relay Event Safety:** Only emits event types accepted by `api/watch-relay.js` (`start`, `setDone`, `setHr`, `finish`, `discard`).

## Current Scope & Limitations

- **Language:** UI text is currently Chinese-only (`zh-CN`), designed for 466×466 round screens (Xiaomi Watch S4).
- **Heart Rate:** Intentionally omitted (`src/common/platform/hr.js` is a no-op stub with zero `@system.sensor` imports or manifest permissions) because Watch S4 third-party Vela apps do not expose heart-rate subscription.
- **TLS:** Requires a public HTTPS openGym server with a valid TLS certificate.
- **System Widgets:** Xiaomi Vela does not expose watch-face swipe widgets to sideloaded `.rpk` Quick Apps.

## Quick Install

1. Download `com.opengym.vela.debug.1.0.2.rpk` from [Releases](https://github.com/yundaxu/opengym-watch-vela/releases).
2. Sideload it to Xiaomi Watch S4 using **AstroBox**.
3. Follow the complete Chinese installation & pairing walkthrough in [docs/ASTROBOX_GUIDE.md](./docs/ASTROBOX_GUIDE.md).

## Project Layout

```text
opengym-watch-vela/
├── src/
│   ├── manifest.json            Vela watch manifest (com.opengym.vela, 466px)
│   ├── app.ux                   App entry mounting the singleton runtime
│   ├── common/
│   │   ├── core/                Pure JS core (zero @system imports; unit-tested)
│   │   │   ├── relay-client.js  /api/watch/redeem & /api/watch/box HTTP client
│   │   │   ├── session.js       State machine (sets, sides, supersets, holds, RIR/RPE, summary)
│   │   │   ├── store.js         Persistent state, offline outbox, seq, clock offset
│   │   │   ├── keyboard.js      Round-screen domain & 12-char pairing keyboards
│   │   │   └── fmt.js           Chinese display formatters
│   │   ├── platform/            Vela adapters (storage, fetch, vibrator, brightness, hr stub)
│   │   ├── runtime.js           Singleton sync loop, rest timer, keep-awake coordinator
│   │   └── get-rt.js            Safe runtime accessor for pages
│   └── pages/                   6 round-screen 466x466 pages
│       ├── index/               Home / today / other routines / active workout
│       ├── workout/             Active set / timed hold / cardio / edit logged set
│       ├── rest/                Rest countdown / +/-15s / Skip / RIR-RPE chips
│       ├── overview/            Exercise overview / finish or discard workout
│       ├── summary/             Post-workout summary
│       └── pair/                Domain & pairing-code keyboards + keep-awake toggle
├── scripts/
│   ├── build.cjs                Runs aiot-toolkit with isolated .vela-home
│   ├── gen-icon.cjs             Generates the 96x96 RGBA launcher icon
│   └── verify-rpk.cjs           Static bundle checks + Node VM runtime smoke test
├── test/                        13 unit & contract tests (using snapshot.json fixture)
└── docs/ASTROBOX_GUIDE.md       Chinese AstroBox sideloading & pairing guide
```

## Development & Testing

Requires Node.js >= 20.

```bash
# Install build tooling (aiot-toolkit 2.0.5)
npm install

# Run pure-JS unit & snapshot contract tests
npm test

# Regenerate 96x96 icon (if needed)
npm run gen-icon

# Build debug .rpk into dist/
npm run build

# Run static bundle checks and Vela VM smoke test
node scripts/verify-rpk.cjs
```

> Note: `src/common/core/` intentionally has **no** `package.json` with `"type": "module"`, because `aiot-toolkit`'s rspack bundler otherwise emits broken CommonJS `exports`/`require` calls inside ESM-wrapped modules.

## License

Licensed under the **GNU Affero General Public License v3.0** ([LICENSE](./LICENSE)), matching [DuarteSantos8/openGym](https://github.com/DuarteSantos8/openGym).
