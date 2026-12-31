<div align="center">

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/hero-light.png">
  <img src="assets/readme/hero-dark.png" alt="openGym: the gym tracker you host yourself, with the Home, Stats and Plan screens on three phones" width="100%">
</picture>
</p>

<a href="https://discord.gg/e62jY6fwVb"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdiscord.com%2Fapi%2Finvites%2Fe62jY6fwVb%3Fwith_counts%3Dtrue&query=%24.approximate_member_count&suffix=%20members&label=Discord&logo=discord&logoColor=white&style=flat-square&labelColor=0c0e12&color=a3e635" alt="Discord"></a>
<a href="https://github.com/DuarteSantos8/openGym/stargazers"><img src="https://img.shields.io/github/stars/DuarteSantos8/openGym?logo=github&logoColor=white&label=stars&style=flat-square&labelColor=0c0e12&color=a3e635" alt="Stars"></a>
<a href="https://github.com/DuarteSantos8/openGym/releases"><img src="https://img.shields.io/github/v/release/DuarteSantos8/openGym?label=release&style=flat-square&labelColor=0c0e12&color=a3e635" alt="Release"></a>
<a href="https://github.com/DuarteSantos8/openGym/releases"><img src="https://img.shields.io/github/downloads/DuarteSantos8/openGym/total?label=downloads&style=flat-square&labelColor=0c0e12&color=a3e635" alt="Downloads"></a>
<a href="https://github.com/DuarteSantos8/openGym/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/DuarteSantos8/openGym/test.yml?branch=main&label=tests&style=flat-square&labelColor=0c0e12&color=a3e635" alt="Tests"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-a3e635?style=flat-square&labelColor=0c0e12&color=a3e635" alt="AGPL-3.0"></a>

<a href="https://apps.apple.com/app/id6822275400"><img src="website/app-store-badge.svg" alt="Download on the App Store" height="40"></a>
<a href="https://github.com/DuarteSantos8/openGym/releases/latest"><img src="assets/readme/badge-android.svg" alt="Download the Android APK" height="40"></a>
<a href="docs/GET_STARTED.md"><img src="assets/readme/badge-selfhost.svg" alt="Self-host with Docker" height="40"></a>

[Website](https://opengym.ch) · [Live demo](https://opengym.ch/demo/) · [Google Play](https://play.google.com/store/apps/details?id=ch.duartesantos.opengym) · [Docs](docs/README.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

<a href="https://buymeacoffee.com/duartesantos"><img src="assets/readme/badge-coffee.svg" alt="Buy me a coffee" height="40"></a>
<a href="https://ko-fi.com/opengym"><img src="assets/readme/badge-kofi.svg" alt="Support openGym on Ko-fi" height="40"></a>

</div>

openGym is a free, open-source gym and body-weight tracker. Plan your week, log your sets, and see
what gets stronger. Use it on the phone alone, with no account, or run it on your own server and
have it on every device. No ads, no subscription, no telemetry.

<p align="center">
  <img src="assets/screenshots/home.png" alt="Home: this week, today's Pull Day with its muscles lit up, and a recovery tip" width="24%">
  <img src="assets/screenshots/workout.png" alt="A workout: sets with weight, reps and RIR, a record on the first set, and the rest timer at 1:23" width="24%">
  <img src="assets/screenshots/plan.png" alt="Plan: a routine on Monday, Wednesday and Friday, rest days in between" width="24%">
  <img src="assets/screenshots/stats.png" alt="Stats: 33 workouts, 307,450 kg lifted, a 13-week streak" width="24%">
</p>

**Try it now:** the [demo](https://opengym.ch/demo/) is the real app with example data, in your
browser. Nothing to install, nothing to sign up for.

## Why openGym

Most workout apps keep your data on their servers, push you towards a subscription, or vanish when
the company does. Here your training sits in a folder you control, and the code is yours to fork. It
still works like a modern app: passkey sign-in, offline in a basement gym, in sync between phone,
watch and laptop.

## Features

- **Plan**: over 5,600 animated exercises, starter plans, a fixed week or a rotation, programmes over
  several weeks, supersets and circuits.
- **Train**: weights filled in from last time, a rest timer, plate math for the plates you own, and
  records spotted as they happen.
- **Progress**: rules that work out your next weight and say why, 1RM curves, a map of what is trained
  and what is still recovering, body weight, measurements and photos.
- **On your wrist**: Apple Watch, Wear OS and Garmin, with one rest timer shared with the phone.
- **Your data**: import from Strong, Hevy, FitNotes and others, export everything, Apple Health and
  Health Connect in both directions.
- **Your language**: English and 29 translations.
- **Only what you use**: [modules](docs/MODULES.md) switch whole parts of the app off. The
  [AI coach](docs/AI_COACH.md), the [MCP server](mcp/README.md) and
  [webhooks](docs/INTEGRATIONS.md) stay off until you want them.

[Everything openGym does](docs/FEATURES.md) is the long list.

## Quick start

**On a phone**, install the [app](#phone-app). It needs no server and no account.

**On your own server**, you need [Docker](https://docs.docker.com/get-docker/) with Compose 2.24 or
newer (for an older one, see the top of [compose.prebuilt.yaml](compose.prebuilt.yaml)). No clone
needed:

```bash
mkdir opengym && cd opengym && \
  curl -fsSL -o compose.yaml https://raw.githubusercontent.com/DuarteSantos8/openGym/main/compose.prebuilt.yaml && \
  printf 'WEB_PORT=127.0.0.1:8080\n' > .env && \
  docker compose up -d
```

Open <http://localhost:8080>, tap **Create profile**, and you're in. The exercise animations are part
of the image. The `.env` line keeps openGym on this computer while you try it.

**To reach your server from your phone** you need HTTPS, because passkeys do.
[Get started](docs/GET_STARTED.md) has two short ways: Tailscale (free, no domain) or your own domain.

More ways to run it: [reverse proxies, NAS and everything else](docs/SELF_HOSTING.md),
[HTTPS on a LAN](docs/SELF_HOSTING_HTTPS.md), [a Mac](docs/SELF_HOSTING_MAC.md),
[Kubernetes](docs/SELF_HOSTING_KUBERNETES.md), [NixOS](docs/NIX.md). All settings are in the
[configuration reference](docs/CONFIGURATION.md). To build from source, clone the repository,
`cp .env.example .env`, then `docker compose up -d --build`.

## Phone app

| | Get it |
|---|---|
| **iPhone, iPad and Apple Watch** | [App Store](https://apps.apple.com/app/id6822275400) |
| **Android** | [Google Play](https://play.google.com/store/apps/details?id=ch.duartesantos.opengym), or the signed APK from the [latest release](https://github.com/DuarteSantos8/openGym/releases/latest) or [opengym.ch](https://opengym.ch). The APK updates itself |
| **Wear OS** (beta) | Google Play on the watch, or the watch APK from the release: [docs/WEAR_OS.md](docs/WEAR_OS.md) |
| **Garmin** | [Connect IQ Store](https://apps.garmin.com/apps/62e66310-66de-4bdd-8e40-5d2c0d853a08), with the Android or iPhone app: [docs/GARMIN.md](docs/GARMIN.md) |

The APK comes in three sizes, which differ only in how sharp the exercise animations are: Standard
(180 px, about 325 MB), Plus (240 px, 435 MB) and HD (360 px, 770 MB). Not sure? Standard. They share
one signing key with Google Play, so you can switch between all of them and keep your data. Every APK
has its `.sha256` beside it.

[docs/MOBILE.md](docs/MOBILE.md) covers connecting the app to your server and building it yourself.

## How it works

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/architecture-dark.svg">
  <img src="docs/diagrams/architecture.svg" alt="The phone app, a browser and an optional AI assistant reach your server over HTTPS. There, web serves the app and passes requests to api, which stores everything in the ./data folder. A watch talks to the phone app. The api calls an AI provider only for the optional Coach." width="720">
</picture>
</p>

Two small containers and a folder: `web` is nginx with the React app, `api` is plain Node with three
dependencies, and `./data` holds JSON files. The dashed parts are optional and off until you turn them
on. The [architecture overview](docs/ARCHITECTURE.md) goes further, and the HTTP API is documented at
[opengym.ch/api.html](https://opengym.ch/api.html).

### How sync works

Every save says which revision it builds on. If another device got there first, the server sends back
the newer version, and your device merges its changes in and saves again. Each setting and each field
of a routine carries its own time stamp, so the newest edit of each one wins and deleted things stay
deleted.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/sync-dark.svg">
  <img src="docs/diagrams/sync.svg" alt="The phone saves on revision 7 and the server moves to revision 8. The laptop also saves on revision 7, gets a 409 with revision 8, merges its changes into it and saves again as revision 9." width="720">
</picture>
</p>

Nothing that hasn't reached the server is thrown away when you disconnect or sign out.

### Your data

Everything lives in `./data` on your host. Back up that folder and you've backed up everything.

| File | Contents |
|---|---|
| `db.json`, `db.json.bak` | Profiles and public passkey data, and a copy of the last good version |
| `state-<user>.json` | Each person's plan, workouts, body weight and settings |
| `uploads/` | Photos and videos people added |
| `audit.log` | Sign-ins and admin actions (no IP addresses unless you turn that on) |
| `secret` | Key that signs the session cookies |

Features you switch on add their own files there. Passkey private keys never reach the server.

## Documentation

| I want to | Read |
|---|---|
| Get a quick answer | [FAQ](docs/FAQ.md) |
| Set up my own instance | [Get started](docs/GET_STARTED.md), then [Self-hosting](docs/SELF_HOSTING.md) |
| Bring my history from another app | [Importing data](docs/DATA_IMPORTS.md) |
| Turn on the AI coach | [AI coach](docs/AI_COACH.md) |
| Let Claude or ChatGPT read my training | [MCP over HTTPS](docs/MCP_REMOTE.md) |
| Contribute | [Contributing](CONTRIBUTING.md) |
| Report a security problem | [Security](SECURITY.md) |

The [documentation index](docs/README.md) has the rest.

## Roadmap

[ROADMAP.md](ROADMAP.md) says what is done for the next release, what is planned, and what is only an
idea so far.

## Community

- **[Discord](https://discord.gg/e62jY6fwVb)** for release announcements, self-hosting help and
  quick back-and-forth. Usually the fastest way to get an answer.
- **[Discussions](https://github.com/DuarteSantos8/openGym/discussions)** for questions and ideas
  you want the next person to find by searching.
- **[Issues](https://github.com/DuarteSantos8/openGym/issues)** for reproducible bugs and agreed-on
  work. Login trouble is almost always an `RP_ID`/`ORIGIN` mismatch; the
  [self-hosting guide](docs/SELF_HOSTING.md) covers it.
- **[Pull requests](https://github.com/DuarteSantos8/openGym/pulls)** are welcome; start with
  [CONTRIBUTING.md](CONTRIBUTING.md).

<a href="https://github.com/DuarteSantos8/openGym/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=DuarteSantos8/openGym&max=60" alt="Contributors">
</a>

<p>
<a href="https://trendshift.io/repositories/88268?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-88268" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/88268" alt="DuarteSantos8%2FopenGym | Trendshift" width="250" height="55"/></a>
<a href="https://trendshift.io/repositories/88268?utm_source=trendshift-badge&amp;utm_medium=badge&amp;utm_campaign=badge-trendshift-88268" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/88268/weekly?language=JavaScript" alt="DuarteSantos8%2FopenGym | Trendshift" width="250" height="55"/></a>
</p>

### Where the code lives

GitHub is the home of the project. [gitlab.com/DuarteSantos8/opengym](https://gitlab.com/DuarteSantos8/opengym)
is a read-only mirror of `main` and the release tags. Get the images from `ghcr.io/duartesantos8/opengym-{api,web}`,
which is what both Compose files do: GitLab's registry stopped at v1.4.2, and its `latest` is that old
version. In the changelog, `!NN` is a GitLab merge request from August and September 2026, when the
project lived there.

## How openGym is built

People have asked about this, so plainly: **openGym is developed with
[Claude Code](https://claude.com/claude-code)**, Anthropic's coding agent. A large share of the
code, tests and documentation is drafted in Claude Code sessions, and the repository carries a
[`CLAUDE.md`](CLAUDE.md) with the project context those sessions start from.

What that does and doesn't mean:

- **A person decides and ships.** What goes in, what gets reviewed and merged, and every release
  are the maintainer's call. Changes are tested on a staging instance and on real phones before
  they are tagged.
- **Tests hold the logic in place.** The training logic is covered by unit tests, and pull requests
  run the frontend, API and MCP suites in CI. That is the guard against plausible-looking code
  that is wrong, whoever or whatever wrote it.
- **The app itself doesn't need an LLM.** Nothing in a default install calls an AI service. The AI
  coach and the MCP server are opt-in, and the coach only talks to the provider you configure, with
  your own key.

## Sponsors

**[ElfHosted](https://store.elfhosted.com/product/opengym/?utm_source=opengym&utm_medium=github&utm_campaign=opengym-sponsor)** sponsors openGym. If you'd rather not run a server, ElfHosted
runs your own private openGym for you, and your data stays yours. There's no Docker or HTTPS to set up, the AI coach is included with no API key needed, and updates and daily backups are handled for you. Try it with a $1, 7-day trial.

Sponsoring keeps the lights on. It buys no say in what openGym does: nothing is held back for
sponsors, and nothing ever will be.

## Support

openGym is free and stays free. If it replaced a paid tracker for you and you'd like to chip in, there's
[Buy Me a Coffee](https://buymeacoffee.com/duartesantos), [Ko-fi](https://ko-fi.com/opengym) and
[GitHub Sponsors](https://github.com/sponsors/DuarteSantos8). A star, a bug report, a pull request or an
App Store review helps just as much.

[![Star History Chart](https://api.star-history.com/svg?repos=duartesantos8/opengym&type=Date)](https://star-history.com/#DuarteSantos8/openGym&Date)

## License

**openGym's own code** is licensed under the [GNU AGPL v3.0](LICENSE). You can self-host, use,
modify and share it; if you run a modified version as a network service, you have to offer that
version's source under the same license.

> [!IMPORTANT]
> **The exercise media is not covered by that license.** The stills and animations are
> © Aliaksandr Makatserchyk, [Gym visual](https://gymvisual.com/), licensed for use in openGym only:
> 180 px in this repository and on self-hosted servers, larger only inside the app packages. A
> non-commercial fork may keep them unmodified with the notice; anything else needs your own licence
> from gymvisual.com. The exercise text in `catalogue/` is openGym's and open to contributions.

**Contributing:** pull requests are signed off once with the [Contributor License Agreement](CLA.md):
you keep the copyright in your work, openGym may use and relicense it (so the app can stay in the
App Store and Google Play long term), and every version released under the AGPL stays AGPL.

Full third-party notices, including the body-diagram geometry, are in [NOTICE.md](NOTICE.md).
