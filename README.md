<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/karma-lockup-dark.png">
  <img src="docs/brand/karma-lockup-light.png" alt="Karma" width="420">
</picture>

**Train, eat and track your body. On your own server.**

[Quick start](#quick-start) · [What it does](#what-it-does) · [Apps](#apps) · [Docs](docs/README.md) · [Contributing](CONTRIBUTING.md)

<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-7c3aed?style=flat-square&labelColor=0c0e12&color=7c3aed" alt="AGPL-3.0"></a>

</div>

Karma is a self-hosted tracker for strength training, food, mobility and body measurements. It runs
as two small containers on a machine you control, keeps everything in one folder, and has apps for the
browser, Android, iPhone and Wear OS. No account on someone else's server, no subscription, no ads,
no telemetry.

## What it does

**Training**
- Routines per weekday or as a rotation, over a library of more than 5,600 exercises with animated
  demos, a muscle map and your own exercises with photos or video.
- Guided sessions: weights pre-filled from last time, rest timer, PR detection, warm-up, drop and
  failure sets, supersets, timed and cardio exercises, plate math for the gear in each of your gyms.
- Progression rules (linear, Greyskull LP, double and triple progression, time) that say why a target
  is what it is. Programmes of several weeks, with deloads.
- Estimated 1RM, structural balance ratios, a recovery map and a year-long activity heatmap. Edit or
  backfill any past workout and records are re-read from the corrected history.

**Food**
- A diary of meals by slot, water, your own foods, daily calorie and macro targets.
- Meal plans and shopping lists, imported from text, CSV, Excel, Word, PDF or JSON, checked by you
  before anything is saved ([guide](docs/NUTRITION-IMPORT.md)).
- Food search through Open Food Facts and, with a key on your server, USDA, plus barcodes
  ([guide](docs/NUTRITION-FOOD-SEARCH.md)).

**Body, mobility and progress**
- Weight against a goal line, circumference and custom measurements (with their own units), and
  progress photos with a before and after slider.
- Mobility routines you run step by step, left and right sides included, logged as sessions.
- Goals you set yourself (sessions per week, lift targets), shown against what you logged, and a
  summary of any date range across training, mobility, food and weight.
- A journal for notes, plus day tags such as sick, travelling or rest day.

**Watch**
- Wear OS: run the workout from the wrist (sets, rest, heart rate), mark a set as warm-up, drop or
  failure, add or remove sets, and open small pages for settings, body, diary, food, mobility and
  progress. Everything logged on the watch reaches the phone and the other way round, and it works
  offline. See [docs/WEAR_OS.md](docs/WEAR_OS.md).

**Accounts and data**
- Passkeys, with optional password or OIDC sign-in, per-profile sync across devices that merges edits
  field by field, invite-only signup and an admin dashboard.
- Import from FitNotes, Strong, Hevy and Apple Health. Export everything as JSON, or workouts and body
  data as CSV. Optional WebDAV backup.
- 26 languages, including right-to-left ones. New profiles start in Brazilian Portuguese and in the
  Karma violet; both can be changed.
- [Modules](docs/MODULES.md) switch whole areas on and off, from "Just training" to "Everything".
  Nothing is deleted when one is off.

**Optional, off by default**
- An [AI coach](docs/AI_COACH.md) that drafts routines and suggests changes to training or nutrition
  targets. You approve every change; it uses your own provider key or a local model.
- An [MCP server](mcp/README.md) so an assistant can answer questions about your history and log a
  workout you describe.
- [Integrations](docs/INTEGRATIONS.md): Health Connect, Apple Health and signed webhooks to Home
  Assistant, n8n or ntfy.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/MKR3M3R/Karma
cd Karma
cp .env.example .env
docker compose up -d --build
```

Open <http://localhost:8080>, create a profile, and you are in. Karma publishes no Docker images yet,
so the command builds them on your machine; you do not need Node on the host.

To use passkeys from your phone you need HTTPS on a domain you own. Set these in `.env`:

| Variable | Meaning |
|---|---|
| `RP_ID` | The hostname passkeys are bound to (default `localhost`) |
| `ORIGIN` | The full URL the app is served from |
| `RP_NAME` | The name shown in the passkey prompt: set it to `Karma` |
| `WEB_PORT` | Host port for the web UI (default `8080`) |
| `ADMIN_UIDS`, `INVITE_ONLY`, `ALLOW_GUEST`, `PASSWORD_LOGIN` | Who is admin and how people sign up and in |

Every option, plus Cloudflare Tunnel, Caddy, Traefik, nginx, a LAN, a Mac with Tailscale and
Kubernetes, is in the [self-hosting guide](docs/SELF_HOSTING.md). Your data lives in `./data`; back
that folder up and you have backed up everything.

## Apps

| Platform | Status |
|---|---|
| Browser and installable web app (PWA) | Works from the Docker stack above |
| Android | Not published. A debug APK is built by CI on every push to a `ci-*` branch ([docs/MOBILE.md](docs/MOBILE.md)) |
| Wear OS | Not published. Its debug APK is built in the same CI run, signed with the same key as the phone's, which the watch link requires ([docs/WEAR_OS.md](docs/WEAR_OS.md)) |
| iPhone, iPad, Apple Watch | The code is in `frontend/ios`; no build is published |

The phone apps work on their own, with no server and no account, or synced to yours. The application
id on Android and iPhone is `io.github.mkr3m3r.karma`.

## How it is built

- `frontend/`: React 19 and Vite, with Zustand for state. Training and nutrition rules are pure
  functions in `frontend/src/lib/`, each with a test beside it. Capacitor builds the phone apps;
  `frontend/android/wear` is the Wear OS app (Kotlin, Compose).
- `api/`: plain `node:http` with three dependencies. State is JSON under `DATA_DIR`, written
  atomically. [`api/openapi.yaml`](api/openapi.yaml) documents every route.
- `web/`: builds the frontend and serves it with nginx, proxying `/api` so the app sits on one
  origin, which passkeys need.
- `catalogue/`: the exercise database. `mcp/`: the optional MCP server.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/architecture-dark.png">
  <img src="docs/diagrams/architecture.png" alt="Architecture: the phone talks HTTPS to nginx (web), which serves the app and proxies /api to the Node api; the api stores JSON in ./data. The exercise media ship inside the web image; the AI coach and MCP server are optional." width="520">
</picture>
</p>

**Sync.** Each profile is one document with a server revision. A device saves with the revision it last
saw; if another device wrote in between, the server answers 409 with the current document and the
device merges and retries. Every setting and field carries its own stamp, so the newest edit of each
wins and deletions stay deleted. Nothing unsent is lost when you go offline. The watch keeps its own
changes on top of what the phone sends until the phone confirms them.

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/WATCH_SYNC.md](docs/WATCH_SYNC.md).

## Development

```bash
cd frontend && npm install && npm run dev      # dev server, proxies /api to :3000
cd frontend && npm test                        # vitest
cd api && npm test                             # node --test
cd mcp && npm test
```

CI also builds the phone and Wear OS debug APKs and runs the Kotlin tests. Read
[CONTRIBUTING.md](CONTRIBUTING.md) first; the repository keeps its working notes for coding
assistants in [CLAUDE.md](CLAUDE.md). Karma is developed with Claude Code and every change is
reviewed and decided by the maintainer; the training logic is covered by tests, and nothing in a
default install calls an AI service.

## Brand

A K made of diagonal planes, in Karma violet `#7C3AED` on ink `#0C0E12`. Logos, symbols and app icons
are in [`docs/brand`](docs/brand).

<p align="center">
  <img src="docs/brand/karma-app-icon-purple.png" alt="Karma app icon" width="88">
  &nbsp;
  <img src="docs/brand/karma-app-icon-dark.png" alt="Karma app icon, dark" width="88">
  &nbsp;
  <img src="docs/brand/karma-app-icon-light.png" alt="Karma app icon, light" width="88">
</p>

## License

Karma is licensed under the [GNU AGPL v3.0 or later](LICENSE). If you run a modified version as a
network service, you must offer its source under the same license. There is no CLA: you keep the
copyright in what you contribute.

> [!IMPORTANT]
> **The exercise media is not covered by that license.** The stills and animations are
> © Aliaksandr Makatserchyk, [Gym visual](https://gymvisual.com/), licensed for use in this project
> only: 180 px in this repository and on self-hosted servers, larger only inside app packages. A
> non-commercial fork may keep them unmodified with the notice; anything else needs your own licence
> from gymvisual.com.

Origins, copyright notices and third-party credits are in [NOTICE.md](NOTICE.md).
