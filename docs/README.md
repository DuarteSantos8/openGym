# openGym documentation

Pick the part that matches what you're doing. If you just have a question, try the
[FAQ](FAQ.md) first.

## Using the app

| Guide | Read it when |
|---|---|
| [FAQ](FAQ.md) | You have a quick question: iPhone, cost, where your data goes, AI, the exercise media |
| [Features](FEATURES.md) | You want the full list of what openGym does |
| [Modules](MODULES.md) | You want a leaner app (just training, or training and body), or wonder what switching a module off hides and keeps |
| [Phone app](MOBILE.md) | You want the iPhone app, the Apple Watch, Google Play or the Android APK, or to connect the app to your own server |
| [Wear OS watch](WEAR_OS.md) | You want openGym on a Galaxy Watch, Pixel Watch or another Wear OS watch, or you work on the watch app |
| [Watch sync protocol](WATCH_SYNC.md) | You work on how the Apple Watch and Wear OS apps keep in step with the phone (outbox, acks, the end of a workout) |
| [Garmin watch](GARMIN.md) | You want openGym on a Forerunner, fēnix, Venu, Instinct or another Garmin, or you build and publish the Connect IQ app |
| [Zepp OS watch](ZEPP_OS.md) | You want openGym on an Amazfit (Zepp OS) watch, or you work on that watch app or the watch relay |
| [Importing data](DATA_IMPORTS.md) | You're coming from FitNotes, Strong, Hevy, Liftosaur or another app, or sharing a plan with someone |
| [AI coach](AI_COACH.md) | Your instance has the coach switched on and you want to know what it sees and can change |
| [Integrations](INTEGRATIONS.md) | You want Apple Health, Health Connect, your watch or scale, or a webhook to Home Assistant, n8n or ntfy |
| [Backup to WebDAV](WEBDAV_BACKUP.md) | You want a daily copy in your own Nextcloud or WebDAV folder, and to restore it on a new phone |
| [Calendar feed](CALENDAR.md) | Your planned sessions (and finished workouts) should show up in Apple, Google or Outlook calendar |

The [live demo](https://opengym.ch/demo/) is the real app with example data, nothing
to install.

## Hosting it

| Guide | Read it when |
|---|---|
| [Get started](GET_STARTED.md) | You want your own instance running and on your phone, in a few steps, without reading everything first |
| [Self-hosting](SELF_HOSTING.md) | The full reference: running it, passkeys and HTTPS, users, backups, updates, troubleshooting |
| [Configuration](CONFIGURATION.md) | You want one table with every `.env` setting and its default |
| [HTTPS at home](SELF_HOSTING_HTTPS.md) | You want valid certificates on your LAN without exposing the server to the internet |
| [On a Mac](SELF_HOSTING_MAC.md) | You want to run it on a Mac at home, with Colima instead of Docker Desktop and Tailscale for HTTPS |
| [Kubernetes](SELF_HOSTING_KUBERNETES.md) | You run a cluster instead of Docker Compose |
| [Home Assistant](HOME_ASSISTANT.md) | You run Home Assistant and want openGym in its sidebar, already signed in, with sensors and services (a community add-on) |
| [AI coach](AI_COACH.md) | You're deciding whether to turn the coach on, and with which provider |
| [MCP server](../mcp/README.md) | You want Claude Desktop, Cursor or another AI client to read your training history, or log a workout |
| [MCP over HTTPS](MCP_REMOTE.md) | Claude, ChatGPT or another assistant should use openGym's tools at `/mcp` (sign in with openGym, or a token) |
| [Routines library index](ROUTINES_LIBRARY.md) | You want to publish routines the AI Coach can suggest and import |
| [API tokens](API_TOKENS.md) | A program (an assistant, a planner, a script) should see or change only some of your data |
| [Integrations](INTEGRATIONS.md) | You're turning on webhooks (`INTEGRATIONS`), or letting them reach your home network |
| [Trainers](TRAINERS.md) | You're turning on gyms, gym leads and trainers (`TRAINERS`), or want admins to see training data again (`ADMIN_DATA_VIEW`) |
| [NixOS](NIX.md) | You run NixOS and want openGym native: flake packages and a NixOS module, no Docker |
| [Security model](SECURITY_MODEL.md) | You host it for other people and want to know what openGym protects, and what it doesn't |
| [Security policy](../SECURITY.md) | You want to report a vulnerability |

All settings live in `.env`; [`.env.example`](../.env.example) explains each one, and the
[configuration reference](CONFIGURATION.md) lists them all with their defaults.

## Working on the code

| Guide | Read it when |
|---|---|
| [Contributing](../CONTRIBUTING.md) | Before your first pull request: setup, guidelines, what CI checks |
| [Architecture](ARCHITECTURE.md) | You want the map: how the app, server, phones and watch fit together, with diagrams |
| [App stores and releases](APP_STORES.md) | You're shipping a release: the APK, Google Play and the App Store |
| [scripts/](../scripts/README.md) | You want to know which build script does what |
| [CLAUDE.md](../CLAUDE.md) | The same project context in the form Claude Code sessions start from |
| [HTTP API](API.md) | You're touching routes; the OpenAPI spec is the source of truth |
| [Roadmap](../ROADMAP.md) | You want to know what's planned and where your idea fits |
| [Changelog](../CHANGELOG.md) | You want to know what changed in a release |

Design notes for specific features, kept next to the code they describe:

| Note | Covers |
|---|---|
| [Set types](dev/SET_TYPES.md) | Drop sets and rest-pause: the set-row model and how totals are counted |
| [Workout views](dev/LIST_VIEW.md) | The cards, list and compact layouts of the workout screen |
| [Combine routines](dev/COMBINE_ROUTINES.md) | Spec for running more than one routine in a session |
| [Fatigue and sets](dev/FATIGUE_SETS_MODEL.md) | How hard sets feed the fatigue map and its recovery time per muscle |
| [Deload weeks](dev/DELOAD_WEEKS.md) | How planned deloads change a week's targets |
| [Session targets](dev/SESSION_TARGETS.md) | The exact sets for one scheduled workout, written by a coach or a planner |
| [Shared library API](dev/SHARED-LIBRARY-API.md) | The routes behind the community library |
| [Device link status](dev/DEVICE_LINK_STATUS.md) | The sign that says which watches and sensors are live |
| [Styles](dev/THEMES.md) | Making a new look for the app |
| [TypeScript](dev/TYPESCRIPT.md) | How the move from JavaScript works, file by file |
| [Sister apps](dev/SISTER_APPS.md) | openNutrition and openRunning: the read-only link, activities (runs, matches) and the pairing contract |

## Still stuck?

Ask on the [Discord](https://discord.gg/e62jY6fwVb) or in
[Discussions](https://github.com/DuarteSantos8/openGym/discussions). If something in these docs was
wrong or missing, that's worth an issue too.
