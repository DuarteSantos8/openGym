<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/karma-lockup-dark.png">
  <img src="docs/brand/karma-lockup-light.png" alt="Karma" width="420">
</picture>

**Train, eat and track your body on your own server.**

A self-hosted gym, nutrition and body tracker for the browser, Android, iPhone and your wrist.

[Quick start](#quick-start) · [Features](#features) · [Docs](docs/README.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-7c3aed?style=flat-square&labelColor=0c0e12&color=7c3aed" alt="AGPL-3.0"></a>

</div>

## Why Karma

Most training apps keep your data on their servers, push a subscription, or vanish when the company
does. Karma runs on your own machine, keeps everything in a folder you own and is yours to fork. It
still feels like a modern app: installable on the home screen, passkey sign-in, offline use, and
sync between your phone, your watch and your laptop.

No account on someone else's server, no subscription, no ads, no telemetry. One
`docker compose up` and it is running.

## Features

**Plan**

- A routine per weekday over a library of **over 5,600 exercises** with animated demos, searchable
  and browsable by muscle on a body map. Filter by the equipment you own.
- Starter plans (Push/Pull/Legs, Upper/Lower, Full Body, 5×5) that load as ordinary, editable routines.
- Skip the weekdays if you like: a **rotation** (A, B, C, A, ...) where the next session is simply the
  next one you have not done.
- Supersets, warm-up sets, drop sets, rest-pause, timed exercises, cardio, rest time per exercise and
  planned deloads. Your own exercises, with your own photo or short video.

**Train**

- Guided sessions: today's workout starts itself, weights are pre-filled from last time, a rest timer
  runs between sets and PRs are detected as you go.
- Progression rules per routine or exercise: linear, Greyskull LP, double and triple progression, or
  adding time. Every target explains why it is that number.
- Plate math from the plates you own, with a separate set of gear for each gym you train in.
- Optional effort column as RIR or RPE, per-side reps, swipe to delete or copy a set, a backup
  exercise one tap away when the machine is taken.

**Eat**

- Log meals by slot with calories and macros, track water, and work towards daily targets.
- Search foods, import from other nutrition apps and reuse your recent foods:
  [food search](docs/NUTRITION-FOOD-SEARCH.md) and [import](docs/NUTRITION-IMPORT.md).

**Move and recover**

- Mobility routines you can run step by step, with left and right sides, logged as sessions.
- A muscle map in three modes: where your volume went, what is still recovering, what has gone
  untrained.

**Track your body and progress**

- Body weight against a goal line with your weekly rate, circumference measurements and custom
  fields, and progress photos on a timeline with a before/after slider.
- Goals (sessions per week, lift targets) with weekly history, estimated 1RM per exercise, structural
  balance ratios and a year-long activity heatmap.
- A daily journal for quick notes and tags such as sick, travelling or rest day.
- Edit any saved workout after the fact, or log one you did on paper. Records are re-read from the
  corrected history.

**Phone and wrist**

- Apps for Android and iPhone that work on their own (no server, no account) or synced to yours,
  with a rest timer in the notification shade, reminders, and Health Connect or Apple Health.
- **Wear OS**: run a workout from the wrist (sets, rest, heart rate), mark sets as warm-up, drop or
  to failure, and use the same pages the phone has in small form: settings, body, diary, food,
  mobility and progress. What you log on the watch reaches the phone and the other way round, and it
  keeps working offline. See [docs/WEAR_OS.md](docs/WEAR_OS.md).
- Apple Watch, Garmin and widgets live in the repository too; see [docs/MOBILE.md](docs/MOBILE.md).

**Accounts and data**

- Passkeys (Face ID, Touch ID, fingerprint) with per-profile data synced across devices. Password
  sign-in can be switched on per instance; new devices pair with a one-time code or QR.
- Two devices editing at once merge field by field instead of overwriting each other.
- Import from FitNotes, Strong, Hevy and Apple Health weight exports. Export everything as one JSON
  file, or your workouts and body data as CSV.
- 26 languages, including right-to-left Arabic and Persian.
- Optional admin dashboard with invite-only signup and an activity log.

**Only what you use**

- [Modules](docs/MODULES.md) switch whole parts of the app on and off in Settings, from "Just
  training" to "Everything". Nothing is deleted when a module is off.

**Optional extras, off by default**

- An [AI coach](docs/AI_COACH.md) that drafts routines and suggests changes from what you logged.
  You approve every change. It runs on your server or on the phone alone, with your own provider key
  (Anthropic, OpenAI, Gemini or any OpenAI-compatible endpoint, Ollama included).
- An [MCP server](mcp/README.md) so an assistant such as Claude Desktop can answer questions about
  your history and log a workout you describe. Local; not part of the Docker build.
- [Integrations](docs/INTEGRATIONS.md): Apple Health, Health Connect and signed webhooks to Home
  Assistant, n8n or ntfy when you finish a workout, set a record or weigh in.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/MKR3M3R/Karma
cd Karma
cp .env.example .env
docker compose up -d --build
```

Open <http://localhost:8080>, tap **Create profile**, and you are in. The exercise animations are part
of the image, so there is nothing else to download.

Karma does not publish Docker images yet: the command above builds them on your machine, and you do
not need Node on the host. To reach the app from your phone with passkeys you need HTTPS on a domain,
which is a two-line change in `.env`. The [self-hosting guide](docs/SELF_HOSTING.md) covers
Cloudflare Tunnel, Caddy, Traefik and nginx, with separate guides for
[HTTPS on a LAN](docs/SELF_HOSTING_HTTPS.md), [a Mac with Tailscale](docs/SELF_HOSTING_MAC.md) and
[Kubernetes](docs/SELF_HOSTING_KUBERNETES.md).

<details>
<summary><b>Configuration reference</b> (all through <code>.env</code>)</summary>

| Variable | What it does | Default |
|---|---|---|
| `RP_ID` | Hostname passkeys are bound to | `localhost` |
| `ORIGIN` | Full URL the app is served from | `http://localhost:8080` |
| `WEB_PORT` | Host port for the web UI | `8080` |
| `NGINX_PORT` | Port the web container listens on inside the container | `80` |
| `BACKEND` | Name of the API service that `/api` is proxied to | `api` |
| `PORT` | Port the API listens on; the web container proxies to the same value | `3000` |
| `RP_NAME` | Name shown in the passkey prompt | set it to `Karma` in `.env` |
| `SESSION_DAYS` | How long a sign-in lasts, in days | `90` |
| `ADMIN_UIDS` | User ids that get the admin dashboard, comma-separated | *(none)* |
| `FIRST_USER_ADMIN` | `1`: the first profile created on an empty instance becomes its admin | *(off)* |
| `INVITE_ONLY` | Require an invite code to create a profile | *(off)* |
| `ALLOW_GUEST` | Offer "Continue without account"; `0` requires a profile | *(on)* |
| `PASSWORD_LOGIN` | Offer name-and-password sign-in next to passkeys | *(off)* |
| `TRUST_PROXY` | Let the sign-in throttle read the client address from proxy headers | `1` in `docker-compose.yml` |
| `AUDIT_LOG` | Record sign-ins and admin actions; `0` records nothing | *(on)* |
| `AUDIT_MAX` | Events kept in the activity log; `0` for no limit | `5000` |
| `AUDIT_DAYS` | Days kept in the activity log; `0` keeps until `AUDIT_MAX` | `90` |
| `AUDIT_IP` | Record the caller's address: `off`, `net` (network only) or `full` | `off` |
| `ALLOWED_PRIVATE_IPS` | Private addresses push endpoints may resolve to: comma-separated IPs, `a-b` ranges or CIDR blocks | *(none)* |
| `INTEGRATIONS` | Server integrations to offer, comma-separated: `webhook` ([integrations](docs/INTEGRATIONS.md)) | *(none)* |
| `INTEGRATIONS_ALLOW_LAN` | `1`: webhooks may reach your home network (Home Assistant), http included; never loopback | *(off)* |
| `VAPID_SUBJECT` | Contact URL sent with push notifications | your `ORIGIN` |
| `API_TARGET` | API image to build: `default`, or `coach` with the Claude Agent SDK and Codex CLI | `default` |
| `COACH_DISABLED` | `1` forces the AI coach off instance-wide | *(unset)* |
| `COACH_EFFORT` | Effort level for the Claude (Anthropic) Coach provider: `low`, `medium`, `high`, `xhigh` or `max` | the model's default |

Push-notification keys are generated on first run into `./data/vapid.json`. `DATA_DIR` is pinned to
`/data` inside the container and mapped to `./data` on the host; change the volume, not the variable.
The [self-hosting guide](docs/SELF_HOSTING.md) covers every option in detail.

</details>

## Phone and watch apps

The same codebase builds the phone apps with Capacitor. Use them on their own (everything stays on
the phone, no account) or connect them to your server and sync.

| | Get it |
|---|---|
| **Android and Wear OS** | Not published yet. Debug APKs (phone and watch, same signing key) are built by the `Tests` workflow on every push to a `ci-*` branch and kept as run artifacts for 14 days. Build it yourself: [docs/MOBILE.md](docs/MOBILE.md) and [docs/WEAR_OS.md](docs/WEAR_OS.md) |
| **iPhone, iPad and Apple Watch** | No build is published. The code is in `frontend/ios` |

Karma's application id is `io.github.mkr3m3r.karma` on Android and iPhone (link scheme `karma://`).

## How it works

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/architecture-dark.png">
  <img src="docs/diagrams/architecture.png" alt="Architecture: the phone talks HTTPS to nginx (web), which serves the app and proxies /api to the Node api; the api stores JSON in ./data. The exercise media ship inside the web image; the AI coach and MCP server are optional." width="520">
</picture>
</p>

- **`frontend/`** is React 19 and Vite (React Router, Zustand), built to static files inside Docker.
- **`api/`** is plain `node:http` with three dependencies: `@simplewebauthn/server` for passkeys,
  `web-push` for notifications and `undici` for the AI coach's provider calls. Everything is stored as
  JSON under `./data`.
- **`web/`** builds the frontend and serves it with nginx, proxying `/api` so the whole app sits on one
  origin, which passkeys require.

The [architecture overview](docs/ARCHITECTURE.md) has the longer version. The training logic
(progression rules, 1RM, how a logged session is read back) lives in pure functions under
`frontend/src/lib/` with tests beside them. The HTTP API is described in
[`api/openapi.yaml`](api/openapi.yaml).

### How sync works

Each profile is one document with a server revision. A device sends the revision it last saw along
with its changes; if another device wrote in between, the server refuses and returns the current
document so the device can merge and retry. Every change carries its own stamp, down to a single
setting or routine field, so the merge keeps the newest edit of each one and a deletion stays deleted.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/sync-dark.png">
  <img src="docs/diagrams/sync.png" alt="Sync: a device saves with the revision it last saw; if another device wrote in between, the server answers 409 with the current document, the device merges and saves again." width="560">
</picture>
</p>

Nothing that has not reached the server is discarded on disconnect or sign-out, and the app shows a
banner whenever it is working offline. The watch keeps its own changes on top of what the phone sends
until the phone confirms them, so an older update never undoes something you just did on your wrist.

### Your data

Everything lives in `./data` on your host:

| File | Contents |
|---|---|
| `db.json` | Profiles and public passkey data |
| `db.json.bak` | A copy of the last good `db.json`, used if the main file cannot be read |
| `state-<user>.json` | Each user's plan, workouts, nutrition, body data and settings |
| `audit.log` | Admin activity log (no IP addresses unless you turn that on) |
| `secret` | Session-cookie signing key |

Back up `./data` and you have backed up everything. Passkey private keys never reach the server; they
stay in your phone's secure hardware or your password manager.

## Documentation

The [documentation index](docs/README.md) sorts every guide by who it is for. The most used ones:

| I want to | Read |
|---|---|
| Get a quick answer | [FAQ](docs/FAQ.md) |
| Set up my own instance | [Self-hosting](docs/SELF_HOSTING.md) |
| Use the Android or iPhone app | [Phone app](docs/MOBILE.md) |
| Use Karma on a Wear OS watch | [Wear OS](docs/WEAR_OS.md) |
| Bring my history from another app | [Importing data](docs/DATA_IMPORTS.md) |
| Turn on the AI coach | [AI coach](docs/AI_COACH.md) |
| Contribute code | [Contributing](CONTRIBUTING.md) |
| Report a security problem | [Security](SECURITY.md) |

## Brand

The symbol is an abstract K made of diagonal planes, in Karma purple (`#7C3AED`) on ink
(`#0C0E12`). Logos, symbols and app icons are in [`docs/brand`](docs/brand).

<p align="center">
  <img src="docs/brand/karma-app-icon-purple.png" alt="Karma app icon" width="96">
  &nbsp;
  <img src="docs/brand/karma-app-icon-dark.png" alt="Karma app icon, dark" width="96">
  &nbsp;
  <img src="docs/brand/karma-app-icon-light.png" alt="Karma app icon, light" width="96">
</p>

## Contributing and roadmap

Changes go through [pull requests](https://github.com/MKR3M3R/Karma/pulls); start with
[CONTRIBUTING.md](CONTRIBUTING.md). The plan is in [ROADMAP.md](ROADMAP.md) and the history in the
[changelog](CHANGELOG.md). There is no Contributor License Agreement: you keep the copyright in your
work and contribute it under the AGPL-3.0-or-later.

### How Karma is built

Karma is developed with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent. A
large share of the code, tests and documentation is drafted in Claude Code sessions, and the
repository carries a [`CLAUDE.md`](CLAUDE.md) with the project context those sessions start from.

- **A person decides and ships.** What goes in, what is reviewed and merged, and every release are
  the maintainer's call.
- **Tests hold the logic in place.** The training logic is covered by unit tests, and pull requests
  run the frontend, API and MCP suites in CI.
- **The app itself does not need an LLM.** Nothing in a default install calls an AI service. The coach
  and the MCP server are opt-in and only talk to the provider you configure, with your own key.

## License

Karma is licensed under the [GNU AGPL v3.0 or later](LICENSE). You can self-host, use, modify and
share it; if you run a modified version as a network service, you must offer that version's source
under the same license.

> [!IMPORTANT]
> **The exercise media is not covered by that license.** The stills and animations are
> © Aliaksandr Makatserchyk, [Gym visual](https://gymvisual.com/), licensed for use in this project
> only: 180 px in this repository and on self-hosted servers, larger only inside the app packages. A
> non-commercial fork may keep them unmodified with the notice; anything else needs your own licence
> from gymvisual.com. The exercise text in `catalogue/` is open to contributions.

Karma began as a fork of [openGym](https://github.com/DuarteSantos8/openGym) by Duarte Santos and
keeps its copyright notices. Third-party notices, including the body-diagram geometry, are in
[NOTICE.md](NOTICE.md); moving an old openGym backup over is covered in
[docs/MIGRATING_FROM_OPENGYM.md](docs/MIGRATING_FROM_OPENGYM.md).
